// O que pode haver na caixa de texto do terminal, calculado pelas teclas que o dono aperta lá. Só funções puras: quem
// guarda o estado e fala com o servidor é conversa.ts. Cada tecla daqui foi conferida no Claude Code 2.1.356 de verdade;
// a que não está na lista conta como texto, porque recusar à toa é o erro menor.
import type { ItemConversa } from '../comum/ipc';

export interface Rascunho {
  /** O que se digitou e não se apagou: na caixa há isso ou menos. null: não dá para saber. */
  texto: string | null;
  /** Digitado com uma pergunta aberta e ainda não consumido por ela. */
  naPergunta: boolean;
  /** Hora do Enter que espera confirmação. 0: nenhum. */
  enter: number;
  /** Esse Enter mandou a mensagem com certeza, e "texto" é só o que veio depois dele. */
  certo: boolean;
  /** Tela aberta por cima da caixa: engole a mensagem. */
  tela: '' | 'transcricao' | 'voltar';
  /** Hora do último Esc. */
  esc: number;
  /** Interrompeu: se ele ainda não respondia, o Claude devolve a última mensagem para a caixa. */
  devolvida: boolean;
  /** Ctrl+S guarda o texto, que volta sozinho depois do próximo envio. */
  guardado: boolean;
  /** Seta para baixo: a seleção pode estar no rodapé, onde o Enter abre outra tela. */
  desceu: boolean;
  /** Esc ou Ctrl+C com texto: o Claude pode ter limpado a caixa. */
  limpou: boolean;
  ultima: string;
}

export const vazio = (): Rascunho => ({
  texto: '',
  naPergunta: false,
  enter: 0,
  certo: false,
  tela: '',
  esc: 0,
  devolvida: false,
  guardado: false,
  desceu: false,
  limpou: false,
  ultima: '',
});

export const sujo = (r: Rascunho): boolean => r.texto !== '' || r.naPergunta || !!r.enter || !!r.tela || r.devolvida;

export type PorEnviar = 'sim' | 'talvez' | 'nao';

/** Há texto do dono por enviar? "talvez": pelas teclas não dá para saber (escrevendo.ts). */
export function porEnviar(r: Rascunho): PorEnviar {
  if (r.naPergunta) return 'sim';
  if (r.texto === '') return r.devolvida && !r.enter ? 'talvez' : 'nao'; // o Esc pode devolver a última mensagem
  return r.texto === null || r.tela || r.limpou ? 'talvez' : 'sim';
}

const ESC = '\x1b';
const APAGAR = '\x7f';
const CTRL_C = '\x03';
const CTRL_O = '\x0f';
const CTRL_S = '\x13';
const BAIXO = `${ESC}[B`;
const APAGAR_PALAVRA = ['\b', '\x17', '\x15']; // Ctrl+Backspace, Ctrl+W e Ctrl+U
/** Não põem texto nem mudam o cursor de lugar. */
const NEUTRAS = [
  `${ESC}[Z`, // Shift+Tab
  `${ESC}[F`, // End
  '\x05', // Ctrl+E
  '\x0c', // Ctrl+L
  '\x14', // Ctrl+T
];
/** Com a caixa vazia não fazem nada nela; com texto, mudam o cursor de lugar, e o apagar deixa de valer. */
const SO_NA_VAZIA = [
  BAIXO,
  `${ESC}[H`, // Home
  `${ESC}[5~`, // Page Up
  `${ESC}[6~`, // Page Down
  `${ESC}[3~`, // Delete
  `${ESC}[1;2A`, // Shift+seta para cima
  `${ESC}[1;2B`, // Shift+seta para baixo
  `${ESC}[1;5H`, // Ctrl+Home
  `${ESC}[1;5F`, // Ctrl+End
  '\x01', // Ctrl+A
  '\x0b', // Ctrl+K
];

const DUPLO_MS = 2000; // dois Esc dentro disso podem abrir o menu de voltar (1,5 s já não abriu)
const ALT_MS = 100; // tecla logo atrás do Esc vira Alt+tecla (5 ms virou, 30 ms não)

// Não são teclas: respostas do terminal a perguntas do Claude (DA, DSR, modos, cores, versão), foco e mouse.
const AUTOMATICA =
  // eslint-disable-next-line no-control-regex
  /\x1b\[\?[\d;]*(?:[cnRu]|\$y)|\x1b\[>[\d;]*c|\x1b\[[\d;]*(?:[cnRt]|\$y)|\x1b\[[IO]|\x1b\[<[\d;]+[Mm]|\x1b\[M[\s\S]{3}|\x1b[P\]][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// texto colado, sequência de tecla, Alt+tecla ou uma letra
// eslint-disable-next-line no-control-regex
const TECLA = /\x1b\[200~[\s\S]*?\x1b\[201~|\x1b\[[\d;]*[@-~]|\x1bO[\s\S]|\x1b[^\x1b]|[\s\S]/gu;

/** As teclas de uma escrita, sem as respostas automáticas do terminal. */
export const teclas = (dados: string): string[] =>
  // as setas têm outra forma quando o programa pede; é a mesma tecla
  (dados.replace(AUTOMATICA, '').match(TECLA) ?? []).map(t => t.replace(/^\x1bO(?=[A-DFH]$)/, `${ESC}[`)); // eslint-disable-line no-control-regex

const letras = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
/** Um emoji de várias partes sai com um apagar só. Olha só o fim: um colado pode ter 1 MB. */
export const semUltima = (s: string) =>
  s.slice(0, s.length - ([...letras.segment(s.slice(-100))].at(-1)?.segment.length ?? 0));

/** O que a tecla põe na caixa; undefined: não é texto. */
export function escrito(t: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const colado = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(t);
  if (colado) return colado[1].replace(/\r\n?/g, '\n');
  if (t === '\n' || t === `${ESC}\r`) return '\n'; // Ctrl+J e Alt+Enter
  return /^\P{Cc}$/u.test(t) ? t : undefined;
}

export interface Momento {
  agora: number;
  /** Há pergunta aberta, pelo servidor, ou um aviso de abertura na tela. O estado demora a dizer que ela fechou. */
  perguntando: boolean;
  /** No modo vim, letra é comando e apagar só anda: o que se digitou não diz o que há na caixa. */
  vim: boolean;
}

/** Uma tecla do dono. Muda r. */
export function apertou(r: Rascunho, t: string, m: Momento): void {
  if (!r.texto) r.limpou = false;
  if ((t === ESC || t === CTRL_C) && r.texto) r.limpou = true;
  if (t === CTRL_O && r.tela !== 'voltar') r.tela = r.tela ? '' : 'transcricao';
  else if (t === CTRL_C) r.devolvida = true;
  else if (m.perguntando) naPergunta(r, t, m);
  else if (t === ESC) escapou(r, m.agora);
  else if (NEUTRAS.includes(t) || (SO_NA_VAZIA.includes(t) && (r.texto === '' || r.tela))) r.desceu ||= t === BAIXO;
  else mexeu(r, t, m);
  r.ultima = t;
}

/** Enter, Esc ou o número da opção respondem a pergunta. O que vem depois da resposta volta a contar. */
function naPergunta(r: Rascunho, t: string, m: Momento): void {
  if (t === ESC) {
    if (r.naPergunta) r.texto = null; // o que se escreveu em "outra resposta" passa para a caixa
    r.naPergunta = false;
    escapou(r, m.agora);
  } else if (t === '\r' || (/^[1-9]$/.test(t) && !r.naPergunta)) r.naPergunta = false;
  else if (![...NEUTRAS, ...SO_NA_VAZIA, APAGAR].includes(t)) r.naPergunta = true;
}

function escapou(r: Rascunho, agora: number): void {
  const rapido = agora - r.esc < DUPLO_MS;
  if (rapido && r.tela !== 'transcricao') r.tela = 'voltar';
  else r.tela = '';
  r.esc = agora;
  r.devolvida = true;
}

/** Tecla que mexe no texto, ou que não se sabe o que faz. */
function mexeu(r: Rascunho, t: string, m: Momento): void {
  const texto = escrito(t);
  const apaga = t === APAGAR || APAGAR_PALAVRA.includes(t);
  if (r.tela && !(apaga && r.tela === 'voltar')) {
    r.tela = '';
    r.texto = null;
    r.enter = 0;
  } else if (t === '\r') mandou(r, m.agora);
  else {
    if (r.enter && !r.certo) {
      r.enter = 0;
      r.texto = null;
    }
    if (t === CTRL_S) r.guardado = true;
    if (r.texto === null) return;
    if (t === APAGAR) r.texto = semUltima(r.texto);
    // apagam ao menos isto; na dúvida, conta que o resto ficou
    else if (apaga) r.texto = r.texto.replace(/[a-z0-9]* *$/i, '');
    else if (texto === undefined || m.vim || m.agora - r.esc < ALT_MS) r.texto = null;
    else r.texto += texto;
  }
}

function mandou(r: Rascunho, agora: number): void {
  if (r.ultima.endsWith('\\') || r.texto?.endsWith('\\')) {
    // "\" antes do Enter quebra a linha em vez de enviar
    if (r.texto !== null) r.texto += '\n';
    else r.enter = 0;
    return;
  }
  if (r.texto === '' && !r.desceu && (!r.enter || r.certo)) return; // caixa vazia: não faz nada
  // com lista de arquivos, de comandos ou de emojis aberta, o Enter pode só completar o texto
  r.certo = !!r.texto && !/[@/:!]/.test(r.texto) && !r.devolvida;
  r.texto = r.certo ? '' : null;
  r.enter = agora;
  r.naPergunta = r.desceu = false;
}

/** Uma mensagem ou um comando chegou depois do Enter: a caixa esvaziou. */
export function confirmou(r: Rascunho): void {
  if (!r.certo) r.texto = '';
  if (r.guardado) r.texto = null;
  r.enter = 0;
  r.guardado = false;
}

/** O que escrevemos lá ficou, ou pode ter ficado. enter: a hora do nosso Enter, se houve. */
export function ficou(r: Rascunho, enter = 0): void {
  if (!sujo(r)) r.enter = enter;
  r.texto = null;
  r.certo = false;
}

/**
 * A última mensagem teve resposta ou marca de interrupção: o Claude não a devolveu para a caixa. A devolvida fica na
 * transcrição sem nada depois dela. itens: o fim da conversa.
 */
export function respondida(itens: ItemConversa[]): boolean {
  const tipos = itens.map(i => i.tipo).reverse();
  const ultimo = tipos.find(t => !['comando', 'nova-sessao', 'resumo'].includes(t));
  return !ultimo || !['dono', 'fila', 'aviso'].includes(ultimo);
}
