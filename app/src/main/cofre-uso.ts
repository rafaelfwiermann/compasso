// A regra de quando um agente usa uma credencial do cofre: em que endereço ela serve, se o dono deixa, a pergunta a ele e o
// registro do uso. O valor sai de valor() direto para o campo da página (navegador-login.ts); nada daqui o repete. Sem Electron.
import type { PerguntaCofre, RespostaCofre, RespostaPergunta } from '../comum/cofre';
import { type Cofre, type Credencial, usoDosAgentes } from './cofre';
import { codigoDaHora } from './dois-fatores';
import { type Quem, Recusa } from './navegador-pedidos';

export const CAMPOS_DO_LOGIN = ['usuario', 'senha', 'codigo'] as const;
export type CampoDoLogin = (typeof CAMPOS_DO_LOGIN)[number];

/** Quem pede, e com que nomes o dono o conhece. */
export interface QuemUsa extends Quem {
  ws: string;
  projeto: string;
  /** "M2 Vendas" */
  nomeDaMissao: string;
}

/** Mais curto que isto não dá para esconder do agente: apareceria por acaso no meio de outras palavras. */
const MIN_SEGREDO = 4;

// não diz qual dos motivos é: a credencial de outro site, de outro projeto ou fechada aos agentes não se confirma
const NAO_SERVE =
  'nenhuma credencial com esse nome serve ao endereço desse campo. c-browser-read com modo cofre diz as que servem; se falta uma, peça ao dono (Configurações, Cofre)';
const ESPERANDO =
  'o dono ainda não disse se você pode usar essa credencial nesta missão, e a pergunta está na tela dele. Siga com o que não depende do login e tente de novo mais tarde';
const NEGADA =
  'o dono não deixou usar essa credencial nesta missão. Não insista: siga sem ela, ou diga a ele o que falta';

/**
 * origem: a do documento em que o campo está, como o Chromium a diz ("https://loja.com:8443"). O mesmo protocolo, nome e porta;
 * o subdomínio, só se o dono escolheu. Nem o certificado nem o http precisam de outra conferência: o cofre só aceita https, ou
 * http neste computador (enderecoConferido), e página de fora com certificado inválido não abre (navegador-sessao.ts).
 */
export function mesmoSite(c: Pick<Credencial, 'endereco' | 'subdominios'>, origem: string): boolean {
  const [dela, ali] = [URL.parse(c.endereco), URL.parse(origem)];
  if (!dela || !ali || !/^https?:$/.test(ali.protocol)) return false;
  if (dela.origin === ali.origin) return true;
  const irma = dela.protocol === ali.protocol && dela.port === ali.port;
  return c.subdominios === true && irma && ali.hostname.endsWith(`.${dela.hostname}`);
}

const serve = (c: Credencial, origem: string) =>
  c.tipo === 'site' && usoDosAgentes(c) !== 'nao' && mesmoSite(c, origem);

const daMissao = (c: Credencial, q: QuemUsa) =>
  c.respostas?.find(r => r.ws === q.ws && r.missao === q.missao && r.endereco === c.endereco);

const pode = (c: Credencial, q: QuemUsa): boolean | undefined =>
  usoDosAgentes(c) === 'liberada' ? true : daMissao(c, q)?.pode;

/** O cofre como a aba de um agente o vê. */
export interface CofreDoAgente {
  servem(origens: string[]): Promise<string>;
  valor(nome: string, campo: CampoDoLogin, origem: string): Promise<{ id: string; texto: string }>;
  usou(id: string, site: string): Promise<void>;
}

interface Pergunta extends PerguntaCofre {
  /** A credencial, e quem pergunta por ela. */
  de: string;
  endereco: string;
  q: QuemUsa;
}

export class UsoDoCofre {
  private perguntas: Pergunta[] = [];
  private ultima = 0;

  constructor(
    private cofre: Pick<Cofre, 'doProjeto' | 'achar' | 'anotar'>,
    private tela: { perguntas(p: PerguntaCofre[]): void; mudou(r: RespostaCofre): void },
  ) {}

  /** O que espera o dono, para a tela. */
  abertas(): PerguntaCofre[] {
    return this.perguntas.map(p => {
      const { id, credencial, site, agente, missao, projeto } = p;
      return { id, credencial, site, agente, missao, projeto };
    });
  }

  /** quem(): a cada pedido, porque a missão pode mudar de nome. */
  para(quem: () => QuemUsa): CofreDoAgente {
    return {
      servem: origens => this.servem(quem(), origens),
      valor: (...a) => this.valor(quem(), ...a),
      usou: (...a) => this.usou(quem(), ...a),
    };
  }

  /** O que o agente lê com o modo cofre: só o que serve aos endereços que estão na página. */
  async servem(q: QuemUsa, origens: string[]): Promise<string> {
    const itens = await this.abrindo(this.cofre.doProjeto(q.ws));
    const linhas = itens.flatMap(c => {
      const onde = origens.filter(o => serve(c, o));
      if (!onde.length) return [];
      const quadro = onde.includes(origens[0]) ? '' : `, no quadro de ${onde[0]}`;
      const sim = pode(c, q);
      const situacao = sim
        ? 'liberada'
        : sim === false
          ? 'o dono não deixou nesta missão'
          : this.perguntas.some(p => p.de === c.id && this.mesma(p, q))
            ? 'esperando o dono responder'
            : 'o dono vai ser perguntado no primeiro uso';
      return [`- "${c.nome}"${c.doisFatores ? ' (com código)' : ''}${quadro}: ${situacao}`];
    });
    if (!linhas.length)
      return 'Nenhuma credencial do cofre serve a esta página. Se falta uma, peça ao dono (Configurações, Cofre).';
    return `Credenciais do dono que servem a esta página (passo cofre do c-browser-act):\n${linhas.join('\n')}`;
  }

  /** O que digitar neste endereço, se o dono deixa; senão pergunta a ele, uma vez, e recusa dizendo o que fazer. */
  async valor(
    q: QuemUsa,
    nome: string,
    campo: CampoDoLogin,
    origem: string,
    agora?: number,
  ): Promise<{ id: string; texto: string }> {
    const c = await this.abrindo(this.cofre.achar(nome, q.ws));
    if (!c || !serve(c, origem)) throw new Recusa(NAO_SERVE);
    if (campo === 'codigo' && !c.doisFatores) throw new Recusa('essa credencial não tem código de dois fatores');
    if (campo === 'usuario' && !c.usuario) throw new Recusa('essa credencial não tem usuário gravado');
    if (campo === 'senha' && c.segredo.trim().length < MIN_SEGREDO)
      throw new Recusa('a senha dessa credencial é curta demais para o compasso escondê-la. Peça ao dono para digitar');
    const sim = pode(c, q);
    if (sim === false) throw new Recusa(NEGADA);
    if (!sim) {
      this.perguntar(c, q, origem);
      throw new Recusa(ESPERANDO);
    }
    const texto = {
      usuario: () => c.usuario,
      senha: () => c.segredo,
      codigo: () => codigoDaHora(c.doisFatores!, agora),
    };
    return { id: c.id, texto: texto[campo]() };
  }

  /** Foi digitado. O registro que não se grava não desfaz o login: fica no log, sem o nome da credencial. */
  async usou(q: QuemUsa, id: string, site: string): Promise<void> {
    const { codigo: agente, missao, projeto } = q;
    const ultimoUso = { quando: new Date().toISOString(), agente, missao, projeto, site };
    await this.anotar(id, () => ({ ultimoUso })).catch((e: Error) => console.error(`[cofre] registrar: ${e.name}`));
  }

  /** A resposta do dono. Devolve por que não valeu; '' se valeu. */
  async responder(id: number, resposta: RespostaPergunta): Promise<string> {
    const p = this.perguntas.find(x => x.id === id);
    if (!p) return ''; // outra página já respondeu
    const { ws, missao } = p.q;
    try {
      await this.anotar(p.de, c => {
        if (c.endereco !== p.endereco || usoDosAgentes(c) === 'nao') return undefined; // mudou enquanto ele lia
        if (resposta === 'sempre') return { agentes: 'liberada' };
        const outras = (c.respostas ?? []).filter(r => r.ws !== ws || r.missao !== missao);
        return { respostas: [...outras, { ws, missao, endereco: c.endereco, pode: resposta === 'missao' }] };
      });
    } catch (e) {
      console.error(`[cofre] responder: ${(e as Error).name}`);
      return 'Não deu para gravar a sua resposta, e a pergunta continua. Abra Configurações, Cofre, para ver o motivo.';
    }
    this.ficam(x => x !== p);
    return '';
  }

  /** O cofre mudou: a pergunta sobre o que já não existe, mudou de endereço ou já foi decidido sai. */
  conferir(itens: Credencial[]): void {
    this.ficam(p => {
      const c = itens.find(i => i.id === p.de);
      return !!c && c.endereco === p.endereco && serve(c, p.site) && pode(c, p.q) === undefined;
    });
  }

  /** Uma por credencial e missão: agente que insiste não enche a tela. */
  private perguntar(c: Credencial, q: QuemUsa, site: string): void {
    if (this.perguntas.some(p => p.de === c.id && this.mesma(p, q))) return;
    const { codigo: agente, nomeDaMissao: missao, projeto } = q;
    const p = {
      id: ++this.ultima,
      credencial: c.nome,
      site,
      agente,
      missao,
      projeto,
      de: c.id,
      endereco: c.endereco,
      q,
    };
    this.perguntas.push(p);
    this.tela.perguntas(this.abertas());
  }

  private mesma = (p: Pergunta, q: QuemUsa) => p.q.ws === q.ws && p.q.missao === q.missao;

  private ficam(quais: (p: Pergunta) => boolean): void {
    const antes = this.perguntas.length;
    this.perguntas = this.perguntas.filter(quais);
    if (this.perguntas.length !== antes) this.tela.perguntas(this.abertas());
  }

  private async anotar(...a: Parameters<Cofre['anotar']>): Promise<void> {
    const r = await this.cofre.anotar(...a);
    if (r) this.tela.mudou(r);
  }

  /** O motivo de o cofre não abrir traz o caminho do arquivo: é do dono, que o vê nas Configurações. */
  private async abrindo<T>(f: Promise<T>): Promise<T> {
    try {
      return await f;
    } catch {
      throw new Recusa('o cofre não abriu. Peça ao dono para ver o motivo em Configurações, Cofre');
    }
  }
}
