// Painéis avulsos (Claude, Codex, Antigravity ou terminal), sem orquestrador, e quais dessas IAs a máquina tem. São só do
// app: o servidor não os conhece. Sem Electron aqui: testado em node puro (test/avulsos.test.ts).
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { TerminalComum } from '../comum/config';
import type { AvulsoTela, EstadoTela, IaTela, PedidoAvulso, TipoAvulso } from '../comum/ipc';
import { acharClaude, exigirClaude, FaltaPrograma, linhaDeComando } from './claude';
import type { ContaAberta } from './contas';
import { Falhas, motivoDaSaida, motivoDoErro, saiuNaHora, type Motivo } from './falhas';
import { ehArquivo, noPath } from './noPath';
import { comMais, envLimpo, Ptys } from './ptys';
import { conversaAberta } from './sessaoClaude';
import { acharShell, terminalComum } from './shells';

type Env = NodeJS.ProcessEnv;
type Ia = IaTela['chave'];

const PRAZO = 15000; // o "agy --version" leva uns 3 s
const NOMES: Record<TipoAvulso, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  terminal: 'Terminal',
};
// npm: o .exe nativo, relativo à pasta do .cmd (o pty não passa por cmd.exe). fora: instalação fora do PATH.
// O claude não usa nenhum dos dois: a regra dele é a do claude.ts.
const CLIS: Record<Ia, { cmd: string; nome: string; npm?: string; fora?: string }> = {
  claude: { cmd: 'claude', nome: 'Claude Code' },
  codex: {
    cmd: 'codex',
    nome: 'Codex',
    // shortcut: só x64; em Windows ARM, o pacote é codex-win32-arm64
    npm: 'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
  },
  antigravity: { cmd: 'agy', nome: 'Antigravity', fora: 'agy/bin/agy.exe' }, // %LOCALAPPDATA%
};

/** Roda sem janela e espera. codigo null: não abriu, ou passou do prazo. erros: o que ele escreveu na saída de erro. */
export function rodar(
  exe: string,
  args: string[],
  env: Env,
  prazoMs: number,
): Promise<{ codigo: number | null; saida: string; erros: string }> {
  return new Promise(ok => {
    const fim = (codigo: number | null, saida = '', erros = '') => {
      clearTimeout(t);
      ok({ codigo, saida, erros });
    };
    const t = setTimeout(() => fim(null), prazoMs + 1000); // só se um neto segurar o stdout: antes, o execFile mata
    try {
      const c = linhaDeComando(exe, args, env);
      const linhaPronta = typeof c.args === 'string';
      const opcoes = {
        env,
        timeout: prazoMs,
        windowsHide: true,
        windowsVerbatimArguments: linhaPronta,
        cwd: os.tmpdir(),
      };
      // shortcut: no prazo morre só o cmd.exe de um .cmd preso; o filho dele sai com o job do "nucleo app"
      execFile(c.exe, ([] as string[]).concat(c.args), opcoes, (e, saida, erros) =>
        fim(!e ? 0 : typeof e.code === 'number' && !e.killed ? e.code : null, saida, erros),
      );
    } catch {
      fim(null);
    }
  });
}

/** A versão que o programa diz ter; '' se ele não responde. */
export async function lerVersao(exe: string, env: Env = process.env, prazoMs = PRAZO): Promise<string> {
  const { codigo, saida } = await rodar(exe, ['--version'], envLimpo(env), prazoMs);
  return (codigo === 0 && /\d+(\.\d+)+[\w.-]*/.exec(saida)?.[0]) || '';
}

/** O .exe da IA; '' se não está instalada. */
export async function acharIa(chave: Ia, env: Env = process.env): Promise<string> {
  if (chave === 'claude') return acharClaude(env).caminho;
  const { cmd, npm, fora } = CLIS[chave];
  const [doNpm] = noPath(env, [`${cmd}.cmd`]);
  return (
    [
      npm && doNpm && path.join(path.dirname(doNpm), npm),
      noPath(env, [`${cmd}.exe`])[0],
      fora && env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, fora),
    ].find((f): f is string => !!f && ehArquivo(f)) ?? ''
  );
}

export function lerIas(env: Env = process.env, prazoMs = PRAZO): Promise<IaTela[]> {
  return Promise.all(
    (Object.keys(CLIS) as Ia[]).map(async chave => {
      const caminho = await acharIa(chave, env);
      const versao = caminho ? await lerVersao(caminho, env, prazoMs) : '';
      return {
        chave,
        nome: CLIS[chave].nome,
        instalada: !!caminho,
        versao,
        caminho,
      };
    }),
  );
}

export async function exigirPrograma(tipo: TipoAvulso, env: Env): Promise<string> {
  if (tipo === 'claude') return exigirClaude(env);
  const exe = tipo === 'terminal' ? acharShell(env) : await acharIa(tipo, env);
  if (!exe) throw new FaltaPrograma(NOMES[tipo], `${NOMES[tipo]} não está no PATH nem na pasta do instalador dele.`);
  return exe;
}

/** O que os arquivos de configuração põem no lugar da assinatura sai por aqui. O mesmo texto de nucleo\cobranca.go. */
export const SO_ASSINATURA =
  '{"apiKeyHelper":"","customHeadersHelper":"","forceLoginMethod":"claudeai","env":{"ANTHROPIC_API_KEY":"","ANTHROPIC_AUTH_TOKEN":"","ANTHROPIC_BASE_URL":"","ANTHROPIC_CUSTOM_HEADERS":"","ANTHROPIC_FEDERATION_RULE_ID":"","ANTHROPIC_IDENTITY_TOKEN":"","ANTHROPIC_IDENTITY_TOKEN_FILE":"","ANTHROPIC_PROFILE":"compasso-sem-perfil","CLAUDE_CODE_USE_ANTHROPIC_AWS":"","CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD":"","CLAUDE_CODE_USE_BEDROCK":"","CLAUDE_CODE_USE_FOUNDRY":"","CLAUDE_CODE_USE_GATEWAY":"","CLAUDE_CODE_USE_MANTLE":"","CLAUDE_CODE_USE_VERTEX":""}}';

/** As variáveis que dizem em que certificado o Claude confia: valem as da pessoa. As mesmas de nucleo\cobranca.go. */
export const CERTIFICADOS = ['NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED'];

/** Onde o Claude guarda a configuração: o app nunca passa CLAUDE_CONFIG_DIR adiante (envLimpo). */
export const pastaDoClaude = (env: Env = process.env) => path.join(env.USERPROFILE ?? os.homedir(), '.claude');

/** O settings.json da pessoa. Sem arquivo, ou ilegível: vazio, como no próprio Claude. pasta: a da conta. */
export function settingsDaPessoa(env: Env = process.env, pasta = pastaDoClaude(env)): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(path.join(pasta, 'settings.json'), 'utf8').replace(/^\ufeff/, '')) ?? {};
  } catch {
    return {};
  }
}

/** O --settings de um Claude aberto pelo app: SO_ASSINATURA e os certificados da pessoa (a certificadosDaPessoa do Go). */
export function soAssinatura(env: Env = process.env, pasta?: string): string {
  const daPessoa = settingsDaPessoa(env, pasta).env ?? {};
  const s = JSON.parse(SO_ASSINATURA) as { env: Record<string, string> };
  for (const nome of CERTIFICADOS) {
    s.env[nome] = '';
    for (const de of [env, daPessoa])
      for (const [k, v] of Object.entries(de)) if (k.toUpperCase() === nome && v != null) s.env[nome] = String(v);
  }
  return JSON.stringify(s);
}

/** Como abrir uma IA avulsa, pelo que o dono escolheu. Quem decide é o servidor (nucleo/ia.go). */
export interface ModoAvulso {
  /** Codex e Antigravity: os argumentos prontos. Ausente: servidor antigo, e vão só o modelo e o effort. */
  args?: string[];
  /** Este e os dois seguintes são só do Claude. O --permission-mode; '': o do Claude da pessoa. */
  permissao: string;
  /** Neste projeto vale a chave, o endereço ou o comando dos arquivos de configuração. */
  arquivoManda: boolean;
  /** O que somar ao settings.json da sessão. */
  settings: Record<string, unknown>;
  /** Já com o padrão do dono; '': o do programa da pessoa. */
  modelo: string;
  effort: string;
  /** Em que conta abre. Ausente: a IA só tem uma. */
  conta?: ContaAberta;
}
type Escolha = Pick<PedidoAvulso, 'modelo' | 'effort'>;
/** Um pedido de avulso que é de uma IA, e não de um terminal. */
export type PedidoIa = Escolha & { tipo: Ia };
const ehDeIa = <P extends PedidoAvulso>(p: P): p is P & PedidoIa => p.tipo !== 'terminal';
/** Sem saber o que o dono escolheu. */
export const soPadrao = ({ modelo, effort }: Escolha): ModoAvulso => ({
  permissao: '',
  arquivoManda: false,
  settings: {},
  modelo,
  effort,
});

/** Os argumentos de cada CLI (conferidos no --help dela). aviso: o que foi pedido e ela não aceita. */
export function argumentos(p: PedidoAvulso, modo: ModoAvulso, env: Env): { args: string[]; aviso: string } {
  const par = (nome: string, valor: string) => (valor ? [nome, valor] : []);
  // um --settings só: o segundo apagaria o primeiro
  const assinatura = () => JSON.parse(soAssinatura(env, modo.conta?.env.CLAUDE_CONFIG_DIR));
  const settings = { ...(modo.arquivoManda ? {} : assinatura()), ...modo.settings };
  const args = {
    claude: () => [
      ...par('--settings', Object.keys(settings).length ? JSON.stringify(settings) : ''),
      ...(modo.permissao === 'bypassPermissions'
        ? ['--dangerously-skip-permissions']
        : par('--permission-mode', modo.permissao)),
      ...par('--model', modo.modelo),
      ...par('--effort', modo.effort),
    ],
    // --no-daemon e --no-server: sem eles fica um servidor compartilhado rodando depois que o app fecha
    codex: () => [
      '--no-daemon',
      ...(modo.args ?? [...par('-m', p.modelo), ...par('-c', p.effort && `model_reasoning_effort=${p.effort}`)]),
    ],
    antigravity: () => ['--no-server', ...(modo.args ?? [...par('--model', p.modelo), ...par('--effort', p.effort)])],
    terminal: () => [],
  }[p.tipo]();
  const ignorado = p.tipo === 'terminal' && (p.modelo || p.effort);
  return {
    args,
    aviso: ignorado ? 'O terminal não aceita modelo nem effort: abri sem eles.' : '',
  };
}

interface Opcoes {
  pasta: string;
  ptys: Pick<Ptys, 'abrir' | 'fechar' | 'saida'>;
  estado(e: EstadoTela): void;
  aba(id: string, titulo: string, missao: number): void;
  falhas: Falhas;
  /** Escreve no painel. */
  dados(id: string, d: string): void;
  saiu(id: string, codigo: number): void;
  /** A tela esquece o painel: não o repõe depois de recarregar. */
  tirar(id: string): void;
  erro(mensagem: string): void;
  /** Como abrir esta IA; doMenu: o dono a escolheu no menu. A recusa (IA desligada) vem como erro. */
  modo(p: PedidoIa, doMenu: boolean): Promise<ModoAvulso>;
  /** Com que programa abre o terminal comum; ausente: o PowerShell mais novo. */
  shell?(): TerminalComum | undefined;
  /** Um Codex abriu. */
  abriuCodex?(): void;
  env?: Env;
  /** De pé por este tempo, o que tinha falhado conta como aberto. */
  firmeMs?: number;
}

/** Um comando de uma IA à vista, num painel que não é conversa. */
interface Comando {
  ia: Ia;
  titulo: string;
  /** A do usuário: na do projeto, os arquivos dele escolheriam em que conta entrar. */
  pasta: string;
  args: string[];
  /** Só com mais de uma conta. */
  conta?: ContaAberta;
  /** O processo saiu. */
  acabou(): void;
}

export type ComandoIa = 'atualizar' | 'entrar';
/** O agy pela assinatura: com outro provedor no arquivo da pessoa, nem o login ele abre. */
export const AGY_ASSINATURA = ['--no-server', '--settings', '{"modelProvider":""}'];
const COMANDOS: Record<Ia, Record<ComandoIa, Pick<Comando, 'titulo' | 'args'>>> = {
  claude: {
    atualizar: { titulo: 'Atualizar o Claude Code', args: ['update'] },
    entrar: { titulo: 'Entrar na conta do Claude', args: ['auth', 'login'] },
  },
  codex: {
    atualizar: { titulo: 'Atualizar o Codex', args: ['update'] },
    entrar: { titulo: 'Entrar na conta do Codex', args: ['login'] },
  },
  antigravity: {
    atualizar: { titulo: 'Atualizar o Antigravity', args: ['update'] },
    entrar: { titulo: 'Entrar na conta do Antigravity', args: [...AGY_ASSINATURA, 'login'] },
  },
};
const REPETIDO: Record<ComandoIa, string> = {
  atualizar: 'A atualização já está rodando num terminal.',
  entrar: 'O login já está aberto num terminal.',
};

/** A abertura de um avulso. chave: a do item dele na caixinha, a mesma a cada nova tentativa. */
interface Abertura {
  /** Numa IA, já com o modelo e o effort resolvidos. */
  pedido: PedidoAvulso;
  comando?: Comando;
  chave: string;
  exe: string;
  /** Como abriu, para a conversa voltar na mesma conta. */
  modo: ModoAvulso;
  /** O que o programa precisa a mais no ambiente. */
  env?: Record<string, string>;
  desde: number;
  pid?: number;
  firme?: NodeJS.Timeout;
}

/** Os avulsos abertos, somados ao estado que vem do servidor. */
export class Avulsos {
  private lista: AvulsoTela[] = [];
  private aberturas = new Map<string, Abertura>();
  private n = 0;
  private fim = false;
  private base: EstadoTela;
  constructor(private o: Opcoes) {
    this.base = {
      projeto: path.basename(o.pasta),
      caminho: o.pasta,
      missoes: [],
    };
  }

  /** O estado do servidor passa por aqui e sai com os avulsos. */
  estado(e: EstadoTela): void {
    this.base = e;
    this.o.estado({ ...e, avulsos: this.lista.map(a => ({ ...a })) });
  }

  /** O id é de avulso: o 'pty-abrir' dele nunca abre outro processo. */
  static dono(id: string): boolean {
    return /^v\d+$/.test(id);
  }

  /** undefined: não é de avulso, ou já foi fechado. */
  de(id: string): AvulsoTela | undefined {
    return this.lista.find(a => a.id === id);
  }

  /** Atualizar uma IA ou entrar na conta dela, num terminal à vista no projeto aberto, rodando na pasta do usuário. */
  async comandoIa(ia: Ia, qual: ComandoIa, acabou: () => void, conta?: ContaAberta): Promise<void> {
    const { titulo: comum, args } = COMANDOS[ia][qual];
    const titulo = conta?.nome ? `Entrar na conta ${conta.nome} do ${NOMES[ia]}` : comum;
    if (this.lista.some(a => a.vivo && this.aberturas.get(a.id)?.comando?.titulo === titulo))
      throw new Error(REPETIDO[qual]);
    const env = this.o.env ?? process.env;
    await exigirPrograma(ia, env);
    const comando = { ia, titulo, args, acabou, conta, pasta: env.USERPROFILE ?? os.homedir() };
    await this.abrir({ tipo: 'terminal', modelo: '', effort: '', missao: '' }, undefined, comando);
  }

  /** velha: a chave do item da caixinha, ao tentar de novo. comando: no lugar do programa do tipo. */
  async abrir(p: PedidoAvulso, velha?: string, comando?: Comando): Promise<void> {
    const env = this.o.env ?? process.env;
    const programa = comando?.ia ?? p.tipo;
    const falta = `avulso:${programa}`;
    // o terminal comum abre no que o dono escolheu
    const comum = programa === 'terminal' ? terminalComum(env, this.o.shell?.()) : undefined;
    let exe: string;
    try {
      exe = comum?.exe ?? (await exigirPrograma(programa, env));
    } catch (e) {
      const chave = velha ?? falta;
      if (!this.fim) this.falhou(chave, NOMES[programa], p, motivoDoErro(e as Error, this.o.pasta), '', comando);
      return;
    }
    let modo = soPadrao(p);
    try {
      if (ehDeIa(p)) modo = await this.o.modo(p, true);
    } catch (e) {
      if (velha) this.o.falhas.soltar(velha); // o botão volta: ligada a IA, tentar de novo abre
      if (!this.fim) this.o.erro((e as Error).message);
      return;
    }
    if (this.fim) return; // o app fechando: um processo aberto agora sobraria
    if (velha !== falta) this.o.falhas.resolver(falta); // foi instalado desde então
    const { args, aviso } = comando ? { args: comando.args, aviso: '' } : argumentos(p, modo, env);
    for (const texto of [aviso, comum?.aviso]) if (texto) this.o.erro(texto);
    const id = `v${++this.n}`;
    const conta = comando?.conta ?? modo.conta;
    const titulo = comando?.titulo ?? [`${NOMES[p.tipo]} ${this.n}`, conta?.nome].filter(Boolean).join(' · ');
    const a: AvulsoTela = {
      id,
      tipo: p.tipo,
      titulo,
      missao: p.missao,
      vivo: true,
      modelo: modo.modelo,
      effort: modo.effort,
      ...(comando && { pasta: comando.pasta, comando: true }),
      ...(conta && { conta: conta.id }),
    };
    this.lista.push(a);
    const pedido = { ...p, modelo: modo.modelo, effort: modo.effort };
    const mais = { ...comum?.env, ...conta?.env };
    const abertura: Abertura = { pedido, comando, chave: velha ?? id, exe, modo, env: mais, desde: 0 };
    this.aberturas.set(id, abertura);
    this.iniciar(a, abertura, comum?.args ?? args);
  }

  /** Abre o processo no painel do avulso, novo ou recomeçado. */
  private iniciar(a: AvulsoTela, abertura: Abertura, args: string[]): void {
    const { id, titulo } = a;
    const { pedido: p, exe, comando } = abertura;
    const env = this.o.env ?? process.env;
    const pasta = comando?.pasta ?? this.o.pasta;
    abertura.desde = performance.now();
    a.desde = new Date().toISOString();
    this.estado(this.base); // antes da aba: a tela já a encontra no estado
    this.o.aba(id, titulo, Number(p.missao.slice(1)));
    // sem esperar o 'pty-abrir' da tela: ele só ajusta o tamanho
    try {
      const limpo = envLimpo(env, p.tipo === 'terminal' && !comando);
      abertura.pid = this.o.ptys.abrir(id, exe, args, pasta, 80, 24, comMais(limpo, abertura.env));
    } catch (e) {
      this.o.dados(id, `\r\n[falha ao abrir ${exe}: ${(e as Error).message}]\r\n`);
      this.o.saiu(id, -1);
      a.vivo = false;
      this.estado(this.base);
      return this.falhou(abertura.chave, titulo, p, motivoDoErro(e as Error, pasta), id, comando);
    }
    if (a.tipo === 'codex') this.o.abriuCodex?.();
    if (this.o.falhas.tem(abertura.chave))
      abertura.firme = setTimeout(() => this.o.falhas.resolver(abertura.chave), this.o.firmeMs ?? 3000);
  }

  /** Os pids dos Codex abertos; o terminal que atualiza ou entra na conta não é um. */
  codexAbertos(): number[] {
    return this.lista.flatMap(a => (a.vivo && a.tipo === 'codex' && this.aberturas.get(a.id)?.pid) || []);
  }

  /** Os terminais de pé nesta conta, com o login dela. */
  naConta(conta: string): { id: string; titulo: string }[] {
    const da = ({ comando, modo }: Abertura) => (comando?.conta ?? modo.conta)?.id;
    return this.lista
      .filter(a => a.vivo && da(this.aberturas.get(a.id)!) === conta)
      .map(({ id, titulo }) => ({ id, titulo }));
  }

  /** A conversa do Claude no painel; '' se não há. undefined: o id não é de avulso. */
  conversa(id: string): string | undefined {
    const a = this.de(id);
    const { pid, modo } = this.aberturas.get(id) ?? {};
    if (!a) return undefined;
    return a.vivo && a.tipo === 'claude' && pid
      ? conversaAberta(pid, Date.parse(a.desde!), this.o.env?.USERPROFILE, modo?.conta?.env.CLAUDE_CONFIG_DIR)
      : '';
  }

  /** Fecha e abre de novo na mesma conversa, no mesmo painel. O erro diz por que nada mudou. */
  async recomecar(id: string): Promise<void> {
    const sessao = this.conversa(id);
    if (!sessao) throw new Error('Ele ainda não tem conversa para retomar: nada foi fechado.');
    const a = this.de(id)!;
    const abertura = this.aberturas.get(id)!;
    const { pedido } = abertura;
    // o modelo e o effort são os da abertura, mesmo que o padrão do dono tenha mudado
    const agora = await this.o.modo({ ...pedido, tipo: 'claude' }, false);
    // e a conta também: se a do projeto é outra, vale tudo como abriu, que as opções de agora são daquela
    const mesma = (agora.conta?.id ?? 'claude') === (abertura.modo.conta?.id ?? 'claude');
    const modo = { ...(mesma ? agora : abertura.modo), modelo: pedido.modelo, effort: pedido.effort };
    const { args } = argumentos(pedido, modo, this.o.env ?? process.env);
    const saida = this.o.ptys.saida(id);
    this.o.ptys.fechar(id);
    await saida;
    if (this.fim || this.de(id) !== a) return; // fechado no meio
    this.iniciar(a, abertura, ['--resume', sessao, ...args]);
  }

  /** id: o painel que ficou morto na tela, e que sai quando o dono tenta de novo. */
  private falhou(chave: string, nome: string, p: PedidoAvulso, motivo: Motivo, id = '', comando?: Comando): void {
    this.o.falhas.registrar({
      chave,
      nome,
      missao: p.missao,
      ...motivo,
      tentar: () => {
        this.tirar(id);
        return this.abrir(p, chave, comando);
      },
    });
  }

  /** Resolve quando o processo saiu. */
  async fechar(id: string): Promise<void> {
    const a = this.aberturas.get(id);
    this.tirar(id);
    if (a) this.o.falhas.resolver(a.chave);
    await this.o.ptys.saida(id);
  }

  private tirar(id: string): void {
    const i = this.lista.findIndex(a => a.id === id);
    if (i < 0) return;
    this.lista.splice(i, 1);
    clearTimeout(this.aberturas.get(id)?.firme);
    this.aberturas.delete(id);
    this.o.tirar(id);
    this.o.ptys.fechar(id);
    this.estado(this.base);
  }

  /** O processo do id saiu sozinho; ids que não são de avulso não fazem nada. */
  saiu(id: string, codigo: number): void {
    const a = this.lista.find(x => x.id === id);
    if (!a?.vivo) return;
    a.vivo = false;
    this.estado(this.base);
    const { pedido, comando, chave, exe, desde, firme } = this.aberturas.get(id)!;
    clearTimeout(firme);
    const ms = performance.now() - desde;
    if (!this.fim && saiuNaHora(ms, codigo))
      this.falhou(chave, a.titulo, pedido, motivoDaSaida(exe, ms, codigo), id, comando);
    if (!this.fim) comando?.acabou();
  }

  /** O app vai fechar: quem estava abrindo desiste. */
  encerrar(): void {
    this.fim = true;
  }
}
