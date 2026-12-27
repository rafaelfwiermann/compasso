// Os times (nucleo/times_http.go) entre a tela, o lado principal e o servidor: os tipos e a conferência do que chega. Um time
// pode ter vindo da proposta de um agente: o texto dele sai daqui sem letra invisível e com tamanho limitado. As regras de
// cada campo são do servidor, que diz o membro e o campo.

export interface OrqTime {
  modelo: string;
  effort: string;
}
export interface MembroTela {
  nome: string;
  faz: string;
  cli: string; // claude ou codex
  modelo: string;
  effort: string;
  depois: boolean;
  muda: string[];
  skills: string[];
  agente: string; // a tela não o mostra; vai e volta, para não se perder ao salvar
  mcps: string[];
}
export interface TimeTela {
  nome: string;
  serve: string;
  projeto: string; // '': aparece em todos
  orquestrador: OrqTime;
  membros: MembroTela[];
}
export interface ItemTime {
  chave: string; // o nome do arquivo
  versao: string; // a que se leu: gravar e apagar a devolvem; '': o arquivo não foi lido
  time: TimeTela;
  erro: string;
  aqui: boolean; // aparece no projeto aberto; na Home, nunca
}
export interface PropostaTime extends ItemTime {
  versaoAtual: string; // a do time que ela muda; '': é um novo
  missao: string; // M1; '': a pergunta está em outro projeto
  pergunta: string; // P12
  quem: string; // O2; '': não se sabe
}
export interface ListaTimes {
  itens: ItemTime[];
  propostas: PropostaTime[];
  /** O que se oferece para começar; null: não veio. */
  exemplo: TimeTela | null;
  projeto: string; // o caminho do projeto aberto; '': nenhum (a Home)
  tokens: number; // o que um membro em Claude gasta só para abrir; 0: não se sabe
  skills: string[];
  mcps: string[];
  /** Por que a IA não abre membro, por cli; sem a chave, abre. */
  desligadas: Record<string, string>;
  /** O servidor começa uma missão com um time. Falta no antigo, e aí a tela não oferece. */
  comeca: boolean;
  espera: string; // por que os membros em Claude esperariam agora; '': abrem
  falha: string;
}

/** O que "Guardar como time" monta a partir de uma missão, para o editor. */
export interface TimeDaMissao {
  time: TimeTela;
  notas: string[]; // de onde veio, e quem ficou de fora e por quê
  avisos: { membro: number; campo: string; msg: string }[]; // membro: a partir de 1
}

/** O time com que uma missão começa, com o que o dono mudou só desta vez. Os membros são os que vêm. */
export interface TimeDesta {
  chave: string;
  versao: string; // a que a tela leu
  orquestrador: OrqTime;
  membros: Pick<MembroTela, 'nome' | 'cli' | 'modelo' | 'effort' | 'depois'>[];
}
/** null: ninguém respondeu. membro: de quem é a recusa; '': do time ou do pedido. mudou: a lista lida já não vale. */
export type RespostaComeco = { feito: true } | { erro: string; membro: string; mudou: boolean } | null;

export type PedidoTimes =
  | { tipo: 'ler' }
  | { tipo: 'de-missao'; missao: string }
  /** chave e versao: as que a tela leu, vazias ao criar. */
  | { tipo: 'gravar'; chave: string; versao: string; time: TimeTela }
  | { tipo: 'apagar' | 'desfazer'; chave: string; versao: string }
  | { tipo: 'proposta'; chave: string; versao: string; versaoAtual: string; ok: boolean; resposta: string };
/** null: o servidor não tem times (antigo). mudou: o que a tela leu já não vale. */
export type RespostaTimes =
  | { lista: ListaTimes }
  | { daMissao: TimeDaMissao }
  | { feito: true }
  | { gravado: string } // a chave com que ficou
  | { erro: string; mudou: boolean; campo?: string; membro?: number } // membro: a partir de 1; 0 ou ausente: do time
  | null;

const MAX_GRAVAR = 64 * 1024;
const MAX_FRASE = 2000;
const MAX_CAMINHO_TIME = 300;
const MAX_LISTA = 60; // times, propostas e o que cabe numa lista de um membro
const MAX_OFERTA = 2000; // as skills de uma máquina com muitos plugins

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const casa = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
const VERSAO = /^[0-9a-f]{0,64}$/;
/** O nome de um arquivo: sem barra nem os dois pontos de cima. */
const CHAVE = /^(?!\.\.?$)[^\\/:*?"<>|]{0,300}$/;
const textos = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

/** Só o tipo de cada campo: o que cabe nele é o servidor que confere, para dizer onde está o erro. */
function timeDaTela(v: unknown): TimeTela | null {
  if (!objeto(v) || JSON.stringify(v).length > MAX_GRAVAR) return null;
  const { nome, serve, projeto, orquestrador: o, membros } = v;
  if (typeof nome !== 'string' || typeof serve !== 'string' || typeof projeto !== 'string') return null;
  if (!objeto(o) || typeof o.modelo !== 'string' || typeof o.effort !== 'string' || !Array.isArray(membros))
    return null;
  const bons = membros.every(
    m =>
      objeto(m) &&
      ['nome', 'faz', 'cli', 'modelo', 'effort', 'agente'].every(k => typeof m[k] === 'string') &&
      typeof m.depois === 'boolean' &&
      [m.muda, m.skills, m.mcps].every(textos),
  );
  if (!bons) return null;
  return {
    ...{ nome, serve, projeto, orquestrador: { modelo: o.modelo, effort: o.effort } },
    membros: (membros as MembroTela[]).map(m => ({
      ...{ nome: m.nome, faz: m.faz, cli: m.cli, modelo: m.modelo, effort: m.effort, depois: m.depois },
      ...{ muda: m.muda, skills: m.skills, agente: m.agente, mcps: m.mcps },
    })),
  };
}

/** O time de uma missão nova, como a tela o manda. Se ele pode abrir, quem diz é o servidor. */
export function timeDesta(v: unknown): TimeDesta {
  const textosEm = (x: unknown, ...ks: string[]): x is Record<string, string> =>
    objeto(x) && ks.every(k => typeof x[k] === 'string' && (x[k] as string).length <= MAX_CAMINHO_TIME);
  if (objeto(v) && casa(v.chave, CHAVE) && v.chave && casa(v.versao, VERSAO) && v.versao) {
    const { chave, versao, orquestrador: o, membros } = v;
    const bom = (m: unknown) => textosEm(m, 'nome', 'cli', 'modelo', 'effort') && typeof m.depois === 'boolean';
    if (textosEm(o, 'modelo', 'effort') && Array.isArray(membros) && membros.length <= MAX_LISTA && membros.every(bom))
      return {
        ...{ chave, versao, orquestrador: { modelo: o.modelo, effort: o.effort } },
        membros: (membros as TimeDesta['membros']).map(({ nome, cli, modelo, effort, depois }) => ({
          ...{ nome, cli, modelo, effort, depois },
        })),
      };
  }
  throw new Error('time da missao invalido');
}

/** O pedido da tela. O erro não repete o conteúdo, que é do dono. */
export function pedidoTimes(v: unknown): PedidoTimes {
  const p = conferir(v);
  if (!p) throw new Error('pedido de time invalido');
  return p;
}
function conferir(v: unknown): PedidoTimes | null {
  if (!objeto(v)) return null;
  const { tipo, chave, versao, versaoAtual, ok, resposta } = v;
  if (tipo === 'ler') return { tipo };
  if (tipo === 'de-missao') return casa(v.missao, /^M\d{1,9}$/) ? { tipo, missao: v.missao } : null;
  if (!casa(chave, CHAVE) || !casa(versao, VERSAO)) return null;
  if (tipo === 'gravar') {
    const time = timeDaTela(v.time);
    return time && { tipo, chave, versao, time };
  }
  if (!chave) return null;
  if (tipo === 'apagar' || tipo === 'desfazer') return { tipo, chave, versao };
  if (tipo === 'proposta' && casa(versaoAtual, VERSAO) && typeof ok === 'boolean' && typeof resposta === 'string')
    return Array.from(resposta).length <= MAX_FRASE ? { tipo, chave, versao, versaoAtual, ok, resposta } : null;
  return null;
}

/** Sem controle e sem as marcas que trocam a ordem das letras na tela. O que passa do limite é cortado à vista. */
function limpo(v: unknown, max = MAX_FRASE): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
const objetos = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_LISTA).filter(objeto) : []);
const frases = (v: unknown, max = MAX_LISTA) =>
  Array.isArray(v) ? v.slice(0, max).flatMap(x => limpo(x, MAX_CAMINHO_TIME) || []) : [];

function timeRecebido(v: unknown): TimeTela {
  const t = objeto(v) ? v : {};
  const o = objeto(t.orquestrador) ? t.orquestrador : {};
  return {
    nome: limpo(t.nome, MAX_CAMINHO_TIME),
    serve: limpo(t.serve),
    projeto: limpo(t.projeto, MAX_CAMINHO_TIME),
    orquestrador: { modelo: limpo(o.modelo, 100), effort: limpo(o.effort, 100) },
    membros: objetos(t.membros).map(m => ({
      nome: limpo(m.nome, MAX_CAMINHO_TIME),
      faz: limpo(m.faz),
      cli: limpo(m.cli, 20),
      modelo: limpo(m.modelo, 100),
      effort: limpo(m.effort, 100),
      depois: m.depois === true,
      muda: frases(m.muda),
      skills: frases(m.skills),
      agente: limpo(m.agente, 100),
      mcps: frases(m.mcps),
    })),
  };
}

const itemRecebido = (v: Record<string, unknown>): ItemTime => ({
  chave: limpo(v.chave, MAX_CAMINHO_TIME),
  versao: limpo(v.versao, 64),
  time: timeRecebido(v.time),
  erro: limpo(v.erro),
  aqui: v.aqui === true,
});

/** A resposta de GET /api/times. */
export function timesRecebidos(v: unknown): ListaTimes {
  if (!objeto(v) || !Array.isArray(v.itens))
    throw new Error('O servidor respondeu de um jeito que esta versão não entende. Feche e abra o compasso.');
  return {
    itens: objetos(v.itens).map(itemRecebido),
    propostas: objetos(v.propostas).map(p => ({
      ...itemRecebido(p),
      versaoAtual: limpo(p.versao_atual, 64),
      missao: limpo(p.missao, 20),
      pergunta: limpo(p.pergunta, 20),
      quem: casa(p.quem, /^[OA]\d{1,9}$/) ? p.quem : '',
    })),
    exemplo: objeto(v.exemplo) ? timeRecebido(v.exemplo) : null,
    projeto: limpo(v.projeto, MAX_CAMINHO_TIME),
    tokens: Number.isSafeInteger(v.tokens_abertura) ? Math.max(0, v.tokens_abertura as number) : 0,
    skills: frases(v.skills, MAX_OFERTA),
    mcps: frases(v.mcps, MAX_OFERTA),
    desligadas: Object.fromEntries(
      Object.entries(objeto(v.desligadas) ? v.desligadas : {}).map(([k, m]) => [k, limpo(m)]),
    ),
    comeca: v.comeca === true,
    espera: limpo(v.espera),
    falha: limpo(v.erro),
  };
}

/** A resposta de GET /api/times/de-missao. */
export function timeDaMissaoRecebido(v: unknown): TimeDaMissao {
  if (!objeto(v))
    throw new Error('O servidor respondeu de um jeito que esta versão não entende. Feche e abra o compasso.');
  return {
    time: timeRecebido(v.time),
    notas: Array.isArray(v.notas) ? v.notas.slice(0, MAX_LISTA).flatMap(x => limpo(x) || []) : [],
    avisos: objetos(v.avisos).flatMap(a => {
      const lugar = lugarDoErro(a);
      return lugar ? [{ ...lugar, msg: limpo(a.msg) }] : [];
    }),
  };
}

/** A chave com que ficou o que acabou de ser gravado. */
export const chaveGravada = (v: unknown): string => (objeto(v) ? limpo(v.gravado, MAX_CAMINHO_TIME) : '');

/** O membro que não deixou a missão começar; '': a recusa não é de um membro. */
export const membroDaRecusa = (v: unknown): string => (objeto(v) ? limpo(v.membro, MAX_CAMINHO_TIME) : '');

/** Onde o servidor disse que está o erro. */
export function lugarDoErro(v: unknown): { campo: string; membro: number } | null {
  if (!objeto(v) || typeof v.campo !== 'string' || !v.campo) return null;
  return { campo: limpo(v.campo, 40), membro: Number.isSafeInteger(v.membro) ? (v.membro as number) : 0 };
}
