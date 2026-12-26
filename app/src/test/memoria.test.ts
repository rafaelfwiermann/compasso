import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import { memoria, pastaValida } from '../main/memoria';
import { ErroHttp } from '../main/pedido';

const fonte = readFileSync(join(__dirname, '../renderer/config-memoria.js'), 'utf8');
const tela = runInThisContext(`(function () {${fonte}\nreturn ConfigMemoria; })`)() as typeof ConfigMemoria;
const ligada = { bypass_orquestrador: true, memoria_ligada: true };
const desligada = { ...ligada, memoria_ligada: false };
const de = (modo: string, motivo = '') => ({ modo, motivo });

test('cada estado da memória diz o que é e o que dá para fazer', () => {
  const nossa = tela.estado(ligada, de('nossa'));
  assert.deepEqual(
    [nossa.selo, nossa.tom, nossa.tentar, nossa.pasta, nossa.chave],
    ['funcionando', 'ok', false, true, true],
  );
  const parada = tela.estado(ligada, de('parada', 'a memória fechou sozinha (código 1)'));
  assert.deepEqual([parada.selo, parada.tom, parada.tentar, parada.pasta], ['parada', 'erro', true, true]);
  assert.equal(parada.frase, 'A memória fechou sozinha (código 1). Enquanto isso, os agentes abrem sem ela.');
  const abrindo = tela.estado(ligada, de('parada', 'a memória está abrindo'));
  assert.deepEqual([abrindo.selo, abrindo.tentar], ['abrindo', false]);
  for (const c of [ligada, desligada]) {
    const dono = tela.estado(c, de('do_dono', 'plugin ai-memory ligado em .claude.json'));
    assert.deepEqual([dono.chave, dono.tentar, dono.pasta], [false, false, false]);
    assert.match(dono.frase, /^Você já usa o ai-memory neste computador\. O compasso usa o seu e não muda nada nele\./);
    assert.match(dono.frase, /Achei: plugin ai-memory/);
  }
});

test('a memória que só ainda não foi aberta não aparece como falha', () => {
  const e = tela.estado(ligada, de('parada', 'a memória ainda não foi aberta: ela abre junto com o próximo agente'));
  assert.deepEqual([e.selo, e.tom, e.tentar], ['ligada', '', false]);
});

test('desligada vale pela configuração, e diz que o guardado fica', () => {
  // logo depois de desligar, o servidor ainda pode responder "nossa"
  for (const m of [undefined, de('desligada'), de('nossa')]) {
    const e = tela.estado(desligada, m);
    assert.deepEqual([e.selo, e.ligada, e.chave, e.pasta], ['desligada', false, true, false]);
    assert.match(e.frase, /continua no lugar\. Feche e reabra/);
  }
  // recém-ligada, antes de o servidor abrir
  for (const m of [undefined, de('desligada')]) assert.equal(tela.estado(ligada, m).selo, 'conferindo');
});

test('estado desconhecido ou sem resposta aparece, sem botão', () => {
  const novo = tela.estado(ligada, de('migrando'));
  assert.match(novo.frase, /não conhece o estado "migrando"/);
  assert.deepEqual([novo.selo, novo.tentar, novo.pasta], ['sem resposta', false, false]);
  assert.equal(tela.estado(ligada, de('', 'O servidor não respondeu.')).frase, 'O servidor não respondeu.');
});

test('servidor antigo ou sem servidor: indisponível', () => {
  for (const [c, m] of [
    [null, undefined],
    [{ bypass_orquestrador: true }, de('nossa')],
    [ligada, null],
  ] as const) {
    const e = tela.estado(c, m);
    assert.deepEqual([e.disponivel, e.chave, e.tentar, e.pasta], [false, false, false, false]);
  }
});

test('a tela só pede ler, tentar ou abrir a pasta, sem mandar caminho', () => {
  for (const p of ['ler', 'tentar', 'pasta']) assert.deepEqual(validar('memoria', [p]), [p]);
  for (const ruim of [[], ['apagar'], ['pasta', 'C:\\Windows'], [{ pasta: 'C:\\' }]])
    assert.throws(() => validar('memoria', ruim));
  assert.deepEqual(validar('config-mudar', [{ memoria_ligada: false }]), [{ memoria_ligada: false }]);
  assert.throws(() => validar('config-mudar', [{ memoria_ligada: 'sim' }]));
});

const pasta = mkdtempSync(join(tmpdir(), 'compasso memória '));
const arquivo = join(pasta, 'programa.exe');
writeFileSync(arquivo, 'x');
process.on('exit', () => rmSync(pasta, { recursive: true, force: true }));
const INVALIDAS = ['', 'memoria', '..\\memoria', '\\\\outro\\pasta', '//outro/pasta', arquivo, join(pasta, 'nao'), 7];

test('só pasta que existe em disco local pode ser aberta', () => {
  assert.ok(pastaValida(pasta));
  for (const p of INVALIDAS) assert.equal(pastaValida(p), false, String(p));
});

/** O lado principal com um servidor de mentira; responder é o que ele diz a cada pedido. */
function bancada(responder: (rota: string) => unknown, ws = 'a b') {
  const rotas: string[] = [];
  const estados: unknown[] = [];
  const abertas: string[] = [];
  const erros: string[] = [];
  const pedir = memoria(
    {
      ws: () => ws,
      pedir: async <T>(rota: string, corpo?: object) => {
        rotas.push(`${corpo ? 'POST' : 'GET'} ${rota}`);
        return (await responder(rota)) as T;
      },
    },
    {
      estado: e => estados.push(e),
      abrir: async p => (abertas.push(p), ''),
      erro: m => erros.push(m),
    },
  );
  return { pedir, rotas, estados, abertas, erros };
}

test('ler e tentar perguntam ao servidor e a tela não recebe o caminho', async () => {
  const b = bancada(() => ({ modo: 'nossa', motivo: '', pasta }));
  await b.pedir('ler');
  await b.pedir('tentar');
  assert.deepEqual(b.rotas, ['GET /api/memoria?ws=a%20b', 'POST /api/memoria/tentar?ws=a%20b']);
  assert.deepEqual(b.estados, [de('nossa'), de('nossa')]);
  const sem = bancada(() => ({ modo: 'nossa', motivo: '', pasta }), '');
  await sem.pedir('ler');
  assert.deepEqual(sem.rotas, ['GET /api/memoria']);
});

test('a falha da cópia de segurança chega à tela, e a memória segue funcionando', async () => {
  const aviso = 'não consegui fazer a cópia de segurança da memória: disco cheio';
  const b = bancada(() => ({ modo: 'nossa', motivo: '', aviso, pasta }));
  await b.pedir('ler');
  const m = { ...de('nossa'), aviso };
  assert.deepEqual(b.estados, [m]);
  assert.equal(
    tela.falhaDaCopia(ligada, m),
    'Não consegui fazer a cópia de segurança da memória: disco cheio. O compasso tenta de novo quando o próximo agente abrir.',
  );
  assert.equal(tela.estado(ligada, m).selo, 'funcionando');
  // sem falha, lado principal antigo (sem o campo), desligada, com o ai-memory da pessoa e sem resposta: nada
  for (const [c, r] of [
    [ligada, de('nossa')],
    [desligada, m],
    [ligada, { ...m, modo: 'do_dono' }],
    [ligada, null],
    [ligada, undefined],
    [null, m],
  ] as const)
    assert.equal(tela.falhaDaCopia(c, r), '');
});

test('servidor antigo vira null; fora do ar e recusa viram motivo', async () => {
  for (const [erro, esperado] of [
    [new ErroHttp(404, '404 page not found'), null],
    [new ErroHttp(503, 'saindo'), de('', 'O servidor do compasso não respondeu. Tente de novo.')],
    [new ErroHttp(400, 'projeto desconhecido'), de('', 'projeto desconhecido')],
  ] as const) {
    const b = bancada(() => Promise.reject(erro));
    await b.pedir('ler');
    assert.deepEqual(b.estados, [esperado], erro.message);
  }
});

test('abre só a pasta informada, e só na nossa e na parada', async () => {
  for (const modo of ['nossa', 'parada']) {
    const b = bancada(() => ({ modo, motivo: '', pasta }));
    await b.pedir('pasta');
    assert.deepEqual([b.abertas, b.erros], [[pasta], []], modo);
  }
  for (const r of [
    { modo: 'do_dono', motivo: '', pasta },
    { modo: 'desligada', motivo: '', pasta },
    ...INVALIDAS.map(p => ({ modo: 'nossa', motivo: '', pasta: p })),
  ]) {
    const b = bancada(() => r);
    await b.pedir('pasta');
    assert.deepEqual([b.abertas.length, b.erros.length], [0, 1], JSON.stringify(r));
  }
});

test('o tentar passa na frente da leitura em curso, e enquanto ele corre nada mais é pedido', async () => {
  const soltar: ((modo: string) => void)[] = [];
  const b = bancada(() => new Promise(ok => soltar.push(modo => ok({ modo, motivo: '' }))));
  const velha = b.pedir('ler');
  void b.pedir('ler'); // já há uma no ar
  const tentativa = b.pedir('tentar');
  void b.pedir('ler');
  void b.pedir('tentar');
  assert.equal(b.rotas.length, 2);
  soltar[1]('nossa');
  soltar[0]('parada'); // chega depois e não vale
  await Promise.all([velha, tentativa]);
  assert.deepEqual(b.estados, [de('nossa')]);
  const depois = b.pedir('ler');
  soltar[2]('parada');
  await depois;
  assert.deepEqual(b.estados.at(-1), de('parada'));
});
