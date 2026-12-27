// Aonde os agentes vão, o que se sabe de cada nome, o guarda das conexões (com sockets de verdade, em portas temporárias), os
// quadros de outro site e a página enorme. O Chromium não roda aqui.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, connect, type Socket } from 'node:net';
import type { Config } from '../comum/config';
import { mudancas } from '../comum/config';
import { abrirGuarda, lerPedido } from '../main/navegador-guarda';
import { Nomes } from '../main/navegador-nomes';
import { pertoDaTela } from '../main/navegador-perto';
import { codigoDe, type Manda, noDe, Quadros } from '../main/navegador-quadros';
import { alcanceDe, naLista, recusaDe, SO_DAQUI, verificaRobo } from '../main/navegador-sites';
import type { Instantaneo } from '../main/navegador-segredos';

const hostDe = (url: string) => new URL(url).hostname;

test('a lista vale para o site e os subdomínios, e não se engana com nome parecido', () => {
  const lista = ['exemplo.com.br', hostDe('http://ação.com')];
  for (const url of [
    'https://exemplo.com.br/',
    'https://EXEMPLO.com.br:8443/',
    'https://conta.exemplo.com.br/',
    'https://a.b.exemplo.com.br./',
    'https://ação.com/',
    'https://ana:senha@exemplo.com.br/',
  ])
    assert.ok(naLista(hostDe(url), lista), url);
  for (const url of [
    'https://meuexemplo.com.br/',
    'https://exemplo.com.br.hostil.com/',
    'https://exemplo.com/',
    'https://com.br/',
    'https://hostil.com/exemplo.com.br',
    'https://hostil.com/?.exemplo.com.br',
    'https://exemplo.com.br@hostil.com/',
    'https://exemplo.com.br%2F.hostil.com@hostil.com/',
    'https://exemplо.com.br/', // o último "o" é cirílico
    'https://acao.com/',
    'https://203.0.113.7/',
    'https://3405803783/',
    'https://[2001:db8::1]/',
  ])
    assert.ok(!naLista(hostDe(url), lista), url);
});

test('as três escolhas, a rede com chave própria e este computador sempre; a recusa diz onde o dono muda', () => {
  const ips = ['192.168.0.10', '2001:db8::10'];
  const r = (url: string, a: Parameters<typeof recusaDe>[2], dentro = false) => recusaDe(hostDe(url), dentro, a, ips);
  const todos = { sites: 'todos', lista: [], rede: false } as const;
  const lista = { sites: 'lista', lista: ['x.com'], rede: false } as const;
  for (const a of [todos, lista, SO_DAQUI])
    for (const url of [
      'http://localhost:4200',
      'http://127.1/',
      'http://a.localhost',
      'http://[::1]',
      'http://192.168.0.10',
    ])
      assert.equal(r(url, a, true), '', url);
  assert.equal(r('https://qualquer.com', todos), '');
  assert.deepEqual([r('https://a.x.com', lista), /"Sites da lista"/.test(r('https://y.com', lista))], ['', true]);
  assert.match(r('https://x.com', SO_DAQUI), /só neste computador.*Configurações, Navegador, "Aonde os agentes vão"/);
  // a rede: nem "qualquer site" nem a lista a abrem, e a chave dela não abre site
  for (const a of [todos, { ...lista, lista: ['intra.x.com'] }])
    assert.match(r('http://intra.x.com', a, true), /rede interna.*"Agentes na rede interna"/);
  assert.equal(r('http://192.168.0.1', { ...SO_DAQUI, rede: true }, true), '');
  assert.notEqual(r('https://x.com', { ...SO_DAQUI, rede: true }), '');
});

test('servidor antigo ou configuração com erro: só este computador', () => {
  const antigo = alcanceDe({ navegador_agentes: true } as Config);
  assert.deepEqual(antigo, { ...SO_DAQUI, antigo: true });
  assert.match(recusaDe('x.com', false, antigo, []), /só deixa os agentes neste computador.*fechar e abrir/);
  assert.equal(recusaDe('localhost', true, antigo, []), '');
  const boa = { navegador_sites: 'lista', navegador_sites_lista: ['x.com'], navegador_rede: true } as Config;
  assert.deepEqual(alcanceDe(boa), { sites: 'lista', lista: ['x.com'], rede: true });
  assert.deepEqual(alcanceDe({ navegador_sites: 'todos' } as Config), { sites: 'todos', lista: [], rede: false });
  const ruim = alcanceDe({ ...boa, navegador_sites: 'todos', estragado: 'config.json: erro' });
  assert.deepEqual({ ...ruim, comErro: undefined }, { ...SO_DAQUI, comErro: undefined });
  assert.match(recusaDe('x.com', false, ruim, []), /com erro.*o sino diz/);
  // o que a tela manda gravar
  for (const v of [['x.com', 'xn--ao-siap.com'], []]) assert.ok(mudancas({ navegador_sites_lista: v }));
  for (const v of [['X.com'], ['x.com:80'], ['https://x.com'], ['10.0.0.1'], ['com'], ['x.com.'], [1], 'x.com', null])
    assert.throws(() => mudancas({ navegador_sites_lista: v }), /lista de sites/);
});

test('o quadro que pergunta se é gente é reconhecido, e nome parecido não', () => {
  for (const u of [
    'https://newassets.hcaptcha.com/captcha/v1',
    'https://challenges.cloudflare.com/cdn-cgi/x',
    'https://www.google.com/recaptcha/api2/anchor?k=1',
    'https://www.recaptcha.net/recaptcha/',
  ])
    assert.ok(verificaRobo(u), u);
  for (const u of [
    'https://www.google.com/maps',
    'https://hcaptcha.com.hostil.com/',
    'https://x.com/?u=https://hcaptcha.com/',
  ])
    assert.ok(!verificaRobo(u), u);
});

test('o que cada nome já mostrou ser: quem respondeu de fora e vira para dentro é troca', async () => {
  let ips = ['203.0.113.1'];
  const n = new Nomes(async h => {
    if (h === 'sumido.com') throw new Error('não existe');
    return h === 'intra.x.com' ? ['10.0.0.5'] : ips;
  });
  assert.deepEqual([await n.dentro('x.com'), n.eraDeFora('X.com.')], [false, true]);
  ips = ['127.0.0.1'];
  assert.deepEqual([await n.dentro('x.com'), n.eraDeFora('x.com'), n.deDentro('x.com')], [true, true, false]);
  assert.deepEqual(
    [n.deDentro('intra.x.com'), await n.dentro('intra.x.com'), n.deDentro('intra.x.com')],
    [false, true, true],
  );
  assert.deepEqual([n.deDentro('localhost'), n.deDentro('8.8.8.8')], [true, false]);
  assert.equal(await n.dentro('sumido.com'), false);
  n.semResposta = true; // com proxy, não dá para saber
  assert.equal(await n.dentro('sumido.com'), true);
  ips = ['203.0.113.1', '192.168.0.1'];
  assert.equal(await n.dentro('misto.com'), true, 'um IP de dentro basta');
});

// ---------- o guarda ----------

const pedido = (host: string, porta: number) =>
  Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), Buffer.from(host), Buffer.from([porta >> 8, porta & 255])]);

test('o pedido do SOCKS5, inteiro, aos pedaços e torto', () => {
  assert.deepEqual(lerPedido(pedido('x.com', 443)), { host: 'x.com', porta: 443 });
  assert.deepEqual(lerPedido(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 31, 144])), { host: '127.0.0.1', porta: 8080 });
  const v6 = lerPedido(Buffer.from([5, 1, 0, 4, ...Array(15).fill(0), 1, 0, 80]));
  assert.deepEqual(v6, { host: '0:0:0:0:0:0:0:1', porta: 80 });
  for (let i = 0; i < pedido('x.com', 443).length; i++)
    assert.equal(lerPedido(pedido('x.com', 443).subarray(0, i)), undefined);
  for (const b of [
    [4, 1, 0, 1, 0],
    [5, 2, 0, 1, 0],
    [5, 1, 0, 9, 0],
  ])
    assert.equal(lerPedido(Buffer.from(b)), null);
});

async function comGuarda(
  t: TestContext,
  ips: (host: string) => Promise<string[]>,
  podem?: (ips: string[]) => string[],
) {
  let conexoes = 0;
  const alvo = createServer(s => {
    conexoes++;
    s.on('data', d => s.end(`eco ${d.toString()}`));
    s.on('error', () => {});
  });
  await new Promise<void>(ok => alvo.listen(0, '127.0.0.1', ok));
  const porta = (alvo.address() as { port: number }).port;
  const guarda = await abrirGuarda({ ips, podem: (_h, _p, l) => (podem ? podem(l) : l) });
  t.after(() => {
    guarda.fechar();
    alvo.close();
  });
  /** O código da resposta do SOCKS e o que veio depois dela. */
  const pedir = (host: string, p = porta, texto = 'oi') =>
    new Promise<[number, string]>((ok, erro) => {
      const s: Socket = connect(guarda.porta, '127.0.0.1');
      let veio = Buffer.alloc(0);
      let mandou = false;
      s.on('error', erro);
      s.on('data', d => {
        veio = Buffer.concat([veio, d]);
        if (veio.length >= 12 && veio[3] === 0 && !mandou) {
          mandou = true;
          s.write(texto);
        }
      });
      s.on('close', () => ok([veio[3], veio.subarray(12).toString()]));
      // tudo aos pedaços, como a rede pode entregar
      for (const b of Buffer.concat([Buffer.from([5, 1, 0]), pedido(host, p)])) s.write(Buffer.from([b]));
    });
  return { guarda, pedir, porta, conexoes: () => conexoes };
}

test('o guarda liga no IP que conferiu, e o nome é resolvido uma vez só', async t => {
  let vezes = 0;
  const g = await comGuarda(t, async () => {
    vezes++;
    return ['127.0.0.1'];
  });
  assert.deepEqual(await g.pedir('troca.com'), [0, 'eco oi']);
  assert.equal(vezes, 1);
  assert.equal(g.guarda.falha('troca.com'), undefined);
});

test('o que o guarda nega não chega a conectar, e o motivo de verdade fica guardado', async t => {
  const g = await comGuarda(
    t,
    async h => {
      if (h === 'sumido.com') throw new Error('não existe');
      return ['127.0.0.1'];
    },
    ips => (ips[0] === '127.0.0.1' ? [] : ips),
  );
  assert.deepEqual([await g.pedir('hostil.com'), g.guarda.falha('hostil.com'), g.conexoes()], [[2, ''], -20, 0]);
  assert.deepEqual([await g.pedir('sumido.com'), g.guarda.falha('sumido.com')], [[4, ''], -105]);
});

test('ninguém na porta: recusou, e não "bloqueado"', async t => {
  const g = await comGuarda(t, async () => ['127.0.0.1']);
  const livre = createServer();
  await new Promise<void>(ok => livre.listen(0, '127.0.0.1', ok));
  const { port } = livre.address() as { port: number };
  await new Promise(ok => livre.close(ok));
  assert.deepEqual([await g.pedir('x.com', port), g.guarda.falha('x.com')], [[2, ''], -102]);
});

// ---------- os quadros de outro site ----------

test('o código do nó leva o do quadro, e volta', () => {
  const no = 3 * 2 ** 32 + 12;
  assert.deepEqual([codigoDe(12), codigoDe(no), noDe('e12'), noDe('f3e12')], ['e12', 'f3e12', 12, no]);
  for (const r of ['', 'x', 'f3', 'e', '12', 'e1 ', undefined]) assert.ok(Number.isNaN(noDe(r)), String(r));
});

test('os comandos vão à sessão do quadro, e as medidas voltam como as da página', async () => {
  const idas: [string, string | undefined, Record<string, unknown>][] = [];
  // a página tem um quadro em (100, 50), que tem outro em (10, 20)
  const manda = (async (metodo: string, p: Record<string, unknown> = {}, sessao?: string) => {
    idas.push([metodo, sessao, p]);
    if (metodo === 'DOM.getFrameOwner') return { backendNodeId: p.frameId === 'F1' ? 7 : 8 };
    if (metodo === 'DOM.getBoxModel') return { model: { content: p.backendNodeId === 7 ? [100, 50] : [10, 20] } };
    if (metodo === 'DOM.getContentQuads') return { quads: [[1, 2, 3, 2, 3, 4, 1, 4]] };
    if (metodo === 'DOM.getNodeForLocation') return { backendNodeId: { S1: 8, S2: 5 }[sessao ?? ''] ?? 7 };
    if (metodo === 'DOM.resolveNode') return { object: { objectId: 'obj|1' } };
    return {};
  }) as unknown as Manda;
  const entrou: string[] = [];
  const q = new Quadros(manda, async s => void entrou.push(s));
  const chega = (sessionId: string, targetId: string, pai?: string) =>
    q.mensagem('Target.attachedToTarget', { sessionId, targetInfo: { type: 'iframe', targetId, url: '' } }, pai);
  chega('S1', 'F1');
  chega('S2', 'F2', 'S1');
  q.mensagem('Target.targetInfoChanged', { targetInfo: { type: 'iframe', targetId: 'F2', url: 'https://b.com/' } });
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(
    [entrou, q.lista().map(x => x.url)],
    [
      ['S1', 'S2'],
      ['', 'https://b.com/'],
    ],
  );
  const cdp = q.cdp(manda);
  const no = noDe('f2e5');
  assert.deepEqual(await cdp('DOM.getContentQuads', { backendNodeId: no }), {
    quads: [[111, 72, 113, 72, 113, 74, 111, 74]],
  });
  // o ponto desce pelos quadros até o nó de dentro
  idas.length = 0;
  assert.deepEqual(await cdp('DOM.getNodeForLocation', { x: 112, y: 73 }), { backendNodeId: no });
  const pontos = idas.filter(i => i[0] === 'DOM.getNodeForLocation').map(([, s, p]) => [s, p.x, p.y]);
  assert.deepEqual(pontos, [
    [undefined, 112, 73],
    ['S1', 12, 23],
    ['S2', 2, 3],
  ]);
  // o objeto lembra de onde é
  const { object } = await cdp<{ object: { objectId: string } }>('DOM.resolveNode', { backendNodeId: no });
  await cdp('Runtime.callFunctionOn', {
    objectId: object.objectId,
    arguments: [{ objectId: object.objectId }, { value: 1 }],
  });
  assert.deepEqual(idas.at(-1), [
    'Runtime.callFunctionOn',
    'S2',
    { objectId: 'obj|1', arguments: [{ objectId: 'obj|1' }, { value: 1 }] },
  ]);
  q.mensagem('Target.detachedFromTarget', { sessionId: 'S2' });
  await assert.rejects(cdp('DOM.getContentQuads', { backendNodeId: no }), /saiu da página/);
});

test('o quadro novo só começa a rodar depois do que se liga nele; o worker, na hora', async () => {
  const idas: string[] = [];
  const manda = (async (metodo: string, _p?: object, sessao?: string) =>
    void idas.push(`${sessao} ${metodo}`)) as Manda;
  let acabar = () => {};
  const q = new Quadros(manda, () => new Promise<void>(ok => (acabar = ok)));
  const chega = (sessionId: string, type: string) =>
    q.mensagem('Target.attachedToTarget', { sessionId, targetInfo: { type, targetId: sessionId, url: '' } });
  chega('S1', 'iframe');
  chega('W1', 'worker');
  const andar = () => new Promise(ok => setImmediate(ok));
  await andar();
  assert.deepEqual(idas, ['S1 DOM.enable', 'W1 Runtime.runIfWaitingForDebugger', 'S1 Target.setAutoAttach']);
  acabar();
  await andar();
  assert.equal(idas.at(-1), 'S1 Runtime.runIfWaitingForDebugger');
  assert.equal(q.lista().length, 1, 'o worker não é quadro');
});

// ---------- a página enorme ----------

test('da página enorme, só o que está na tela e perto dela, na ordem', () => {
  // corpo com 5000 linhas de 20 pontos, cada uma com um texto; a tela está na linha 1000
  const parentIndex = [-1, 0];
  const bounds: number[][] = [[0, 0, 1280, 100_000]];
  const nodeIndex = [1];
  for (let i = 0; i < 5000; i++) {
    const linha = parentIndex.push(1) - 1;
    parentIndex.push(linha);
    nodeIndex.push(linha, linha + 1);
    bounds.push([0, i * 20, 1280, 20], [0, i * 20, 50, 20]);
  }
  const doc = {
    nodes: { parentIndex, backendNodeId: parentIndex.map((_, i) => i + 1) },
    layout: { nodeIndex, bounds },
    scrollOffsetY: 20_000,
  } as unknown as Instantaneo['documents'][number];
  const nos = pertoDaTela(doc);
  const linhas = nos.map(no => (no - 3) / 2);
  assert.deepEqual([linhas[0], linhas.at(-1)], [959, 1080]); // 800 pontos acima e abaixo da tela de 800
  assert.deepEqual(
    linhas,
    linhas.map((_, i) => 959 + i),
  );
  assert.deepEqual(pertoDaTela({ ...doc, layout: undefined }), [], 'sem medida, nada aparece');
});
