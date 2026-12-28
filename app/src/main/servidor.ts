// Lado do app no servidor nucleo (docs/arquitetura-v2.md, 5 e 6.3): assina o /api/eventos, abre cada agente num pty e manda
// o olá. Sem Electron aqui: testado em node puro (test/servidor.test.ts).
import * as http from 'http';
import * as path from 'path';
import type { Config, EstadoTela } from '../comum/ipc';
import type { Abertura, Agente, Comando } from './aberturas';
import { abrirProcesso, digitou, esperarPrograma, fechamentoPedido, sumiu, voltaSozinho } from './aberturas';
import { temArquivar, temPausa } from './arquivar';
import type { ModoAvulso } from './avulsos';
import { ConfigServidor } from './config';
import { agenteDoPainel, Arvore, estadoTela, idPainel } from './estado';
import {
  Falha,
  Motivo,
  motivoDaRecusa,
  motivoDoOla,
  motivoDoServidor,
  motivoDaSaida,
  motivoDoErro,
  motivoForaDoAr,
  nomeDaSessao,
  saiuNaHora,
  SEM_RESPOSTA,
  SERVIDOR,
  soArquivadas,
} from './falhas';
import { comChave, ErroHttp, escutar, noLog, pedir, semResposta } from './pedido';
import type { Opcoes } from './opcoes';

const PARTIDA = 'missao:'; // o orquestrador da missão que abre com o app: qual é, só o servidor sabe

export class Servidor {
  private pendentes = new Map<string, Agente>(); // a abrir, ainda sem pty
  private acabados = new Set<string>(); // o servidor deu por encerrado e o pty ainda não saiu
  private pids = new Map<string, number>(); // o pid da abertura mais nova de cada id
  private aberturas = new Map<string, Abertura>();
  private conferir = new Set<string>(); // o servidor disse que não abriram, e o app não sabe por quê
  private fechados = new Map<string, boolean>(); // quem tinha o fechamento pedido na última árvore
  private assinado = false;
  private arquiva = false; // o servidor tem a rota de arquivar missão
  private pausavel = false; // e as de pausar
  private ligando?: Promise<void>;
  private partida?: () => Promise<void>; // a do app, enquanto o servidor não respondeu
  private eventos?: http.ClientRequest;
  private fechando = false;
  private meu?: { ws: string; missao: number }; // do último orquestrador que este app abriu
  private projeto = '';
  private config: ConfigServidor;
  private mudou = false;
  private buscando = false;
  private enviado = ''; // último EstadoTela mandado, em JSON
  constructor(private o: Opcoes) {
    this.config = new ConfigServidor({
      pedir: (...a) => this.pedir(...a),
      projeto: () => this.projeto,
      chegou: c => o.config?.(c),
      erro: e => this.recado(e),
    });
  }

  /**
   * Sobe o servidor e assina os eventos. Só com a assinatura de pé um c-delegate com terminal=app é aceito. Uma tentativa
   * por vez: a da queda, a da partida e a do botão são a mesma.
   */
  conectar(): Promise<void> {
    if (this.assinado) return Promise.resolve();
    return (this.ligando ??= this.ligar().finally(() => (this.ligando = undefined)));
  }

  private async ligar(): Promise<void> {
    try {
      await this.o.subir();
      if (this.fechando) return;
      await this.assinar();
      [this.arquiva, this.pausavel] = await Promise.all([temArquivar(this), temPausa(this)]);
    } catch (e) {
      if (!this.fechando)
        this.o.falhas.registrar({
          chave: SERVIDOR,
          nome: 'Servidor do compasso',
          ...motivoForaDoAr(e as Error),
          repete: true,
          tentar: () => (this.partida ?? (() => this.conectar().catch(() => {})))(),
        });
      throw e;
    }
    if (this.o.falhas.tem(SERVIDOR)) void this.lerConfig(); // a que a tela pediu com ele fora se perdeu
    this.o.falhas.resolver(SERVIDOR);
  }

  /** Abrir o projeto: só o orquestrador da missão (vazia = a última usada) volta. */
  async partir(projeto: string, missao: string, retomar: boolean, doZero = false): Promise<void> {
    this.projeto = projeto;
    this.partida = async () => {
      this.o.falhas.comecar([
        [SERVIDOR, 'servidor do compasso'],
        [PARTIDA, 'orquestrador'],
      ]);
      const ligou = await this.conectar().then(
        () => true,
        () => false,
      );
      this.o.falhas.acabou(SERVIDOR);
      // automatico: abrir o app não tira ninguém da pausa
      const pedido = { missao, ...(doZero ? { do_zero: true } : { automatico: true }) };
      if (ligou) this.partida = undefined;
      if (ligou && (await this.abrirOuFalha(PARTIDA, 'Orquestrador', pedido, missao))) return;
      this.o.falhas.acabou(PARTIDA);
      if ((ligou && (await this.mostrarProjeto())) || this.enviado) return;
      this.semMissoes();
    };
    await this.partida();
  }

  /** Abrir o projeto sem abrir processo, com a missão (vazia: nenhuma) à vista. */
  async mostrar(projeto: string, missao: string): Promise<void> {
    this.projeto = projeto;
    this.partida = async () => {
      const veio = await this.conectar().then(
        () => this.mostrarProjeto(Number(missao.slice(1))),
        () => false,
      );
      if (veio) this.partida = undefined;
      else if (!this.enviado) this.semMissoes();
    };
    await this.partida();
  }

  /** A tela tem o que mostrar atrás da falha. */
  private semMissoes(): void {
    this.mandarEstado({ projeto: path.basename(this.projeto), caminho: this.projeto, missoes: [] });
  }

  /** Sem orquestrador aberto, a árvore vem pela pasta: a lateral aparece e dá para clicar. false: não veio. */
  async mostrarProjeto(missao = 0): Promise<boolean> {
    try {
      const rota = `/api/arvore?projeto=${encodeURIComponent(this.projeto)}`;
      const arvore = await this.pedir<Arvore>(rota, undefined, 15000);
      this.meu = { ws: arvore.ws, missao };
      this.mandarEstado(estadoTela(arvore, missao, id => this.pendentes.has(id) || !!this.o.ptys.saida(id)));
      return true;
    } catch (e) {
      console.error(`[servidor] árvore: ${(e as Error).message}`);
      return false;
    }
  }

  async abrirMissao(missao: string): Promise<void> {
    await this.abrirOuFalha(`missao:${missao}`, 'Orquestrador', { missao }, missao);
  }

  async criarMissao(nome: string, objetivo: string): Promise<void> {
    await this.abrirOuFalha(`nova:${nome}`, `Missão ${nome}`, { missao: nome, objetivo });
  }

  /** O comando do ajudante reaberto chega pelo evento "abrir". */
  reabrir(id: string): Promise<void> {
    return this.ouErro(async () => {
      const alvo = this.alvo(id);
      try {
        await this.pedir('/api/ajudante/reabrir', alvo);
      } catch (e) {
        const missao = this.agente(id)?.missao;
        this.recusaOuFalha({ chave: id, nome: 'Ajudante', missao, tentar: () => this.deNovo(id) }, e as Error);
      }
    });
  }

  /** O painel some quando a árvore o marcar fechado. */
  fechar(id: string): Promise<void> {
    this.encerrou(id);
    return this.sobreAjudante('/api/ajudante/fechar', id);
  }

  /** Quem está na fila abre já, fora da ordem. */
  abrirAgora(id: string): Promise<void> {
    return this.sobreAjudante('/api/ajudante/abrir-agora', id);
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
  readonly ws = () => this.meu?.ws ?? this.o.ws ?? '';

  lerConfig(): Promise<void> {
    return this.config.pedir();
  }

  mudarConfig(mudancas: Partial<Config>): Promise<void> {
    return this.config.pedir(mudancas);
  }

  modoAvulso(...a: Parameters<ConfigServidor['modoAvulso']>): Promise<ModoAvulso> {
    return this.config.modoAvulso(...a);
  }

  private async ouErro(f: () => Promise<void>): Promise<void> {
    try {
      await f();
    } catch (e) {
      this.recado(e as Error);
    }
  }

  private recado(e: Error): void {
    if (semResposta(e)) this.o.erro(SEM_RESPOSTA);
    else this.o.erro(e.message, noLog(e));
  }

  async abrirOrquestrador(pedido: object): Promise<void> {
    type Aberto = { ws: string; agente: number; missao: number; sessao_nome: string; comando: Comando; pausado?: true };
    const r = await this.pedir<Aberto>('/api/orquestrador', { projeto: this.projeto, ...pedido, terminal: 'app' });
    // o projeto foi fechado no meio, antes de o servidor ter o que encerrar: ninguém abriria este
    if (this.fechando) return void (await this.pedir('/api/projeto/fechar', { ws: r.ws }, 15000));
    this.meu = { ws: r.ws, missao: r.missao };
    for (const chave of [PARTIDA, `missao:M${r.missao}`]) this.o.falhas.resolver(chave);
    this.partida = undefined;
    if (r.pausado) {
      this.o.falhas.acabou(PARTIDA); // não há olá a esperar
      return void (await this.mostrarProjeto(r.missao));
    }
    void this.nova({ ...r, titulo: r.sessao_nome, orquestrador: true });
    void this.atualizar();
  }

  /** false: não abriu, e o dono já sabe por quê. */
  private async abrirOuFalha(chave: string, nome: string, pedido: object, missao = ''): Promise<boolean> {
    try {
      await this.abrirOrquestrador(pedido);
      if (chave.includes(':')) this.o.falhas.resolver(chave); // a de um painel espera o olá dele
      return true;
    } catch (e) {
      const tentar = async (extra = {}) => {
        await this.conectar();
        await this.abrirOuFalha(chave, nome, { ...pedido, ...extra }, missao);
      };
      this.recusaOuFalha({ chave, nome, missao, tentar }, e as Error, () => tentar({ do_zero: true }));
      return false;
    }
  }

  /** O que o servidor não fez fica na caixinha; a recusa de um clique é só um recado. */
  private recusaOuFalha(f: Pick<Falha, 'chave' | 'nome' | 'missao' | 'tentar'>, e: Error, doZero?: Falha['tentar']) {
    if (this.fechando) return;
    const { falhas } = this.o;
    if (soArquivadas(e)) return falhas.resolver(f.chave);
    const m = motivoDaRecusa(e, !!doZero);
    if (!m.recado || f.chave === PARTIDA)
      return falhas.registrar({
        ...f,
        ...m,
        tentar: { tentar: f.tentar, 'do-zero': doZero, orquestrador: undefined }[m.acao],
      });
    // abriu por outro caminho no meio
    if (falhas.tentando(f.chave) && /tem O\d+ vivo|já está aberto/.test(e.message)) return falhas.resolver(f.chave);
    falhas.soltar(f.chave);
    this.o.erro(e.message, noLog(e));
  }

  /** O agente do painel, no último estado mandado à tela; undefined: não está nele, ou o id não é de painel. */
  private agente = (id: string) => agenteDoPainel(JSON.parse(this.enviado || '{"missoes":[]}') as EstadoTela, id);

  /** O botão do item de um agente. */
  private async deNovo(id: string): Promise<void> {
    const a = this.aberturas.get(id);
    await this.conectar();
    if (this.pendentes.has(id)) return; // já está abrindo: a falha ou o olá dele acertam o item
    if (this.o.ptys.vivos().includes(id)) return this.o.falhas.resolver(id);
    // Sem olá, o servidor ainda espera por ele (ou desistiu, e aceita o olá atrasado): vale o mesmo comando. Já o
    // orquestrador de que ele desistiu reabre por inteiro.
    if (a && !a.aceita && !(a.desistiu && a.agente.orquestrador)) return this.nova(a.agente);
    const x = this.agente(id);
    const missao = x?.missao ?? `M${a?.agente.missao}`;
    if (a?.agente.orquestrador ?? x?.papel === 'orquestrador')
      await this.abrirOuFalha(id, 'Orquestrador', { missao }, missao);
    else await this.reabrir(id);
  }

  /** Sem m, o fechamento foi pedido: o passo da partida acaba, e não há falha. */
  private naoAbriu(id: string, a: Pick<Agente, 'titulo' | 'missao' | 'orquestrador'>, m?: Motivo): void {
    this.o.falhas.acabou(a.orquestrador ? PARTIDA : id);
    if (!m) return;
    this.o.falhas.registrar({
      chave: id,
      nome: nomeDaSessao(a.titulo),
      missao: `M${a.missao}`,
      ...m,
      tentar: () => this.deNovo(id),
    });
  }

  /** Daqui em diante, a saída do processo não é falha. */
  private encerrou(id: string): void {
    const a = this.aberturas.get(id);
    if (!a) return;
    a.fim = true;
    clearTimeout(a.firme);
  }

  /** O que a tela escreve no terminal. */
  digitou(id: string, dados: string): void {
    digitou(this.aberturas.get(id), dados);
  }

  /**
   * O processo do id saiu; ids que não são de agente não fazem nada. A promessa só vem de quem caiu ao abrir: true, o
   * servidor o abre de novo, e para a tela ele segue abrindo.
   */
  saiu(id: string, codigo: number): Promise<boolean> | undefined {
    const a = this.aberturas.get(id);
    if (!a || a.fim || this.fechando) return undefined;
    this.encerrou(id);
    const ms = performance.now() - a.desde;
    return saiuNaHora(ms, codigo) ? this.caiuAoAbrir(id, a, ms, codigo) : undefined;
  }

  private async caiuAoAbrir(id: string, a: Abertura, ms: number, codigo: number): Promise<boolean> {
    const volta = await voltaSozinho(this, a, this.pids.get(id)!, ms, codigo);
    const pedido = !volta && (await fechamentoPedido(this, a.agente));
    if (this.fechando || this.aberturas.get(id) !== a) return volta; // já abriu por outro caminho
    if (volta) this.o.aviso(id, `saiu ao abrir (código ${codigo}): o compasso abre de novo em instantes`);
    else this.naoAbriu(id, a.agente, pedido ? undefined : motivoDaSaida(a.exe, ms, codigo));
    return volta;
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
        this.acertarFalhas(arvore);
      } catch (e) {
        console.error(`[servidor] árvore: ${(e as Error).message}`);
      }
    }
    this.buscando = false;
  }

  /** A árvore diz o que o app não viu: quem não abriu por culpa do servidor, e quem abriu ou fechou por outro caminho. */
  private acertarFalhas(arvore: Arvore): void {
    const { falhas } = this.o;
    for (const m of arvore.missoes)
      for (const x of m.agentes) {
        const id = idPainel(arvore.ws, x.id);
        const orquestrador = x.papel === 'orquestrador';
        const a = this.aberturas.get(id);
        const p = this.pendentes.get(id);
        if (p) p.orquestrador = orquestrador; // o 'abrir' de quem este app nunca abriu não diz o papel
        if (x.pausado) {
          // pausado (ou que não voltou): o painel dele diz, e a saída não é falha
          this.encerrou(id);
          falhas.resolver(id);
          if (orquestrador) falhas.resolver(`missao:${m.codigo}`);
        }
        const deFora = x.estado === 'vivo' && !!a && !a.nasceu;
        // só ao fechar: a falha de quem se reabre depois de fechado fica
        const fechou = !!x.fechamento_pedido && this.fechados.get(id) === false;
        this.fechados.set(id, !!x.fechamento_pedido);
        if (m.arquivada_em) this.encerrou(id); // arquivada: o que o servidor fechou não é falha, nem o que já falhou
        if (fechou || deFora || m.arquivada_em) falhas.resolver(id);
        if (m.arquivada_em) falhas.resolver(`missao:${m.codigo}`);
        // só a árvore que já o dá por falho consome o id: a pedida antes do evento ainda o traz abrindo
        if (x.estado === 'falhou' && this.conferir.delete(id) && !x.nao_abriu && !x.fechamento_pedido) {
          const motivo = motivoDoServidor(x.codigo, m.tasks.find(t => t.codigo === x.task)?.motivo);
          this.naoAbriu(id, { titulo: x.codigo, missao: Number(m.codigo.slice(1)), orquestrador }, motivo);
        }
        if (orquestrador && !x.anterior && x.estado === 'vivo') falhas.resolver(`missao:${m.codigo}`);
      }
  }

  private mandarEstado(estado: EstadoTela): void {
    const novo = { ...estado, ...(this.arquiva && { arquiva: true }), ...(this.pausavel && { pausa: true }) };
    const json = JSON.stringify(novo);
    if (json === this.enviado || this.fechando) return;
    this.enviado = json;
    this.o.estado(novo);
  }

  /** A aba existe e tem tamanho: abre o processo e manda o olá com o pid. */
  async abrirPty(id: string, cols: number, rows: number): Promise<void> {
    const a = this.pendentes.get(id);
    if (!a?.pronta || this.fechando) return;
    a.pronta = false; // outro pedido da tela não abre em paralelo
    const cancelado = () => this.pendentes.get(id) !== a || this.fechando;
    if (sumiu(a.comando.exe)) await esperarPrograma(a.comando.exe, cancelado);
    if (cancelado()) return;
    this.cancelar(id);
    let pid: number;
    const nova: Abertura = { agente: a, exe: a.comando.exe, desde: performance.now() };
    this.aberturas.set(id, nova);
    try {
      pid = abrirProcesso(this.o.ptys, id, nova, cols, rows);
    } catch (e) {
      // sem olá, o servidor marca "falhou" no prazo dele e avisa o orquestrador
      this.o.aviso(id, `falha ao abrir ${a.comando.exe}: ${(e as Error).message}`);
      nova.fim = true;
      this.naoAbriu(id, a, motivoDoErro(e as Error, a.comando.cwd));
      return;
    }
    nova.nasceu = true;
    this.acabados.delete(id);
    this.pids.set(id, pid);
    // o "fechado" segurado enquanto o pty vivia sai agora
    void this.o.ptys.saida(id)?.then(() => this.atualizar());
    await this.ola(id, nova, pid);
  }

  /**
   * Antes de matar os terminais: o servidor marca os agentes do app como encerrados e copia as transcrições.
   * Servidor fora do ar ou lento não segura o fechar: o job do "nucleo app" mata o que sobrar.
   */
  async encerrar(prazoMs = 15000): Promise<void> {
    this.parar();
    try {
      await this.pedir('/interno/encerrar', {}, prazoMs);
    } catch (e) {
      console.error(`[servidor] encerrar: ${(e as Error).message}`);
    }
  }

  /** Nada mais abre nem chega por aqui. */
  parar(): void {
    this.fechando = true;
    for (const id of [...this.pendentes.keys()]) this.cancelar(id);
    this.eventos?.destroy();
  }

  // Um id só abre de novo se não está pendente nem com pty vivo. Com o pty antigo saindo, a aba nova só é pedida depois
  // que ele sai: a saída atrasada dele não cai no terminal novo.
  private async nova(pedido: Omit<Agente, 'pronta' | 'reserva'>): Promise<void> {
    const id = idPainel(pedido.ws, pedido.agente);
    if (this.fechando) return;
    const p = this.pendentes.get(id);
    if (p) return void (p.comando = pedido.comando); // repetido: vale o comando mais novo
    if (this.o.ptys.vivos().includes(id) && !this.acabados.has(id)) return;
    const a: Agente = { ...pedido, pronta: false, reserva: undefined };
    this.pendentes.set(id, a);
    if (!a.orquestrador) this.o.falhas.passo(id, nomeDaSessao(a.titulo));
    this.encerrou(id);
    const saida = this.o.ptys.saida(id);
    if (saida) {
      this.o.ptys.fechar(id);
      await saida;
      if (this.pendentes.get(id) !== a) return; // cancelado, ou o app fechando
    }
    // a tela aplica o último estado à aba nova: um "fechado" velho a tiraria na hora
    if (this.enviado) {
      const estado = JSON.parse(this.enviado) as EstadoTela;
      for (const m of estado.missoes)
        for (const x of m.agentes)
          if (x.id === id) {
            x.fechado = false;
            delete x.pausado; // e um "pausado" velho mataria o terminal novo
          }
      this.mandarEstado(estado);
    }
    a.pronta = true;
    this.o.aba(id, a.titulo, a.missao);
    // a tela pode já ter respondido dentro do aba()
    if (this.pendentes.get(id) === a)
      a.reserva = setTimeout(() => void this.abrirPty(id, 80, 24), this.o.reservaMs ?? 3000);
  }

  private cancelar(id: string): void {
    clearTimeout(this.pendentes.get(id)?.reserva);
    this.pendentes.delete(id);
  }

  // Como o run.ps1: 503 ou conexão recusada, sobe o servidor e repete; recusa do servidor, o processo não fica.
  private async ola(id: string, abertura: Abertura, pid: number): Promise<void> {
    const a = abertura.agente;
    // reaberto no meio das tentativas: o olá e a recusa da abertura velha não valem para a nova
    for (let t = 0; this.pids.get(id) === pid; t++) {
      try {
        await this.pedir('/interno/ola', { ws: a.ws, agente: a.agente, pid }, 30000);
        abertura.aceita = true;
        this.o.falhas.acabou(a.orquestrador ? PARTIDA : id);
        if (this.o.falhas.tem(id) && !abertura.fim)
          abertura.firme = setTimeout(() => this.o.falhas.resolver(id), this.o.firmeMs ?? 3000);
        return;
      } catch (e) {
        if (this.fechando || this.pids.get(id) !== pid) return;
        const status = e instanceof ErroHttp ? e.status : 503;
        if (status === 503 && t < 3) {
          await this.pausa();
          await this.o.subir().catch(() => {});
          continue;
        }
        // o processo pode ter saído sozinho, e é por isso a recusa: o aviso da saída chega logo e diz melhor
        await Promise.race([this.o.ptys.saida(id), this.pausa()]);
        if (this.fechando || abertura.fim) return;
        abertura.fim = true;
        this.o.aviso(id, `olá recusado: ${(e as Error).message}`);
        this.o.ptys.fechar(id);
        this.naoAbriu(id, a, (await fechamentoPedido(this, a)) ? undefined : motivoDoOla(e as Error, status));
        return;
      }
    }
  }

  private pausa(): Promise<void> {
    return new Promise(r => setTimeout(r, this.o.pausaMs ?? 1000));
  }

  private assinar(): Promise<void> {
    const assinar = (chave: string) =>
      new Promise<void>((ok, erro) => {
        this.eventos = escutar(this.o.porta, chave, {
          navegador: this.o.navegador ? this.o.ws : '',
          abriu: () => {
            this.assinado = true;
            this.o.uso?.(); // o que mudou sem a assinatura
            this.o.assinou?.();
            this.o.mexeu?.();
            ok();
          },
          erro,
          evento: json => this.evento(json),
          fechou: () => {
            this.assinado = false;
            void this.reassinar();
          },
        });
      });
    return comChave(this.o, assinar);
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

  // "encerrado" e "falhou" não matam nada (quem mata é o servidor, e a aba já mostra a saída); só desistem do que não abriu.
  private evento(json: string): void {
    try {
      const e = JSON.parse(json);
      if (e.tipo === 'uso') return this.o.uso?.();
      if (e.tipo === 'config') return void this.lerConfig();
      this.o.mexeu?.();
      if (this.o.ws !== undefined && e.ws !== this.o.ws) return; // sem isto, cada ajudante abriria uma vez por projeto aberto
      if (this.o.navegador?.(e)) return;
      if (e.tipo === 'abrir' && e.comando)
        void this.nova({
          ws: e.ws,
          agente: e.agente,
          titulo: e.sessao_nome,
          comando: e.comando,
          missao: e.missao ?? this.meu?.missao ?? 0, // o servidor antigo não a manda
          // o que volta da pausa pode não ter sido aberto por este app: aí quem diz o papel é a árvore
          orquestrador:
            this.aberturas.get(idPainel(e.ws, e.agente))?.agente.orquestrador ??
            this.agente(idPainel(e.ws, e.agente))?.papel === 'orquestrador',
        });
      if (e.tipo === 'encerrado' || e.tipo === 'falhou') {
        const id = idPainel(e.ws, e.agente);
        if (this.o.ptys.saida(id)) this.acabados.add(id);
        const a = this.aberturas.get(id);
        if (e.tipo === 'falhou' && a) a.desistiu = true;
        // com o fim já visto, o dono já sabe
        if (e.tipo === 'falhou' && (!a?.fim || this.pendentes.has(id))) this.conferir.add(id);
        if (this.pendentes.has(id)) this.o.falhas.acabou(id);
        this.cancelar(id);
      }
      // o menu do limite segura o recado que acorda o agente; um Esc o fecha sem escolher nada
      if (e.tipo === 'fechar_menu') this.o.ptys.escrever(idPainel(e.ws, e.agente), '\x1b');
      if (e.ws === this.meu?.ws) void this.atualizar();
    } catch (err) {
      console.error(`[servidor] evento ilegível: ${(err as Error).message}`);
    }
  }

  pedir<T>(rota: string, corpo?: object, prazoMs?: number, sinal?: AbortSignal): Promise<T> {
    return pedir<T>(this.o, rota, corpo, prazoMs, sinal);
  }
}
