// Os workflows (nucleo/workflow_http.go) entre a tela, o lado principal e o servidor: os tipos e a conferência do que chega.
// O texto de um workflow pode ser de fora (um projeto baixado, a proposta de um agente): daqui ele sai com tamanho limitado
// e sem letra invisível. As regras do formato são do servidor.

export type OrigemWorkflow = 'compasso' | 'dono' | 'projeto';
export interface PerguntaWorkflowTela {
  pergunta: string;
  padrao: string; // '': sem padrão
}
export interface PassoTela {
  nome: string;
  area: string;
  quem: string; // ajudante ou orquestrador
  junto: boolean; // ao mesmo tempo que o anterior
  para_cada: string;
  modelo: string; // '': o orquestrador escolhe
  effort: string;
  skills: string[];
  faz: string;
  entrega: string;
  pronto: string[];
  pausa: string; // a pergunta que o dono lê; '': não para
}
/** Um erro ou aviso do servidor. 0: não tem aquele lugar. */
export interface ProblemaTela {
  linha: number;
  pergunta: number;
  passo: number;
  texto: string;
}
export interface WorkflowTela {
  nome: string;
  origem: OrigemWorkflow;
  versao: string; // a que se leu: apagar e desfazer a devolvem
  texto: string; // o YAML
  entrega: string;
  perguntas: PerguntaWorkflowTela[];
  passos: PassoTela[];
  erros: ProblemaTela[]; // com algum, não dá para usar
  avisos: ProblemaTela[];
  encoberto: OrigemWorkflow | ''; // de onde é o de mesmo nome que vale no lugar deste
  novo: boolean; // veio com o projeto, e o dono ainda não o aprovou neste computador
}
export interface PropostaTela extends WorkflowTela {
  versaoAtual: string; // a do workflow que ela muda; '': é um novo
  missao: string; // M1, onde a pergunta está; '': em outro projeto
  pergunta: string; // P12
}
export interface ListaWorkflows {
  itens: WorkflowTela[];
  propostas: PropostaTela[];
  falha: string; // pasta que não deu para ler; o que foi lido vem junto
}
export interface CopiaWorkflowTela {
  id: string;
  quando: string; // ISO: até quando ela valeu
  texto: string;
}

type Alvo = { origem: 'dono' | 'projeto'; nome: string };
export type PedidoWorkflows =
  | { tipo: 'ler' }
  | ({ tipo: 'historico' } & Alvo)
  | ({ tipo: 'apagar'; versao: string } & Alvo)
  | ({ tipo: 'desfazer'; versao: string; id: string } & Alvo) // versao '': tinha sido apagado
  | ({ tipo: 'proposta'; versao: string; versaoAtual: string; ok: boolean; resposta: string } & Alvo)
  /** A pausa, a proposta ou o primeiro uso, pelo código da pergunta. */
  | { tipo: 'pergunta'; missao: string; codigo: string; ok: boolean; resposta: string };
/** null: o servidor não tem workflows (antigo). mudou: o que a tela leu já não vale. */
export type RespostaWorkflows =
  | { lista: ListaWorkflows }
  | { copias: CopiaWorkflowTela[] }
  | { feito: true }
  | { erro: string; mudou: boolean }
  | null;

/** O que o servidor aceita numa resposta do dono; um script comum da tela não importa daqui, e o teste confere. */
export const MAX_RESPOSTA = 2000;

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const letras = (v: unknown, max: number): v is string => typeof v === 'string' && Array.from(v).length <= max;
const casa = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
const VERSAO = /^[0-9a-f]{0,64}$/;

/** O pedido da tela. O erro não repete o conteúdo, que é do dono. */
export function pedidoWorkflows(v: unknown): PedidoWorkflows {
  const p = conferir(v);
  if (!p) throw new Error('pedido de workflow invalido');
  return p;
}
function conferir(v: unknown): PedidoWorkflows | null {
  if (!objeto(v)) return null;
  const { tipo, origem, nome, versao, versaoAtual, id, ok, resposta, missao, codigo } = v;
  if (tipo === 'ler') return { tipo };
  const respondeu = typeof ok === 'boolean' && letras(resposta, MAX_RESPOSTA);
  if (tipo === 'pergunta')
    return respondeu && casa(missao, /^M\d{1,9}$/) && casa(codigo, /^P\d{1,9}$/)
      ? { tipo, missao, codigo, ok, resposta }
      : null;
  if ((origem !== 'dono' && origem !== 'projeto') || !nome || !letras(nome, MAX_NOME)) return null;
  if (tipo === 'historico') return { tipo, origem, nome };
  if (!casa(versao, VERSAO)) return null;
  if (tipo === 'apagar') return { tipo, origem, nome, versao };
  if (tipo === 'desfazer' && casa(id, /^\d{1,20}$/)) return { tipo, origem, nome, versao, id };
  if (tipo === 'proposta' && respondeu && casa(versaoAtual, VERSAO))
    return { tipo, origem, nome, versao, versaoAtual, ok, resposta };
  return null;
}

// Os limites do validador do servidor, com folga: o arquivo com erro chega com o que tiver.
const MAX_NOME = 300;
const MAX_FRASE = 2000;
const MAX_ARQUIVO = 64 * 1024;
const MAX_LISTA = 50;
const MAX_ITENS = 200;

/**
 * Sem controle e sem as marcas que trocam a ordem das letras na tela: com elas, o dono leria uma coisa e o agente, outra.
 * O que passa do limite é cortado à vista.
 */
function limpo(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
const lista = (v: unknown, max = MAX_LISTA): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const objetos = (v: unknown, max?: number) => lista(v, max).filter(objeto);
const textos = (v: unknown) => lista(v).map(t => limpo(t, MAX_FRASE));
const numero = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : 0);
const ORIGENS: readonly unknown[] = ['compasso', 'dono', 'projeto'] satisfies OrigemWorkflow[];
const origemDe = (v: unknown) => (ORIGENS.includes(v) ? (v as OrigemWorkflow) : '');

const problemas = (v: unknown): ProblemaTela[] =>
  objetos(v).map(p => ({
    linha: numero(p.linha),
    pergunta: numero(p.pergunta),
    passo: numero(p.passo),
    texto: limpo(p.texto, MAX_FRASE),
  }));

const passo = (p: Record<string, unknown>): PassoTela => ({
  nome: limpo(p.nome, MAX_NOME),
  area: limpo(p.area, MAX_NOME),
  quem: limpo(p.quem, MAX_NOME),
  junto: p.junto === true,
  para_cada: limpo(p.para_cada, MAX_FRASE),
  modelo: limpo(p.modelo, MAX_NOME),
  effort: limpo(p.effort, MAX_NOME),
  skills: textos(p.skills),
  faz: limpo(p.faz, MAX_FRASE),
  entrega: limpo(p.entrega, MAX_FRASE),
  pronto: textos(p.pronto),
  pausa: limpo(p.pausa, MAX_FRASE),
});

function workflow(v: Record<string, unknown>): WorkflowTela[] {
  const origem = origemDe(v.origem);
  if (!origem) return []; // origem de um servidor mais novo: esta tela não saberia o que fazer com ela
  const w = objeto(v.workflow) ? v.workflow : {};
  const p = objeto(v.problemas) ? v.problemas : {};
  return [
    {
      nome: limpo(v.nome, MAX_NOME),
      origem,
      versao: limpo(v.versao, 64),
      texto: limpo(v.texto, MAX_ARQUIVO),
      entrega: limpo(w.entrega, MAX_FRASE),
      perguntas: objetos(w.perguntas).map(q => ({
        pergunta: limpo(q.pergunta, MAX_FRASE),
        padrao: limpo(q.padrao, MAX_FRASE),
      })),
      passos: objetos(w.passos).map(passo),
      erros: problemas(p.erros),
      avisos: problemas(p.avisos),
      encoberto: origemDe(v.encoberto),
      novo: v.novo === true,
    },
  ];
}

/** As respostas de /api/workflows e /api/workflows/propostas, juntas. */
export function listaRecebida(itens: unknown, propostas: unknown): ListaWorkflows {
  if (!objeto(itens) || !Array.isArray(itens.itens) || !objeto(propostas) || !Array.isArray(propostas.itens))
    throw new Error('O servidor respondeu de um jeito que esta versão não entende. Feche e abra o compasso.');
  return {
    itens: objetos(itens.itens, MAX_ITENS).flatMap(workflow),
    propostas: objetos(propostas.itens, MAX_ITENS).flatMap(p =>
      workflow(p).map(w => ({
        ...w,
        versaoAtual: limpo(p.versao_atual, 64),
        missao: limpo(p.missao, 20),
        pergunta: limpo(p.pergunta, 20),
      })),
    ),
    falha: [...new Set([limpo(itens.erro, MAX_FRASE), limpo(propostas.erro, MAX_FRASE)])].filter(Boolean).join('\n'),
  };
}

export function copiasDoWorkflow(v: unknown): CopiaWorkflowTela[] {
  if (!Array.isArray(v)) throw new Error('resposta do histórico do workflow que não entendi');
  return objetos(v)
    .filter(c => typeof c.id === 'string' && typeof c.quando === 'string')
    .map(c => ({ id: c.id as string, quando: c.quando as string, texto: limpo(c.texto, MAX_ARQUIVO) }));
}
