// As telas dos workflows com um DOM de mentira e um servidor de mentira, para os testes delas.
import assert from 'node:assert/strict';
import { validar, type AgenteTela, type MissaoTela, type PerguntaTela } from '../comum/ipc';
import type { PassoTela, PedidoWorkflows, PropostaTela, RespostaWorkflows, WorkflowTela } from '../comum/workflows';
import { documento, El, focar, guardado } from './dom-falso';
import { carregar } from './carregar';

export interface JanelaFalsa {
  titulo: string;
  el: El;
  aberta: boolean;
  acoes: { texto: string; fazer: () => unknown }[];
}
export const sessao = new Map<string, string>();
export const local = new Map<string, string>(); // o que fica depois de fechar o app
export const janelas: JanelaFalsa[] = [];
type ItemDeMenu = { texto: string; fazer: () => void };
export const menus: ItemDeMenu[][] = [];
export const avisos: string[] = [];
/** O que foi para a caixa da Conversa: missão e texto. */
export const deixados: string[][] = [];
export const prazos: { f: () => void; ms: number }[] = [];
const SCRIPTS = [
  'agentes',
  'marcas',
  'pecas-menu',
  'pecas',
  'pedidos-numerados',
  'workflows-pedidos',
  'workflow-regras',
  'pergunta-ok',
  'abrir',
].concat([
  'tabela-regras',
  'config-tabela-linha',
  'workflow-passos',
  'workflow-editor-regras',
  'workflow-editor-passo',
  'workflow-editor-partes',
  'workflow-editor',
  'workflows-lista',
  'config-workflows',
  'conversa-caixa',
  'usar-workflow',
]);
/** Os scripts de verdade; só a janela, que é do navegador, vira uma lista. */
const montar = carregar(
  SCRIPTS,
  '{ ConfigWorkflows, PerguntaOk, PedidosWorkflows, UsarWorkflow, EditorRegras, WorkflowRegras }',
  ['window', 'document', 'ponte', 'novaJanela', 'novoMenu', 'setTimeout', 'clearTimeout'],
  {
    campos: true,
    depois: `Pecas.janela = (titulo, corpo, acoes) => novaJanela(titulo, Pecas.h('dialog', null, corpo, Pecas.h('button', { type: 'submit' }, acoes[0]?.texto)), acoes);
  Pecas.menu = (ancora, itens) => novoMenu(itens);
  Pecas.confirmar = (titulo, texto, acao, fazer) => novaJanela(titulo, Pecas.h('dialog', null, texto), [{ texto: acao, fazer }]);`,
  },
);
type Scripts = {
  ConfigWorkflows: typeof ConfigWorkflows;
  PerguntaOk: typeof PerguntaOk;
  PedidosWorkflows: typeof PedidosWorkflows;
  UsarWorkflow: typeof UsarWorkflow;
  EditorRegras: typeof EditorRegras;
  WorkflowRegras: typeof WorkflowRegras;
};
function novaJanela(titulo: string, el: El, acoes: JanelaFalsa['acoes']) {
  const j: JanelaFalsa = { titulo, el, acoes, aberta: true };
  el.close = () => (j.aberta = false);
  janelas.push(j);
  return el;
}

export const passo = (nome: string, mais: Partial<PassoTela> = {}): PassoTela => ({
  ...{ nome, area: 'analise', quem: '', junto: false, para_cada: '', modelo: 'haiku', effort: 'low', skills: [] },
  ...{ faz: 'Escrever.', entrega: '', pronto: ['tem 3 frases'], pausa: '' },
  ...mais,
});
export const wf = (nome: string, mais: Partial<WorkflowTela> = {}): WorkflowTela => ({
  ...{ nome, origem: 'dono', versao: 'a1', texto: `nome: ${nome}`, entrega: 'Um texto.', perguntas: [] },
  ...{ passos: [passo('Um', { pausa: 'Posso?' })], erros: [], avisos: [], encoberto: '' },
  ...mais,
});
export const TESTE = wf('Teste rápido', { origem: 'compasso' });
export const orquestrador = (mais: Partial<AgenteTela> = {}) =>
  ({
    ...{ id: 'ab-1', codigo: 'O1', papel: 'orquestrador', situacao: 'trabalhando', precisa: false },
    ...{ anterior: false, fechado: false },
    ...mais,
  }) as AgenteTela;
export const missao = (perguntas: PerguntaTela[] = [], mais: Partial<MissaoTela> = {}): MissaoTela => ({
  ...{ codigo: 'M1', nome: 'Horta', atual: true, aberta: true, agentes: [orquestrador()], frentes: [], perguntas },
  ...mais,
});
export const pergunta = (codigo: string, tipo: 'pausa' | 'workflow', texto = 'Posso juntar?'): PerguntaTela => ({
  ...{ codigo, texto, vence: '', por: '', soDono: true, tipo },
});

export const passar = () => new Promise(r => setImmediate(r)); // as promessas já resolvidas andam
/** Entre um teste e outro: nada guardado, nenhuma janela. */
export function limpar() {
  sessao.clear();
  local.clear();
  janelas.length = menus.length = avisos.length = deixados.length = prazos.length = 0;
  documento.body.replaceChildren();
  focar(null);
}

/** servidor: a resposta a cada pedido; o que a tela manda passa pela validação de verdade. */
export function abrir(
  servidor: (p: PedidoWorkflows) => RespostaWorkflows | undefined,
  {
    ponteAntiga = false,
    naFrente = (): boolean => true,
    usar = undefined as Parameters<typeof ConfigWorkflows.criar>[0]['usar'] | undefined,
  } = {},
) {
  const pedidos: PedidoWorkflows[] = [];
  const numeros: number[] = [];
  const usados: string[] = [];
  const sumiu: boolean[] = [];
  let responder: (n: number, r: RespostaWorkflows) => void = () => {};
  const ouvem: ((e: { missoes: MissaoTela[]; caminho?: string }) => void)[] = [];
  const ponte = {
    aoEstado: (f: (typeof ouvem)[number]) => void ouvem.push(f),
    ...(!ponteAntiga && {
      workflows: (n: number, p: PedidoWorkflows) => {
        const [, valido] = validar('workflows', [n, JSON.parse(JSON.stringify(p))]);
        pedidos.push(valido);
        numeros.push(n);
        const r = servidor(valido);
        if (r !== undefined) responder(n, r);
      },
      aoWorkflows: (f: typeof responder) => void (responder = f),
    }),
  };
  const janela = { sessionStorage: guardado(sessao), localStorage: guardado(local) };
  const relogio = (f: () => void, ms = 0) => (ms ? prazos.push({ f, ms }) : setImmediate(f));
  const s = montar(
    janela,
    documento,
    ponte,
    novaJanela,
    (i: ItemDeMenu[]) => menus.push(i),
    relogio,
    () => {},
  ) as Scripts;
  const pedir = s.PedidosWorkflows.criar(ponte as never);
  s.PerguntaOk.ligar({
    pedir,
    avisar: m => void avisos.push(m),
    verPassos: () => {},
    deixar: (...a) => void deixados.push(a),
  });
  const pagina = s.ConfigWorkflows.criar(
    { pedir, usar: usar ?? (w => void usados.push(w.nome)) },
    x => sumiu.push(x),
    x => void avisos.push(x),
    naFrente,
  );
  const raiz = pagina.pagina[0] as unknown as El;
  documento.body.append(raiz);
  const botao = (nome: string, de = raiz) =>
    de.todos().find(e => e.tag === 'button' && (e.getAttribute('aria-label') === nome || e.textContent === nome));
  return {
    ...{ s, pagina, raiz, pedidos, usados, sumiu, botao, categoria: s.ConfigWorkflows.categoria },
    /** A resposta que o servidor segurou (devolvendo undefined). */
    responder: (r: RespostaWorkflows) => responder(numeros.at(-1)!, r),
    estado: (m: MissaoTela, caminho = 'C:\\exemplo\\horta') => ouvem.forEach(f => f({ missoes: [m], caminho })),
    clicar: async (nome: string, de = raiz, detail = 1) => {
      const b = botao(nome, de);
      assert.ok(b, `sem o botão ${nome}: ${de.textContent}`);
      (b.onclick as (e: object) => void)({ detail });
      await passar();
    },
    ler: async () => {
      pagina.ler();
      await passar();
    },
  };
}
export const lista = (itens: WorkflowTela[], propostas: PropostaTela[] = []) => ({
  lista: { itens, propostas, falha: '' },
});
export const proposta = (mais: Partial<PropostaTela> = {}): PropostaTela => ({
  ...wf('Jornal', { versao: 'b2', passos: [passo('Um'), passo('Gravar', { area: 'registro' })] }),
  ...{ versaoAtual: 'a1', missao: 'M1', pergunta: 'P4', quem: 'A3' },
  avisos: [{ linha: 0, pergunta: 0, passo: 2, texto: 'grava sem o seu ok' }],
  ...mais,
});
