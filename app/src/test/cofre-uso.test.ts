// O cofre nas mãos de um agente (main/cofre-uso.ts, navegador-login.ts, navegador-formas.ts) sem Electron: em que endereço a
// credencial serve, a pergunta ao dono, o que se recusa e o que a página devolve. O Chromium de verdade não roda aqui. Só
// segredos e sites inventados.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { DadosCredencial, PerguntaCofre, RespostaCofre } from '../comum/cofre';
import { validar } from '../comum/ipc';
import { Cofre } from '../main/cofre';
import { mesmoSite, type QuemUsa, UsoDoCofre } from '../main/cofre-uso';
import { codigoDaHora, lerDoisFatores } from '../main/dois-fatores';
import type { Cdp } from '../main/navegador-ler';
import { espiarSenhas } from '../main/navegador-assumido';
import { type MesaDoLogin, porTrava, preencher, travar } from '../main/navegador-login';
import { Recusa } from '../main/navegador-pedidos';
import { type Instantaneo, Segredos } from '../main/navegador-segredos';
import { apagarPasta } from './apagar-pasta';

const SENHA = 'S3nh@ inventada&ZQ8';
const TOTP = 'JBSWY3DPEHPK3PXP';
const LOJA = 'https://loja.exemplo';

/** arquivo: o de outro cofre, para abrir de novo. */
function montar(t: TestContext) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cofre João uso '));
  t.after(() => apagarPasta(pasta));
  const arquivo = path.join(pasta, 'cofre.json');
  const cifra = {
    disponivel: async () => true,
    cifrar: async (x: string) => Buffer.from(x).reverse(),
    abrir: async (b: Buffer) => Buffer.from(b).reverse().toString(),
  };
  const telas: PerguntaCofre[][] = [];
  const mudou: RespostaCofre[] = [];
  const abrir = () => {
    const cofre = new Cofre(arquivo, cifra);
    const uso = new UsoDoCofre(cofre, { perguntas: p => telas.push(p), mudou: r => mudou.push(r) });
    cofre.aoMudar = itens => uso.conferir(itens);
    return { cofre, uso };
  };
  const { cofre, uso } = abrir();
  let n = 0;
  const pedir = async (p: object) => {
    let r: RespostaCofre = { n: 0 };
    await cofre.pedir(validar('cofre', [{ n: ++n, ...p }])[0], x => (r = x));
    assert.equal(r.erro, undefined);
    return r.itens!;
  };
  const gravar = async (d: Partial<DadosCredencial> = {}, id = '') => {
    const dados = {
      ...{ nome: 'Loja', tipo: 'site', endereco: `${LOJA}/entrar`, usuario: 'ana', observacao: '', projetos: null },
      ...{ segredo: SENHA, doisFatores: TOTP, tirarDoisFatores: false, ...d },
    };
    const itens = await pedir({ tipo: 'gravar', id, dados });
    return itens.find(i => i.nome === dados.nome)!.id;
  };
  const apagar = (id: string) => pedir({ tipo: 'apagar', id });
  return { arquivo, cifra, telas, mudou, abrir, cofre, uso, gravar, apagar };
}
const quem = (q: Partial<QuemUsa> = {}): QuemUsa => ({
  ...{ agente: 9, codigo: 'A3', missao: 2, ws: 'ws-a', projeto: 'Vendas', nomeDaMissao: 'M2 Loja nova' },
  ...q,
});
const recusa = async (f: Promise<unknown>, motivo: RegExp) =>
  assert.rejects(f, e => {
    assert.ok(e instanceof Recusa && motivo.test(e.message), String(e));
    assert.ok(!e.message.includes(SENHA) && !e.message.includes('ana'));
    return true;
  });
const NAO_SERVE = /nenhuma credencial com esse nome serve/;

test('só serve no mesmo protocolo, nome e porta; subdomínio, se o dono escolheu', () => {
  const da = (endereco: string, subdominios = false) => ({ endereco, subdominios });
  const loja = da(`${LOJA}/entrar?x=1`);
  assert.ok(mesmoSite(loja, LOJA) && mesmoSite(da('https://loja.exemplo:443/'), LOJA));
  assert.ok(mesmoSite(da('http://localhost:4200/'), 'http://localhost:4200'));
  const sub = da(LOJA, true);
  assert.ok(mesmoSite(sub, 'https://conta.loja.exemplo') && mesmoSite(sub, 'https://a.b.loja.exemplo'));
  for (const origem of [
    'https://conta.loja.exemplo',
    'https://loja.exemplo.hostil.com',
    'https://1oja.exemplo',
    'https://xn--lja-1cd.exemplo',
    'https://loja.exemplo.',
    'https://loja.exemplo:8443',
    'http://loja.exemplo',
    'https://exemplo',
    'null',
    '',
    'file://',
    'about:blank',
  ])
    assert.equal(mesmoSite(loja, origem), false, origem);
  for (const origem of [
    'http://conta.loja.exemplo',
    'https://conta.loja.exemplo:8443',
    'https://falsaloja.exemplo',
    'https://conta.loja.exemplo.hostil.com',
  ])
    assert.equal(mesmoSite(sub, origem), false, origem);
});

test('pergunta uma vez, por credencial e missão; "Deixar nesta missão" vale só nela, e segue valendo ao reabrir', async t => {
  const m = montar(t);
  await m.gravar();
  assert.match(
    await m.uso.servem(quem(), [LOJA]),
    /- "Loja" \(com código\): o dono vai ser perguntado no primeiro uso/,
  );
  assert.equal(m.telas.length, 0, 'olhar não pergunta');
  for (const campo of ['senha', 'usuario', 'senha', 'codigo'] as const)
    await recusa(m.uso.valor(quem(), 'loja', campo, LOJA), /pergunta está na tela dele/);
  await recusa(m.uso.valor(quem({ agente: 10, codigo: 'A4' }), 'Loja', 'senha', LOJA), /tela dele/);
  assert.deepEqual(m.telas, [
    [{ id: 1, credencial: 'Loja', site: LOJA, agente: 'A3', missao: 'M2 Loja nova', projeto: 'Vendas' }],
  ]);
  assert.match(await m.uso.servem(quem(), [LOJA]), /esperando o dono/);

  assert.equal(await m.uso.responder(1, 'missao'), '');
  assert.deepEqual(m.telas.at(-1), []);
  assert.equal((await m.uso.valor(quem(), 'Loja', 'senha', LOJA)).texto, SENHA);
  assert.equal((await m.uso.valor(quem({ codigo: 'A9' }), 'Loja', 'usuario', LOJA)).texto, 'ana');
  const codigo = await m.uso.valor(quem(), 'Loja', 'codigo', LOJA, 59000);
  assert.equal(codigo.texto, codigoDaHora(lerDoisFatores(TOTP), 59000));

  // outra missão, e a mesma missão em outro projeto, perguntam de novo
  await recusa(m.uso.valor(quem({ missao: 3 }), 'Loja', 'senha', LOJA), /tela dele/);
  await recusa(m.uso.valor(quem({ ws: 'ws-b' }), 'Loja', 'senha', LOJA), /tela dele/);
  assert.equal(m.uso.abertas().length, 2);

  // o app fechou com as perguntas abertas: elas somem, a resposta dada fica, e o agente que tenta pergunta de novo
  const { uso } = m.abrir();
  assert.deepEqual(uso.abertas(), []);
  assert.equal((await uso.valor(quem(), 'Loja', 'senha', LOJA)).texto, SENHA);
  await recusa(uso.valor(quem({ missao: 3 }), 'Loja', 'senha', LOJA), /tela dele/);
  assert.equal(uso.abertas().length, 1);
});

test('"Não" vale na missão inteira e não pergunta de novo; "Sempre" libera em todas e tira as outras perguntas', async t => {
  const m = montar(t);
  await m.gravar();
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /tela dele/);
  await m.uso.responder(m.uso.abertas()[0].id, 'nao');
  for (const codigo of ['A3', 'A4'])
    await recusa(m.uso.valor(quem({ codigo }), 'Loja', 'senha', LOJA), /não deixou usar .* nesta missão/);
  assert.deepEqual(m.uso.abertas(), []);
  assert.match(await m.uso.servem(quem(), [LOJA]), /não deixou nesta missão/);

  await recusa(m.uso.valor(quem({ missao: 3 }), 'Loja', 'senha', LOJA), /tela dele/);
  await recusa(m.uso.valor(quem({ missao: 4 }), 'Loja', 'senha', LOJA), /tela dele/);
  await m.uso.responder(m.uso.abertas()[0].id, 'sempre');
  assert.deepEqual(m.uso.abertas(), [], 'a da outra missão já não tem o que perguntar');
  for (const missao of [2, 3, 4, 5])
    assert.equal((await m.uso.valor(quem({ missao }), 'Loja', 'senha', LOJA)).texto, SENHA);
  assert.match(await m.uso.servem(quem(), [LOJA]), /: liberada$/);
  assert.equal(m.mudou.at(-1)!.itens![0].agentes, 'liberada', 'a página do Cofre acompanha');
  assert.equal(await m.uso.responder(99, 'sempre'), '', 'a que outra página já respondeu');
});

test('o que o agente não deveria saber não se confirma: a mesma recusa, e a lista vazia', async t => {
  const m = montar(t);
  await m.gravar();
  await m.gravar({ nome: 'Chave', tipo: 'api' });
  await m.gravar({ nome: 'Sem endereço', tipo: 'outro', endereco: '' });
  await m.gravar({ nome: 'De outro projeto', projetos: ['ws-b'] });
  await m.gravar({ nome: 'Fechada', agentes: 'nao' });
  const textos = new Set<string>();
  for (const [nome, origem] of [
    ['Loja', 'https://hostil.exemplo'],
    ['Não existe', LOJA],
    ['Chave', LOJA],
    ['Sem endereço', LOJA],
    ['De outro projeto', LOJA],
    ['Fechada', LOJA],
  ])
    for (const campo of ['usuario', 'senha', 'codigo'] as const)
      await assert.rejects(m.uso.valor(quem(), nome, campo, origem), (e: Error) => !!textos.add(e.message));
  assert.equal(textos.size, 1);
  assert.match([...textos][0], NAO_SERVE);
  assert.equal(m.telas.length, 0, 'e o dono não é incomodado');
  assert.doesNotMatch(await m.uso.servem(quem(), [LOJA]), /Chave|endereço"|outro projeto|Fechada|ana/);
  assert.match(await m.uso.servem(quem(), ['https://hostil.exemplo', 'null']), /^Nenhuma credencial/);
  assert.match(await m.uso.servem(quem(), ['https://hostil.exemplo', LOJA]), /"Loja".*, no quadro de https:\/\/loja/);
});

test('credencial apagada, trocada ou fechada com a pergunta aberta: a pergunta sai, e a resposta atrasada não vale', async t => {
  for (const muda of [
    (m: ReturnType<typeof montar>, id: string) => m.apagar(id),
    (m: ReturnType<typeof montar>, id: string) => m.gravar({ endereco: 'https://outra.exemplo', segredo: '' }, id),
    (m: ReturnType<typeof montar>, id: string) => m.gravar({ agentes: 'nao', segredo: '' }, id),
    (m: ReturnType<typeof montar>, id: string) => m.gravar({ projetos: null, tipo: 'api', segredo: '' }, id),
  ]) {
    const m = montar(t);
    const id = await m.gravar();
    await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /tela dele/);
    const [p] = m.uso.abertas();
    await muda(m, id);
    assert.deepEqual([m.uso.abertas(), m.telas.at(-1)], [[], []]);
    assert.equal(await m.uso.responder(p.id, 'sempre'), '');
    await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), NAO_SERVE);
  }
  // regravar esquece as respostas; e uma versão antiga, que só troca o endereço, também não leva a resposta junto
  const m = montar(t);
  const id = await m.gravar();
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /tela dele/);
  await m.uso.responder(1, 'missao');
  await m.cofre.anotar(id, () => ({ endereco: 'https://outra.exemplo/' }));
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', 'https://outra.exemplo'), /tela dele/);
  await m.cofre.anotar(id, () => ({ endereco: `${LOJA}/entrar` }));
  assert.equal((await m.uso.valor(quem(), 'Loja', 'senha', LOJA)).texto, SENHA);
  await m.gravar({ segredo: 'nova-senha-1' }, id);
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /tela dele/);
});

test('cofre de antes abre com o padrão; a escolha desconhecida fecha; e o que a versão antiga regrava não se perde', async t => {
  const m = montar(t);
  const antigo = {
    ...{ id: 'a1', nome: 'Loja', tipo: 'site', endereco: `${LOJA}/`, usuario: 'ana', observacao: '', projetos: null },
    segredo: SENHA,
  };
  const por = async (item: object) =>
    fs.writeFileSync(
      m.arquivo,
      JSON.stringify({
        ...{ compasso: 'cofre', versao: 1 },
        cifrado: (await m.cifra.cifrar(JSON.stringify({ itens: [item] }))).toString('base64'),
      }),
    );
  await por(antigo);
  let lido: RespostaCofre = { n: 0 };
  await m.cofre.pedir({ tipo: 'ler' }, r => (lido = r));
  assert.deepEqual([lido.itens![0].agentes, lido.itens![0].subdominios], ['perguntar', false]);
  await recusa(m.uso.valor(quem(), 'Loja', 'codigo', LOJA), /não tem código/);
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /tela dele/);
  await por({ ...antigo, agentes: 'de-uma-versao-nova' });
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), NAO_SERVE);
  // a tela antiga não manda a escolha: fica a gravada
  await por({ ...antigo, agentes: 'liberada', subdominios: true });
  await m.gravar({ segredo: '' }, 'a1');
  const c = (await m.cofre.achar('Loja', 'x'))!;
  assert.deepEqual([c.agentes, c.subdominios, c.segredo], ['liberada', true, SENHA]);
});

test('o último uso fica para o dono, sem o valor; e o que não se grava não derruba o login', async t => {
  const m = montar(t);
  const log: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => void log.push(a.join(' ')));
  const id = await m.gravar();
  await m.uso.usou(quem(), id, LOJA);
  const { ultimoUso } = m.mudou.at(-1)!.itens![0];
  assert.deepEqual(
    { ...ultimoUso, quando: '' },
    { quando: '', agente: 'A3', missao: 2, projeto: 'Vendas', site: LOJA },
  );
  assert.ok(Date.parse(ultimoUso!.quando) && !JSON.stringify(m.mudou).includes(SENHA));
  await m.gravar({ segredo: '' }, id);
  assert.ok((await m.cofre.achar('Loja', 'x'))!.ultimoUso, 'editar não apaga o registro');
  fs.writeFileSync(m.arquivo, 'estragado');
  await m.uso.usou(quem(), id, LOJA);
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /o cofre não abriu/);
  await recusa(m.uso.servem(quem(), [LOJA]), /o cofre não abriu/);
  assert.equal(log.length, 1);
  assert.doesNotMatch(log[0], /Loja|cofre\.json/);
});

test('a senha curta demais para esconder é recusada, e a resposta do dono só chega bem formada', async t => {
  const m = montar(t);
  await m.gravar({ segredo: 'abc', agentes: 'liberada', usuario: '' });
  await recusa(m.uso.valor(quem(), 'Loja', 'senha', LOJA), /curta demais/);
  await recusa(m.uso.valor(quem(), 'Loja', 'usuario', LOJA), /não tem usuário/);
  const ok = { acao: 'responder', id: 1, resposta: 'missao' };
  assert.deepEqual(validar('cofre-perguntas', [ok]), [ok]);
  for (const ruim of [{ ...ok, resposta: 'sim' }, { ...ok, id: '1' }, { acao: 'x' }, null, 'ler'])
    assert.throws(() => validar('cofre-perguntas', [ruim]), /pedido do cofre invalido/);
});

// ---------- o que a página devolve ----------

const b64 = (s: string, como: BufferEncoding = 'utf8') => Buffer.from(s, como).toString('base64');
/** O segredo como uma página pode devolvê-lo. */
const disfarces = (v: string): string[] => [
  v,
  v.toUpperCase(),
  [...v].join(' '),
  [...v].join('\n'),
  [...v].join('\u200b'),
  [...v].join('-'),
  [...v].reverse().join(''),
  encodeURIComponent(v),
  encodeURIComponent(v).toLowerCase(),
  encodeURIComponent(encodeURIComponent(v)),
  JSON.stringify({ v }),
  v.replace(/&/g, '&amp;'),
  [...v].map(c => `&#${c.charCodeAt(0)};`).join(''),
  [...v].map(c => `&#x${c.charCodeAt(0).toString(16)};`).join(''),
  [...v].map(c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
  b64(v),
  b64(`ana:${v}`),
  b64(`{"s":"${v}"}`),
  b64(v, 'utf16le'),
  Buffer.from(v).toString('base64url'),
  Buffer.from(v).toString('hex'),
  Buffer.from(v).toString('hex').replace(/../g, '%$&'),
  v.normalize('NFD'),
];

test('o valor do cofre não sai da página de jeito nenhum que ela o escreva; o resto do texto fica', () => {
  for (const v of [SENHA, 'maçã-Verde_2026', '493817']) {
    const s = new Segredos();
    s.doCofre(1, v);
    for (const d of disfarces(v)) {
      const limpo = s.limpar(`Olá, <${d}> tudo bem`);
      assert.match(limpo, /^Olá, .*•••.* tudo bem$/s, d);
      const resto = limpo.replace(/Olá, | tudo bem|•••/g, '');
      assert.ok(resto.length < 24, `${d} deixou ${resto}`);
    }
    assert.equal(s.limpar('Pedido 1234 de Maria, R$ 10,00'), 'Pedido 1234 de Maria, R$ 10,00');
  }
  const s = new Segredos();
  s.doCofre(1, '493817');
  assert.equal(s.limpar('código 493 817!'), 'código •••!');
  // o popup de login e a página que o abriu escondem o mesmo
  const popup = new Segredos(s);
  popup.doCofre(2, SENHA);
  assert.deepEqual([popup.limpar('4-9-3-8-1-7'), s.limpar(SENHA), s.usouCofre], ['•••', '•••', true]);
  s.paginaNova();
  assert.deepEqual([s.preenchido(1), s.limpar(SENHA)], [false, '•••']);
});

test('repartido em campos ou em pedaços de texto: a leitura marca os campos, e a foto cobre cada pedaço', () => {
  const s = new Segredos();
  s.doCofre(1, '493817');
  const strings = ['', ...'493817', 'INPUT', '#text', 'Oi'];
  const nos = [10, 11, 12, 13, 14, 15, 16];
  const nodes = {
    parentIndex: nos.map(() => -1),
    backendNodeId: nos,
    nodeName: nos.map(() => 7),
    nodeValue: nos.map(() => 0),
    attributes: nos.map(() => []),
    inputValue: { index: [0, 1, 2, 3, 4, 5, 6], value: [1, 2, 3, 4, 5, 6, 9] },
  };
  const campos = { strings, documents: [{ frameId: 0, nodes }] } as Instantaneo;
  s.observar(campos);
  assert.deepEqual(
    nos.filter(n => s.eCampo(n)),
    [10, 11, 12, 13, 14, 15],
  );
  const desenhado = { nodeIndex: [6, 0, 1, 2, 3, 4, 5], bounds: [], text: [9, 1, 2, 3, 4, 5, 6] };
  const texto = { ...nodes, backendNodeId: nos.map(n => n + 100), inputValue: undefined };
  const pedacos = { strings, documents: [{ frameId: 0, nodes: texto, layout: desenhado }] } as Instantaneo;
  assert.deepEqual(s.aCobrir(pedacos).sort(), [110, 111, 112, 113, 114, 115]);
});

// ---------- o passo ----------

interface Cena {
  olhada?: { origem: string; serve: boolean; caixas: number };
  /** O que cada escrita devolve; erro: o documento já não existe. */
  escreve?: (string | Error)[];
  recusa?: string;
}
function login(c: Cena = {}) {
  const feito: string[] = [];
  const args: unknown[][] = [];
  const escritas = [...(c.escreve ?? [])];
  const cdp = (async (metodo: string, p: Record<string, unknown> = {}) => {
    if (metodo === 'Page.getFrameTree')
      return { frameTree: { frame: { id: 'F1' }, childFrames: [{ frame: { id: 'F2' } }] } };
    if (metodo === 'Page.createIsolatedWorld') return { executionContextId: p.frameId === 'F1' ? 1 : 2 };
    if (metodo === 'DOM.resolveNode') return { object: { objectId: `o${String(p.executionContextId)}` } };
    assert.equal(metodo, 'Runtime.callFunctionOn', 'nenhuma tecla é mandada à página que estiver na frente');
    const f = String(p.functionDeclaration);
    if (f.includes('ownerDocument === document; }')) return { result: { value: p.objectId === 'o2' } };
    assert.equal(p.objectId, 'o2', 'no documento do campo');
    if (f.includes('serve: serve(this)'))
      return { result: { value: c.olhada ?? { origem: LOJA, serve: true, caixas: 1 } } };
    if (!f.includes('insertText')) {
      feito.push('apagou');
      return { result: {} };
    }
    const a = (p.arguments as { value: unknown }[]).map(x => x.value);
    feito.push('escreveu');
    args.push(a);
    const r = escritas.shift() ?? 'ok';
    if (r instanceof Error) throw r;
    return { result: { value: r } };
  }) as Cdp;
  const m: MesaDoLogin = {
    cdp,
    pergunta: () => undefined,
    ouPergunta: async f => void (await f),
    segredos: { doCofre: (no, v) => void feito.push(`esconde ${no} ${v}`) },
    cofre: {
      servem: async () => '',
      valor: async (nome, campo, origem) => {
        feito.push(`${nome} ${campo} ${origem}`);
        if (c.recusa) throw new Recusa(c.recusa);
        return { id: 'a1', texto: { usuario: 'ana', senha: SENHA, codigo: '493817' }[campo] };
      },
      usou: async (id, site) => void feito.push(`usou ${id} ${site}`),
    },
  };
  return { m, feito, args };
}

test('o passo cofre: esconde antes de escrever, manda o endereço junto e só então registra', async () => {
  const s = login();
  assert.equal(await preencher(s.m, 7, 'Loja', 'senha', 'e7'), 'preenchi a senha em e7');
  assert.deepEqual(s.feito, [`Loja senha ${LOJA}`, `esconde 7 ${SENHA}`, 'escreveu', `usou a1 ${LOJA}`]);
  assert.deepEqual(s.args, [[LOJA, 'senha', SENHA, 0]]);
  const u = login({ escreve: ['mudou'] });
  assert.match(await preencher(u.m, 7, 'Loja', 'usuario', 'e7'), /^preenchi o usuário em e7, mas a página mudou/);
  // o código repartido: um algarismo por campo, cada um com a sua conferência
  const r = login({ olhada: { origem: LOJA, serve: true, caixas: 6 } });
  await preencher(r.m, 7, 'Loja', 'codigo', 'e7');
  assert.deepEqual(
    r.args.map(a => a.slice(2)),
    [...'493817'].map((d, i) => [d, i]),
  );
  assert.deepEqual(
    r.feito.filter(f => f.startsWith('esconde')),
    ['esconde 7 493817', 'esconde 7 4938', 'esconde 7 49381'],
    'e o começo dele, que a página pode repetir a cada algarismo',
  );
});

test('o que não pode ser digitado não é: nada é escrito, ou o que ficou é apagado, e a recusa não traz o valor', async () => {
  const caso = async (c: Cena, campo: string, motivo: RegExp, fez: string[]) => {
    const s = login(c);
    await recusa(preencher(s.m, 7, 'Loja', campo, 'e7'), motivo);
    assert.deepEqual(
      s.feito.filter(f => /^(escreveu|apagou|usou|Loja)/.test(f)).map(f => f.split(' ')[0]),
      fez,
    );
  };
  const olhada = { origem: LOJA, serve: false, caixas: 0 };
  await caso({ olhada }, 'senha', /só entra num campo de senha/, []);
  await caso({ olhada }, 'codigo', /só entra num campo de texto ou de número/, []);
  await caso({}, 'segredo', /campo é usuario, senha ou codigo/, []);
  await caso({ recusa: 'nenhuma credencial' }, 'senha', /nenhuma credencial/, ['Loja']);
  await caso({ olhada: { origem: LOJA, serve: true, caixas: 4 } }, 'codigo', /não cabe nas caixas/, ['Loja']);
  for (const r of ['trocou', new Error(`Cannot find context: ${SENHA}`)])
    await caso({ escreve: [r] }, 'senha', /a página trocou na hora/, ['Loja', 'escreveu']);
  await caso({ escreve: ['mudou'] }, 'senha', /foi apagado/, ['Loja', 'escreveu']);
  const seis = { origem: LOJA, serve: true, caixas: 6 };
  await caso({ olhada: seis, escreve: ['ok', 'ok', 'campo'] }, 'codigo', /só entra num campo/, [
    ...['Loja', 'escreveu', 'escreveu', 'escreveu', 'apagou'],
  ]);
});

// ---------- a trava ----------

/** O que se põe em toda página, rodado numa de mentira. */
async function naPagina() {
  type Ouve = (e: object) => void;
  let ouvem: [string, Ouve][] = [];
  const mudou: (() => void)[] = [];
  const pagina = createContext({
    addEventListener: (tipo: string, f: Ouve) => void ouvem.push([tipo, f]),
    MutationObserver: function (f: () => void) {
      return { observe: () => void mudou.push(f) };
    },
    document: { querySelectorAll: () => [] },
  });
  const manda = (async (_m: string, p?: { source?: string }) => p?.source && runInContext(p.source, pagina)) as never;
  await espiarSenhas(manda);
  await porTrava(manda, '', true);
  const barra = (tipo: string, e: object = {}) => {
    let barrou = false;
    const nada = () => {};
    const evento = { type: tipo, preventDefault: () => (barrou = true), stopImmediatePropagation: nada };
    for (const [t, f] of ouvem) if (t === tipo) f({ ...evento, composedPath: () => [{}], ...e });
    return barrou;
  };
  /** document.open() apaga quem ouve a página, e troca o que há nela. */
  const reescrever = () => {
    ouvem = [];
    for (const f of mudou) f();
  };
  const tipos = () => [...new Set(ouvem.map(([t]) => t))].sort();
  return { barra, reescrever, tipos, travar: (sim: boolean) => travar(manda, [''], sim), pagina };
}

test('com o agente, nem copiar, nem recortar, nem colar chegam ao site, com ou sem cofre; com o dono, sim', async () => {
  const p = await naPagina();
  for (const tipo of ['copy', 'cut', 'paste']) assert.ok(p.barra(tipo), tipo);
  await p.travar(false);
  for (const tipo of ['copy', 'cut', 'paste']) assert.ok(!p.barra(tipo), `${tipo}, com a aba assumida`);
  await p.travar(true);
  assert.ok(p.barra('copy'));
  // o campo que o cofre preencheu só aceita as teclas que não mexem nele
  const campo = {};
  runInContext('compassoMeus', p.pagina).add(campo);
  const tecla = (key: string, em: object) => p.barra('keydown', { key, isTrusted: true, composedPath: () => [em] });
  assert.deepEqual([tecla('Backspace', campo), tecla('Enter', campo), tecla('Backspace', {})], [true, false, false]);
});

test('a página que se reescreve (document.open) não solta a trava nem o aviso de senha', async () => {
  const p = await naPagina();
  const antes = p.tipos();
  p.reescrever();
  assert.deepEqual(p.tipos(), antes);
  assert.ok(p.barra('copy') && antes.includes('input'));
});
