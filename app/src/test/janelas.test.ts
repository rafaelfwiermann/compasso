// O terminal numa janela própria, com páginas de mentira: a saída vai e volta inteira, cada tecla vale só na página em que o
// terminal está, e o que acontece quando ele, a janela ou o projeto acabam.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgenteTela, EstadoTela, ParaMain } from '../comum/ipc';
import { validar } from '../comum/ipc';
import { Janelas, lugarDaJanela, saiuDaTela } from '../main/janelas';
import { paginaFalsa } from './pagina-falsa';

const agente = (id: string, p: Partial<AgenteTela> = {}) => ({ id, codigo: 'A1', fechado: false, ...p }) as AgenteTela;
const estado = (agentes: AgenteTela[], p = {}) =>
  ({ projeto: 'loja', caminho: 'C:\\loja', missoes: [{ codigo: 'M1', agentes, ...p }] }) as unknown as EstadoTela;
const assentar = () => new Promise(r => setImmediate(r));

function montar() {
  const grade = paginaFalsa();
  const janelas: (ReturnType<typeof paginaFalsa> & { fechar(): void; mostrada: number; fechada: boolean })[] = [];
  let trazido = 0;
  const j = new Janelas(grade.pagina, {
    abrirJanela(fechou) {
      const pg = paginaFalsa();
      const w = Object.assign(pg, { fechar: fechou, mostrada: 0, fechada: false });
      janelas.push(w);
      return { pagina: pg.pagina, mostrar: () => void w.mostrada++, fechar: () => void (w.fechada = true) };
    },
    irAoProjeto: () => void trazido++,
  });
  const chegou: [string, ...unknown[]][] = [];
  for (const canal of ['pty-abrir', 'pty-escrever', 'conversa-copiar'] as const)
    j.receber(canal, (...a) => {
      chegou.push([canal, ...a]);
      if (canal === 'pty-abrir') j.tela.abrir(a[0], true);
    });
  j.enviar('estado', estado([agente('a-1'), agente('a-2')]));
  j.enviar('config', { bypass_orquestrador: true });
  j.enviar('aba-abrir', 'a-1', 'A1', 1);
  j.tela.tamanho('a-1', 80, 24);
  j.enviar('pty-dados', 'a-1', 'um ');
  return { j, grade, janelas, chegou, trazido: () => trazido };
}
type Pg = ReturnType<typeof paginaFalsa>;
/** Tudo o que a página recebeu para o terminal: a saída reposta e a que chegou depois. */
const abrirNa = (pg: Pg, id = 'a-1') => pg.tela('pty-abrir', id, 100, 30);
const dados = (pg: Pg) => pg.de('pty-dados').map(([, d]) => d);
/** Os scripts que repõem a saída, já como texto. */
const repostos = (pg: Pg) => {
  const feitos: string[] = [];
  (pg.pagina.wc as unknown as { executeJavaScript(s: string): Promise<void> }).executeJavaScript = async s =>
    void feitos.push(s);
  return feitos;
};

test('“Abrir Configurações” do ditado, na janela, leva à página do projeto', () => {
  const m = montar();
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  m.janelas[0].tela('voz-ajustes');
  assert.deepEqual([m.trazido(), m.grade.de('voz-ajustes'), m.janelas[0].fechada], [1, [[]], false]);
});

test('leva e traz: a saída vai inteira, nada em dobro, e a grade fica com o lugar', async () => {
  const m = montar();
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  const [w] = m.janelas;
  const naJanela = repostos(w);
  await assentar();
  assert.deepEqual(m.grade.de('aba-fora'), [['a-1', 'A1', 1]]);
  assert.deepEqual(w.de('aba-abrir'), [['a-1', 'A1', 1]]);
  assert.equal(w.de('estado')[0][0].caminho, 'C:\\loja');

  m.j.enviar('pty-dados', 'a-1', 'dois '); // a página nova ainda não pediu a saída
  assert.deepEqual(dados(w), []);
  abrirNa(w);
  await assentar();
  assert.match(naJanela.join(), /um dois /);
  m.j.enviar('pty-dados', 'a-1', 'três ');
  assert.deepEqual(dados(w), ['três ']);
  assert.deepEqual(dados(m.grade), ['um '], 'a grade não recebe o que é da janela');

  const naGrade = repostos(m.grade);
  w.tela('terminal-janela', 'a-1', 'trazer');
  assert.deepEqual([w.fechada, m.trazido(), m.grade.de('aba-ir')], [true, 1, [['a-1']]]);
  m.j.enviar('pty-dados', 'a-1', 'quatro ');
  abrirNa(m.grade);
  await assentar();
  assert.match(naGrade.join(), /um dois três quatro /);
  assert.equal(m.grade.de('aba-abrir').length, 2);
  m.j.enviar('pty-dados', 'a-1', 'cinco');
  assert.deepEqual(dados(m.grade), ['um ', 'cinco']);
});

test('cada terminal só obedece à página em que está', async () => {
  const m = montar();
  m.j.enviar('aba-abrir', 'a-2', 'A2', 1);
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  const [w] = m.janelas;
  await assentar();
  m.grade.tela('pty-escrever', 'a-1', 'da grade');
  m.grade.tela('conversa-copiar', 'a-1', false);
  w.tela('pty-escrever', 'a-2', 'de outro');
  w.tela('terminal-janela', 'a-2', 'abrir');
  assert.deepEqual([m.chegou, m.janelas.length], [[], 1]);
  w.tela('pty-escrever', 'a-1', 'daqui');
  m.grade.tela('pty-escrever', 'a-2', 'dali');
  assert.deepEqual(m.chegou, [
    ['pty-escrever', 'a-1', 'daqui'],
    ['pty-escrever', 'a-2', 'dali'],
  ]);
  w.tela('config-ler');
  assert.deepEqual(w.de('config'), [[{ bypass_orquestrador: true }]]);
  m.grade.tela('terminal-janela', 'a-1', 'abrir'); // o segundo clique
  assert.deepEqual([m.janelas.length, w.mostrada], [1, 1]);
  w.fechar();
  w.tela('pty-escrever', 'a-1', 'atrasada'); // a mensagem da janela que já fechou
  assert.equal(m.chegou.length, 2);
});

test('fechar no X devolve sem chamar o dono; fechar o projeto leva a janela junto', async () => {
  const m = montar();
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  await assentar();
  m.janelas[0].fechar();
  assert.deepEqual([m.trazido(), m.grade.de('aba-ir'), m.grade.de('aba-abrir').length], [0, [], 2]);
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  m.j.fecharTodas();
  m.janelas[1].fechar(); // o Windows avisa depois
  assert.deepEqual([m.janelas[1].fechada, m.grade.de('aba-abrir').length, m.j.paginas()], [true, 2, []]);
  m.j.enviar('pty-dados', 'a-1', 'fim'); // o processo ainda fala antes de sair
  m.j.enviar('pty-saiu', 'a-1', 0);
});

test('acaba, recomeça e some: a janela segue o terminal, e a grade sabe', async () => {
  const m = montar();
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  const [w] = m.janelas;
  await assentar();
  abrirNa(w);
  await assentar();
  m.j.enviar('pty-saiu', 'a-1', 0);
  assert.deepEqual([w.de('pty-saiu'), m.grade.de('pty-saiu')], [[['a-1', 0]], [['a-1', 0]]]);
  m.j.enviar('aba-abrir', 'a-1', 'A1', 1); // recomeçou: continua na janela
  assert.deepEqual([w.de('aba-abrir').length, m.grade.de('aba-fora').length], [2, 2]);
  m.j.enviar('erro', 'Não recomecei. Tente de novo.');
  assert.equal(w.de('erro').length, 1);
  m.j.enviar('estado', estado([agente('a-1', { situacao: 'entregou' })]));
  assert.equal(w.fechada, false, 'entregar não fecha');
  m.j.enviar('estado', estado([agente('a-1', { fechado: true })]));
  assert.deepEqual([w.fechada, m.grade.de('aba-abrir').length], [true, 1]);

  const n = montar();
  n.grade.tela('terminal-janela', 'a-1', 'abrir');
  n.j.tela.tirar('a-1'); // o × de um avulso
  assert.equal(n.janelas[0].fechada, true);
  n.grade.tela('terminal-janela', 'a-1', 'abrir');
  assert.equal(n.janelas.length, 1, 'não há mais o que levar');
});

test('a recarga da tela do projeto repõe o lugar, e não o terminal', async () => {
  const m = montar();
  m.grade.tela('terminal-janela', 'a-1', 'abrir');
  await assentar();
  const { tela } = m.grade.pagina;
  tela.prender();
  m.j.enviar('pty-saiu', 'a-1', 3); // com a página fora
  tela.repor();
  assert.deepEqual(
    [m.grade.de('aba-abrir').length, m.grade.de('aba-fora').length, m.grade.de('pty-saiu')],
    [1, 2, [['a-1', 3]]],
  );
});

test('a janela que não carrega devolve o terminal e diz', async () => {
  const m = montar();
  const erro = console.error;
  console.error = () => {};
  try {
    const criar = m.janelas.push.bind(m.janelas);
    m.janelas.push = w => {
      (w.pagina.wc as unknown as { loadFile(): Promise<void> }).loadFile = async () =>
        Promise.reject(new Error('sumiu'));
      return criar(w);
    };
    m.grade.tela('terminal-janela', 'a-1', 'abrir');
    await assentar();
  } finally {
    console.error = erro;
  }
  assert.deepEqual([m.janelas[0].fechada, m.grade.de('aba-abrir').length], [true, 2]);
  assert.match(m.grade.de('erro')[0][0], /não abriu/);
});

test('saiu da tela: fechado ou com a missão arquivada; quem ainda não está no estado, não', () => {
  assert.equal(saiuDaTela(estado([agente('a-1')]), 'a-1'), false);
  assert.equal(saiuDaTela(estado([]), 'a-1'), false);
  assert.equal(saiuDaTela(estado([agente('a-1', { fechado: true })]), 'a-1'), true);
  assert.equal(saiuDaTela(estado([agente('a-1')], { arquivada: true }), 'a-1'), true);
});

test('a janela abre onde estava; sem o monitor, no principal; e nunca em cima de outra', () => {
  const principal = { x: 0, y: 0, width: 1920, height: 1040 };
  const outra = { x: -1536, y: 0, width: 1536, height: 824 };
  const guardado = { x: -1400, y: 100, width: 1000, height: 600, maximizada: true };
  assert.deepEqual(lugarDaJanela(guardado, [principal, outra], []), guardado);
  assert.deepEqual(lugarDaJanela(guardado, [principal], []), { ...guardado, x: 460, y: 220 });
  const meio = { x: 480, y: 200, width: 960, height: 640, maximizada: false };
  for (const ruim of [undefined, null, 'x', {}, { x: 'a', width: -5, height: 3 }])
    assert.deepEqual(lugarDaJanela(ruim, [principal], []), meio, JSON.stringify(ruim));
  assert.deepEqual(lugarDaJanela(undefined, [principal], [meio]), { ...meio, x: 512, y: 232 });
  assert.deepEqual(lugarDaJanela(undefined, [principal], [meio, { ...meio, x: 512, y: 232 }]).x, 544);
  // maior que o monitor que sobrou
  const grande = { x: 5000, y: 0, width: 3000, height: 2000 };
  assert.deepEqual(lugarDaJanela(grande, [principal], []), { ...principal, maximizada: false });
  // a barra ficou abaixo da tela: não daria para arrastar
  assert.equal(lugarDaJanela({ ...guardado, x: 100, y: 1030 }, [principal], []).y, 220);
});

test('a mensagem da tela é conferida', () => {
  const ok: ParaMain['terminal-janela'] = ['a-1', 'trazer'];
  assert.deepEqual(validar('terminal-janela', ok), ok);
  for (const ruim of [['a-1'], ['a-1', 'fechar'], ['../x', 'abrir'], [1, 'abrir'], ['a-1', 'abrir', 1]])
    assert.throws(() => validar('terminal-janela', ruim), JSON.stringify(ruim));
});
