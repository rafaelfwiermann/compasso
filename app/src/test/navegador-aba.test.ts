// A aba do dono com um site que não para: a classe Navegador de verdade, com um Electron de mentira no lugar do módulo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Module } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EstadoNavegador, PedidoNavegador } from '../comum/navegador';

let ids = 0;
const paginas: Conteudo[] = [];
class Conteudo extends EventEmitter {
  id = ++ids;
  carregou: string[] = [];
  fechada = false;
  navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  isDestroyed = () => this.fechada;
  isLoading = () => false;
  getURL = () => this.carregou.at(-1) ?? '';
  getZoomFactor = () => 1;
  setWindowOpenHandler = () => {};
  loadURL = async (url: string) => void this.carregou.push(url);
  focus = () => {};
  close = () => (this.fechada = true);
}
class Vista {
  webContents = new Conteudo();
  constructor() {
    paginas.push(this.webContents);
  }
  setBackgroundColor = () => {};
  setVisible = () => {};
  setBounds = () => {};
}

type Pediu = (d: { webContentsId?: number }) => void;
const rede: { completo?: Pediu; erro?: Pediu } = {};
const sessao = Object.assign(new EventEmitter(), {
  resolveHost: async () => ({ endpoints: [] }),
  setUserAgent: () => {},
  setPermissionRequestHandler: () => {},
  setPermissionCheckHandler: () => {},
  setDevicePermissionHandler: () => {},
  setCertificateVerifyProc: () => {},
  webRequest: {
    onBeforeRedirect: () => {},
    onBeforeRequest: () => {},
    onBeforeSendHeaders: () => {},
    onHeadersReceived: () => {},
    onCompleted: (f: Pediu) => (rede.completo = f),
    onErrorOccurred: (f: Pediu) => (rede.erro = f),
  },
});
const electron = {
  app: { userAgentFallback: 'x', getPath: () => tmpdir() },
  session: { fromPartition: () => sessao },
  shell: {},
  WebContentsView: Vista,
};
const modulo = Module as unknown as { _load(pedido: string, ...a: unknown[]): unknown };
const carregar = modulo._load;
modulo._load = (pedido, ...a) => (pedido === 'electron' ? electron : carregar(pedido, ...a));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- só depois de o módulo de mentira estar no lugar
const { Navegador } = require('../main/navegador') as typeof import('../main/navegador');

test('a página que não para sai da aba do dono; o endereço fica, e só "Abrir de novo" a carrega', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let tela: (p: PedidoNavegador) => void = () => {};
  let estado!: EstadoNavegador;
  let devolveu = 0;
  const nada = () => {};
  const nav = new Navegador({
    janela: { isDestroyed: () => false, contentView: { addChildView: nada, removeChildView: nada } },
    pagina: {
      enviar: (_c: string, e: EstadoNavegador) => (estado = e),
      receber: (_c: string, f: typeof tela) => (tela = f),
      wc: { on: nada, focus: nada, isDestroyed: () => false },
    },
    ws: 'w',
    porta: 45999,
    arquivo: join(tmpdir(), `nao-existe-${process.pid}`, 'navegador.json'),
    voltarAbas: () => false,
    devolverTeclado: () => devolveu++,
  } as unknown as ConstructorParameters<typeof Navegador>[0]);
  const ver = () => (t.mock.timers.tick(60), estado);
  const lugar = () => tela({ acao: 'lugar', lugar: { x: 0, y: 0, width: 800, height: 600 } });
  nav.aVista(true);
  lugar();
  tela({ acao: 'ir', texto: 'localhost:4200/laco' });
  const url = 'http://localhost:4200/laco';
  const primeira = paginas[0];
  assert.deepEqual(primeira.carregou, [url]);

  tela({ acao: 'entrar' }); // o teclado está na página
  for (let i = 0; i < 50_000 && !primeira.fechada; i++)
    primeira.emit('console-message', { message: 'x', level: 'info' });
  assert.ok(primeira.fechada, 'console em laço');
  assert.deepEqual([ver().falha, estado.abas[0].url, estado.abas.length, devolveu], ['parou', url, 1, 1]);

  // o que ainda estava na fila não conta, e fechar e abrir o painel não a carrega sozinho
  primeira.emit('console-message', { message: 'x', level: 'info' });
  tela({ acao: 'fechar' });
  lugar();
  assert.deepEqual([paginas.length, ver().falha], [1, 'parou']);

  tela({ acao: 'recarregar' }); // o "Abrir de novo"
  const segunda = paginas[1];
  assert.deepEqual([segunda.carregou, ver().falha], [[url], '']);
  // a conta recomeça, e os pedidos também contam
  for (let i = 0; i < 1000; i++) rede.completo!({ webContentsId: segunda.id });
  assert.ok(!segunda.fechada, 'mil pedidos não são laço');
  for (let i = 0; i < 20_000 && !segunda.fechada; i++)
    (i % 2 ? rede.completo! : rede.erro!)({ webContentsId: segunda.id });
  assert.deepEqual([segunda.fechada, ver().falha], [true, 'parou']);

  // outro endereço na aba parada: abre normal
  tela({ acao: 'ir', texto: 'localhost:4200/outro' });
  assert.deepEqual([paginas[2].carregou, ver().falha], [['http://localhost:4200/outro'], '']);
  for (const evento of ['page-title-updated', 'did-start-navigation', 'frame-created'])
    assert.ok(paginas[2].listenerCount(evento), evento);
  nav.parar();
});
