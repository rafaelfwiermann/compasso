// Os projetos da Home entre a tela, o lado principal e o servidor (nucleo/projetos.go): os tipos, a validação do que a tela
// manda, a conferência do que o servidor responde e o abas.json. Quem usa junta ParaMainProjetos, ParaRendererProjetos,
// PonteProjetos e validadoresProjetos aos do ipc.ts.

// ---------- o que a tela mostra ----------

/** Por que a pasta do projeto não serve agora; '': serve. sumiu é o único em que "Procurar" costuma resolver. */
export type MotivoPasta = '' | 'sumiu' | 'sem_acesso' | 'fora_do_ar';
export interface ContasProjeto {
  vivos: number; // agentes com processo; os terminais avulsos são do app, e o servidor não os conhece
  trabalham: number;
  precisam: number;
  parados?: number; // com processo, sem trabalhar nem esperar o dono; falta no servidor antigo
}
export interface ProjetoTela {
  ws: string;
  nome: string;
  caminho: string;
  usadoEm: string; // ISO
  pasta: MotivoPasta;
  contas: ContasProjeto | null; // null: não se sabe
  erro: string; // por que não se sabe, para o dono ler; '' se a pasta já explica
  aba: boolean; // tem aba neste app
  mantido?: boolean; // sem aba, com os terminais ainda neste app ("Manter trabalhando")
  daUltimaVez: boolean; // o grupo "Abertos da última vez"
}
export interface AbaProjeto {
  ws: string;
  nome: string;
  caminho: string;
  aqui: boolean; // é a que está à vista; nenhuma: a Home
  precisam: number;
  trabalham: number;
}
export interface GravaPasta {
  arquivo: string; // relativo à pasta: '.mcp.json'
  como: 'cria' | 'acrescenta' | 'move';
}
/** A pasta nova que o dono escolheu, antes de gravar nela. */
export interface PastaNova {
  n: number; // volta no 'projeto-gravar': o ok vale só para a pasta que estava na tela
  nome: string;
  caminho: string;
  grava: GravaPasta[];
}
/** O popup de fechar um projeto com alguém no meio de algo. "Cancelar" e "Manter trabalhando" são fixos na tela. */
export interface AvisoFechar {
  ws: string;
  titulo: string;
  texto: string;
  acao: string; // o botão em vermelho: "Encerrar 3 processos"
}

// ---------- as mensagens ----------

/** perguntar: o X da aba. O lado principal fecha direto ou responde com 'projeto-fechando'; os outros são os botões dele. */
export type ComoFechar = 'perguntar' | 'cancelar' | 'manter' | 'encerrar';

/** Tela -> main. A tela nunca manda caminho: quem escolhe pasta é o seletor do Windows. */
export interface ParaMainProjetos {
  /** As respostas vêm em 'projetos' e 'abas'. */
  'projetos-ler': [];
  /** Vai à aba do projeto, abrindo-a se não há. '' é a Home. terminal: o painel que ele deve mostrar lá. */
  'projeto-ir': [ws: string, terminal?: string];
  /** Abre o seletor do Windows. Pasta conhecida abre direto; a nova volta em 'pasta-nova'. */
  'projeto-escolher': [];
  /** O ok do dono à 'pasta-nova' de mesmo n: grava e abre. */
  'projeto-gravar': [n: number];
  /** O seletor, para dizer onde foi parar a pasta de um projeto da lista. */
  'projeto-procurar': [ws: string];
  'projeto-fechar': [ws: string, como: ComoFechar];
  /** Tira da lista; nada é apagado da pasta. */
  'projeto-esquecer': [ws: string];
}
/** Main -> tela. A recusa vem no 'erro' de sempre, que diz de que projeto ela é. */
export interface ParaRendererProjetos {
  /** A lista inteira, a cada mudança. null: servidor sem as rotas. */
  projetos: [projetos: ProjetoTela[] | null];
  /** Só os projetos, na ordem da barra; a Home não vem. */
  abas: [abas: AbaProjeto[]];
  /** À página do projeto, depois do 'projeto-ir' com terminal. */
  'terminal-ver': [id: string];
  /** A pasta escolhida é de um projeto da lista, e ele está abrindo. Acaba com a aba dele ou com a recusa. */
  'projeto-abrindo': [ws: string];
  /** null: tirar da tela (abriu, ou o dono escolheu outra). */
  'pasta-nova': [pasta: PastaNova | null];
  /** Repetido com o popup à vista, só acerta o texto. null: tirar da tela. */
  'projeto-fechando': [aviso: AvisoFechar | null];
}
/** Opcional como todo método novo da Ponte: a tela pode recarregar com o preload antigo. */
export interface PonteProjetos {
  lerProjetos?(): void;
  irProjeto?(...a: ParaMainProjetos['projeto-ir']): void;
  escolherProjeto?(): void;
  gravarProjeto?(...a: ParaMainProjetos['projeto-gravar']): void;
  procurarProjeto?(...a: ParaMainProjetos['projeto-procurar']): void;
  fecharProjeto?(...a: ParaMainProjetos['projeto-fechar']): void;
  esquecerProjeto?(...a: ParaMainProjetos['projeto-esquecer']): void;
  aoProjetos?(f: (...a: ParaRendererProjetos['projetos']) => void): void;
  aoTerminal?(f: (...a: ParaRendererProjetos['terminal-ver']) => void): void;
  aoAbas?(f: (...a: ParaRendererProjetos['abas']) => void): void;
  aoAbrindo?(f: (...a: ParaRendererProjetos['projeto-abrindo']) => void): void;
  aoPastaNova?(f: (...a: ParaRendererProjetos['pasta-nova']) => void): void;
  aoFechando?(f: (...a: ParaRendererProjetos['projeto-fechando']) => void): void;
}

const ehWs = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function ws(v: unknown): string {
  if (!ehWs(v)) throw new Error(`projeto invalido: ${String(v)}`);
  return v;
}
const FECHAR: readonly unknown[] = ['perguntar', 'cancelar', 'manter', 'encerrar'] satisfies ComoFechar[];

function qtd(a: unknown[], n: number, canal: string): unknown[] {
  if (a.length !== n) throw new Error(`${canal}: esperava ${n} argumentos, veio ${a.length}`);
  return a;
}
/** Um por mensagem, como os do ipc.ts; lançam Error com a causa. */
export const validadoresProjetos: { [C in keyof ParaMainProjetos]: (a: unknown[]) => ParaMainProjetos[C] } = {
  'projetos-ler': a => qtd(a, 0, 'projetos-ler') as [],
  'projeto-ir': a => {
    const [v, terminal] = qtd(a, a.length === 2 ? 2 : 1, 'projeto-ir');
    const projeto = v === '' ? '' : ws(v);
    if (terminal === undefined) return [projeto];
    if (typeof terminal !== 'string' || !/^[\w-]{1,40}$/.test(terminal)) throw new Error('terminal invalido');
    return [projeto, terminal];
  },
  'projeto-escolher': a => qtd(a, 0, 'projeto-escolher') as [],
  'projeto-gravar': a => {
    const [n] = qtd(a, 1, 'projeto-gravar');
    if (!Number.isSafeInteger(n) || (n as number) < 1) throw new Error(`n invalido: ${String(n)}`);
    return [n as number];
  },
  'projeto-procurar': a => [ws(qtd(a, 1, 'projeto-procurar')[0])],
  'projeto-fechar': a => {
    const [v, como] = qtd(a, 2, 'projeto-fechar');
    if (!FECHAR.includes(como)) throw new Error(`jeito de fechar invalido: ${String(como)}`);
    return [ws(v), como as ComoFechar];
  },
  'projeto-esquecer': a => [ws(qtd(a, 1, 'projeto-esquecer')[0])],
};

// ---------- as respostas do servidor ----------

/** GET /api/projetos. O que falta para o ProjetoTela (aba, mantido e daUltimaVez) é do lado principal. */
export type ProjetoServidor = Omit<ProjetoTela, 'aba' | 'mantido' | 'daUltimaVez'>;
/** GET /api/projeto?caminho= */
export interface PastaConferida {
  caminho: string;
  nome: string;
  ws: string; // '': não está na lista
  recusa: string; // para o dono ler; '': dá para abrir
  grava: GravaPasta[];
}
/** POST /api/projeto/abrir */
export interface ProjetoAberto {
  ws: string;
  nome: string;
  caminho: string;
  missao: string; // a mais recente (M3); '': nenhuma ativa, é o Início
  retomar: boolean; // retomar o orquestrador dela, e só o dela
}

const objeto = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const texto = (v: unknown) => (typeof v === 'string' ? v : '');
const naoEntendi = (rota: string) => new Error(`resposta de ${rota} que não entendi`);
const MOTIVOS: readonly unknown[] = ['sumiu', 'sem_acesso', 'fora_do_ar'] satisfies MotivoPasta[];
const COMO: readonly unknown[] = ['cria', 'acrescenta', 'move'] satisfies GravaPasta['como'][];

function contas(v: unknown): ContasProjeto | null {
  const { vivos, trabalham, precisam, parados } = objeto(v);
  const conta = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (![vivos, trabalham, precisam].every(conta)) return null;
  return { vivos, trabalham, precisam, ...(conta(parados) && { parados }) } as ContasProjeto;
}

/** Projeto sem id ou sem caminho não serve para nada na tela, e fica de fora. */
export function projetosDoServidor(v: unknown): ProjetoServidor[] {
  const { itens } = objeto(v);
  if (!Array.isArray(itens)) throw naoEntendi('/api/projetos');
  return itens.map(objeto).flatMap(p => {
    const caminho = texto(p.caminho);
    if (!ehWs(p.ws) || !caminho) return [];
    // um motivo que esta versão não conhece ainda quer dizer que a pasta não serve
    const pasta = p.existe === true ? '' : MOTIVOS.includes(p.motivo) ? (p.motivo as MotivoPasta) : 'fora_do_ar';
    return [
      {
        ws: p.ws,
        nome: texto(p.nome) || caminho,
        caminho,
        usadoEm: texto(p.usado_em),
        pasta,
        contas: contas(p.contas),
        erro: texto(p.erro),
      },
    ];
  });
}

export function pastaConferida(v: unknown): PastaConferida {
  const p = objeto(v);
  const caminho = texto(p.caminho);
  if (!caminho || !Array.isArray(p.grava)) throw naoEntendi('/api/projeto');
  const grava = p.grava.map(objeto).map(g => {
    // o dono confirma por esta lista: um item que não se entende não pode ser escondido dele
    if (!texto(g.arquivo) || !COMO.includes(g.como)) throw naoEntendi('/api/projeto');
    return { arquivo: texto(g.arquivo), como: g.como as GravaPasta['como'] };
  });
  return { caminho, nome: texto(p.nome) || caminho, ws: ehWs(p.ws) ? p.ws : '', recusa: texto(p.recusa), grava };
}

export function projetoAberto(v: unknown): ProjetoAberto {
  const p = objeto(v);
  const caminho = texto(p.caminho);
  if (!ehWs(p.ws) || !caminho) throw naoEntendi('/api/projeto/abrir');
  const missao = /^M\d{1,9}$/.test(texto(p.missao)) ? texto(p.missao) : '';
  return { ws: p.ws, nome: texto(p.nome) || caminho, caminho, missao, retomar: !!missao && p.retomar === true };
}

// ---------- abas.json ----------

/**
 * O que o abas.json guarda: os projetos em uso quando o app fechou, para o grupo "Abertos da última vez". Nada reabre por
 * ele. Ausente, estragado ou de outra versão vale vazio: não há o que o dono perca.
 */
export function abasGuardadas(json: string): string[] {
  try {
    const { projetos } = objeto(JSON.parse(json));
    return Array.isArray(projetos) ? [...new Set(projetos.filter(ehWs))] : [];
  } catch {
    return [];
  }
}
export const guardarAbas = (projetos: string[]) => JSON.stringify({ projetos });
