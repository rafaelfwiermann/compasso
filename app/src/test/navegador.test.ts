import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validar } from '../comum/ipc';
import {
  abasDoArquivo,
  agente,
  chamaParaDentro,
  dentroPeloNome,
  endereco,
  enderecoLimpo,
  erroDeCarga,
  navegavel,
  negado,
  particaoDe,
  portasDoCompasso,
  proibida,
  proximoZoom,
} from '../main/navegador-regras';
import { carregar } from './carregar';
import { documento, El, focar, guardado } from './dom-falso';

// navegador.js é script comum: avaliado dentro de uma função; o que se testa aqui não toca na tela.
const Tela = carregar(['navegador'], 'NavegadorTela')() as typeof NavegadorTela;

test('endereço digitado: sem protocolo vira https (http neste computador); o que não é endereço é recusado', () => {
  for (const [digitado, vira] of [
    ['example.com', 'https://example.com/'],
    ['  www.exemplo.com.br/a b?q=1 2 ', null],
    ['exemplo.com:8080/x', 'https://exemplo.com:8080/x'],
    ['localhost', 'http://localhost/'],
    ['localhost:4200', 'http://localhost:4200/'],
    ['app.localhost:3000/tela', 'http://app.localhost:3000/tela'],
    ['127.0.0.1:5173', 'http://127.0.0.1:5173/'],
    ['[::1]:8080', 'http://[::1]:8080/'],
    ['192.168.0.10', 'https://192.168.0.10/'],
    ['intranet/', 'https://intranet/'],
    ['servidor:8080', 'https://servidor:8080/'],
    ['http://example.com', 'http://example.com/'],
    ['HTTPS://example.com/a%20b', 'https://example.com/a%20b'],
    ['example.com/busca?q=dois nomes', null],
  ] as const) {
    const r = endereco(digitado);
    if (vira === null) assert.ok('recusa' in r, digitado);
    else assert.deepEqual(r, { url: vira }, digitado);
  }
  // o que não parece endereço não vai a buscador; outro protocolo também não passa
  for (const t of ['', 'como fazer bolo', 'bolo', '2024', '1.5', 'versão 1.0', 'ana@exemplo.com', 'http://a:b@x.com'])
    assert.ok('recusa' in endereco(t), t);
  for (const t of [
    'file:///C:/x.txt',
    'javascript:alert(1)',
    'data:text/html,oi',
    'vscode://abrir',
    'mailto:a@b.com',
  ]) {
    const r = endereco(t);
    assert.ok('recusa' in r && /só abre http e https/.test(r.recusa), t);
  }
});

test('as portas do compasso são bloqueadas em qualquer endereço, escrito de qualquer jeito', () => {
  const portas = portasDoCompasso(52000);
  for (const url of [
    'http://localhost:7777/api',
    'http://LOCALHOST.:7778/',
    'http://127.0.0.1:7779/',
    'http://127.1:7780/',
    'http://2130706433:7777/',
    'http://0x7f000001:7777/',
    'http://0177.0.0.1:7777/',
    'http://[::1]:7777/',
    'http://[::ffff:127.0.0.1]:7777/',
    'http://0.0.0.0:7777/',
    'ws://127.0.0.1:7777/ws',
    'https://um-nome-de-fora.com:7777/',
    'http://localhost:52000/',
    'http://localhost:52002/',
  ])
    assert.match(proibida(url, portas), /do próprio compasso/, url);
  for (const url of ['http://localhost:4200/', 'https://example.com/', 'data:text/plain,a', 'blob:https://x.com/1'])
    assert.equal(proibida(url, portas), '', url);
  for (const url of ['file:///C:/Windows/win.ini', 'ftp://x.com/a', 'chrome://gpu', 'não é endereço'])
    assert.notEqual(proibida(url, portas), '', url);
});

test('quadro e página: só web; blob e data só em quadro de dentro', () => {
  assert.ok(navegavel('https://x.com', true));
  assert.ok(navegavel('about:blank', true));
  assert.ok(navegavel('data:text/html,a', false));
  for (const url of ['data:text/html,a', 'file:///c:/a', 'javascript:1', 'ms-settings:', 'blob:https://x.com/1'])
    assert.ok(!navegavel(url, true), url);
});

test('o que é deste computador ou da rede interna, pelo nome', () => {
  for (const h of [
    'localhost',
    'a.localhost',
    '127.8.9.1',
    '10.0.0.1',
    '172.31.255.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '[::1]',
    '[::]',
    '[::ffff:192.168.0.1]',
    '[::ffff:7f00:1]',
    '[fe80::1]',
    '[fd12::1]',
    'roteador',
    'nas.local',
    'sistema.lan',
  ])
    assert.equal(dentroPeloNome(h), true, h);
  // o IPv4 levado dentro de um IPv6: mapeado, NAT64, Teredo e 6to4
  for (const h of ['::ffff:10.0.0.1', '64:ff9b::a00:1', '64:ff9b::7f00:1', '2001:0:a00:1::', '2002:7f00:1::'])
    assert.equal(dentroPeloNome(h), true, h);
  assert.equal(dentroPeloNome('64:ff9b::808:808'), false, 'o site de fora, pelo tradutor da rede');
  for (const h of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '[2001:4860:4860::8888]'])
    assert.equal(dentroPeloNome(h), false, h);
  assert.equal(dentroPeloNome('example.com'), null); // só resolvendo
});

test('site de fora não chama esta máquina nem a rede interna; abrir na aba, quem decide é a aba', async () => {
  const dentro = async (h: string) => dentroPeloNome(h) ?? h === 'aponta-para-dentro.com';
  const r = (url: string, origem?: string, tipo = 'xhr', metodo = 'GET', veioDe?: string) =>
    chamaParaDentro({ url, origem, tipo, metodo, veioDe }, dentro);
  const FORA = 'https://site.com';
  for (const barrada of [
    r('http://localhost:4200/api', FORA),
    r('http://192.168.0.1/', FORA, 'image'),
    r('ws://127.0.0.1:9222/', FORA, 'webSocket'),
    r('http://aponta-para-dentro.com/', FORA, 'subFrame'),
    r('http://localhost/', 'null'), // origem sem nome (quadro isolado)
    r('http://localhost:4200/apagar', FORA, 'mainFrame', 'POST'), // formulário
    r('http://localhost:4200/api', 'http://localhost:4200', 'xhr', 'GET', `${FORA}/vai`), // a página daqui, por um de fora
  ])
    assert.equal(await barrada, 'barrada');
  // link, volta de login, e o endereço que o dono digitou e redirecionou
  assert.equal(await r('http://localhost:4200/volta', FORA, 'mainFrame'), 'pagina');
  assert.equal(await r('http://localhost:4200/volta', undefined, 'mainFrame', 'GET', `${FORA}/vai`), 'pagina');
  // o que pode: o dono digitou, sistema interno chamando interno, e fora chamando fora
  for (const livre of [
    r('http://localhost:4200/', undefined, 'mainFrame'),
    r('http://localhost:3000/api', 'http://localhost:4200'),
    r('http://192.168.0.2/api', 'http://sistema.lan'),
    r('http://localhost:4200/b', undefined, 'mainFrame', 'GET', 'http://localhost:4200/a'),
    r('https://api.site.com/', FORA),
    r('https://b.com/', FORA, 'xhr', 'GET', 'https://a.com/'),
    r('data:text/plain,a', FORA),
  ])
    assert.equal(await livre, 'livre');
});

test('o endereço à vista: sem o nome que se passa por site, e sem milhões de letras', () => {
  assert.equal(enderecoLimpo('https://www.banco.com.br%2Fconta@hostil.com/a?b#c'), 'https://hostil.com/a?b#c');
  assert.equal(enderecoLimpo('https://ana:senha@x.com/'), 'https://x.com/');
  assert.equal(enderecoLimpo(`https://x.com/${'a'.repeat(1e6)}`), 'https://x.com/');
  for (const u of ['', 'about:blank', 'https://x.com/a%20b?q=1#/tela', 'http://localhost:4200/'])
    assert.equal(enderecoLimpo(u), u);
});

test('o perfil de cada projeto: o id de sempre fica igual, e dois ids nunca dão o mesmo', () => {
  const id = '3e6d027f-cb3f-4eb9-a42a-0db35ebda087';
  assert.equal(particaoDe(id), `persist:nav-${id}`);
  const ids = ['meu.app', 'meu app', 'meu_app', 'Meu.app', 'meu/app', 'meu_2e_app'];
  assert.equal(new Set(ids.map(i => particaoDe(i).toLowerCase())).size, ids.length);
  for (const i of ids) assert.match(particaoDe(i), /^persist:nav-[\w-]+$/);
});

test('textos: permissão negada, erro de carga, zoom e a apresentação aos sites', () => {
  assert.match(negado('geolocation'), /saber onde você está, e o compasso negou/);
  assert.match(negado('nova-no-chromium'), /"nova-no-chromium"/);
  assert.match(erroDeCarga(-102), /Ninguém respondeu/);
  assert.match(erroDeCarga(-202), /certificado/);
  assert.match(erroDeCarga(-999), /erro -999/);
  assert.equal(proximoZoom(100, 1), 110);
  assert.equal(proximoZoom(100, -1), 90);
  assert.equal(proximoZoom(200, 1), 200);
  assert.equal(proximoZoom(50, -1), 50);
  assert.equal(proximoZoom(175, 0), 100);
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) compasso-app/0.2.0-beta.2 ' +
    'Chrome/146.0.0.0 Electron/45.6.1 Safari/537.36';
  assert.equal(
    agente(ua),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
  );
});

test('o arquivo das abas, estragado ou mexido por fora', () => {
  assert.deepEqual(abasDoArquivo(''), {});
  assert.deepEqual(abasDoArquivo('null'), {});
  assert.deepEqual(abasDoArquivo('{"a":1,"b":{"abas":"x"}}'), {});
  const abas = [{ url: 'https://x.com/', titulo: 'X' }, { url: 'file:///c:/a', titulo: 'não' }, { url: '' }];
  assert.deepEqual(abasDoArquivo(JSON.stringify({ p: { abas, ativa: 9 } })), {
    p: {
      abas: [
        { url: 'https://x.com/', titulo: 'X' },
        { url: '', titulo: '' },
      ],
      ativa: 0,
    },
  });
});

test('pedidos da tela ao lado principal são conferidos', () => {
  const ok = [
    { acao: 'ir', texto: 'example.com' },
    { acao: 'zoom', passo: -1 },
    { acao: 'aba-ir', id: 3 },
    { acao: 'lugar', lugar: null },
    { acao: 'lugar', lugar: { x: 0, y: 40, width: 500, height: 600 } },
    { acao: 'fechar' },
    { acao: 'responder', id: 4, sim: false },
  ];
  for (const p of ok) assert.deepEqual(validar('navegador', [p]), [p]);
  assert.deepEqual(validar('navegador', [{ acao: 'voltar', a: 'mais' }]), [{ acao: 'voltar' }]);
  for (const p of [
    null,
    { acao: 'executar' },
    { acao: 'ir', texto: 'a'.repeat(9000) },
    { acao: 'zoom', passo: 5 },
    { acao: 'aba-ir', id: '1' },
    { acao: 'responder', id: 4, sim: 'sim' },
    { acao: 'responder', sim: true },
    { acao: 'lugar', lugar: { x: -1, y: 0, width: 1, height: 1 } },
    { acao: 'lugar', lugar: { x: 0, y: 0, width: 1.5, height: 1 } },
  ])
    assert.throws(() => validar('navegador', [p]), /navegador/, JSON.stringify(p));
});

test('largura do painel: a escolhida, sem tomar o lugar de quem está ao lado', () => {
  assert.equal(Tela.larguraDe(null, 1600), 720);
  assert.equal(Tela.larguraDe(900, 1600), 900);
  assert.equal(Tela.larguraDe(5000, 1600), 1240);
  assert.equal(Tela.larguraDe(10, 1600), 280);
  assert.equal(Tela.larguraDe(null, 500), 280);
  assert.equal(Tela.larguraDe(null, 1088, 660), 428, 'na conversa, sobra para ela e para o painel ao lado');
});

test('o lugar da página some com algo na frente, e encurta para o recado aparecer', () => {
  const pagina = { left: 700.4, top: 80, right: 1200, bottom: 800 };
  const cheio = { x: 700, y: 80, width: 500, height: 720 };
  assert.deepEqual(Tela.lugarLivre(pagina, []), cheio);
  assert.deepEqual(Tela.lugarLivre(pagina, [{ left: 0, top: 0, right: 600, bottom: 900 }]), cheio, 'ao lado');
  assert.equal(Tela.lugarLivre(pagina, [{ left: 600, top: 60, right: 800, bottom: 200 }]), null, 'menu por cima');
  assert.deepEqual(Tela.lugarLivre(pagina, [], { left: 900, top: 740, right: 1190, bottom: 788 }), {
    ...cheio,
    height: 660,
  });
  assert.equal(Tela.lugarLivre({ left: 0, top: 0, right: 0, bottom: 0 }, []), null);
});

test('limpar os dados: a pergunta fica na faixa, sem janela, e o 2º de um duplo clique não apaga', () => {
  documento.body.replaceChildren();
  focar(null);
  const menus: { texto?: string; fazer?: () => void }[][] = [];
  const pedidos: { acao: string }[] = [];
  const nos = new Map(
    ['navegador', 'corpo', 'lateral', 'conversa', 'lado'].map(id => [id, Object.assign(new El('div'), { id })]),
  );
  documento.body.append(...nos.values());
  for (const n of nos.values())
    Object.assign(n, { addEventListener() {}, classList: { toggle() {}, contains: () => false } });
  nos.get('navegador')!.hidden = true;
  class Observa {
    observe() {}
  }
  const doc = Object.assign(Object.create(documento) as typeof documento, {
    getElementById: (id: string) => nos.get(id),
    addEventListener() {},
  });
  const montarTela = carregar(
    [
      'agentes',
      'marcas',
      'pecas-menu',
      'pecas',
      'pedidos-numerados',
      'workflows-pedidos',
      'workflow-regras',
      'pergunta-ok',
      'navegador',
    ],
    'NavegadorTela',
    [
      'window',
      'document',
      'ResizeObserver',
      'MutationObserver',
      'requestAnimationFrame',
      'NavegadorAgentesTela',
      'menu',
    ],
    {
      campos: true,
      // o que o DOM de mentira não tem: ouvir eventos e a lista de classes
      depois: `Pecas.menu = (_a, itens) => menu(itens);
        const h = Pecas.h;
        Pecas.h = (...a) => Object.assign(h(...a), { addEventListener() {}, classList: { toggle() {}, contains: () => false } });`,
    },
  );
  const Painel = montarTela(
    { sessionStorage: guardado(new Map()), localStorage: guardado(new Map()) },
    doc,
    Observa,
    Observa,
    () => 1,
    { criar: () => ({ faixa: new El('div'), vendo: () => false, assumidas: () => [] }) },
    (itens: (typeof menus)[0]) => menus.push(itens),
  ) as typeof NavegadorTela;
  const botaoBarra = new El('button');
  Painel.criar({
    ponte: { navegador: (p: { acao: string }) => pedidos.push(p), aoNavegador() {}, aoConfig() {} } as never,
    botao: botaoBarra as never,
    mostrar() {},
    focarMissao() {},
  });
  const secao = nos.get('navegador')!;
  const achar = (f: (e: El) => boolean) => secao.todos().find(f)!;
  const mais = achar(e => e.getAttribute('aria-label') === 'Mais ações do navegador');
  const pergunta = () => secao.querySelector('.p-pergunta');
  const clicar = (el: El, detail = 1) => (el.onclick as (e: object) => void)({ detail });
  const botao = (texto: string) =>
    pergunta()!
      .todos()
      .find(e => e.tag === 'button' && e.textContent === texto)!;
  const perguntar = () => {
    clicar(mais);
    menus.at(-1)!.find(i => i.texto === 'Limpar dados deste navegador')!.fazer!();
  };
  const limpou = () => pedidos.some(p => p.acao === 'limpar');

  perguntar();
  assert.match(pergunta()!.textContent, /cookies, os logins/);
  assert.equal(pergunta()!.parentElement!.className, 'nav-recados');
  assert.equal(documento.activeElement, botao('Cancelar'));
  assert.equal(secao.todos().filter(e => e.tag === 'dialog').length, 0);
  clicar(botao('Cancelar'));
  assert.deepEqual([pergunta(), documento.activeElement, limpou()], [null, mais, false]);
  perguntar();
  clicar(botao('Limpar'), 2);
  assert.equal(limpou(), false);
  clicar(botao('Limpar'));
  assert.deepEqual([pergunta(), documento.activeElement, limpou()], [null, mais, true]);
});
