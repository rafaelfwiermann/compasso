// Lado do app no servidor nucleo (docs/arquitetura-v2.md, 5 e 6.3): assina o /api/eventos, abre cada agente num pty e manda
// o olá. Sem Electron aqui: testado em node puro (test/servidor.test.ts).
import { execFileSync } from 'child_process';
import * as http from 'http';
import * as path from 'path';
import type {
  AgenteTela,
  Config,
  EstadoTela,
  EtapaTela,
  FrenteTela,
  PerguntaTela,
  ProvaTela,
  Situacao,
} from '../comum/ipc';
import { acharClaude, envLimpo, Ptys } from './ptys';

/** O que abrir: env são só os acréscimos ("NOME=valor"). */
export interface Comando {
  exe: string;
  args: string[] | null;
  env: string[] | null;
  cwd: string;
}

interface Agente {
  ws: string;
  agente: number;
  comando: Comando;
  missao: number;
  /** A aba já foi pedida; antes disso o pty antigo do mesmo id ainda está saindo. */
  pronta: boolean;
  /** Abre em 80x24 se a tela não pedir: com a janela sem desenho, o 'pty-abrir' dela não sai. */
  reserva?: NodeJS.Timeout;
}

/** O que se usa do GET /api/arvore (nucleo/interno.go). */
export interface Arvore {
  ws: string;
  nome: string;
  caminho: string;
  missoes: {
    codigo: string;
    nome: string;
    agentes: {
      id: number;
      codigo: string;
      papel: AgenteTela['papel'];
      estado: 'abrindo' | 'vivo' | 'encerrado' | 'falhou';
      pai?: number;
      task?: string;
      fechamento_pedido?: boolean;
      modelo?: string;
      effort?: string;
      anterior?: boolean;
      reaberto?: boolean;
      criado_em?: string;
      fim_em?: string;
      // daqui para baixo, o servidor antigo não manda
      esperando?: boolean;
      pergunta?: string;
      esperando_desde?: string;
      aberto_em?: string;
    }[];
    tasks: { codigo: string; estado: string; resumo?: string; entregue_em?: string; prova?: ProvaTela }[];
    // o servidor antigo não manda; em Go, lista vazia pode vir null
    frentes?:
      | (Omit<FrenteTela, 'etapas'> & {
          etapas?: (Omit<EtapaTela, 'situacao' | 'agente'> & { situacao: string; agente?: number })[] | null;
        })[]
      | null;
    perguntas?: (Omit<PerguntaTela, 'vence'> & { vence_em?: string })[] | null;
  }[];
}

interface Opcoes {
  porta: number;
  /** Sobe o servidor se ninguém escuta na porta ("nucleo subir"). */
  subir(): Promise<void>;
  ptys: Ptys;
  /** Pede a aba; quem mede o tamanho dela chama abrirPty. Sem resposta em reservaMs, o Servidor abre em 80x24. */
  aba(id: string, titulo: string, missao: number): void;
  aviso(id: string, texto: string): void;
  /** Só quando o estado muda. */
  estado(e: EstadoTela): void;
  /** Um pedido da tela que o servidor recusou ou que falhou. */
  erro(mensagem: string): void;
  /** Resposta a lerConfig e mudarConfig; null: o servidor não tem configurações. */
  config?(c: Config | null): void;
  /** A conversa do orquestrador (código: O2) se perdeu: true só se o dono mandar começar do zero. */
  confirmarDoZero(orquestrador: string): Promise<boolean>;
  pausaMs?: number;
  reservaMs?: number;
  /** Janela em que uma rajada de eventos vira uma busca só. */
  juntarMs?: number;
}

class ErroHttp extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

// claude pelo nome vira o claude.exe nativo (o pty não resolve extensão, e o "claude" sem ela no npm é um script de sh).
export function acharExe(exe: string): string {
  if (path.isAbsolute(exe)) return exe;
  if (/^claude(\.exe|\.cmd)?$/i.test(exe)) return acharClaude();
  // shortcut: outra CLI só se houver um .exe no PATH; um .cmd pediria cmd.exe e citação própria
  const achado = execFileSync('where.exe', [exe], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => /\.exe$/i.test(l));
  if (!achado) throw new Error(`${exe}: não há .exe no PATH`);
  return achado;
}

/** O id do painel de um agente: o mesmo em 'aba-abrir', 'pty-*' e no EstadoTela. */
const idPainel = (ws: string, agente: number) => `${ws.replace(/[^a-z0-9]/gi, '').slice(0, 12)}-${agente}`;

const DO_AGENTE = { abrindo: 'abrindo', vivo: 'trabalhando', encerrado: 'encerrado', falhou: 'falhou' } as const;

const DA_ETAPA: readonly string[] = [
  'a fazer',
  'andando',
  'travou',
  'esperando você',
  'conferir',
  'feita',
  'cancelada',
] satisfies EtapaTela['situacao'][];

const MAX_PERGUNTA = 4000; // a pergunta vai inteira à tela (issue #55): o mesmo maxPergunta do servidor
// por ponto de código: não parte um emoji ao meio
const cortar = (s: string, max: number) => {
  const r = Array.from(s);
  return r.length > max ? `${r.slice(0, max - 1).join('')}…` : s;
};

/**
 * missaoAtual: o número da missão do último orquestrador que este app abriu.
 * emUso: o agente tem aba pendente ou pty que não saiu, e não pode ser marcado fechado (a árvore pode vir atrasada).
 */
export function estadoTela(a: Arvore, missaoAtual: number, emUso: (id: string) => boolean = () => false): EstadoTela {
  return {
    projeto: a.nome,
    caminho: a.caminho,
    missoes: a.missoes.map(m => {
      const task = new Map(m.tasks.map(t => [t.codigo, t]));
      // O estado da task é o do último ajudante dela (os agentes vêm em ordem de criação).
      const ultimo = new Map(m.agentes.map(x => [x.task, x.id]));
      const situacao = (x: Arvore['missoes'][number]['agentes'][number]): Situacao => {
        // shortcut: a árvore não diz quem entregou; ajudante substituído fica só com o estado do processo.
        if (x.papel === 'ajudante' && ultimo.get(x.task) === x.id) {
          const t = task.get(x.task!)?.estado;
          if (t === 'done') return 'entregou';
          if (t === 'blocked') return 'travou';
          if (t === 'failed' || t === 'sem_entrega') return 'falhou';
        }
        return DO_AGENTE[x.estado];
      };
      const doDono = (x: Arvore['missoes'][number]['agentes'][number]) => {
        const s = situacao(x);
        const t = x.papel === 'ajudante' && ultimo.get(x.task) === x.id ? task.get(x.task!) : undefined;
        // entrega anterior a este ajudante é de quem ele substituiu
        const e = t && !(Date.parse(t.entregue_em!) < Date.parse(x.criado_em!)) ? t : undefined;
        // reaberto depois de travar e de pé: a pergunta já está sendo conversada. "reaberto" não serve: fica
        // verdadeiro depois de uma entrega nova.
        const respondida =
          x.estado === 'abrindo' ||
          (x.estado === 'vivo' && Date.parse(x.aberto_em!) > Date.parse(e?.entregue_em ?? ''));
        // fechado por c-close: a task segue 'travou' como registro, mas ninguém espera o dono
        const dispensado = !!x.fechamento_pedido && (x.estado === 'encerrado' || x.estado === 'falhou');
        const travado = s === 'travou' && !respondida && !dispensado;
        let desde: string | undefined;
        if (x.esperando) desde = x.esperando_desde;
        else if (s === 'trabalhando') desde = x.aberto_em || x.criado_em;
        else if (s === 'encerrado') desde = x.fim_em;
        else if (s !== 'abrindo') desde = e?.entregue_em || x.fim_em; // sem_entrega ou processo que falhou: o fim
        return {
          situacao: s,
          precisa: !!x.esperando || travado,
          pergunta: cortar((x.esperando ? x.pergunta : travado ? e?.resumo : '') ?? '', MAX_PERGUNTA),
          desde: desde ?? '',
          resumo: cortar(e?.resumo ?? '', 2000),
          prova: e?.prova ?? null,
        };
      };
      // ajudante de um orquestrador substituído aparece sob o atual
      const orq = m.agentes.find(x => x.papel === 'orquestrador' && !x.anterior);
      const anteriores = new Set(m.agentes.filter(x => x.anterior).map(x => x.id));
      const pai = (p: number) => idPainel(a.ws, orq && anteriores.has(p) ? orq.id : p);
      return {
        codigo: m.codigo,
        nome: m.nome,
        atual: m.codigo === `M${missaoAtual}`,
        aberta: m.agentes.some(x => x.papel === 'orquestrador' && (x.estado === 'abrindo' || x.estado === 'vivo')),
        agentes: m.agentes.map(x => ({
          id: idPainel(a.ws, x.id),
          pai: x.pai ? pai(x.pai) : null,
          codigo: x.codigo,
          papel: x.papel,
          ...doDono(x),
          fechado:
            !!x.fechamento_pedido &&
            (x.estado === 'encerrado' || x.estado === 'falhou') &&
            !emUso(idPainel(a.ws, x.id)),
          task: x.task ?? null,
          modelo: x.modelo ?? '',
          effort: x.effort ?? '',
          anterior: !!x.anterior,
          reaberto: !!x.reaberto,
        })),
        frentes: (m.frentes ?? []).map(f => ({
          codigo: f.codigo,
          nome: cortar(f.nome, 500),
          parada: f.parada,
          etapas: (f.etapas ?? []).map(et => ({
            codigo: et.codigo,
            nome: cortar(et.nome, 500),
            situacao: DA_ETAPA.includes(et.situacao) ? (et.situacao as EtapaTela['situacao']) : 'a fazer',
            agente: m.agentes.some(x => x.id === et.agente) ? idPainel(a.ws, et.agente!) : null,
          })),
        })),
        perguntas: (m.perguntas ?? []).map(p => ({
          codigo: p.codigo,
          texto: cortar(p.texto, MAX_PERGUNTA),
          vence: p.vence_em ?? '',
          por: p.por,
        })),
      };
    }),
  };
}

export class Servidor {
  private pendentes = new Map<string, Agente>(); // a abrir, ainda sem pty
  private acabados = new Set<string>(); // o servidor deu por encerrado e o pty ainda não saiu
  private pids = new Map<string, number>(); // o pid da abertura mais nova de cada id
  private eventos?: http.ClientRequest;
  private fechando = false;
  private meu?: { ws: string; missao: number }; // do último orquestrador que este app abriu
  private projeto = '';
  private filaConfig: Promise<void> = Promise.resolve();
  private mudou = false;
  private buscando = false;
  private enviado = ''; // último EstadoTela mandado, em JSON
  constructor(private o: Opcoes) {}

  /** Sobe o servidor e assina os eventos. Só com a assinatura de pé um c-delegate com terminal=app é aceito. */
  async conectar(): Promise<void> {
    await this.o.subir();
    if (!this.fechando) await this.assinar();
  }

  /**
   * Abre o orquestrador desta pasta (missão vazia = a última usada) e pede a aba dele. false: a conversa se perdeu e o
   * dono não quis começar do zero.
   */
  async orquestrador(projeto: string, missao: string, retomar: boolean, doZero = false): Promise<boolean> {
    this.projeto = projeto;
    return this.abrirOrquestrador({ missao, retomar, ...(doZero && { do_zero: true }) });
  }

  /** Sem orquestrador aberto, a árvore vem pela pasta: a lateral aparece e dá para clicar. false: não veio. */
  async mostrarProjeto(): Promise<boolean> {
    try {
      const rota = `/api/arvore?projeto=${encodeURIComponent(this.projeto)}`;
      const arvore = await this.pedir<Arvore>(rota, undefined, 15000);
      this.meu = { ws: arvore.ws, missao: 0 };
      this.mandarEstado(estadoTela(arvore, 0, id => this.pendentes.has(id) || !!this.o.ptys.saida(id)));
      return true;
    } catch (e) {
      console.error(`[servidor] árvore: ${(e as Error).message}`);
      return false;
    }
  }

  // Os três pedidos da tela: a recusa vira mensagem para ela, não exceção.
  abrirMissao(missao: string): Promise<void> {
    return this.ouErro(async () => void (await this.abrirOrquestrador({ missao })));
  }

  criarMissao(nome: string, objetivo: string): Promise<void> {
    return this.ouErro(async () => void (await this.abrirOrquestrador({ missao: nome, objetivo })));
  }

  /** O comando do ajudante reaberto chega pelo evento "abrir". */
  reabrir(id: string): Promise<void> {
    return this.sobreAjudante('/api/ajudante/reabrir', id);
  }

  /** O painel some quando a árvore o marcar fechado. */
  fechar(id: string): Promise<void> {
    return this.sobreAjudante('/api/ajudante/fechar', id);
  }

  private sobreAjudante(rota: string, id: string): Promise<void> {
    return this.ouErro(async () => void (await this.pedir(rota, this.alvo(id))));
  }

  /** Como o servidor conhece o agente do painel. */
  alvo(id: string): { ws: string; agente: number } {
    const ws = this.ws();
    const agente = Number(id.slice(id.lastIndexOf('-') + 1));
    if (!ws || idPainel(ws, agente) !== id) throw new Error(`agente desconhecido: ${id}`);
    return { ws, agente };
  }

  /** O projeto no servidor; '' antes da primeira resposta dele. */
  readonly ws = () => this.meu?.ws ?? '';

  lerConfig(): Promise<void> {
    return this.pedirConfig();
  }

  mudarConfig(mudancas: Partial<Config>): Promise<void> {
    return this.pedirConfig(mudancas);
  }

  /** O Claude avulso segue o modo do orquestrador. Sem resposta (ou servidor antigo): sem bypass. */
  async bypass(): Promise<boolean> {
    try {
      return (await this.pedir<Config>('/api/config', undefined, 5000)).bypass_orquestrador === true;
    } catch (e) {
      console.error(`[servidor] config: ${(e as Error).message}`);
      return false;
    }
  }

  // Em fila: dois cliques seguidos chegam ao servidor na ordem, e a última resposta é a que vale.
  private pedirConfig(mudancas?: Partial<Config>): Promise<void> {
    this.filaConfig = this.filaConfig.then(() =>
      this.ouErro(async () => {
        let c: Config | null = null;
        try {
          c = await this.pedir<Config>('/api/config', mudancas, 15000);
        } catch (e) {
          if (!(e instanceof ErroHttp && e.status === 404)) throw e; // 404: servidor antigo, sem a rota
        }
        this.o.config?.(c);
      }),
    );
    return this.filaConfig;
  }

  private async ouErro(f: () => Promise<void>): Promise<void> {
    try {
      await f();
    } catch (e) {
      this.o.erro((e as Error).message);
    }
  }

  private async abrirOrquestrador(pedido: object): Promise<boolean> {
    type Aberto = { ws: string; agente: number; missao: number; sessao_nome: string; comando: Comando };
    const corpo = { projeto: this.projeto, ...pedido, terminal: 'app' };
    let r: Aberto;
    try {
      r = await this.pedir<Aberto>('/api/orquestrador', corpo);
    } catch (e) {
      // o 409 também recusa outras coisas: só a conversa perdida se resolve começando do zero
      const perdida =
        e instanceof ErroHttp && e.status === 409 && /a conversa do (O\d+) não existe mais/.exec(e.message);
      if (!perdida) throw e;
      if (!(await this.o.confirmarDoZero(perdida[1]))) {
        this.o.erro(`O orquestrador ${perdida[1]} continua fechado.`); // também solta o clique na tela
        return false;
      }
      r = await this.pedir<Aberto>('/api/orquestrador', { ...corpo, do_zero: true });
    }
    this.meu = { ws: r.ws, missao: r.missao };
    void this.nova(r.ws, r.agente, r.sessao_nome, r.comando, r.missao);
    void this.atualizar();
    return true;
  }

  // Uma busca por vez; o que chega durante a espera ou a busca pede no máximo mais uma.
  private async atualizar(): Promise<void> {
    this.mudou = true;
    if (this.buscando) return;
    this.buscando = true;
    while (this.mudou && this.meu && !this.fechando) {
      await new Promise(r => setTimeout(r, this.o.juntarMs ?? 100));
      this.mudou = false;
      try {
        const rota = `/api/arvore?ws=${encodeURIComponent(this.meu.ws)}`;
        const arvore = await this.pedir<Arvore>(rota, undefined, 15000);
        this.mandarEstado(estadoTela(arvore, this.meu.missao, id => this.pendentes.has(id) || !!this.o.ptys.saida(id)));
      } catch (e) {
        console.error(`[servidor] árvore: ${(e as Error).message}`);
      }
    }
    this.buscando = false;
  }

  private mandarEstado(estado: EstadoTela): void {
    const json = JSON.stringify(estado);
    if (json === this.enviado || this.fechando) return;
    this.enviado = json;
    this.o.estado(estado);
  }

  /** A aba existe e tem tamanho: abre o processo e manda o olá com o pid. */
  async abrirPty(id: string, cols: number, rows: number): Promise<void> {
    const a = this.pendentes.get(id);
    if (!a?.pronta || this.fechando) return;
    this.cancelar(id);
    let pid: number;
    try {
      const env = envLimpo();
      for (const kv of a.comando.env ?? []) env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1);
      pid = this.o.ptys.abrir(id, acharExe(a.comando.exe), a.comando.args ?? [], a.comando.cwd, cols, rows, env);
    } catch (e) {
      // sem olá, o servidor marca "falhou" no prazo dele e avisa o orquestrador
      this.o.aviso(id, `falha ao abrir ${a.comando.exe}: ${(e as Error).message}`);
      return;
    }
    this.acabados.delete(id);
    this.pids.set(id, pid);
    // o "fechado" segurado enquanto o pty vivia sai agora
    void this.o.ptys.saida(id)?.then(() => this.atualizar());
    await this.ola(id, a, pid);
  }

  /**
   * Antes de matar os terminais: o servidor marca os agentes do app como encerrados e copia as transcrições.
   * Servidor fora do ar ou lento não segura o fechar: o job do "nucleo app" mata o que sobrar.
   */
  async encerrar(prazoMs = 15000): Promise<void> {
    this.fechando = true;
    for (const id of [...this.pendentes.keys()]) this.cancelar(id);
    this.eventos?.destroy();
    try {
      await this.pedir('/interno/encerrar', {}, prazoMs);
    } catch (e) {
      console.error(`[servidor] encerrar: ${(e as Error).message}`);
    }
  }

  // Um id só abre de novo se não está pendente nem com pty vivo. Com o pty antigo saindo, a aba nova só é pedida depois
  // que ele sai: a saída atrasada dele não cai no terminal novo.
  private async nova(ws: string, agente: number, titulo: string, comando: Comando, missao: number): Promise<void> {
    const id = idPainel(ws, agente);
    if (this.fechando) return;
    const p = this.pendentes.get(id);
    if (p) return void (p.comando = comando); // repetido: vale o comando mais novo
    if (this.o.ptys.vivos().includes(id) && !this.acabados.has(id)) return;
    const a: Agente = { ws, agente, comando, missao, pronta: false };
    this.pendentes.set(id, a);
    const saida = this.o.ptys.saida(id);
    if (saida) {
      this.o.ptys.fechar(id);
      await saida;
      if (this.pendentes.get(id) !== a) return; // cancelado, ou o app fechando
    }
    // a tela aplica o último estado à aba nova: um "fechado" velho a tiraria na hora
    if (this.enviado) {
      const estado = JSON.parse(this.enviado) as EstadoTela;
      for (const m of estado.missoes) for (const x of m.agentes) if (x.id === id) x.fechado = false;
      this.mandarEstado(estado);
    }
    a.pronta = true;
    this.o.aba(id, titulo, missao);
    // a tela pode já ter respondido dentro do aba()
    if (this.pendentes.get(id) === a)
      a.reserva = setTimeout(() => void this.abrirPty(id, 80, 24), this.o.reservaMs ?? 3000);
  }

  private cancelar(id: string): void {
    clearTimeout(this.pendentes.get(id)?.reserva);
    this.pendentes.delete(id);
  }

  // Como o run.ps1: 503 ou conexão recusada, sobe o servidor e repete; recusa do servidor, o processo não fica.
  private async ola(id: string, a: Agente, pid: number): Promise<void> {
    // reaberto no meio das tentativas: o olá e a recusa da abertura velha não valem para a nova
    for (let t = 0; this.pids.get(id) === pid; t++) {
      try {
        await this.pedir('/interno/ola', { ws: a.ws, agente: a.agente, pid }, 30000);
        return;
      } catch (e) {
        if (this.fechando || this.pids.get(id) !== pid) return;
        const status = e instanceof ErroHttp ? e.status : 503;
        if (status === 503 && t < 3) {
          await this.pausa();
          await this.o.subir().catch(() => {});
          continue;
        }
        this.o.aviso(id, `olá recusado: ${(e as Error).message}`);
        this.o.ptys.fechar(id);
        return;
      }
    }
  }

  private pausa(): Promise<void> {
    return new Promise(r => setTimeout(r, this.o.pausaMs ?? 1000));
  }

  private assinar(): Promise<void> {
    return new Promise((ok, erro) => {
      // http.get e não fetch: o fetch do node corta um corpo parado por 5 min
      const req = http.get({ host: '127.0.0.1', port: this.o.porta, path: '/api/eventos', agent: false }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          return erro(new Error(`/api/eventos: HTTP ${res.statusCode}`));
        }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => {
          buf += d;
          for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
            const bloco = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (bloco.startsWith('data: ')) this.evento(bloco.slice(6));
          }
        });
        res.on('error', () => {});
        res.on('close', () => void this.reassinar());
        ok();
      });
      req.on('error', erro);
      this.eventos = req;
    });
  }

  private async reassinar(): Promise<void> {
    while (!this.fechando) {
      await this.pausa();
      try {
        await this.conectar();
        void this.atualizar(); // o que mudou com a assinatura caída
        return;
      } catch (e) {
        console.error(`[servidor] eventos: ${(e as Error).message}`);
      }
    }
  }

  // "encerrado" e "falhou" não matam nada (quem mata é o servidor, e a saída do pty já aparece na aba); só desistem do
  // que ainda não abriu.
  private evento(json: string): void {
    try {
      const e = JSON.parse(json);
      if (e.tipo === 'abrir' && e.comando)
        // o servidor antigo não manda a missão
        void this.nova(e.ws, e.agente, e.sessao_nome, e.comando, e.missao ?? this.meu?.missao ?? 0);
      if (e.tipo === 'encerrado' || e.tipo === 'falhou') {
        const id = idPainel(e.ws, e.agente);
        if (this.o.ptys.saida(id)) this.acabados.add(id);
        this.cancelar(id);
      }
      if (e.ws === this.meu?.ws) void this.atualizar();
    } catch (err) {
      console.error(`[servidor] evento ilegível: ${(err as Error).message}`);
    }
  }

  /** Sem corpo é GET; com corpo, POST em JSON. A recusa do servidor vem num erro com status. */
  pedir<T>(rota: string, corpo?: object, prazoMs = 120000, sinal?: AbortSignal): Promise<T> {
    return new Promise((ok, erro) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.o.porta,
          path: rota,
          method: corpo ? 'POST' : 'GET',
          headers: corpo ? { 'Content-Type': 'application/json' } : {},
          agent: false,
          signal: AbortSignal.any([AbortSignal.timeout(prazoMs), ...(sinal ? [sinal] : [])]),
        },
        res => {
          let txt = '';
          res.setEncoding('utf8');
          res.on('data', d => (txt += d));
          res.on('error', erro);
          res.on('end', () => {
            try {
              if (res.statusCode === 200) return ok(JSON.parse(txt) as T);
              let msg = txt.trim();
              try {
                msg = JSON.parse(txt).erro || msg;
              } catch {
                /* texto puro */
              }
              erro(new ErroHttp(res.statusCode ?? 0, msg));
            } catch (e) {
              erro(e as Error);
            }
          });
        },
      );
      req.on('error', erro);
      req.end(corpo && JSON.stringify(corpo));
    });
  }
}
