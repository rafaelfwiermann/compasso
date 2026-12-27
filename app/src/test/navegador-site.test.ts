// O que um site hostil tenta contra o app, com página e sessão de mentira: perguntas, teclado e rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Session, WebContents } from 'electron';
import { Nomes } from '../main/navegador-nomes';
import { largarPergunta, ligarPerguntas, type Perguntas } from '../main/navegador-perguntas';
import { portasDoCompasso } from '../main/navegador-regras';
import { proteger } from '../main/navegador-sessao';
import { ligarTeclado } from '../main/navegador-teclado';
import { deixarLevar, partiu, type Volta } from '../main/navegador-volta';

class Pagina extends EventEmitter {
  isDestroyed = () => false;
  /** Devolve se o evento foi evitado; nos de saída, é "deixa sair". */
  manda(evento: string, ...a: unknown[]): boolean {
    let evitou = false;
    this.emit(evento, { preventDefault: () => (evitou = true), isMainFrame: true }, ...a);
    return evitou;
  }
}
const comoWc = (p: Pagina) => p as unknown as WebContents;

function comPerguntas() {
  const wc = new Pagina();
  const doElectron: string[] = [];
  wc.on('-run-dialog', () => doElectron.push('janela do Windows'));
  const aba: Perguntas = {};
  const avisos: string[] = [];
  ligarPerguntas(
    aba,
    comoWc(wc),
    a => avisos.push(a),
    () => {},
  );
  return { wc, aba, avisos, doElectron };
}

test('sair com algo por salvar: a página fica, a pergunta espera, e "Sair" repete o que o dono pediu', () => {
  const { wc, aba, avisos } = comPerguntas();
  const feito: string[] = [];
  const recarregar = () => {
    aba.tentou = recarregar;
    if (wc.manda('will-prevent-unload')) feito.push('recarregou');
  };
  recarregar();
  assert.deepEqual([feito, aba.pergunta?.sim, aba.pergunta?.nao], [[], 'Sair', 'Ficar']);
  aba.pergunta!.responder(false);
  assert.deepEqual([feito, aba.pergunta, aba.podeSair], [[], undefined, undefined]);
  recarregar();
  aba.pergunta!.responder(true);
  assert.deepEqual([feito, aba.pergunta, avisos], [['recarregou'], undefined, []]);
  wc.manda('did-navigate');
  assert.equal(aba.podeSair, false, 'a página seguinte pergunta de novo');
});

test('quem quis sair foi a página: "Sair" libera e diz para clicar de novo; em laço, a pergunta é uma só', () => {
  const { wc, aba, avisos } = comPerguntas();
  aba.tentou = () => assert.fail('um pedido antigo do dono não volta');
  wc.manda('did-start-navigation'); // o pedido antigo passou sem pergunta
  wc.manda('will-prevent-unload');
  const { id } = aba.pergunta!;
  for (let i = 0; i < 50; i++) assert.equal(wc.manda('will-prevent-unload'), false);
  assert.equal(aba.pergunta!.id, id);
  aba.pergunta!.responder(true);
  assert.match(avisos.join(), /clique de novo/);
  assert.equal(wc.manda('will-prevent-unload'), true);
});

test('alert e confirm vão para o painel, sem a janela do Windows, e a resposta velha não vale para a nova', () => {
  const { wc, aba, doElectron } = comPerguntas();
  const respostas: boolean[] = [];
  const dialogo = (dialogType: string, messageText: string) =>
    wc.emit('-run-dialog', { dialogType, messageText, frame: { origin: 'https://x.com' } }, (sim: boolean) =>
      respostas.push(sim),
    );
  dialogo('confirm', `apagar?${'z'.repeat(5000)}`);
  const velha = aba.pergunta!;
  assert.match(velha.texto, /^https:\/\/x\.com diz: apagar\?z+$/);
  assert.ok(velha.texto.length < 1100);
  velha.responder(true);
  dialogo('alert', 'oi');
  assert.equal(aba.pergunta!.nao, undefined);
  velha.responder(false);
  assert.deepEqual([respostas, !!aba.pergunta], [[true], true]);
  wc.emit('-cancel-dialogs'); // a página saiu com o alert aberto
  assert.equal(aba.pergunta, undefined);
  dialogo('prompt', 'nome?');
  assert.deepEqual([respostas, aba.pergunta, doElectron], [[true, false], undefined, []]);
});

test('a página que abre sozinha não fica com o teclado; a que o dono clicou, fica', () => {
  const wc = new Pagina();
  let noSite = false;
  let ativa = true;
  let devolvido = 0;
  let mexeu = 0;
  ligarTeclado(comoWc(wc), {
    noSite: () => noSite,
    mudouNoSite: sim => (noSite = sim),
    ativa: () => ativa,
    devolver: () => devolvido++,
    mexeu: () => mexeu++,
    sair: () => {},
  });
  const abre = () => {
    wc.manda('focus');
    wc.manda('focus'); // o Electron dá, tira e dá de novo
    wc.manda('did-navigate');
  };
  abre();
  assert.deepEqual([devolvido, noSite], [1, false], 'digitava no terminal');
  noSite = true;
  abre();
  assert.deepEqual([devolvido, noSite], [1, true], 'já estava nesta página');
  ativa = false;
  abre();
  assert.deepEqual([devolvido, noSite], [2, true], 'aba de fundo: volta à que está à vista');
  [ativa, noSite] = [true, false];
  wc.manda('focus');
  wc.manda('before-mouse-event', { type: 'mouseMove' });
  assert.equal(mexeu, 0);
  wc.manda('before-mouse-event', { type: 'mouseDown' });
  wc.manda('did-navigate'); // o link clicado
  assert.deepEqual([devolvido, noSite, mexeu], [2, true, 1]);
});

type Tratador = (d: Record<string, unknown>, responder: (r: { cancel?: boolean }) => void) => void;
function comSessao() {
  const t: Record<string, Tratador> = {};
  const nomes: Record<string, string> = {};
  const avisos: string[] = [];
  const estado = { proxy: 'DIRECT', levar: '' as string | null, levados: [] as string[] };
  const sessao = new EventEmitter() as unknown as Record<string, unknown>;
  const guarda = (nome: string) => (f: Tratador) => (t[nome] = f);
  const nada = () => {};
  Object.assign(sessao, {
    webRequest: Object.fromEntries(
      ['onBeforeRequest', 'onBeforeRedirect', 'onBeforeSendHeaders', 'onHeadersReceived'].map(n => [n, guarda(n)]),
    ),
    resolveProxy: async () => estado.proxy,
    setUserAgent: nada,
    setPermissionRequestHandler: nada,
    setPermissionCheckHandler: nada,
    setDevicePermissionHandler: nada,
    setCertificateVerifyProc: nada,
  });
  proteger(sessao as unknown as Session, {
    portas: portasDoCompasso(52000),
    nomes: new Nomes(async h => (nomes[h] ? [nomes[h]] : [])),
    levar: async (_wc, url) => {
      estado.levados.push(url);
      return estado.levar;
    },
    agente: '',
    avisar: (_wc, a) => avisos.push(a),
    certificadoAceito: nada,
    baixou: () => true,
  });
  /** true: passou. */
  const passa = (tratador: string, d: Record<string, unknown>) =>
    new Promise<boolean>(ok => t[tratador]({ method: 'GET', requestHeaders: {}, ...d }, r => ok(!r.cancel)));
  const redireciona = (id: number, url: string) => t.onBeforeRedirect({ id, url }, () => {});
  return { passa, redireciona, nomes, avisos, estado };
}

test('o nome que muda para esta máquina com a página aberta deixa de responder a ela', async () => {
  const { passa, nomes, avisos } = comSessao();
  const url = 'http://hostil.com:4200/';
  assert.ok(await passa('onBeforeRequest', { url, resourceType: 'mainFrame' }));
  assert.ok(await passa('onHeadersReceived', { url, resourceType: 'mainFrame', ip: '203.0.113.9' }));
  nomes['hostil.com'] = '127.0.0.1';
  const daPagina = { url: `${url}api`, initiatorOrigin: 'http://hostil.com:4200' };
  assert.ok(!(await passa('onBeforeRequest', { ...daPagina, resourceType: 'xhr' })), 'a mesma origem, já virada');
  assert.ok(!(await passa('onHeadersReceived', { ...daPagina, resourceType: 'mainFrame', ip: '127.0.0.1' })), 'popup');
  assert.match(avisos.at(-1)!, /mudou da internet/);
});

test('o nome que conferiu de fora e conectou aqui dentro é cortado; pelo proxy, não', async () => {
  const { passa, nomes, estado } = comSessao();
  nomes['corrida.com'] = '203.0.113.9';
  const d = { url: 'http://corrida.com:4200/', resourceType: 'xhr', initiatorOrigin: 'https://hostil.com' };
  assert.ok(await passa('onBeforeRequest', d));
  estado.proxy = 'PROXY 10.0.0.5:3128';
  assert.ok(await passa('onHeadersReceived', { ...d, ip: '10.0.0.5' }), 'empresa com proxy');
  estado.proxy = 'DIRECT';
  assert.ok(!(await passa('onHeadersReceived', { ...d, ip: '192.168.0.1' })));
  // sistema interno, que nunca foi de fora
  const interno = { url: 'http://localhost:4200/', resourceType: 'mainFrame', ip: '127.0.0.1' };
  assert.ok(await passa('onHeadersReceived', interno));
});

test('a pré-carga pedida pelo site não sai; a página aberta pelo dono, sim', async () => {
  const { passa } = comSessao();
  const d = { url: 'http://localhost:4200/apagar', resourceType: 'mainFrame' };
  assert.ok(await passa('onBeforeSendHeaders', d));
  for (const v of ['prefetch', 'prefetch;prerender'])
    assert.ok(!(await passa('onBeforeSendHeaders', { ...d, requestHeaders: { 'Sec-Purpose': v } })), v);
});

test('redirecionamento em cadeia: vale quem mandou por último, e o que passou por dentro continua', async () => {
  const { passa, redireciona, avisos, estado, nomes } = comSessao();
  Object.assign(nomes, { 'a.com': '203.0.113.1', 'b.com': '203.0.113.2', 'intra.empresa.com': '10.0.0.5' });
  const pagina = (id: number, url: string) => passa('onBeforeRequest', { id, url, resourceType: 'mainFrame' });
  // o dono digitou a.com, que mandou para b.com, que mandou para cá: nenhum pedido traz a origem
  estado.levar = null;
  assert.ok(await pagina(1, 'https://a.com/'));
  redireciona(1, 'https://a.com/');
  assert.ok(await pagina(1, 'https://b.com/'));
  redireciona(1, 'https://b.com/');
  assert.ok(!(await pagina(1, 'http://localhost:4200/volta?code=1')));
  assert.deepEqual([estado.levados, avisos], [['http://localhost:4200/volta?code=1'], []], 'quem avisa é a aba');
  // outro pedido, com outro número, não herda nada
  assert.ok(await pagina(2, 'http://localhost:4200/'));
  redireciona(2, 'http://localhost:4200/');
  assert.ok(await pagina(2, 'http://intra.empresa.com/'));
  // a aba deixa: a volta de um login
  estado.levar = '';
  redireciona(3, 'https://a.com/');
  assert.ok(await pagina(3, 'http://localhost:4200/volta'));
  // o que a página carrega nunca pergunta
  redireciona(4, 'https://a.com/');
  const d = { id: 4, url: 'http://localhost:4200/api', initiatorOrigin: 'http://localhost:4200', resourceType: 'xhr' };
  assert.ok(!(await passa('onBeforeRequest', d)));
  assert.match(avisos.at(-1)!, /tentou chamar localhost:4200/);
});

test('na aba do dono, site de fora só leva para dentro com o sim dele; a volta de um login não pergunta', async () => {
  const nomes = { dentro: async (h: string) => h === 'localhost' };
  const aba: Volta & Perguntas = {};
  let parou = 0;
  const o = { parar: () => void parou++, mudou: () => {} };
  const url = 'http://ana:senha@localhost:4200/apagar';
  const um = deixarLevar(aba, url, o);
  const { id, texto } = aba.pergunta!;
  assert.match(texto, /Um site de fora quer abrir http:\/\/localhost:4200\/apagar nesta aba/);
  // o site insiste em laço: a pergunta que o dono está lendo é a mesma, e vale para o pedido novo
  const dois = deixarLevar(aba, url, o);
  assert.deepEqual([await um, aba.pergunta!.id], [null, id]);
  aba.pergunta!.responder(true);
  assert.deepEqual([await dois, aba.pergunta, aba.leva, parou], ['', undefined, undefined, 0]);
  const nao = deixarLevar(aba, url, o);
  aba.pergunta!.responder(false);
  assert.deepEqual([await nao, parou], [null, 1], 'a página de antes fica');
  // outra pergunta toma o lugar, ou a aba sai dali: o pedido não fica preso
  const preso = deixarLevar(aba, url, o);
  const outro = deixarLevar(aba, 'http://localhost:1/', o);
  assert.equal(await preso, null);
  largarPergunta(aba);
  assert.deepEqual([await outro, aba.leva], [null, undefined]);

  await partiu(aba, 'https://site.com/', nomes);
  assert.equal(aba.daqui, undefined);
  await partiu(aba, 'http://localhost:4200/', nomes);
  await partiu(aba, 'https://login.com/', nomes);
  assert.deepEqual([await deixarLevar(aba, 'http://127.0.0.1:3000/volta', o), aba.pergunta], ['', undefined]);
  void deixarLevar(aba, 'http://192.168.0.1/', o);
  assert.ok(aba.pergunta, 'partiu daqui, e não do roteador');
});
