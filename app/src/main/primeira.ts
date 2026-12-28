// A tela "Vamos começar": o que falta para abrir a Home (Claude Code e conta) ou o primeiro projeto (a pasta também) e como
// resolver cada coisa. Nada fica anotado além da pasta escolhida: fechou no meio, a conferência acha o ponto certo sozinha.
// Sem Electron aqui: testado em node puro (test/primeira.test.ts). A página é a renderer/primeira.ts.
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import type { AcaoPrimeira, CuidadoPasta, EstadoPrimeira } from '../comum/ipc';
import { lerVersao, rodar } from './avulsos';
import { acharClaude } from './claude';
import { envLimpo, Ptys } from './ptys';

type Env = NodeJS.ProcessEnv;
type Trabalho = 'instalar' | 'atualizar' | 'entrar';

export const PAGINA_OFICIAL = 'https://code.claude.com/docs/en/setup';
const CLAUDE_MINIMO = '2.1.139'; // abaixo disso os hooks do compasso não funcionam; o preparar.ps1 usa a mesma
const INSTALADOR = 'https://claude.ai/install.ps1';
const PRAZO = 15000;
const PRAZO_ABERTURA = 5000; // quem já tem projeto não espera mais que isto por um Claude lento

/** a é menor que b, comparando número a número ("2.1.99" < "2.1.139"). */
export function versaoMenor(a: string, b: string): boolean {
  const [x, y] = [a, b].map(v => v.split(/[^\d]+/).map(Number));
  for (let i = 0; i < y.length; i++) if ((x[i] || 0) !== y[i]) return (x[i] || 0) < y[i];
  return false;
}

/** O que avisar sobre a pasta do projeto. */
export function cuidadosPasta(pasta: string, env: Env = process.env): CuidadoPasta[] {
  /** b é a própria a ou está dentro dela. */
  const contem = (a: string | undefined, b: string | undefined) => {
    if (!a || !b) return false;
    const r = path.relative(a, b); // no Windows não diferencia maiúsculas
    return r === '' || (!/^\.\.([\\/]|$)/.test(r) && !path.isAbsolute(r));
  };
  if (path.resolve(path.parse(pasta).root) === path.resolve(pasta)) return ['raiz'];
  const nuvem =
    [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].some(o => contem(o, pasta)) ||
    pasta.split(/[\\/]/).some(p => /^OneDrive( - .+)?$/i.test(p));
  const cuidados: [CuidadoPasta, boolean][] = [
    ['onedrive', nuvem],
    ['usuario', contem(pasta, env.USERPROFILE)],
    ['windows', contem(env.SystemRoot, pasta)],
  ];
  return cuidados.filter(([, sim]) => sim).map(([c]) => c);
}

function ehPasta(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Dá para conectar no site: separa "não consegui conectar" de "o instalador falhou", em qualquer idioma do Windows. */
function alcanca(endereco: string): Promise<boolean> {
  const { hostname, port, protocol } = new URL(endereco);
  return new Promise(ok => {
    const s = net.connect({ host: hostname, port: Number(port) || (protocol === 'https:' ? 443 : 80), timeout: 5000 });
    const fim = (sim: boolean) => {
      s.destroy();
      ok(sim);
    };
    s.on('connect', () => fim(true));
    s.on('error', () => fim(false));
    s.on('timeout', () => fim(false));
  });
}

interface Opcoes {
  /** A pasta que o "nucleo app" mandou abrir; '' = nenhuma. */
  projeto: string;
  /** Abrir na Home: a pasta não é pedida. */
  semPasta?: boolean;
  sumida: string;
  /** Onde fica a pasta escolhida até o projeto abrir. */
  arquivo: string;
  ptys: Pick<Ptys, 'abrir' | 'fechar'>;
  estado(e: EstadoPrimeira): void;
  /** Pede o terminal à tela, que responde com o tamanho dele (abrirPty). */
  aba(id: string): void;
  /** O seletor de pasta do Windows; '' = cancelou. */
  escolherPasta(inicio: string): Promise<string>;
  abrirPagina(endereco: string): void;
  /** Registra o projeto na pasta (o "nucleo preparar"). Sem pasta, não é chamado. */
  preparar(pasta: string): Promise<void>;
  env?: Env;
  /** Só o teste troca. */
  conectar?(endereco: string): Promise<boolean>;
}

export class Primeira {
  static readonly ID = 'primeira'; // do terminal
  private e: EstadoPrimeira;
  private env: Env;
  private trabalho?: { qual: Trabalho; exe: string; args: string[]; aberto: boolean; cancelado: boolean };
  private claude = ''; // o caminho do que serve
  private prazo = PRAZO_ABERTURA;
  private abriu: (pasta: string) => void = () => {};

  constructor(private o: Opcoes) {
    this.env = o.env ?? process.env;
    const caminho = o.projeto || (o.semPasta ? '' : this.guardada());
    const sugerida = path.join(this.env.USERPROFILE ?? 'C:\\', 'Compasso', 'Meu projeto');
    this.e = {
      novo: !o.projeto && !o.semPasta,
      ...(o.semPasta && { semPasta: true }),
      minimo: CLAUDE_MINIMO,
      claude: { situacao: 'procurando', versao: '', motivo: '' },
      conta: 'espera',
      pasta: { caminho, cuidados: caminho ? cuidadosPasta(caminho, this.env) : [], erro: '' },
      sugerida: { caminho: sugerida, existe: fs.existsSync(sugerida) },
      sumida: o.sumida,
      terminal: '',
      abrir: 'falta',
      erro: '',
    };
  }

  /** Com projeto ou a caminho da Home. true: nada falta, e a tela não aparece. Um Claude que não responde não segura quem já usa. */
  async conferir(): Promise<boolean> {
    await this.procurar();
    this.prazo = PRAZO;
    const { claude, conta } = this.e;
    return claude.situacao === 'mudo' || (claude.situacao === 'pronto' && conta !== 'fora');
  }

  /** Resolve com a pasta ('' para a Home) quando a pessoa manda abrir. */
  esperar(): Promise<string> {
    this.prazo = PRAZO;
    if (this.e.novo) void this.procurar();
    return new Promise(ok => (this.abriu = ok));
  }

  mandar(): void {
    const { claude, conta, pasta, semPasta, abrir } = this.e;
    const comPasta = !!semPasta || !!pasta.caminho;
    const pronto = claude.situacao === 'pronto' && ['pronto', 'duvida'].includes(conta) && comPasta;
    if (abrir !== 'abrindo') this.e.abrir = pronto ? 'pronto' : 'falta';
    this.o.estado(structuredClone(this.e));
  }

  async fazer(acao: AcaoPrimeira): Promise<void> {
    const { claude, conta, pasta } = this.e;
    if (this.e.abrir === 'abrindo') return;
    const parado = !this.trabalho && claude.situacao !== 'procurando' && conta !== 'conferindo';
    if (acao === 'pagina') this.o.abrirPagina(PAGINA_OFICIAL);
    else if (acao === 'cancelar') this.cancelar();
    else if (acao === 'escolher' && this.e.novo) this.usar(await this.o.escolherPasta(this.env.USERPROFILE ?? ''));
    else if (acao === 'sugerida' && this.e.novo) this.usarSugerida();
    else if (!parado)
      return; // clique repetido, ou de uma tela que já mudou
    else if (acao === 'procurar' && claude.situacao !== 'pronto') await this.procurar(true);
    else if (acao === 'conferir' && conta !== 'espera') await this.conferirConta();
    else if (acao === 'instalar' && ['falta', 'mudo', 'falhou'].includes(claude.situacao)) this.rodar('instalar');
    else if (acao === 'atualizar' && this.claude && ['antiga', 'falhou'].includes(claude.situacao))
      this.rodar('atualizar');
    else if (acao === 'entrar' && ['fora', 'falhou', 'duvida'].includes(conta)) this.rodar('entrar');
    else if (acao === 'abrir' && this.e.abrir === 'pronto') await this.abrir(pasta.caminho);
    else if (acao === 'pular' && !this.e.novo && claude.situacao === 'pronto') await this.abrir(pasta.caminho);
  }

  // ---- Claude Code e conta

  private async procurar(denovo = false): Promise<void> {
    Object.assign(this.e, { conta: 'espera', terminal: '' });
    this.dizerClaude({ situacao: 'procurando', versao: '', motivo: '' });
    const achado = await this.achar();
    await this.concluir(denovo ? { ...achado, motivo: 'denovo' } : achado);
  }

  private async achar(): Promise<EstadoPrimeira['claude']> {
    const { caminho, procurado } = acharClaude(this.env);
    this.claude = caminho;
    const claude = (situacao: EstadoPrimeira['claude']['situacao'], versao = '') =>
      ({ situacao, versao, motivo: '' }) as const;
    if (!caminho) return claude(/^COMPASSO_APP_/.test(procurado[0]) ? 'variavel' : 'falta');
    const versao = await lerVersao(caminho, this.env, this.prazo);
    return claude(!versao ? 'mudo' : versaoMenor(versao, CLAUDE_MINIMO) ? 'antiga' : 'pronto', versao);
  }

  private async concluir(claude: EstadoPrimeira['claude']): Promise<void> {
    const pronto = claude.situacao === 'pronto';
    if (pronto) this.e.terminal = '';
    this.dizerClaude(claude);
    if (pronto) await this.conferirConta();
  }

  private dizerClaude(claude: EstadoPrimeira['claude']): void {
    this.e.claude = claude;
    this.mandar();
  }

  /** Só o código de saída interessa. O texto traz o e-mail da pessoa: não é lido nem guardado. */
  private async conferirConta(): Promise<void> {
    this.dizerConta('conferindo');
    const { codigo } = await rodar(this.claude, ['auth', 'status'], envLimpo(this.env), this.prazo);
    this.dizerConta(codigo === 0 ? 'pronto' : codigo === 1 ? 'fora' : 'duvida');
  }

  private dizerConta(conta: EstadoPrimeira['conta']): void {
    this.e.conta = conta;
    this.mandar();
  }

  // ---- o que roda no terminal da tela

  private rodar(qual: Trabalho): void {
    const instalar = qual === 'instalar';
    const args = instalar
      ? ['-NoProfile', '-Command', `irm ${this.instalador()} | iex`]
      : qual === 'atualizar'
        ? ['update']
        : ['auth', 'login'];
    const powershell = 'System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const exe = instalar ? path.join(this.env.SystemRoot ?? 'C:\\Windows', powershell) : this.claude;
    this.trabalho = { qual, exe, args, aberto: false, cancelado: false };
    this.e.terminal = qual === 'entrar' ? 'conta' : 'claude';
    this.o.aba(Primeira.ID); // antes do estado: a tela já encontra o terminal
    if (qual === 'entrar') this.dizerConta('entrando');
    else this.dizerClaude({ ...this.e.claude, situacao: instalar ? 'instalando' : 'atualizando', motivo: '' });
  }

  /** O endereço oficial. Nos testes, um servidor deste computador, e nenhum outro. */
  private instalador(): string {
    const teste = this.env.COMPASSO_APP_INSTALADOR ?? '';
    return /^http:\/\/127\.0\.0\.1:\d{1,5}\/[\w.-]*$/.test(teste) ? teste : INSTALADOR;
  }

  /** A tela mediu o terminal. */
  abrirPty(id: string, cols: number, rows: number): void {
    const t = this.trabalho;
    if (id !== Primeira.ID || !t || t.aberto) return;
    t.aberto = true;
    const env = envLimpo(this.env);
    // o do PowerShell 7, herdado, tiraria do 5 os comandos que o instalador usa
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PSMODULEPATH') delete env[k];
    try {
      this.o.ptys.abrir(id, t.exe, t.args, this.env.USERPROFILE ?? 'C:\\', cols, rows, env);
    } catch (e) {
      console.error(`[primeira] ${t.exe}: ${(e as Error).message}`);
      void this.saiu(id);
    }
  }

  private cancelar(): void {
    if (!this.trabalho) return;
    this.trabalho.cancelado = true;
    if (this.trabalho.aberto) this.o.ptys.fechar(Primeira.ID);
    else void this.saiu(Primeira.ID);
  }

  /** O processo do terminal acabou. O que vale é conferir de novo, não o código de saída dele. */
  async saiu(id: string): Promise<void> {
    const t = this.trabalho;
    if (id !== Primeira.ID || !t) return;
    if (t.qual === 'entrar') {
      await this.conferirConta();
      this.trabalho = undefined;
      if (this.e.conta === 'fora' && !t.cancelado) return this.dizerConta('falhou'); // o terminal fica, com o motivo
      this.e.terminal = '';
      return this.mandar();
    }
    // até ter a resposta, a tela segue em "Instalando…"
    const claude = await this.achar();
    const falhou = claude.situacao !== 'pronto' && !t.cancelado;
    // um computador ocupado passa do prazo de conexão: só duas sem conectar contam
    const conectar = () => (this.o.conectar ?? alcanca)(this.instalador());
    const semRede = falhou && t.qual === 'instalar' && !((await conectar()) || (await conectar()));
    this.trabalho = undefined;
    if (falhou && !t.cancelado)
      return this.concluir({ ...claude, situacao: 'falhou', motivo: semRede ? 'rede' : 'saida' });
    this.e.terminal = '';
    await this.concluir(claude);
  }

  // ---- a pasta

  private guardada(): string {
    try {
      const { pasta } = JSON.parse(fs.readFileSync(this.o.arquivo, 'utf8'));
      return typeof pasta === 'string' && path.isAbsolute(pasta) && ehPasta(pasta) ? pasta : '';
    } catch {
      return ''; // nunca escolheu, ou o arquivo se estragou: é só escolher de novo
    }
  }

  private usar(pasta: string): void {
    if (!pasta) return; // cancelou: fica a de antes
    this.e.pasta = { caminho: pasta, cuidados: cuidadosPasta(pasta, this.env), erro: '' };
    this.e.erro = '';
    try {
      fs.writeFileSync(this.o.arquivo, JSON.stringify({ pasta }));
    } catch (e) {
      console.error(`[primeira] não guardei a pasta: ${(e as Error).message}`); // só vale para reabrir: segue
    }
    this.mandar();
  }

  private usarSugerida(): void {
    const { caminho } = this.e.sugerida;
    try {
      fs.mkdirSync(caminho, { recursive: true });
      this.usar(caminho);
    } catch (e) {
      this.e.pasta.erro = `Não consegui criar ${caminho} (${(e as NodeJS.ErrnoException).code}). Escolha outra pasta.`;
      this.mandar();
    }
  }

  private async abrir(pasta: string): Promise<void> {
    Object.assign(this.e, { abrir: 'abrindo', erro: '' });
    this.mandar();
    try {
      if (pasta) await this.o.preparar(pasta);
      fs.rmSync(this.o.arquivo, { force: true });
      this.abriu(pasta);
    } catch (e) {
      Object.assign(this.e, { abrir: 'falta', erro: (e as Error).message });
      this.mandar();
    }
  }
}
