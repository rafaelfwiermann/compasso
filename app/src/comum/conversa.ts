// A conversa em balões entre a tela e o lado principal: os tipos do que se mostra e do que se envia, e a conferência do que
// a tela manda.

/** Pedaço da mensagem. colado: texto que o dono colou; o Claude o recebe marcado como colado. */
export interface ParteEnvio {
  texto: string;
  colado?: boolean;
}
/** Soma das letras das partes de uma mensagem. */
export const MAX_MENSAGEM = 1024 * 1024;

/** Do servidor (nucleo/conversa.go). uso e uso-fim têm o mesmo id: a chave de um item é tipo + id. */
export interface ItemConversa {
  id: string;
  tipo:
    'dono' | 'fila' | 'resposta' | 'uso' | 'uso-fim' | 'aviso' | 'resumo' | 'interrompida' | 'nova-sessao' | 'comando';
  em: string; // ISO; '' se não se sabe
  texto?: string;
  colado?: string[]; // no texto fica "[Texto colado 1]"
  imagens?: number;
  nome?: string;
  resumo?: string;
  erro?: boolean;
  /** No uso-fim: recusada porque ainda não é a hora (espera o dono ou a vez do passo). Não é falha. */
  espera?: boolean;
}
export interface PaginaConversa {
  /** inicio: troca tudo; novos: vão no fim; antigos: vão no começo; situacao: sem itens, só ocupado e aviso mudaram. */
  parte: 'inicio' | 'novos' | 'antigos' | 'situacao';
  itens: ItemConversa[];
  /** Só vale em 'inicio' e 'antigos': a posição para 'conversa-antes'; '' = chegou ao começo da conversa. */
  antes: string;
  /** Não vale em 'antigos'. */
  ocupado: boolean;
  /**
   * formato e sem-arquivo vêm do servidor. servidor-antigo: não tem a conversa, e o app parou de pedir. sem-servidor e
   * falhou: o app está tentando de novo.
   */
  aviso: '' | 'formato' | 'sem-arquivo' | 'servidor-antigo' | 'sem-servidor' | 'falhou';
}

/**
 * enviada e na-fila: o Claude confirmou. sem-confirmacao: foi escrita com Enter e ninguém confirmou; nunca é reenviada.
 * no-terminal: ficou escrita no terminal, sem Enter. recusada: não foi enviada.
 */
export type SituacaoEnvio = 'enviada' | 'na-fila' | 'sem-confirmacao' | 'no-terminal' | 'recusada';
export type MotivoEnvio =
  | ''
  | 'vazia'
  | 'comando' // começa com "/"
  | 'comando-windows' // começa com "!"
  | 'imagem' // termina no caminho de uma imagem
  | 'pergunta' // há pergunta ou permissão aberta no terminal
  | 'incerto' // o servidor não sabe se há pergunta aberta
  | 'digitado' // pode haver algo escrito no terminal, ou uma tela aberta nele
  | 'abrindo'
  | 'fechado' // o processo saiu
  | 'pausado' // estava pausado e não voltou
  | 'servidor' // não respondeu
  | 'servidor-antigo';

// texto fechado do servidor, que confere o conteúdo
export function posicao(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w:.-]{1,200}$/.test(v)) throw new Error('posicao da conversa invalida');
  return v;
}
export function partesEnvio(v: unknown): ParteEnvio[] {
  const boa = (p: unknown) =>
    typeof p === 'object' &&
    !!p &&
    Object.keys(p).every(k => k === 'texto' || k === 'colado') &&
    typeof (p as ParteEnvio).texto === 'string' &&
    ['undefined', 'boolean'].includes(typeof (p as ParteEnvio).colado);
  if (!Array.isArray(v) || !v.length || v.length > 100 || !v.every(boa)) throw new Error('partes invalidas');
  if ((v as ParteEnvio[]).reduce((t, p) => t + p.texto.length, 0) > MAX_MENSAGEM) throw new Error('mensagem longa');
  return v as ParteEnvio[];
}
