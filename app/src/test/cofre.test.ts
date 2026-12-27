// O cofre (main/cofre.ts) e o código de dois fatores: o arquivo cifrado, o que se recusa, o que não se sobrescreve e o segredo,
// que não pode aparecer em disco, resposta, erro nem log. A cifra é AES de verdade com a chave do teste, no lugar da do Windows.
// Só segredos inventados.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import disco from 'node:fs'; // o módulo em si: é nele que a troca de uma função chega ao cofre.ts
import * as os from 'node:os';
import * as path from 'node:path';
import type { DadosCredencial, PedidoCofre, RespostaCofre } from '../comum/cofre';
import { validar } from '../comum/ipc';
import { type Cifra, Cofre, enderecoConferido, esperarChave } from '../main/cofre';
import { codigoDaHora, lerDoisFatores } from '../main/dois-fatores';

const SEGREDO = 'senha-inventada-ZQ8#x1';
const OUTRO = 'chave-inventada-KW3$y7';
const TOTP = 'JBSWY3DPEHPK3PXP';

function cifraDe(chave = randomBytes(32)): Cifra {
  return {
    disponivel: async () => true,
    cifrar: async texto => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', chave, iv);
      return Buffer.concat([iv, c.update(texto, 'utf8'), c.final(), c.getAuthTag()]);
    },
    abrir: async b => {
      const d = createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
    },
  };
}

function montar(t: TestContext, cifra = cifraDe(), escrever?: typeof fs.writeFileSync) {
  // pasta com espaço e acento, como as do Windows
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cofre João e cia '));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivo = path.join(pasta, 'cofre', 'cofre.json');
  const log: unknown[] = [];
  for (const nivel of ['log', 'warn', 'error'] as const)
    t.mock.method(console, nivel, (...a: unknown[]) => log.push(a));
  const cofre = new Cofre(arquivo, cifra, escrever);
  let n = 0;
  const pedir = async (p: PedidoCofre, outros: RespostaCofre[] = []) => {
    const respostas: RespostaCofre[] = [];
    await cofre.pedir(
      validar('cofre', [p])[0],
      r => respostas.push(r),
      r => outros.push(r),
    );
    assert.equal(respostas.length, 1);
    return respostas[0];
  };
  return {
    pasta,
    arquivo,
    cofre,
    cifra,
    log,
    pedir,
    ler: () => pedir({ tipo: 'ler' }),
    gravar: (d: Partial<DadosCredencial> = {}, id = '') => pedir({ tipo: 'gravar', n: ++n, id, dados: dados(d) }),
    apagar: (id: string) => pedir({ tipo: 'apagar', n: ++n, id }),
  };
}

const dados = (d: Partial<DadosCredencial> = {}): DadosCredencial => ({
  nome: 'ERP de teste',
  tipo: 'site',
  endereco: 'https://erp.exemplo.com',
  usuario: 'ana',
  observacao: '',
  projetos: null,
  segredo: SEGREDO,
  doisFatores: '',
  tirarDoisFatores: false,
  ...d,
});

/** Procura o texto em todo arquivo da pasta, em UTF-8 e em UTF-16. */
function noDisco(pasta: string, texto: string): string[] {
  const formas = [Buffer.from(texto, 'utf8'), Buffer.from(texto, 'utf16le')];
  return (fs.readdirSync(pasta, { recursive: true }) as string[])
    .map(f => path.join(pasta, f))
    .filter(f => fs.statSync(f).isFile() && formas.some(x => fs.readFileSync(f).includes(x)));
}

test('criar, editar sem mandar o segredo, trocar e apagar; nada em claro no disco, na resposta nem no log', async t => {
  const m = montar(t);
  const respostas: RespostaCofre[] = [await m.ler()];
  assert.deepEqual(respostas[0], { n: 0, itens: [], comAgentes: true });

  respostas.push(await m.gravar({ doisFatores: TOTP, observacao: 'do financeiro' }));
  const [item] = respostas[1].itens!;
  assert.deepEqual(Object.keys(item).sort(), [
    'agentes',
    'endereco',
    'id',
    'nome',
    'observacao',
    'projetos',
    'subdominios',
    'temDoisFatores',
    'tipo',
    'usuario',
  ]);
  assert.equal(item.endereco, 'https://erp.exemplo.com/');
  assert.equal(item.temDoisFatores, true);

  // em branco mantém o segredo e o código
  respostas.push(await m.gravar({ nome: 'ERP', usuario: 'bia', segredo: '' }, item.id));
  const erp = (await m.cofre.achar('erp', 'qualquer'))!;
  assert.deepEqual(
    [erp.nome, erp.endereco, erp.usuario, erp.segredo, erp.doisFatores],
    ['ERP', 'https://erp.exemplo.com/', 'bia', SEGREDO, lerDoisFatores(TOTP)],
  );

  respostas.push(await m.gravar({ nome: 'ERP', segredo: OUTRO, tirarDoisFatores: true }, item.id));
  const trocada = (await m.cofre.achar('ERP', 'x'))!;
  assert.deepEqual([trocada.segredo, trocada.doisFatores], [OUTRO, undefined]);

  for (const segredo of [SEGREDO, OUTRO, TOTP, 'erp.exemplo.com', 'ERP'])
    assert.deepEqual(noDisco(m.pasta, segredo), []);
  assert.deepEqual(fs.readdirSync(path.dirname(m.arquivo)).sort(), ['cofre.json', 'cofre.json.antes']);

  respostas.push(await m.apagar(item.id));
  assert.deepEqual(respostas.at(-1)!.itens, []);
  // “Não tem volta”: a cópia ao lado também não o tem mais
  const copia = JSON.parse(fs.readFileSync(`${m.arquivo}.antes`, 'utf8')) as { cifrado: string };
  assert.equal(await m.cifra.abrir(Buffer.from(copia.cifrado, 'base64')), '{"itens":[]}');
  assert.equal(await m.cofre.achar('ERP', 'x'), undefined);
  const tudo = JSON.stringify([respostas, m.log]);
  for (const segredo of [SEGREDO, OUTRO, TOTP]) assert.ok(!tudo.includes(segredo));
});

test('vale em todos os projetos ou só nos escolhidos; o nome não distingue maiúscula', async t => {
  const m = montar(t);
  await m.gravar({ nome: 'Só lá', projetos: ['ws-a'] });
  assert.equal(await m.cofre.achar('só LÁ', 'ws-b'), undefined);
  assert.equal((await m.cofre.achar('só LÁ', 'ws-a'))!.segredo, SEGREDO);
});

test('nome repetido, endereço ruim e o que falta são recusados, sem repetir o que veio', async t => {
  const m = montar(t);
  await m.gravar();
  const antes = fs.readFileSync(m.arquivo);
  const recusas: [Partial<DadosCredencial>, string][] = [
    [{ nome: ' erp DE teste ' }, 'nome'],
    [{ nome: '' }, 'nome'],
    [{ nome: 'x'.repeat(81) }, 'nome'],
    [{ nome: 'b', endereco: 'http://erp.exemplo.com' }, 'endereco'],
    [{ nome: 'b', endereco: '' }, 'endereco'],
    [{ nome: 'b', endereco: `https://ana:${OUTRO}@erp.exemplo.com` }, 'endereco'],
    [{ nome: 'b', usuario: 'a\nb' }, 'usuario'],
    [{ nome: 'b', segredo: '' }, 'segredo'],
    [{ nome: 'b', segredo: OUTRO.repeat(200) }, 'segredo'],
    [{ nome: 'b', doisFatores: `isto não é: ${OUTRO}` }, 'doisFatores'],
    [{ nome: 'b', projetos: [] }, 'projetos'],
  ];
  for (const [d, campo] of recusas) {
    const r = await m.gravar(d);
    assert.equal(r.campo, campo, JSON.stringify(d));
    assert.ok(r.erro && !r.erro.includes(OUTRO) && !r.itens);
  }
  // conferir: as mesmas regras, sem o segredo
  const { nome, tipo, endereco, usuario, observacao, projetos } = dados();
  const campos = { nome, tipo, endereco, usuario, observacao, projetos };
  assert.equal((await m.pedir({ tipo: 'conferir', n: 1, id: '', dados: campos })).campo, 'nome');
  assert.deepEqual(await m.pedir({ tipo: 'conferir', n: 2, id: '', dados: { ...campos, nome: 'b' } }), { n: 2 });
  assert.deepEqual(fs.readFileSync(m.arquivo), antes);
  assert.ok(!JSON.stringify(m.log).includes(OUTRO));
});

test('o endereço é https, ou localhost', () => {
  for (const bom of ['', 'https://a.com/x', 'http://localhost:4200', 'http://127.0.0.1', 'http://[::1]:8080/'])
    assert.notEqual(enderecoConferido(bom), null, bom);
  for (const ruim of ['a.com', 'localhost:4200', 'ftp://a.com', 'http://localhost.a.com', 'file:///c:/x', 'https://'])
    assert.equal(enderecoConferido(ruim), null, ruim);
});

test('arquivo cortado, de outro computador ou de versão mais nova não é apagado nem sobrescrito', async t => {
  const m = montar(t);
  await m.gravar();
  await m.gravar({ nome: 'dois' }); // agora há a cópia de antes
  const bom = fs.readFileSync(m.arquivo, 'utf8');
  const copia = fs.readFileSync(`${m.arquivo}.antes`, 'utf8');
  const casos: [string, RegExp][] = [
    [bom.slice(0, bom.length / 2), /estragado/],
    ['', /estragado/],
    ['null', /estragado/],
    [JSON.stringify({ ...JSON.parse(bom), versao: 2, cifrado: undefined }), /versão mais nova/],
    [JSON.stringify({ ...JSON.parse(bom), cifrado: 'AAAA' }), /outro computador ou usuário/],
  ];
  for (const [texto, motivo] of casos) {
    fs.writeFileSync(m.arquivo, texto);
    for (const r of [await m.ler(), await m.gravar({ nome: 'três' }), await m.apagar('')]) {
      assert.match(r.parado!, motivo);
      assert.ok(r.parado!.includes(m.arquivo), 'a mensagem diz onde está');
      assert.ok(!r.itens);
    }
    assert.equal(fs.readFileSync(m.arquivo, 'utf8'), texto);
    assert.equal(fs.readFileSync(`${m.arquivo}.antes`, 'utf8'), copia);
  }
  // outro usuário do Windows: a cifra é outra
  fs.writeFileSync(m.arquivo, bom);
  const outro = new Cofre(m.arquivo, cifraDe());
  await assert.rejects(outro.achar('dois', 'x'), /outro computador ou usuário/);

  // sumiu o principal com a cópia lá: não começa um novo por cima dela
  fs.rmSync(m.arquivo);
  assert.match((await m.gravar({ nome: 'três' })).parado!, /sumiu/);
  assert.equal(fs.readFileSync(`${m.arquivo}.antes`, 'utf8'), copia);
  // a cópia, sem o “.antes”, abre, com tudo o que estava gravado
  fs.renameSync(`${m.arquivo}.antes`, m.arquivo);
  assert.equal((await m.ler()).itens!.length, 2);
});

test('queda em cada passo da gravação: abre com o de antes ou com o novo, inteiro', async t => {
  for (const oque of ['gravar', 'apagar'] as const)
    for (let passo = 0; passo < 4; passo++) {
      let conta = -1; // -1: ainda não vale
      // quem caiu não volta para limpar: daqui em diante nada mais mexe no disco
      const cair = () => {
        if (conta >= 0 && conta++ >= passo) throw new Error('caiu');
      };
      const m = montar(t, cifraDe(), (...a) => {
        cair();
        fs.writeFileSync(...a);
      });
      await m.gravar();
      const [{ id }] = (await m.gravar({ nome: 'dois', segredo: OUTRO })).itens!;
      const { renameSync, rmSync } = fs;
      const trocas = [
        t.mock.method(disco, 'renameSync', (...a: Parameters<typeof renameSync>) => {
          cair();
          renameSync(...a);
        }),
        t.mock.method(disco, 'rmSync', (...a: Parameters<typeof rmSync>) => {
          cair();
          rmSync(...a);
        }),
      ];
      conta = 0;
      const r = await (oque === 'gravar' ? m.gravar({ nome: 'três' }) : m.apagar(id));
      for (const x of trocas) x.mock.restore();
      assert.ok(r.erro, `${oque} ${passo}`);
      const depois = new Cofre(m.arquivo, m.cifra);
      assert.equal((await depois.achar('ERP de teste', 'x'))!.segredo, SEGREDO, `${oque} ${passo}`);
      assert.equal((await depois.achar('dois', 'x'))!.segredo, OUTRO, `${oque} ${passo}`);
      // o próximo pedido passa por cima do que sobrou
      conta = -1;
      assert.ok((await m.gravar({ nome: 'quatro' })).itens);
      assert.deepEqual(fs.readdirSync(path.dirname(m.arquivo)).sort(), ['cofre.json', 'cofre.json.antes']);
    }
});

test('a cifra que não abre o que acabou de cifrar não chega ao arquivo nem à cópia', async t => {
  const cifra = cifraDe();
  const m = montar(t, cifra);
  await m.gravar();
  const antes = fs.readFileSync(m.arquivo, 'utf8');
  t.mock.method(cifra, 'cifrar', cifraDe().cifrar);
  assert.match((await m.gravar({ nome: 'dois' })).erro!, /nada mudou/);
  for (const f of [m.arquivo, `${m.arquivo}.antes`]) assert.equal(fs.readFileSync(f, 'utf8'), antes);
});

test('um item malformado num arquivo que abre: diz que está estragado, não vale em todo projeto nem se perde', async t => {
  const m = montar(t);
  const bom = {
    id: 'a',
    nome: 'a',
    tipo: 'api',
    endereco: '',
    usuario: '',
    observacao: '',
    projetos: null,
    segredo: 's',
  };
  const escrever = async (item: unknown) => {
    const cifrado = await m.cifra.cifrar(JSON.stringify({ itens: [bom, item] }));
    fs.mkdirSync(path.dirname(m.arquivo), { recursive: true });
    fs.writeFileSync(m.arquivo, JSON.stringify({ compasso: 'cofre', versao: 1, cifrado: cifrado.toString('base64') }));
  };
  const ruins = [null, 'x', {}, { ...bom, nome: 1 }, { ...bom, segredo: undefined }, { ...bom, projetos: undefined }];
  for (const ruim of [...ruins, { ...bom, projetos: 'ws' }, { ...bom, doisFatores: SEGREDO }]) {
    await escrever(ruim);
    const antes = fs.readFileSync(m.arquivo, 'utf8');
    for (const r of [await m.ler(), await m.gravar({ nome: 'b' }), await m.apagar('a')])
      assert.match(r.parado ?? '', /estragado/, JSON.stringify(ruim));
    await assert.rejects(m.cofre.achar('a', 'x'), /estragado/);
    assert.equal(fs.readFileSync(m.arquivo, 'utf8'), antes);
  }
  assert.ok(!JSON.stringify(m.log).includes(SEGREDO));
  // o que uma versão mais nova acrescentar não é defeito
  await escrever({ ...bom, id: 'b', nome: 'b', tipo: 'novo', campoNovo: 1 });
  assert.equal((await m.ler()).itens!.length, 2);
});

test('a chave da cifra: só segue com ela no disco, e desiste se não chegar', async t => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cofre chave '));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivo = path.join(pasta, 'Local State');
  const textos = ['', '{"os_cry', '{}', '{"os_crypt":{"audit_enabled":true}}', '{"os_crypt":{"encrypted_key":"QUFB"}}'];
  let pausas = 0;
  await esperarChave(arquivo, async () => fs.writeFileSync(arquivo, textos[pausas++]));
  assert.equal(pausas, textos.length);
  await esperarChave(arquivo, () => assert.fail('já está no disco: não espera'));
  fs.rmSync(arquivo);
  await assert.rejects(
    esperarChave(arquivo, async () => {}),
    /não chegou ao disco/,
  );
});

test('o erro de um conteúdo decifrado que não se entende não cita o conteúdo', async t => {
  const m = montar(t);
  await m.gravar();
  const cifrado = await m.cifra.cifrar(`{"itens":[{"segredo":"${SEGREDO}"`);
  fs.writeFileSync(m.arquivo, JSON.stringify({ compasso: 'cofre', versao: 1, cifrado: cifrado.toString('base64') }));
  const r = await m.ler();
  assert.match(r.parado!, /estragado/);
  assert.ok(!JSON.stringify([r, m.log]).includes(SEGREDO));
});

test('sem a cifra do Windows, recusa e não grava', async t => {
  const m = montar(t, { ...cifraDe(), disponivel: async () => false });
  assert.match((await m.ler()).parado!, /cifra do Windows/);
  assert.match((await m.gravar()).parado!, /cifra do Windows/);
  assert.ok(!fs.existsSync(m.arquivo));
});

test('disco cheio: diz o que houve, e o gravado continua', async t => {
  let cheio = false;
  const m = montar(t, cifraDe(), (arquivo, texto, opcoes) => {
    if (!cheio) return fs.writeFileSync(arquivo, texto, opcoes);
    fs.writeFileSync(arquivo, 'pela metade');
    throw Object.assign(new Error('sem espaço'), { code: 'ENOSPC' });
  });
  await m.gravar();
  const antes = fs.readFileSync(m.arquivo);
  cheio = true;
  const r = await m.gravar({ nome: 'dois', segredo: OUTRO });
  assert.match(r.erro!, /Não deu para gravar o cofre \(ENOSPC\)/);
  assert.ok(!r.itens && !JSON.stringify(r).includes(OUTRO));
  assert.deepEqual(fs.readFileSync(m.arquivo), antes);
  assert.deepEqual(fs.readdirSync(path.dirname(m.arquivo)).sort(), ['cofre.json', 'cofre.json.antes']);
  assert.deepEqual(fs.readFileSync(`${m.arquivo}.antes`), antes);
});

test('dois pedidos ao mesmo tempo não se perdem, e as outras páginas recebem a lista', async t => {
  const m = montar(t);
  const outros: RespostaCofre[] = [];
  await Promise.all(
    ['um', 'dois', 'três', 'quatro'].map((nome, i) =>
      m.pedir({ tipo: 'gravar', n: i + 1, id: '', dados: dados({ nome }) }, outros),
    ),
  );
  assert.deepEqual(
    (await m.ler()).itens!.map(i => i.nome),
    ['dois', 'quatro', 'três', 'um'],
  );
  assert.equal(outros.length, 4);
  assert.ok(outros.every(r => r.n === 0 && r.itens));
});

test('o pedido que a tela manda errado é descartado sem o valor na mensagem', () => {
  const ruins = [
    null,
    { tipo: 'gravar', n: 1, id: '', dados: { ...dados(), tipo: SEGREDO } },
    { tipo: 'gravar', n: 0, id: '', dados: dados() },
    { tipo: 'gravar', n: 1, id: '../x', dados: dados() },
    { tipo: 'gravar', n: 1, id: '', dados: { ...dados(), segredo: 12 } },
    { tipo: SEGREDO, n: 1, id: '', dados: dados() },
  ];
  for (const ruim of ruins) assert.throws(() => validar('cofre', [ruim]), { message: 'pedido do cofre invalido' });
});

test('o código de dois fatores bate com os vetores da RFC 6238', () => {
  const base32 = (b: Buffer) => {
    const bits = [...b].map(x => x.toString(2).padStart(8, '0')).join('');
    return bits
      .match(/.{1,5}/g)!
      .map(x => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(x.padEnd(5, '0'), 2)])
      .join('');
  };
  const semente = (tamanho: number) => base32(Buffer.from('1234567890'.repeat(7).slice(0, tamanho)));
  const chaves = { sha1: semente(20), sha256: semente(32), sha512: semente(64) };
  const vetores: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  for (const [segundos, ...esperados] of vetores)
    for (const [i, algoritmo] of (['sha1', 'sha256', 'sha512'] as const).entries()) {
      const d = lerDoisFatores(
        `otpauth://totp/x?secret=${chaves[algoritmo]}&digits=8&algorithm=${algoritmo.toUpperCase()}`,
      );
      assert.equal(codigoDaHora(d, segundos * 1000), esperados[i], `${algoritmo} ${segundos}`);
    }
});

test('segredo de tamanho incomum: os bits que sobram no fim não contam', () => {
  // conferido com outra conta: HMAC-SHA1 sobre os bytes inteiros do base32 (RFC 4648)
  for (let n = 16; n <= 33; n++) {
    const segredo = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJ'.slice(0, n);
    const bits = [...segredo]
      .map(l => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(l).toString(2).padStart(5, '0'))
      .join('');
    const chave = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
    const h = createHmac('sha1', chave).update(Buffer.from('0000000000000001', 'hex')).digest();
    const esperado = String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
    assert.equal(codigoDaHora(lerDoisFatores(segredo), 59000), esperado, `${n} letras`);
  }
});

test('o código de dois fatores vem como texto, com espaço e minúscula, ou como otpauth', () => {
  const esperado = { segredo: TOTP, algoritmo: 'sha1', digitos: 6, periodo: 30 };
  assert.deepEqual(lerDoisFatores(' jbsw y3dp ehpk 3pxp '), esperado);
  assert.deepEqual(lerDoisFatores(`otpauth://totp/Exemplo:ana?secret=${TOTP}&issuer=Exemplo`), esperado);
  for (const ruim of [
    'curto',
    'não é base32 isto aqui',
    `otpauth://hotp/x?secret=${TOTP}&counter=1`,
    'otpauth://totp/x',
    `otpauth://totp/x?secret=${TOTP}&digits=20`,
    `otpauth://totp/x?secret=${TOTP}&period=0`,
    `otpauth://totp/x?secret=${TOTP}&algorithm=md5`,
  ])
    assert.throws(() => lerDoisFatores(ruim), /Não entendi o código/, ruim);
});

test('subdomínio de endereço que é de muitos donos (com.br) não se grava; sem os subdomínios, sim', async t => {
  const m = montar(t);
  const perguntou: string[] = [];
  m.cofre.deMuitos = async host => {
    perguntou.push(host);
    return host === 'com.br';
  };
  const d = { endereco: 'https://com.br/entrar', subdominios: true };
  for (const tipo of ['gravar', 'conferir'] as const) {
    const r = await m.pedir({ tipo, n: 1, id: '', dados: dados(d) });
    assert.equal(r.campo, 'endereco');
    assert.match(r.erro!, /^Os subdomínios de com\.br são sites de outros donos/);
  }
  assert.ok(!fs.existsSync(m.arquivo), 'nada foi gravado');
  assert.equal((await m.gravar({ nome: 'Meu', endereco: 'https://loja.com.br', subdominios: true })).erro, undefined);
  assert.deepEqual(perguntou, ['com.br', 'com.br', 'loja.com.br']);
  assert.equal((await m.gravar({ ...d, subdominios: false })).erro, undefined);
  assert.equal((await m.gravar({ ...d, nome: 'Chave', tipo: 'api' })).erro, undefined, 'chave não entra em site');
  assert.equal(perguntou.length, 3);
});
