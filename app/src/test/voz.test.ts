// A voz do lado principal: o que as páginas podem pedir ao Chromium, os pedidos sobre a chave do Groq (que não pode sair em
// mensagem de erro) e a página do Claude Code, que só o lado principal escolhe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validar } from '../comum/ipc';
import type { RespostaVoz } from '../comum/voz';
import { limitarPermissoes, permitido } from '../main/permissoes';
import { ErroHttp } from '../main/pedido';
import { PAGINA_DITADO_CLAUDE, voz } from '../main/voz';

const CHAVE = 'gsk_de-mentira-0123456789';
// com espaço e acento, como a pasta de muita gente
const PASTA = path.resolve('C:\\Programas do João\\compasso\\dist\\renderer');
const pagina = (nome: string) => pathToFileURL(path.join(PASTA, nome)).href;

test('só o microfone, o alto-falante e a área de transferência, e só para as páginas do app', () => {
  for (const nome of ['index.html', 'home.html', 'janela-terminal.html?x=1#y']) {
    const url = nome.includes('?') ? `${pagina('janela-terminal.html')}?x=1#y` : pagina(nome);
    assert.ok(permitido('media', url, PASTA, ['audio']), url);
    for (const p of ['clipboard-read', 'clipboard-sanitized-write', 'speaker-selection'])
      assert.ok(permitido(p, url, PASTA), p);
  }
  const app = pagina('index.html');
  for (const midias of [['video'], ['audio', 'video'], ['unknown'], []])
    assert.ok(!permitido('media', app, PASTA, midias), midias.join());
  for (const p of ['notifications', 'geolocation', 'display-capture', 'openExternal', 'hid', 'fullscreen'])
    assert.ok(!permitido(p, app, PASTA), p);
  const fora = [
    'https://exemplo.invalid/index.html',
    'http://127.0.0.1:1/index.html',
    pathToFileURL('C:\\outra\\index.html').href,
    pathToFileURL(path.join(PASTA, 'sub', 'index.html')).href,
    pathToFileURL(`${PASTA}-outra\\index.html`).href,
    'data:text/html,x',
    '',
  ];
  for (const url of fora)
    for (const p of ['media', 'clipboard-read', 'speaker-selection'])
      assert.ok(!permitido(p, url, PASTA, ['audio']), `${p} ${url}`);
});

test('os dois tratadores respondem pela mesma regra', () => {
  let pedir: (...a: unknown[]) => void = () => {};
  let conferir: (...a: unknown[]) => boolean = () => true;
  limitarPermissoes(
    {
      setPermissionRequestHandler: (f: unknown) => (pedir = f as typeof pedir),
      setPermissionCheckHandler: (f: unknown) => (conferir = f as typeof conferir),
    } as never,
    PASTA,
  );
  const saiu: boolean[] = [];
  for (const mediaTypes of [['audio'], ['video']])
    pedir(null, 'media', (ok: boolean) => saiu.push(ok), { requestingUrl: pagina('home.html'), mediaTypes });
  assert.deepEqual(saiu, [true, false]);
  const wc = { getURL: () => pagina('index.html') };
  assert.ok(conferir(wc, 'media', 'file:///', { mediaType: 'audio' }), 'sem o endereço, vale o de quem pergunta');
  assert.ok(!conferir(wc, 'media', 'file:///', { mediaType: 'video' }));
  assert.ok(!conferir(null, 'clipboard-read', 'file:///', {}));
});

function montar(pedir: (rota: string, corpo?: object) => Promise<unknown>) {
  const respostas: (RespostaVoz | null)[] = [];
  const abertas: string[] = [];
  const rotas: string[] = [];
  const atender = voz(
    { pedir: ((rota: string, corpo?: object) => (rotas.push(rota), pedir(rota, corpo))) as never },
    r => respostas.push(r),
    e => abertas.push(e),
  );
  return { respostas, abertas, rotas, atender: (p: object) => atender(...validar('voz', [p])) };
}

test('ler, gravar, testar e apagar vão às rotas, e a página do Claude Code é a fixa', async () => {
  const t = montar(async rota => (rota.endsWith('testar') ? { ok: false, motivo: 'recusou' } : { tem_chave: true }));
  await t.atender({ tipo: 'ler' });
  await t.atender({ tipo: 'gravar', chave: CHAVE });
  await t.atender({ tipo: 'testar' });
  await t.atender({ tipo: 'apagar' });
  await t.atender({ tipo: 'ajuda', endereco: 'https://exemplo.invalid' });
  assert.deepEqual(t.rotas, ['/api/voz', '/api/voz/chave', '/api/voz/chave/testar', '/api/voz/chave/apagar']);
  assert.deepEqual(t.respostas[0], { pedido: 'ler', ok: { tem_chave: true } });
  assert.deepEqual(t.respostas[2], { pedido: 'testar', teste: { ok: false, motivo: 'recusou' } });
  assert.deepEqual(t.abertas, [PAGINA_DITADO_CLAUDE]);
});

test('a recusa não repete a chave, e o servidor antigo responde nada', async () => {
  const recusa = montar(async () => {
    throw new ErroHttp(400, `não gostei de ${CHAVE}`);
  });
  await recusa.atender({ tipo: 'gravar', chave: ` ${CHAVE} ` });
  assert.ok(!JSON.stringify(recusa.respostas).includes(CHAVE));
  assert.match(JSON.stringify(recusa.respostas), /não gostei de \[oculto\]/);

  const antigo = montar(async () => {
    throw new ErroHttp(404, '404 page not found');
  });
  await antigo.atender({ tipo: 'ler' });
  assert.deepEqual(antigo.respostas, [null]);
});

test('pedido torto é recusado sem repetir o que veio', () => {
  for (const p of [{ tipo: 'gravar' }, { tipo: 'gravar', chave: CHAVE.repeat(400) }, { tipo: CHAVE }, CHAVE, null])
    assert.throws(
      () => validar('voz', [p]),
      (e: Error) => !e.message.includes('gsk_'),
    );
});
