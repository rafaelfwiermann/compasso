// A tabela "Quem faz cada tarefa" (nucleo/tabela_http.go) entre a tela, o lado principal e o servidor: os tipos e a
// conferência do que chega. As regras de cada campo são do servidor, que diz a linha e o campo; aqui só se confere a forma.
// Campo que esta versão não conhece (conta, agente, outra CLI ou um novo) passa intacto, para não se perder ao salvar.

/** Com o que o ajudante abre no Codex quando as 5 horas do Claude estão no teto. */
export interface NoTeto {
  modelo: string;
  effort: string;
}
export interface LinhaTabela {
  /** Do servidor. Na tela, a linha nova tem um provisório, que não é enviado. */
  id: string;
  titulo: string;
  descricao: string;
  nao_e: string;
  exemplos: string[];
  /** '' ou ausente: vale o do padrão. */
  modelo?: string;
  effort?: string;
  skills: string[];
  /** Ausente: no teto, espera. O servidor antigo não tem. */
  no_teto?: NoTeto;
  [outro: string]: unknown;
}
/** O que se lê, se muda e se grava. */
export interface Tabela {
  versao: number; // a que o servidor deu; salvar com uma velha é recusado
  padrao: Record<string, unknown>;
  linhas: LinhaTabela[];
}
export interface CopiaTabela {
  id: string;
  quando: string; // ISO: até quando ela valeu
  linhas: number;
}
export interface TabelaTela {
  tabela: Tabela;
  avisos: Record<string, string[]>; // por id de linha; '' = o padrão
  /** Da mais nova à mais velha. null: há histórico, mas não foi lido. */
  copias: CopiaTabela[] | null;
  estragada: string; // por que o arquivo não serve (vale a tabela vazia); '' = serve
}

export type LinhaEnviada = Omit<LinhaTabela, 'id'> & { id?: string };
export type PedidoTabela =
  | { tipo: 'ler' }
  | { tipo: 'salvar'; tabela: Omit<Tabela, 'linhas'> & { linhas: LinhaEnviada[] } }
  | { tipo: 'desfazer'; versao: number; id: string };
export type RespostaTabela = { pedido: PedidoTabela['tipo'] } & (
  | { ok: TabelaTela }
  | { erro: string; mudou: boolean } // mudou: outra janela gravou depois da leitura
);

const MAX = 1024 * 1024; // o que o servidor aceita num pedido
const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const inteiro = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const textos = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const talvezTexto = (v: unknown) => v === undefined || typeof v === 'string';

const marcaValida = (v: unknown) =>
  v === undefined || (objeto(v) && typeof v.modelo === 'string' && typeof v.effort === 'string');

function linhaValida(v: unknown): boolean {
  return (
    objeto(v) &&
    [v.titulo, v.descricao, v.nao_e].every(t => typeof t === 'string') &&
    [v.id, v.modelo, v.effort].every(talvezTexto) &&
    marcaValida(v.no_teto) &&
    textos(v.exemplos) &&
    textos(v.skills)
  );
}

/** O pedido da tela. O erro não repete o conteúdo, que é do dono. */
export function pedidoTabela(v: unknown): PedidoTabela {
  if (objeto(v)) {
    if (v.tipo === 'ler') return { tipo: 'ler' };
    if (v.tipo === 'desfazer' && inteiro(v.versao) && typeof v.id === 'string' && /^\d{1,20}$/.test(v.id))
      return { tipo: 'desfazer', versao: v.versao, id: v.id };
    const t = v.tabela;
    if (v.tipo === 'salvar' && objeto(t) && inteiro(t.versao) && objeto(t.padrao) && Array.isArray(t.linhas)) {
      const { versao, padrao, linhas } = t;
      if (linhas.every(linhaValida) && marcaValida(padrao.no_teto) && JSON.stringify(t).length < MAX)
        return { tipo: 'salvar', tabela: { versao, padrao, linhas: linhas as LinhaEnviada[] } };
    }
  }
  throw new Error('pedido da tabela invalido');
}

/** A resposta do servidor. O que falta numa linha vira vazio; o resto dela fica como veio. */
export function tabelaRecebida(v: unknown, copias: CopiaTabela[] | null): TabelaTela {
  if (!objeto(v) || !inteiro(v.versao) || !objeto(v.padrao) || !Array.isArray(v.linhas) || !v.linhas.every(objeto))
    throw new Error('O servidor respondeu de um jeito que esta versão não entende. Feche e abra o compasso.');
  const texto = (t: unknown) => (typeof t === 'string' ? t : '');
  const avisos = Object.entries(objeto(v.avisos) ? v.avisos : {}).filter((a): a is [string, string[]] => textos(a[1]));
  return {
    tabela: {
      versao: v.versao,
      padrao: v.padrao,
      linhas: v.linhas.map(l => ({
        ...l,
        id: texto(l.id),
        titulo: texto(l.titulo),
        descricao: texto(l.descricao),
        nao_e: texto(l.nao_e),
        exemplos: textos(l.exemplos) ? l.exemplos : [],
        skills: textos(l.skills) ? l.skills : [],
      })),
    },
    avisos: Object.fromEntries(avisos),
    copias,
    estragada: texto(v.erro),
  };
}

export function copiasRecebidas(v: unknown): CopiaTabela[] {
  if (!Array.isArray(v)) throw new Error('resposta do histórico da tabela que não entendi');
  return v
    .filter(objeto)
    .filter(c => typeof c.id === 'string' && typeof c.quando === 'string' && inteiro(c.linhas))
    .map(c => ({ id: c.id as string, quando: c.quando as string, linhas: c.linhas as number }));
}
