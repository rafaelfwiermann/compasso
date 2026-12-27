// O cofre: as credenciais do dono num arquivo cifrado com a cifra do Windows. Regras e arquivo, sem Electron (quem cifra vem
// do index.ts, com o safeStorage). O segredo só sai daqui por achar(), no lado principal (cofre-uso.ts); para a página vai
// CredencialTela. Nenhum erro daqui repete o que veio, nem a mensagem de um JSON.parse, que cita o texto. Nada fica na
// memória entre um pedido e outro: cada um lê o arquivo, um por vez.
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type {
  CampoCofre,
  CamposCredencial,
  CredencialTela,
  DadosCredencial,
  PedidoCofre,
  RespostaCofre,
  UltimoUso,
  UsoDosAgentes,
} from '../comum/cofre';
import { USO_DOS_AGENTES } from '../comum/cofre';
import { type DoisFatores, lerDoisFatores } from './dois-fatores';

export interface Cifra {
  disponivel(): Promise<boolean>;
  cifrar(texto: string): Promise<Buffer>;
  abrir(cifrado: Buffer): Promise<string>;
}
/** O que o dono respondeu numa missão. O endereço vai junto: se ele mudar, a resposta não vale mais. */
export interface RespostaDaMissao {
  ws: string;
  missao: number;
  endereco: string;
  pode: boolean;
}
/** Como está no arquivo, com o segredo: só o lado principal a recebe. */
export interface Credencial extends CamposCredencial {
  id: string;
  segredo: string;
  doisFatores?: DoisFatores;
  respostas?: RespostaDaMissao[];
  ultimoUso?: UltimoUso;
}

/** Do formato do arquivo: campo novo que a versão anterior pode ignorar não muda o número. */
const VERSAO = 1;

/** O pedido não vale; a mensagem vai para o dono. */
class Recusa extends Error {
  constructor(
    mensagem: string,
    readonly campo?: CampoCofre,
  ) {
    super(mensagem);
  }
}
/** O cofre não abre, e nada se grava por cima. */
class Parado extends Error {}

// eslint-disable-next-line no-control-regex
const CONTROLE = /[\x00-\x1f\x7f]/;
const codigoDe = (e: unknown) => (e as NodeJS.ErrnoException).code ?? (e as Error).name;
const chaveNome = (nome: string) => nome.trim().normalize('NFC').toLocaleLowerCase('pt-BR');

/** https, ou http só neste computador; null: não serve. Usuário e senha no endereço apareceriam na tela. */
export function enderecoConferido(texto: string): string | null {
  if (!texto) return '';
  let u: URL;
  try {
    u = new URL(texto);
  } catch {
    return null;
  }
  const aqui = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  const protocolo = u.protocol === 'https:' || (u.protocol === 'http:' && aqui);
  return protocolo && !u.username && !u.password && texto.length <= 2000 ? u.href : null;
}

/** Os campos que não são segredo, conferidos e arrumados. */
function arrumar(itens: Credencial[], id: string, c: CamposCredencial): CamposCredencial {
  if (id && !itens.some(i => i.id === id))
    throw new Recusa('Essa credencial já foi apagada. Cancele e confira a lista.');
  const nome = c.nome.trim().normalize('NFC');
  if (!nome || nome.length > 80 || CONTROLE.test(nome))
    throw new Recusa('Dê um nome de 1 a 80 letras, numa linha só.', 'nome');
  if (itens.some(i => i.id !== id && chaveNome(i.nome) === chaveNome(nome)))
    throw new Recusa('Já existe uma credencial com esse nome. Escolha outro.', 'nome');
  const endereco = enderecoConferido(c.endereco.trim());
  if (endereco === null || (c.tipo === 'site' && !endereco))
    throw new Recusa(
      'O endereço precisa começar com https:// (ou http://localhost), sem usuário nem senha dentro dele.',
      'endereco',
    );
  const usuario = c.usuario.trim();
  if (usuario.length > 200 || CONTROLE.test(usuario))
    throw new Recusa('O usuário vai até 200 letras, numa linha só.', 'usuario');
  if (c.observacao.length > 2000) throw new Recusa('A observação vai até 2000 letras.', 'observacao');
  if (c.projetos && !c.projetos.length)
    throw new Recusa('Escolha ao menos um projeto, ou marque “Todos os projetos”.', 'projetos');
  const { tipo, observacao, projetos } = c;
  const antes = itens.find(i => i.id === id);
  const [agentes, subdominios] = [c.agentes ?? antes?.agentes, c.subdominios ?? antes?.subdominios];
  return { nome, tipo, endereco, usuario, observacao, projetos, agentes, subdominios };
}

/** Sem a escolha (gravada antes dela), pergunta; a que esta versão não conhece fecha. */
export const usoDosAgentes = ({ agentes = 'perguntar' }: Pick<Credencial, 'agentes'>): UsoDosAgentes =>
  USO_DOS_AGENTES.includes(agentes) ? agentes : 'nao';

// campo a campo: nada de espalhar o item, que leva o segredo junto
const paraTela = (itens: Credencial[]): CredencialTela[] =>
  itens
    .map(i => ({
      id: i.id,
      nome: i.nome,
      tipo: i.tipo,
      endereco: i.endereco,
      usuario: i.usuario,
      observacao: i.observacao,
      projetos: i.projetos,
      agentes: usoDosAgentes(i),
      subdominios: i.subdominios === true,
      temDoisFatores: !!i.doisFatores,
      ...(i.ultimoUso && { ultimoUso: i.ultimoUso }),
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

/** Um item inteiro. Sem projetos ele valeria em todos: o que falta é defeito, e não padrão. Campo a mais passa. */
function ehItem(v: unknown): v is Credencial {
  if (typeof v !== 'object' || !v) return false;
  const i = v as Record<string, unknown>;
  const textos = ['id', 'nome', 'tipo', 'endereco', 'usuario', 'observacao', 'segredo'];
  return (
    textos.every(c => typeof i[c] === 'string') &&
    (i.projetos === null || Array.isArray(i.projetos)) &&
    (i.respostas === undefined || Array.isArray(i.respostas)) &&
    (i.doisFatores === undefined || typeof (i.doisFatores as DoisFatores | null)?.segredo === 'string')
  );
}

/**
 * Espera a chave do safeStorage chegar ao "Local State", o arquivo dela. Na primeira partida de todas o Chromium só a grava
 * uns 10 s depois, e o que se cifrou antes não abre mais se o app morrer nesse tempo.
 * shortcut: só vê se há uma chave; se a do disco não serve mais (pasta trazida de outro computador), a nova também leva
 * uns 10 s, e isto não percebe. Trocar se algo passar a gravar sozinho na partida.
 */
export async function esperarChave(
  arquivo: string,
  pausa: () => Promise<unknown> = () => new Promise(ok => setTimeout(ok, 100)),
): Promise<void> {
  // 20 s: menos que o prazo da tela
  for (let vez = 0; vez < 200; vez++) {
    try {
      const { os_crypt } = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as { os_crypt?: { encrypted_key?: unknown } };
      if (os_crypt?.encrypted_key) return;
    } catch {
      // ainda não existe, ou está sendo trocado
    }
    await pausa();
  }
  throw new Error('a chave da cifra não chegou ao disco');
}

export class Cofre {
  private fila: Promise<unknown> = Promise.resolve();
  private readonly antes: string;

  constructor(
    private readonly arquivo: string,
    private readonly cifra: Cifra,
    /** Trocado só pelo teste do disco cheio. */
    private readonly escrever: typeof fs.writeFileSync = fs.writeFileSync,
  ) {
    this.antes = `${arquivo}.antes`;
  }

  /** O que está gravado mudou. */
  aoMudar: (itens: Credencial[]) => void = () => {};

  /** O endereço é de muitos donos, como com.br: os subdomínios dele são os sites dos outros. Quem sabe é o Chromium (index.ts). */
  deMuitos: (host: string) => Promise<boolean> = async () => false;

  /** Um pedido da tela. responder: a quem pediu; aosOutros: às outras páginas, quando algo mudou. */
  async pedir(
    p: PedidoCofre,
    responder: (r: RespostaCofre) => void,
    aosOutros: (r: RespostaCofre) => void = () => {},
  ): Promise<void> {
    const n = p.tipo === 'ler' ? 0 : p.n;
    try {
      await this.naVez(async () => {
        const itens = await this.abrir();
        if (p.tipo === 'ler') return responder({ n, itens: paraTela(itens), comAgentes: true });
        if (p.tipo !== 'apagar') await this.conferirSubdominios(arrumar(itens, p.id, p.dados));
        if (p.tipo === 'conferir') return responder({ n });
        const novos = p.tipo === 'gravar' ? this.com(itens, p.id, p.dados) : itens.filter(i => i.id !== p.id);
        await this.guardar(novos);
        responder({ n, itens: paraTela(novos) });
        aosOutros({ n: 0, itens: paraTela(novos) });
        this.aoMudar(novos);
      });
    } catch (e) {
      if (e instanceof Parado) return responder({ n, parado: e.message });
      if (e instanceof Recusa) return responder({ n, erro: e.message, campo: e.campo });
      console.error(`[cofre] ${p.tipo}: ${codigoDe(e)}`); // só o código: a mensagem pode citar o conteúdo
      responder({ n, erro: 'O cofre não conseguiu fazer isso. Feche e abra o compasso.' });
    }
  }

  /** As que valem no projeto ws, com o segredo. Só para o lado principal: nunca vão para uma página. */
  async doProjeto(ws: string): Promise<Credencial[]> {
    const itens = await this.naVez(() => this.abrir());
    return itens.filter(i => !i.projetos || i.projetos.includes(ws));
  }

  async achar(nome: string, ws: string): Promise<Credencial | undefined> {
    return (await this.doProjeto(ws)).find(i => chaveNome(i.nome) === chaveNome(nome));
  }

  /** Grava o que o uso mudou nela; muda undefined: nada. Devolve a lista para as páginas, se gravou. */
  anotar(id: string, muda: (c: Credencial) => Partial<Credencial> | undefined): Promise<RespostaCofre | undefined> {
    return this.naVez(async () => {
      const itens = await this.abrir();
      const antes = itens.find(i => i.id === id);
      const mudou = antes && muda(antes);
      if (!mudou) return undefined;
      const novos = itens.map(i => (i === antes ? { ...antes, ...mudou } : i));
      await this.guardar(novos);
      this.aoMudar(novos);
      return { n: 0, itens: paraTela(novos) };
    });
  }

  private async conferirSubdominios({ tipo, endereco, subdominios }: CamposCredencial): Promise<void> {
    if (tipo !== 'site' || !subdominios) return;
    const host = new URL(endereco).hostname;
    if (await this.deMuitos(host))
      throw new Recusa(
        `Os subdomínios de ${host} são sites de outros donos, e a senha entraria neles. Escreva o endereço do seu site, ou desmarque “Também nos subdomínios”.`,
        'endereco',
      );
  }

  private naVez<T>(f: () => Promise<T>): Promise<T> {
    const r = this.fila.then(f);
    this.fila = r.catch(() => {});
    return r;
  }

  /** A lista com a credencial criada ou mudada. */
  private com(itens: Credencial[], id: string, d: DadosCredencial): Credencial[] {
    const campos = arrumar(itens, id, d);
    const antes = itens.find(i => i.id === id);
    if (!d.segredo && !antes) throw new Recusa('Falta o segredo: a senha ou a chave.', 'segredo');
    if (d.segredo.length > 4096) throw new Recusa('O segredo vai até 4096 letras.', 'segredo');
    let doisFatores = d.tirarDoisFatores ? undefined : antes?.doisFatores;
    if (d.doisFatores)
      try {
        doisFatores = lerDoisFatores(d.doisFatores);
      } catch (e) {
        throw new Recusa((e as Error).message, 'doisFatores');
      }
    const item: Credencial = {
      ...antes, // campo que uma versão mais nova tenha posto fica
      ...campos,
      id: antes?.id ?? randomUUID(),
      segredo: d.segredo || antes!.segredo,
      doisFatores,
      respostas: undefined, // o dono mexeu nela: volta a perguntar em cada missão
    };
    return antes ? itens.map(i => (i === antes ? item : i)) : [...itens, item];
  }

  private async abrir(): Promise<Credencial[]> {
    const onde = `Arquivo: ${this.arquivo}`;
    const estragado = () =>
      new Parado(
        `O arquivo do cofre está estragado, e não foi apagado nem mudado. Para usar a cópia, feche o ` +
          `compasso, guarde este arquivo à parte e tire o “.antes” do nome da cópia, ao lado dele. ${onde}`,
      );
    if (!(await this.cifra.disponivel().catch(() => false)))
      throw new Parado(
        'A cifra do Windows não está disponível agora: o cofre não abre nem grava. Feche e abra o compasso; se ' +
          'continuar, entre de novo na sua conta do Windows.',
      );
    let lido: string;
    try {
      lido = fs.readFileSync(this.arquivo, 'utf8');
    } catch (e) {
      if (codigoDe(e) !== 'ENOENT') throw new Parado(`Não deu para ler o cofre (${codigoDe(e)}). ${onde}`);
      // sem o principal e com a cópia: começar do zero a perderia na primeira gravação
      if (fs.existsSync(this.antes))
        throw new Parado(
          `O arquivo do cofre sumiu, mas a cópia está lá. Para usá-la, tire o “.antes” do nome dela; para ` +
            `começar um cofre novo, tire a cópia da pasta. ${onde}`,
        );
      return [];
    }
    let a: { compasso?: unknown; versao?: unknown; cifrado?: unknown };
    try {
      a = Object(JSON.parse(lido));
    } catch {
      throw estragado();
    }
    if (a.compasso !== 'cofre' || typeof a.versao !== 'number') throw estragado();
    if (a.versao > VERSAO)
      throw new Parado(
        `O cofre foi gravado por uma versão mais nova do compasso, e não foi mudado. Atualize o compasso. ${onde}`,
      );
    if (typeof a.cifrado !== 'string') throw estragado();
    let claro: string;
    try {
      claro = await this.cifra.abrir(Buffer.from(a.cifrado, 'base64'));
    } catch {
      throw new Parado(
        'Não deu para abrir o cofre: ele foi cifrado em outro computador ou usuário do Windows, ou o arquivo está ' +
          'estragado. Ele não foi apagado nem mudado. Abra no computador e usuário de origem, ou, para começar um ' +
          `cofre novo, tire da pasta este arquivo e a cópia “.antes”. ${onde}`,
      );
    }
    try {
      const { itens } = JSON.parse(claro) as { itens?: unknown };
      if (Array.isArray(itens) && itens.every(ehItem)) return itens;
    } catch {
      // cai no estragado, sem a mensagem do parse
    }
    throw estragado();
  }

  /**
   * Grava dois temporários e troca: o arquivo e a cópia ".antes", para o caso de um deles estragar. Os dois levam o mesmo:
   * com a versão anterior na cópia, o que o dono apagou continuaria lá.
   */
  private async guardar(itens: Credencial[]): Promise<void> {
    let cifrado: Buffer;
    try {
      const claro = JSON.stringify({ itens });
      cifrado = await this.cifra.cifrar(claro);
      // os dois arquivos vão mudar: o novo tem de abrir antes
      if ((await this.cifra.abrir(cifrado)) !== claro) throw new Error('cifrou errado');
    } catch {
      throw new Recusa('O Windows não cifrou o cofre, e nada mudou. Feche e abra o compasso.');
    }
    const novo = `${this.arquivo}.novo`;
    const copia = `${this.antes}.novo`;
    const primeira = !fs.existsSync(this.arquivo);
    try {
      fs.mkdirSync(path.dirname(this.arquivo), { recursive: true });
      const texto = JSON.stringify({ compasso: 'cofre', versao: VERSAO, cifrado: cifrado.toString('base64') });
      for (const f of [copia, novo]) this.escrever(f, texto, { flush: true });
      // a cópia antes: se cair entre as duas, o que se apagou continua na lista, e o dono vê que não saiu
      fs.renameSync(copia, this.antes);
      fs.renameSync(novo, this.arquivo);
    } catch (e) {
      // a cópia sem o principal pararia o cofre, e nada foi gravado
      for (const f of primeira ? [novo, copia, this.antes] : [novo, copia])
        try {
          fs.rmSync(f, { force: true });
        } catch {
          // o temporário fica, e a próxima gravação passa por cima
        }
      throw new Recusa(
        `Não deu para gravar o cofre (${codigoDe(e)}); o que estava gravado continua. Confira o espaço no disco e se a ` +
          `pasta aceita escrita: ${path.dirname(this.arquivo)}`,
      );
    }
  }
}
