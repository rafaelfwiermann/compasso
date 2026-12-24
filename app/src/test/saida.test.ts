// Fechar o app: a conta e o texto do aviso, quem responde (a tela ou o Windows) e o que não pergunta.
import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { type AvisoSaida, type EstadoTela, type PassoSaida, type Ponte, validar } from '../comum/ipc';
import { avisoFechar, avisoSaida, Saida as SaidaMain } from '../main/saida';

const estado = (...agentes: [id: string, papel: string, situacao: string][]) =>
  ({
    projeto: 'p',
    caminho: 'c',
    missoes: [{ agentes: agentes.map(([id, papel, situacao]) => ({ id, papel, situacao })) }],
  }) as unknown as EstadoTela;

test('o aviso conta só quem tem processo, por tipo, e diz quem para no meio', () => {
  const e = estado(
    ['ab-1', 'orquestrador', 'trabalhando'],
    ['ab-2', 'ajudante', 'trabalhando'],
    ['ab-3', 'ajudante', 'entregou'],
    ['ab-4', 'ajudante', 'trabalhando'],
    ['ab-5', 'ajudante', 'interrompido'],
  );
  const de = (...vivos: string[]) => avisoSaida(vivos, e).texto;
  assert.deepEqual(avisoSaida(['ab-1'], e), {
    titulo: 'Tem certeza que deseja sair do compasso?',
    texto: '1 orquestrador.',
    acao: 'Encerrar 1 processo',
  });
  assert.equal(avisoSaida(['ab-1', 'ab-3'], e).acao, 'Encerrar 2 processos');
  assert.equal(de('ab-1', 'ab-3'), '1 orquestrador e 1 ajudante.');
  assert.equal(
    de('ab-1', 'ab-2', 'ab-3', 'v1'),
    '1 orquestrador, 2 ajudantes e 1 avulso. 1 ajudante ainda trabalha e para no meio.',
  );
  assert.equal(de('ab-2', 'ab-4', 'v1', 'v2'), '2 ajudantes e 2 avulsos. 2 ajudantes ainda trabalham e param no meio.');
  // sem o estado (a tela "Vamos começar", ou o servidor ainda não respondeu), a conta continua certa
  assert.equal(avisoSaida(['primeira']).texto, '1 terminal.');
});

test('o popup de fechar um projeto conta os dele, e diz quem espera o dono', () => {
  const e = estado(['ab-1', 'orquestrador', 'trabalhando'], ['ab-2', 'ajudante', 'trabalhando']);
  const p = { ws: 'x', nome: 'loja' };
  assert.deepEqual(avisoFechar(p, ['ab-1', 'ab-2', 'v1'], e, 1), {
    ws: 'x',
    titulo: 'Fechar loja?',
    texto: '1 orquestrador, 1 ajudante e 1 avulso. 1 ajudante ainda trabalha e para no meio. 1 precisa de você.',
    acao: 'Encerrar 3 processos',
  });
  // o ajudante ainda na fila, ou todos saíram com o popup à vista
  assert.deepEqual(
    [avisoFechar(p, [], e).texto, avisoFechar(p, [], e).acao],
    ['Nenhum processo aberto agora.', 'Fechar o projeto'],
  );
});

test('sair com dois projetos: a conta soma os dois, com avulsos de mesmo nome', () => {
  const de = (id: string) => estado([id, 'orquestrador', 'trabalhando']).missoes;
  const a = avisoSaida(['aa-1', 'v1', 'bb-1', 'v1'], { missoes: [...de('aa-1'), ...de('bb-1')] });
  assert.deepEqual([a.texto, a.acao], ['2 orquestradores e 2 avulsos.', 'Encerrar 4 processos']);
});

function montar(t: TestContext, vivos = ['v1']) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = {
    vivos,
    naTela: [] as (AvisoSaida | null)[],
    /** Quantas vezes a janela foi trazida à frente. */
    trouxe: 0,
    saiu: 0,
    doWindows: 0,
    /** A resposta no aviso do Windows. */
    windows: (() => {}) as (fechar: boolean) => void,
    falhar: (() => {}) as (e: Error) => void,
    saida: undefined as unknown as SaidaMain,
  };
  m.saida = new SaidaMain({
    vivos: () => m.vivos,
    estado: () => estado(),
    naTela: (a, mudou) => {
      m.naTela.push(a);
      if (a && !mudou) m.trouxe++;
    },
    doWindows: () => {
      m.doWindows++;
      return new Promise((ok, erro) => ([m.windows, m.falhar] = [ok, erro]));
    },
    sair: () => void m.saiu++,
  });
  return m;
}
const assentar = () => new Promise(r => setImmediate(r));

test('sem nada aberto fecha direto, e quem não espera resposta também', t => {
  const m = montar(t, []);
  assert.equal(m.saida.pedir(), true);
  t.mock.timers.reset();
  const w = montar(t);
  w.saida.liberar(); // o Windows desligando, ou o autoteste
  assert.equal(w.saida.pedir(), true);
  assert.deepEqual([...m.naTela, ...w.naTela], []);
});

test('Cancelar não fecha nada, e o próximo pedido pergunta de novo; Fechar fecha uma vez', t => {
  const m = montar(t);
  assert.equal(m.saida.pedir(), false);
  m.saida.passo('vista');
  t.mock.timers.tick(60000);
  assert.equal(m.doWindows, 0, 'com o aviso à vista, o dono tem o tempo que quiser');
  m.saida.passo('cancelar');
  assert.equal(m.saiu, 0);
  assert.equal(m.saida.pedir(), false);
  m.saida.passo('vista');
  m.saida.passo('fechar');
  m.saida.passo('fechar');
  assert.equal(m.saiu, 1);
  assert.equal(m.saida.pedir(), true, 'já confirmado: o fechar da janela passa');
});

test('os processos acabaram com o aviso à vista: o pedido seguinte fecha direto', t => {
  const m = montar(t);
  m.saida.pedir();
  m.saida.passo('vista');
  m.vivos = [];
  assert.equal(m.saida.pedir(), true);
});

test('tela que não responde: um aviso do Windows só, que vale no lugar do dela', async t => {
  const m = montar(t);
  m.saida.pedir();
  t.mock.timers.tick(2999);
  assert.equal(m.doWindows, 0);
  t.mock.timers.tick(1);
  assert.equal(m.doWindows, 1);
  assert.equal(m.naTela.at(-1), null, 'se a tela voltar, a pergunta dela sai');
  assert.equal(m.saida.pedir(), false);
  t.mock.timers.tick(60000);
  assert.equal(m.doWindows, 1, 'pedir de novo não abre outro');
  m.saida.passo('fechar'); // atrasada
  assert.equal(m.saiu, 0);
  m.windows(false);
  await assentar();
  assert.equal(m.saiu, 0);
  // travou depois de mostrar: o pedido seguinte volta a esperar por ela
  m.saida.pedir();
  m.saida.passo('vista');
  m.saida.pedir();
  t.mock.timers.tick(3000);
  assert.equal(m.doWindows, 2);
  m.windows(true);
  await assentar();
  assert.equal(m.saiu, 1);
});

test('nem o aviso do Windows abre: o app não fica preso', async t => {
  const m = montar(t);
  t.mock.method(console, 'error', () => {});
  m.saida.pedir();
  t.mock.timers.tick(3000);
  m.falhar(new Error('sem janela'));
  await assentar();
  assert.equal(m.saiu, 1);
});

test('a conta muda com o aviso à vista: texto e botão vão juntos, sem repetir o que não mudou', t => {
  const m = montar(t, ['v1', 'v2']);
  m.saida.atualizar(); // sem pergunta, nada vai à tela
  m.saida.pedir();
  m.saida.passo('vista');
  m.saida.atualizar();
  m.vivos = ['v1'];
  m.saida.atualizar();
  m.vivos = [];
  m.saida.atualizar();
  assert.deepEqual(
    m.naTela.map(a => [a!.texto, a!.acao]),
    [
      ['2 avulsos.', 'Encerrar 2 processos'],
      ['1 avulso.', 'Encerrar 1 processo'],
      ['Os processos já encerraram.', 'Sair'],
    ],
  );
  m.saida.passo('cancelar');
  m.vivos = ['v1'];
  m.saida.atualizar();
  assert.equal(m.naTela.length, 3);
});

test('um projeto acaba de abrir atrás do aviso: ele vai para a página nova, sem puxar a janela', t => {
  const m = montar(t);
  m.saida.trocouPagina(); // sem pergunta, nada vai à tela
  assert.equal(m.naTela.length, 0);
  m.saida.pedir();
  m.saida.passo('vista');
  m.saida.trocouPagina();
  assert.deepEqual([m.naTela.map(a => a?.texto), m.trouxe], [['1 avulso.', '1 avulso.'], 1]);
  t.mock.timers.tick(3000);
  assert.equal(m.doWindows, 1, 'a página nova também tem de responder');
  m.saida.trocouPagina();
  assert.equal(m.naTela.length, 3, 'com a pergunta do Windows aberta, não há outra');
});

// ---------- a tela ----------

test('na tela: pedir de novo só acerta o texto, fechar a janela cancela, e o Windows a tira', () => {
  const abertas: {
    titulo: string;
    p: { textContent: string };
    botao: { textContent: string };
    fechar: () => void;
    close: () => void;
  }[] = [];
  const Pecas = {
    confirmar(titulo: string, texto: string, acao: string, fechar: () => void) {
      const p = { textContent: texto };
      const botao = { textContent: acao };
      let aoFechar = () => {};
      const d = {
        titulo,
        p,
        botao,
        fechar,
        close: () => aoFechar(),
        querySelector: (s: string) => (s.includes('perigo') ? botao : p),
        addEventListener: (_: string, f: () => void) => (aoFechar = f),
      };
      abertas.push(d);
      return d;
    },
  };
  const fonte = readFileSync(join(__dirname, '../renderer/saida.js'), 'utf8');
  const tela = runInThisContext(`(function (Pecas) {${fonte}\nreturn Saida; })`)(Pecas) as typeof Saida;
  const passos: PassoSaida[] = [];
  let mandar: Parameters<NonNullable<Ponte['aoSaida']>>[0] = () => {};
  tela.ouvir({ saida: p => void passos.push(p), aoSaida: f => void (mandar = f) });
  tela.ouvir({}); // preload antigo

  mandar({ titulo: 'Fechar?', texto: '2 processos', acao: 'Encerrar 2 processos' });
  assert.equal(abertas[0].botao.textContent, 'Encerrar 2 processos');
  mandar({ titulo: 'Fechar?', texto: '1 processo', acao: 'Encerrar 1 processo' });
  assert.deepEqual(
    [abertas.length, abertas[0].p.textContent, abertas[0].botao.textContent],
    [1, '1 processo', 'Encerrar 1 processo'],
  );
  abertas[0].close(); // Esc, × ou Cancelar
  assert.deepEqual(passos, ['vista', 'vista', 'cancelar']);

  mandar({ titulo: 'Fechar?', texto: '1 processo' });
  assert.equal(abertas[1].botao.textContent, 'Fechar'); // lado principal antigo, sem o texto do botão
  abertas[1].fechar();
  abertas[1].close();
  assert.deepEqual(passos.slice(3), ['vista', 'fechar']);

  mandar({ titulo: 'Fechar?', texto: '1 processo' });
  mandar(null);
  assert.deepEqual(passos.slice(5), ['vista', 'cancelar']);
  mandar(null); // sem nada aberto
  assert.equal(abertas.length, 3);
});

test('o que a tela manda é conferido', () => {
  assert.deepEqual(validar('saida', ['fechar']), ['fechar']);
  assert.throws(() => validar('saida', ['sim']), /passo da saida invalido/);
  assert.throws(() => validar('saida', []), /esperava 1/);
});
