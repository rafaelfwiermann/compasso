// O botão "Começar" do Início e a escolha do time, com um DOM e um servidor de mentira.
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { ItemTime, ListaTimes, RespostaComeco, RespostaTimes, TimeDesta } from '../comum/times';
import { comecarComTime } from '../main/time-comecar';
import { ErroHttp } from '../main/pedido';
import { documento, El, focar, guardado } from './dom-falso';
import { carregar } from './carregar';

const montar = carregar(
  [
    ...['agentes', 'marcas', 'pecas-menu', 'pecas', 'pedidos-numerados', 'times-pedidos', 'abrir', 'tabela-regras'],
    ...['config-tabela-linha', 'times-regras', 'time-editor-membro', 'usar-time', 'inicio-time', 'inicio'],
  ],
  '{ Inicio, InicioTime, UsarTime }',
  ['window', 'document'],
  { campos: true },
) as (j: object, d: object) => { Inicio: typeof Inicio; InicioTime: typeof InicioTime; UsarTime: typeof UsarTime };

const sessao = new Map<string, string>();
beforeEach(() => {
  // o prazo de 30 s da missão pedida, se ficar armado de verdade, segura o processo do teste até vencer
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  sessao.clear();
  documento.body.replaceChildren();
  focar(null);
});
const passar = () => new Promise(r => setImmediate(r));

const membro = (nome: string, mais: object = {}) => ({
  ...{ nome, faz: 'Escrever.', cli: 'claude', modelo: 'sonnet', effort: 'high', depois: false },
  ...{ muda: [], skills: [], agente: '', mcps: [], ...mais },
});
const item = (
  versao = 'a1',
  membros = [membro('Textos'), membro('Visual'), membro('Fim', { depois: true })],
): ItemTime => ({
  ...{ chave: 'site', versao, erro: '', aqui: true },
  time: {
    ...{ nome: 'Site', serve: 'Um site.', projeto: '', orquestrador: { modelo: 'opus', effort: 'high' } },
    membros,
  },
});
const lista = (itens: ItemTime[], mais: Partial<ListaTimes> = {}): RespostaTimes => ({
  lista: {
    ...{ itens, propostas: [], exemplo: null, projeto: 'C:\\p', tokens: 33000, skills: [], mcps: [] },
    ...{ desligadas: {}, comeca: true, espera: '', falha: '', ...mais },
  },
});

/** times: a resposta de cada leitura; comeco: a da missão com time, quando o teste a der. */
function abrir(times: () => RespostaTimes = () => lista([]), sabe = true) {
  const { Inicio } = montar({ sessionStorage: guardado(sessao), localStorage: guardado(new Map()) }, documento);
  const raiz = new El('section');
  raiz.classList = { add() {} };
  documento.body.replaceChildren(raiz);
  const criadas: string[] = [];
  const comTime: { nome: string; objetivo: string; time: TimeDesta; responder(r: RespostaComeco): void }[] = [];
  const editados: string[] = [];
  const avisos: string[] = [];
  const trazidas: string[] = [];
  const tela = Inicio.criar(raiz as unknown as HTMLElement, {
    ...{ continuar() {}, abrirTerminais() {}, mapa() {}, vivo: () => false },
    trazer: codigo => void trazidas.push(codigo),
    criar: nome => void criadas.push(nome),
    criarComTime: (nome, objetivo, time) =>
      new Promise(responder =>
        comTime.push({ ...{ nome, objetivo, responder }, time: JSON.parse(JSON.stringify(time)) }),
      ),
    times: { pedir: async () => times(), sabe, editar: k => editados.push(k) },
    avisar: t => avisos.push(t),
  });
  const form = raiz.querySelector('form')!;
  const achar = (k: string) => raiz.todos().find(e => e.getAttribute('data-k') === k);
  return {
    ...{ tela, raiz, criadas, comTime, editados, avisos, trazidas, achar },
    comecar: form.querySelectorAll('button').at(-1)!,
    enviar: () => (form.onsubmit as (e: object) => void)({ preventDefault() {} }),
    estado: (missoes: string[] = []) =>
      tela.desenhar({
        ...{ projeto: 'p', caminho: 'C:\\p' },
        missoes: missoes.map((nome, i) => ({
          ...{ codigo: `M${i + 1}`, nome, atual: false, aberta: false, agentes: [], frentes: [], perguntas: [] },
        })) as unknown as MissaoTela[],
      }),
    clicar(k: string) {
      assert.ok(achar(k), `sem o ${k}: ${raiz.textContent}`);
      (achar(k)!.onclick as (e: object) => void)({});
    },
    trocar(k: string, valor: string | boolean) {
      const el = achar(k);
      assert.ok(el, `sem o ${k}: ${raiz.textContent}`);
      Object.assign(el, typeof valor === 'string' ? { value: valor } : { checked: valor });
      (el.onchange as (e: object) => void)({ target: el });
    },
  };
}
const escrito = () => sessao.set('compasso.inicio', JSON.stringify({ pedido: 'Arrumar o login' }));
/** O Início com o pedido escrito, a lista lida e o time escolhido. */
async function comSite(times?: () => RespostaTimes) {
  escrito();
  const t = abrir(times ?? (() => lista([item()])));
  t.estado();
  await passar();
  t.trocar('quem-faz', 'site');
  return t;
}

test('"Começando…" segue aceso e não deixa pedir duas vezes; sem resposta, o botão volta', () => {
  escrito();
  const { tela, criadas, comecar, enviar, estado } = abrir();

  assert.equal(comecar.disabled, true, 'sem estado do servidor não há o que pedir');
  estado();
  assert.deepEqual([comecar.disabled, comecar.textContent], [false, 'Começar']);
  enviar();
  enviar();
  assert.deepEqual(criadas, ['Arrumar o login']);
  assert.deepEqual(
    [comecar.disabled, comecar.attrs['aria-disabled'], comecar.textContent],
    [false, 'true', 'Começando…'],
  );
  mock.timers.tick(30000);
  assert.deepEqual([comecar.attrs['aria-disabled'], comecar.textContent], [undefined, 'Começar']);
  enviar();
  assert.equal(criadas.length, 2);
  tela.soltar(); // o servidor recusou
  assert.equal(comecar.attrs['aria-disabled'], undefined);
});

test('sem time que valha aqui, ou com versão antiga de um dos lados, o Início é o de sempre', async () => {
  const deLa = { ...item(), aqui: false };
  const comErro = { ...item(), erro: 'não li' };
  for (const [nome, times, sabe] of [
    ['nenhum salvo', () => lista([]), true],
    ['de outro projeto, ou com erro', () => lista([deLa, comErro]), true],
    ['servidor antigo', () => lista([item()], { comeca: false }), true],
    ['sem a página Times', () => null, true],
    ['preload antigo', () => lista([item()]), false],
  ] as [string, () => RespostaTimes, boolean][]) {
    escrito();
    const t = abrir(times, sabe);
    t.estado();
    await passar();
    assert.ok(t.raiz.querySelector('.time-quem')!.hidden && t.raiz.querySelector('.time-inicio')!.hidden, nome);
    t.enviar();
    assert.deepEqual([t.criadas.length, t.comTime.length], [1, 0], nome);
  }
});

test('escolhido o time, a placa vem recolhida com quem vem e o gasto; dois cliques, um pedido; nasceu, tudo limpa', async () => {
  const t = await comSite();
  assert.match(t.raiz.textContent, /2 abrem já, 1 entra depois · cerca de 70 mil tokens para abrir\./);
  assert.equal(t.raiz.querySelector('.time-lista'), null);
  t.enviar();
  t.enviar();
  t.tela.soltar(); // o erro de outra coisa não solta este
  t.enviar();
  assert.deepEqual([t.comTime.length, t.criadas.length, t.comecar.textContent], [1, 0, 'Começando…']);
  const { nome, objetivo, time } = t.comTime[0];
  assert.deepEqual([nome, objetivo, time.chave, time.versao], ['Arrumar o login', 'Arrumar o login', 'site', 'a1']);
  assert.deepEqual(time.membros[2], { nome: 'Fim', cli: 'claude', modelo: 'sonnet', effort: 'high', depois: true });
  t.estado(['Arrumar o login']); // o estado chega antes da resposta
  t.comTime[0].responder({ feito: true });
  await passar();
  assert.deepEqual([t.comecar.textContent, t.raiz.querySelector('.time-placa')], ['Começar', null]);
  assert.equal(JSON.parse(sessao.get('compasso.inicio')!).pedido, '');
});

test('só desta vez: quem vem, com o quê e quando; volta ao time; o que impede desliga o botão e diz por quê', async () => {
  const t = await comSite();
  t.clicar('detalhe');
  t.clicar('mudar:0');
  t.trocar('modelo:0', 'opus');
  t.trocar('depois:0', 'depois');
  t.trocar('vem:2', false);
  t.clicar('mudar:orq');
  t.trocar('effort:orq', 'low');
  assert.match(t.raiz.textContent, /Mudou só para desta vez\./);
  t.enviar();
  const { orquestrador, membros } = t.comTime[0].time;
  assert.deepEqual(orquestrador, { modelo: 'opus', effort: 'low' });
  assert.deepEqual(
    membros.map(m => [m.nome, m.modelo, m.depois]),
    [
      ['Textos', 'opus', true],
      ['Visual', 'sonnet', false],
    ],
  );
  t.comTime[0].responder({ erro: 'x', membro: '', mudou: false });
  await passar();
  t.trocar('vem:1', false);
  assert.match(t.raiz.textContent, /pelo menos 2 membros/);
  t.trocar('vem:2', true); // sobram dois, e os dois entram depois
  assert.match(t.raiz.textContent, /Alguém tem de entrar já\./);
  assert.equal(t.comecar.disabled, true);
  t.clicar('voltar-time');
  assert.equal(t.comecar.disabled, false);
  assert.doesNotMatch(t.raiz.textContent, /Mudou só para desta vez/);
  t.clicar('editar-time');
  assert.deepEqual(t.editados, ['site']);
});

test('IA desligada: a lista já vem aberta, com o motivo no membro; tirar ou trocar resolve', async () => {
  const doCodex = item('a1', [membro('Textos'), membro('Visual'), membro('Olhar', { cli: 'codex', modelo: 'gpt-9' })]);
  const t = await comSite(() => lista([doCodex], { desligadas: { codex: 'O Codex está desligado.' } }));
  assert.match(t.raiz.textContent, /O Codex está desligado\..*Olhar não pode abrir assim/);
  assert.equal(t.comecar.disabled, true);
  t.trocar('vem:2', false);
  assert.equal(t.comecar.disabled, false);
  const vazio = item('a1', [membro('Textos'), membro('Olhar', { cli: 'codex', modelo: '' })]); // Codex sem modelo que se conheça
  const semModelo = await comSite(() => lista([vazio]));
  assert.match(semModelo.raiz.textContent, /Escolha o modelo de Olhar\./);
  assert.equal(semModelo.comecar.disabled, true);
  const semClaude = await comSite(() => lista([item()], { desligadas: { claude: 'O Claude está desligado.' } }));
  assert.match(semClaude.raiz.textContent, /O orquestrador é sempre o Claude Code\. O Claude está desligado\./);
  const teto = await comSite(() => lista([item()], { espera: 'as 5 horas do Claude estão em 92%' }));
  assert.match(teto.raiz.textContent, /As 5 horas do Claude estão em 92%\. Os 2 membros em Claude esperam na fila\./);
  assert.equal(teto.comecar.disabled, false, 'eles esperam, e a missão começa');
});

test('a recusa fica no membro, com o teclado nele, e o pedido continua; escrever de novo a tira', async () => {
  const t = await comSite();
  t.enviar();
  t.comTime[0].responder({
    erro: 'nada foi aberto: Visual não pode abrir: a skill x sumiu',
    membro: 'Visual',
    mudou: false,
  });
  await passar();
  const erro = t.raiz.querySelectorAll('.p-erro').find(e => e.textContent)!;
  assert.match(erro.textContent, /^Nada foi aberto: Visual não pode abrir: a skill x sumiu\. Mude-o só desta vez/);
  assert.equal(documento.activeElement?.getAttribute('data-k'), 'mudar:1');
  assert.deepEqual([t.comecar.disabled, t.comecar.textContent], [false, 'Começar']);
  const texto = t.raiz.querySelector('textarea')!;
  assert.equal(texto.value, 'Arrumar o login');
  (texto.oninput as () => void)();
  assert.doesNotMatch(t.raiz.textContent, /não pode abrir/);
  // nasceu, e depois algo falhou: o aviso não depende de o Início estar à vista
  t.enviar();
  t.estado(['Arrumar o login']);
  t.comTime[1].responder({ erro: 'a missão M1 nasceu, mas', membro: '', mudou: false });
  await passar();
  assert.deepEqual(t.avisos, ['a missão M1 nasceu, mas']);
});

test('a recarga não perde o escolhido; o time mudado ou apagado no meio avisa, e o pedido não vai sem ele', async () => {
  let agora: RespostaTimes = lista([item()]);
  const t = await comSite(() => agora);
  t.clicar('detalhe');
  t.trocar('vem:2', false);
  const volta = abrir(() => agora);
  volta.estado();
  assert.equal(volta.comecar.disabled, true, 'a lista ainda não veio: não começa sem o time');
  assert.match(volta.raiz.textContent, /Lendo o time…/);
  await passar();
  volta.enviar();
  assert.deepEqual(
    volta.comTime[0].time.membros.map(m => m.nome),
    ['Textos', 'Visual'],
  );
  // o servidor diz que mudou, e a lista é lida de novo
  agora = lista([item('b2')]);
  volta.comTime[0].responder({ erro: 'nada foi aberto: o time mudou', membro: '', mudou: true });
  await passar();
  await passar();
  assert.match(
    volta.raiz.textContent,
    /O time "Site" foi mudado\. Confira quem vem: o que você trocou só desta vez saiu\./,
  );
  volta.enviar();
  assert.deepEqual([volta.comTime[1].time.versao, volta.comTime[1].time.membros.length], ['b2', 3]);
  agora = lista([]);
  volta.comTime[1].responder({ erro: 'nada foi aberto: o time não existe mais', membro: '', mudou: true });
  await passar();
  await passar();
  assert.match(volta.raiz.textContent, /O time "Site" não vale mais neste projeto/);
  assert.equal(volta.comecar.disabled, false);
  // a leitura que falha não troca o time por nada
  agora = lista([item()]);
  const falha = await comSite(() => agora);
  agora = { erro: 'sem disco', mudou: false };
  const outra = abrir(() => agora);
  outra.estado();
  await passar();
  assert.match(outra.raiz.textContent, /Não consegui ler os times\. sem disco/);
  assert.equal(outra.comecar.disabled, true);
  outra.trocar('quem-faz', '');
  assert.equal(outra.comecar.disabled, false);
  assert.ok(falha);
});

test('Usar: o time já vem escolhido; o recado da Home vale só para o projeto dele e por pouco tempo', async () => {
  escrito();
  const t = abrir(() => lista([item()]));
  t.estado();
  t.tela.usarTime('site');
  await passar();
  assert.ok(t.raiz.querySelector('.time-placa'));
  t.tela.usarTime('sumiu');
  await passar();
  assert.match(t.raiz.textContent, /Esse time não vale mais neste projeto/);

  const { UsarTime } = montar({ sessionStorage: guardado(sessao) }, documento);
  const recado = JSON.stringify({ caminho: 'C:\\Projetos\\Loja\\', chave: 'site', ate: 100 });
  assert.equal(UsarTime.paraCa(recado, 'c:\\projetos\\loja', 99), 'site');
  for (const [guardada, pasta, hora] of [
    [recado, 'c:\\projetos\\loja', 100],
    [recado, 'c:\\projetos\\outra', 1],
    ['{', 'c:\\projetos\\loja', 1],
    [null, 'c:\\projetos\\loja', 1],
  ] as [string | null, string, number][])
    assert.equal(UsarTime.paraCa(guardada, pasta, hora), '');
});

test('o lado principal devolve a recusa inteira: o membro, e se a lista já não vale', async () => {
  const time = { chave: 'site', versao: 'a1', orquestrador: { modelo: 'opus', effort: 'high' }, membros: [] };
  const com = async (falha?: Error) => {
    let veio: RespostaComeco = null;
    const servidor = {
      conectar: async () => {},
      abrirOrquestrador: async (p: object) => {
        assert.deepEqual(p, { missao: 'Padaria', objetivo: 'um site', time });
        if (falha) throw falha;
      },
    };
    await comecarComTime(servidor, (_n, r) => (veio = r))(1, 'Padaria', 'um site', time);
    return veio as RespostaComeco;
  };
  assert.deepEqual(await com(), { feito: true });
  assert.deepEqual(await com(new ErroHttp(409, 'não', { erro: 'não', membro: 'Textos' })), {
    ...{ erro: 'não', membro: 'Textos', mudou: true },
  });
  assert.match(((await com(new ErroHttp(503, 'saindo'))) as { erro: string }).erro, /não respondeu|respond/);
});

test('nome de missão arquivada: a recusa no lugar, com "Trazer de volta"; trazida, o botão vira "Abrir"', () => {
  sessao.clear();
  const t = abrir();
  const [pedido, nome] = [t.raiz.querySelector('textarea')!, t.raiz.querySelector('input')!];
  const trazer = () => t.raiz.querySelectorAll('button').find(b => b.textContent === 'Trazer de volta')!;
  const recado = () => t.raiz.querySelector('#inicio-aviso')!.textContent;
  const estado = (arquivada: boolean) => {
    const m = { codigo: 'M2', nome: 'Cobrança', atual: false, aberta: false, agentes: [], frentes: [], perguntas: [] };
    const listas = { missoes: arquivada ? [] : [m], arquivadas: arquivada ? [m] : [] };
    t.tela.desenhar({ projeto: 'p', caminho: 'C:\\p', ...listas } as unknown as EstadoSeparado);
  };
  estado(true);
  assert.ok(trazer().hidden);
  pedido.value = 'arrumar a cobrança';
  (pedido.oninput as () => void)();
  nome.value = 'cobrança';
  (nome.oninput as () => void)();
  assert.equal(recado(), 'A M2, "Cobrança", está arquivada. Traga de volta ou escolha outro nome.');
  assert.deepEqual([trazer().hidden, t.comecar.disabled], [false, true]);
  t.enviar();
  assert.deepEqual(t.criadas, []);
  assert.deepEqual(documento.querySelectorAll('dialog'), []);

  trazer().focus();
  (trazer().onclick as () => void)();
  assert.deepEqual(t.trazidas, ['M2']);
  estado(false);
  assert.deepEqual([trazer().hidden, t.comecar.textContent, documento.activeElement], [true, 'Abrir a M2', t.comecar]);
  assert.equal(pedido.value, 'arrumar a cobrança'); // o pedido continua
});
