// Recomeçar a sessão e copiar a conversa, do lado principal: servidor e processos de mentira, sem Electron.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AvulsoTela, EstadoTela } from '../comum/ipc';
import { Avulsos, soAssinatura, soPadrao } from '../main/avulsos';
import { copiador } from '../main/copia';
import { Falhas } from '../main/falhas';
import { ErroHttp } from '../main/pedido';
import type { Ptys } from '../main/ptys';
import { Recomeco } from '../main/recomeco';
import { conversaAberta } from '../main/sessaoClaude';
import { apagarPasta } from './apagar-pasta';

const estado = {
  missoes: [
    {
      codigo: 'M3',
      agentes: [
        { id: 'ws-1', papel: 'orquestrador' },
        { id: 'ws-2', papel: 'ajudante' },
      ],
    },
  ],
} as unknown as EstadoTela;

function montar(responder: (rota: string) => Promise<unknown>) {
  const feito: string[] = [];
  let sair = () => {};
  const saida = new Promise<void>(ok => (sair = ok));
  const r: Recomeco = new Recomeco({
    servidor: {
      alvo: (id: string) => ({ ws: 'ws', agente: Number(id.slice(3)) }),
      pedir: (rota: string, corpo: object) => {
        feito.push(`${rota} ${JSON.stringify(corpo)}`);
        return responder(rota) as never;
      },
      abrirMissao: async (m: string) => void feito.push(`abrirMissao ${m}`),
    } as never,
    avulsos: { de: () => undefined, recomecar: async () => {} },
    ptys: { saida: () => saida },
    caiu: (id, c) => feito.push(`caiu ${id} ${c}`),
    mostrarSaida: (id, c) => feito.push(`saiu ${id} ${c}`),
    erro: m => feito.push(`erro ${m}`),
  });
  r.estado(estado);
  /** O processo velho sai, como o ptys avisa: primeiro a promessa, depois o evento. */
  const morrer = (id: string) => {
    sair();
    return r.saiu(id, 1);
  };
  return { r, feito, morrer };
}
const ROTA = (n: number) => `/api/agente/recomecar {"ws":"ws","agente":${n}}`;

test('ajudante: a saída do processo velho não é queda, e quem reabre é o servidor', async () => {
  const m = montar(async () => ({ estado: 'abrindo' }));
  const pedido = m.r.pedir('ws-2');
  void m.r.pedir('ws-2'); // dois cliques, um pedido
  assert.equal(m.morrer('ws-2'), true);
  await pedido;
  assert.deepEqual(m.feito, [ROTA(2)]);
  assert.equal(m.r.saiu('ws-2', 0), false, 'depois do recomeço, sair volta a ser sair');
});

test('orquestrador: só depois de o processo sair o app abre a missão dele', async () => {
  const m = montar(async () => ({ estado: 'encerrado' }));
  const pedido = m.r.pedir('ws-1');
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(m.feito, [ROTA(1)]);
  m.morrer('ws-1');
  await pedido;
  assert.deepEqual(m.feito, [ROTA(1), 'saiu ws-1 1', 'abrirMissao M3']);
});

test('recusa: nada muda, e o dono sabe por quê; se o processo saiu no meio, é queda', async () => {
  const recusa = () => Promise.reject(new ErroHttp(409, 'A2 ainda não tem conversa para retomar: nada foi fechado'));
  let m = montar(recusa);
  await m.r.pedir('ws-2');
  assert.deepEqual(m.feito, [ROTA(2), 'erro Não recomecei. A2 ainda não tem conversa para retomar: nada foi fechado']);
  assert.equal(m.r.saiu('ws-2', 0), false);

  m = montar(recusa);
  const pedido = m.r.pedir('ws-2');
  m.morrer('ws-2');
  await pedido;
  assert.equal(m.feito[1], 'caiu ws-2 1');

  m = montar(() => Promise.reject(new ErroHttp(404, '404 page not found')));
  await m.r.pedir('ws-2');
  assert.equal(m.feito[1], 'erro Para recomeçar a sessão, feche e abra o compasso.');
});

/** Uma pasta de usuário com o registro que o Claude Code mantém do processo. */
function casaCom(t: { after(f: () => void): void }, registro: object, conversa: string) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa ação-'));
  t.after(() => apagarPasta(casa));
  const claude = path.join(casa, '.claude');
  fs.mkdirSync(path.join(claude, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(claude, 'projects', 'C--p'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'sessions', '42.json'), JSON.stringify(registro));
  fs.writeFileSync(path.join(claude, 'projects', 'C--p', 'abc-1.jsonl'), conversa);
  return casa;
}
const RESPOSTA = '{"type":"user"}\n{"type":"assistant"}\n';

test('a conversa de um Claude avulso: a do processo dele, e só com resposta', t => {
  const bom = { pid: 42, sessionId: 'abc-1', startedAt: 10000 };
  const de = (registro: object, conversa = RESPOSTA) => conversaAberta(42, 9000, casaCom(t, registro, conversa));
  assert.equal(de(bom), 'abc-1');
  assert.equal(de(bom, '{"type":"user"}\n'), '', 'depois do /clear');
  assert.equal(de({ ...bom, startedAt: 1000 }), '', 'de outro processo com o mesmo pid');
  assert.equal(de({ ...bom, pid: 7 }), '');
  assert.equal(de({ ...bom, sessionId: '../abc-1' }), '');
  assert.equal(de({ ...bom, sessionId: 'outra' }), '', 'sem o arquivo');
  assert.equal(de({ pid: 42 }), '');
  assert.equal(conversaAberta(43, 0, casaCom(t, bom, RESPOSTA)), '');
});

test('avulso: fecha e abre com --resume no mesmo painel; sem conversa, nada fecha', async t => {
  const casa = casaCom(t, { pid: 42, sessionId: 'abc-1', startedAt: Date.now() + 60000 }, RESPOSTA);
  const exe = path.join(casa, 'claude.exe');
  fs.writeFileSync(exe, '');
  const feito: string[] = [];
  const menu: boolean[] = [];
  let ultimo: AvulsoTela[] = [];
  const a = new Avulsos({
    pasta: casa,
    ptys: {
      abrir: (id: string, _exe: string, args: string[]) => {
        feito.push(`abrir ${id} ${args.join(' ')}`);
        return 42;
      },
      fechar: (id: string) => void feito.push(`fechar ${id}`),
      saida: () => Promise.resolve(),
    } as unknown as Ptys,
    falhas: new Falhas(() => {}),
    estado: e => (ultimo = e.avulsos!),
    aba: id => void feito.push(`aba ${id}`),
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: () => {},
    modo: async (p, doMenu) => {
      menu.push(doMenu);
      return { ...soPadrao(p), permissao: 'bypassPermissions', ...(menu.length > 1 && { modelo: 'opus' }) };
    },
    env: { ...process.env, COMPASSO_APP_CLAUDE: exe, USERPROFILE: casa },
  });
  const p = { tipo: 'claude', modelo: 'haiku', effort: 'low', missao: 'M1' } as const;
  await a.abrir(p);
  assert.deepEqual([ultimo[0].modelo, ultimo[0].effort, !!ultimo[0].desde], ['haiku', 'low', true]);
  assert.equal(a.conversa('v1'), 'abc-1');
  feito.length = 0;
  await a.recomecar('v1');
  const args = `--settings ${soAssinatura({ ...process.env, USERPROFILE: casa })} --dangerously-skip-permissions --model haiku --effort low`;
  assert.deepEqual(feito, ['fechar v1', 'aba v1', `abrir v1 --resume abc-1 ${args}`]);
  assert.deepEqual([ultimo.length, ultimo[0].vivo], [1, true]);
  assert.deepEqual(menu, [true, false], 'recomeçar não é escolher no menu, e fica no modelo com que abriu');

  fs.rmSync(path.join(casa, '.claude', 'sessions', '42.json'));
  feito.length = 0;
  await assert.rejects(a.recomecar('v1'), /ainda não tem conversa para retomar: nada foi fechado/);
  assert.deepEqual(feito, []);
  assert.equal(a.conversa('ws-1'), undefined);
});

test('copiar: do agente, do avulso, vazia, recusada pelo Windows e servidor antigo', async () => {
  let area = ''; // a de transferência, de mentira
  let deixa = true;
  let texto = 'Você:\noi';
  const falha: Error[] = [];
  const rotas: string[] = [];
  const respostas: string[] = [];
  const copiar = copiador({
    servidor: {
      ws: () => 'w s',
      alvo: () => ({ ws: 'w s', agente: 7 }),
      pedir: async (rota: string) => {
        rotas.push(rota);
        if (falha.length) throw falha[0];
        return { texto } as never;
      },
    },
    avulso: id => ({ v1: 'abc-1', v2: '' })[id],
    escrever: async t => {
      if (deixa) area = t;
      return deixa;
    },
    responder: (id, erro) => void respostas.push(`${id}: ${erro}`),
  });
  await copiar('ws-7', false);
  assert.equal(area, texto);
  await copiar('v1', true);
  assert.deepEqual(rotas, [
    '/api/conversa/texto?ws=w+s&ferramentas=&agente=7',
    '/api/conversa/texto?ws=w+s&ferramentas=1&sessao=abc-1',
  ]);
  await copiar('v2', false);
  assert.equal(rotas.length, 2);
  texto = '';
  await copiar('ws-7', false);
  assert.equal(area, 'Você:\noi', 'vazia não apaga o que estava na área');
  [texto, deixa] = ['x', false];
  await copiar('ws-7', false);
  falha.push(new ErroHttp(404, '404 page not found'));
  await copiar('ws-7', false);
  assert.deepEqual(respostas, [
    'ws-7: ',
    'v1: ',
    'v2: Ainda não há conversa para copiar.',
    'ws-7: Ainda não há conversa para copiar.',
    'ws-7: Não copiei: o Windows não liberou a área de transferência. Tente de novo.',
    'ws-7: Para copiar a conversa, feche e abra o compasso.',
  ]);
});
