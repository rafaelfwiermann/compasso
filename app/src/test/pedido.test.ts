// A chave do servidor nos pedidos do app: lida do arquivo a cada um, de novo quando o servidor a troca, e o que o dono lê
// quando ela não serve. Roda com: npm test
import { test, TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FalhasTela } from '../comum/ipc';
import { Falhas, motivoDaRecusa, motivoForaDoAr } from '../main/falhas';
import { ErroHttp, pedir } from '../main/pedido';
import type { Ptys } from '../main/ptys';
import { Servidor } from '../main/servidor';
import { apagarPasta } from './apagar-pasta';

const RECUSA = 'Pedido recusado. Feche e abra o compasso.';

/** Um servidor que só atende quem traz a chave dele. trocar: a chave que ele grava ao receber o primeiro pedido. */
async function montar(t: TestContext, gravada: string | null, { vale = 'nova', trocar = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pedido-ação-'));
  const chave = path.join(dir, 'servidor.chave');
  if (gravada !== null) fs.writeFileSync(chave, gravada);
  const vieram: string[] = [];
  const srv = http.createServer((req, res) => {
    vieram.push(`${req.url} ${req.headers['x-compasso-chave']}`);
    if (trocar) fs.writeFileSync(chave, trocar);
    if (req.headers['x-compasso-chave'] !== vale) return void res.writeHead(401).end(JSON.stringify({ erro: RECUSA }));
    if (req.url!.startsWith('/api/eventos')) return void res.writeHead(200).write(': conectado\n\n');
    res.end('{"ok":true}');
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  t.after(async () => {
    srv.closeAllConnections();
    srv.close();
    await apagarPasta(dir);
  });
  return { destino: { porta: (srv.address() as AddressInfo).port, chave }, chave, vieram };
}

test('o pedido leva a chave do arquivo, lida a cada vez', async t => {
  const m = await montar(t, 'nova');
  assert.deepEqual(await pedir(m.destino, '/a'), { ok: true });
  fs.writeFileSync(m.chave, 'outra');
  await assert.rejects(pedir(m.destino, '/b', {}), (e: ErroHttp) => e.status === 401 && e.message === RECUSA);
  assert.deepEqual(m.vieram, ['/a nova', '/b outra']);
});

test('servidor que acabou de trocar a chave: o pedido vai de novo, uma vez só', async t => {
  const m = await montar(t, 'velha', { trocar: 'nova' });
  assert.deepEqual(await pedir(m.destino, '/a', {}), { ok: true });
  assert.deepEqual(m.vieram, ['/a velha', '/a nova']);
});

test('sem o arquivo, o servidor antigo atende e o novo recusa dizendo o que fazer', async t => {
  const antigo = await montar(t, null, { vale: '' });
  assert.deepEqual(await pedir(antigo.destino, '/a'), { ok: true });
  assert.deepEqual(await pedir({ porta: antigo.destino.porta }, '/a'), { ok: true });
  const novo = await montar(t, null);
  await assert.rejects(pedir(novo.destino, '/a'), { message: RECUSA });
});

function doApp(destino: { porta: number; chave?: string }) {
  let tela: FalhasTela = { itens: [], andamento: null };
  const s = new Servidor({
    ...destino,
    subir: async () => {},
    ptys: { vivos: () => [], saida: () => undefined } as unknown as Ptys,
    falhas: new Falhas(f => (tela = f)),
    aba: () => {},
    aviso: () => {},
    estado: () => {},
    erro: () => {},
    pausaMs: 5,
  });
  return { s, itens: () => tela.itens.map(i => i.motivo) };
}

test('a escuta dos eventos também tenta com a chave nova', async t => {
  const m = await montar(t, 'velha', { trocar: 'nova' });
  const { s, itens } = doApp(m.destino);
  await s.conectar();
  assert.deepEqual(m.vieram.slice(0, 2), ['/api/eventos?navegador= velha', '/api/eventos?navegador= nova']);
  assert.ok(m.vieram.slice(2).every(v => v.endsWith(' nova'))); // o que se pergunta depois de ligar
  assert.deepEqual(itens(), []);
  await s.encerrar(200);
});

test('servidor que não aceita este app: a caixinha diz para fechar e abrir', async t => {
  const m = await montar(t, null);
  const { s, itens } = doApp(m.destino);
  await assert.rejects(s.conectar());
  assert.deepEqual(itens(), [RECUSA]);
  await s.encerrar(200);
  const e = new ErroHttp(401, RECUSA);
  assert.equal(motivoForaDoAr(e).motivo, RECUSA);
  assert.equal(motivoDaRecusa(e, true).motivo, RECUSA);
});

test('204, o servidor aceitou e não tem o que dizer: não é erro', async t => {
  const srv = http.createServer((_req, res) => res.writeHead(204).end());
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const porta = (srv.address() as AddressInfo).port;
  assert.equal(await pedir({ porta }, '/api/ia/codex/abertos', { pids: [] }), undefined);
});
