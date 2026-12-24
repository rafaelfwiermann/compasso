// A conversa: envio pelo terminal e páginas do servidor, com terminal, servidor e relógio falsos. Nada espera de verdade:
// o relógio só anda quando o teste manda. Roda com: npm test
import { mock, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as http from 'http';
import { AddressInfo } from 'net';
import type { EstadoTela, ItemConversa, PaginaConversa, ParteEnvio } from '../comum/ipc';
import { colagens, Conversa, mesmoComeco, PaginaServidor } from '../main/conversa';
import { Falhas } from '../main/falhas';
import { Ptys } from '../main/ptys';
import { Servidor } from '../main/servidor';

const HORA = Date.parse('2026-12-22T12:00:00Z');
// tudo aqui é promessa resolvida na hora: uma volta do laço de eventos escoa a corrente inteira
const assentar = () => new Promise<void>(r => setImmediate(r));
const erroHttp = (status: number, mensagem: string) => Object.assign(new Error(mensagem), { status });
const ANTIGO = () => erroHttp(404, '404 page not found');
const digitada = (texto: string): ParteEnvio[] => [{ texto }];

class RelogioFalso {
  hora = HORA;
  private esperas: { em: number; fim: () => void }[] = [];
  agora = () => this.hora;
  esperar = (ms: number, sinal?: AbortSignal) =>
    new Promise<void>(fim => {
      if (sinal?.aborted) return fim();
      this.esperas.push({ em: this.hora + ms, fim });
      sinal?.addEventListener('abort', () => fim(), { once: true });
    });
  async avancar(ms: number) {
    await assentar();
    const ate = this.hora + ms;
    for (;;) {
      const e = this.esperas.filter(x => x.em <= ate).sort((a, b) => a.em - b.em)[0];
      if (!e) break;
      this.esperas.splice(this.esperas.indexOf(e), 1);
      this.hora = Math.max(this.hora, e.em);
      e.fim();
      await assentar();
    }
    this.hora = ate;
  }
}

/** Um agente com terminal e transcrição. Enter manda o que está na caixa, como no Claude Code. */
class AgenteFalso {
  estado = 'vivo';
  esperando = false;
  trava?: string; // o servidor antigo não manda
  ocupado = false;
  confirma = true;
  recebida = { n: 0, inicio: '' };
  itens: ItemConversa[] = [];
  escritas: string[] = [];
  caixa = '';
  enviadas: string[] = [];
  processo?: Promise<void> = new Promise(() => {});
  novidade: (() => void)[] = [];
  constructor(
    readonly id: number,
    readonly relogio: RelogioFalso,
  ) {}
  get painel() {
    return `ab-${this.id}`;
  }
  escrever(d: string) {
    this.escritas.push(d);
    if (d === '\x1b') return;
    // eslint-disable-next-line no-control-regex
    this.caixa += d.replace(/\x1b\[20[01]~/g, '');
    if (d === '\r' && this.confirma) this.receber(this.caixa.slice(0, -1).replace(/\r/g, '\n'));
  }
  receber(texto: string) {
    this.caixa = '';
    this.enviadas.push(texto);
    this.recebida = { n: this.recebida.n + 1, inicio: Array.from(texto).slice(0, 200).join('') };
    this.mudou();
  }
  item(tipo: ItemConversa['tipo'], texto: string) {
    this.itens.push({ id: `i${this.itens.length}`, tipo, em: new Date(this.relogio.hora).toISOString(), texto });
    this.mudou();
  }
  mudou() {
    for (const f of this.novidade.splice(0)) f();
  }
  posicao() {
    return `s:${this.itens.length}:${this.ocupado}.${this.recebida.n}.`;
  }
  pagina(de = 0): PaginaServidor {
    const { ocupado, recebida } = this;
    return {
      itens: this.itens.slice(de),
      depois: this.posicao(),
      antes: de ? '' : 's:7',
      ocupado,
      recebida,
      aviso: '',
    };
  }
  sair() {
    this.processo = undefined;
    this.estado = 'encerrado';
  }
  get enters() {
    return this.escritas.filter(e => e.includes('\r') && !e.includes('\x1b[200~')).length;
  }
}

function montar() {
  const relogio = new RelogioFalso();
  const a = new AgenteFalso(1, relogio);
  const b = new AgenteFalso(2, relogio);
  const agentes = [a, b];
  const do_ = (painel: string) => agentes.find(x => x.painel === painel);
  const m = {
    relogio,
    a,
    b,
    falha: undefined as Error | undefined,
    pedidos: [] as string[],
    abertos: 0, // pedidos longos em curso
    envios: [] as string[],
    paginas: [] as [string, PaginaConversa][],
    erros: [] as string[],
    ficaram: [] as string[],
  };
  const pedir = async (rota: string, _corpo?: object, _prazo?: number, sinal?: AbortSignal): Promise<unknown> => {
    m.pedidos.push(rota);
    if (m.falha) throw m.falha;
    if (rota.startsWith('/api/arvore'))
      return {
        missoes: [{ agentes: agentes.map(({ id, estado, esperando, trava }) => ({ id, estado, esperando, trava })) }],
      };
    const q = new URL(rota, 'http://x').searchParams;
    const x = agentes.find(y => String(y.id) === q.get('agente'))!;
    const depois = q.get('depois');
    if (q.get('antes')) return { ...x.pagina(), itens: [], antes: '' };
    if (depois && depois === x.posicao()) {
      m.abertos++;
      try {
        await new Promise<void>((ok, erro) => {
          x.novidade.push(() => (m.falha ? erro(m.falha) : ok()));
          sinal?.addEventListener('abort', () => erro(new Error('cancelado')), { once: true });
        });
      } finally {
        m.abertos--;
      }
    }
    return x.pagina(depois ? Number(depois.split(':')[1]) : 0);
  };
  const c = new Conversa({
    relogio,
    ficouNoTerminal: id => m.ficaram.push(id),
    ptys: {
      escrever: (id, d) => do_(id)!.escrever(d),
      vivos: () => agentes.filter(x => x.processo).map(x => x.painel),
      saida: id => do_(id)?.processo,
    },
    servidor: {
      pedir: pedir as Servidor['pedir'],
      alvo: id => ({ ws: 'ab', agente: Number(id.split('-')[1]) }),
      ws: () => 'ab',
    },
    enviar: (canal, ...r) => {
      if (canal === 'conversa') m.paginas.push(r as unknown as [string, PaginaConversa]);
      else if (canal === 'erro') m.erros.push(String(r[0]));
      else m.envios.push(r.join(' ').trim());
    },
  });
  return Object.assign(m, { c });
}
type Montado = ReturnType<typeof montar>;
/** Envia e deixa passar todos os prazos. */
async function mandar(m: Montado, texto: string | ParteEnvio[]) {
  const fim = m.c.enviar(1, 'ab-1', typeof texto === 'string' ? digitada(texto) : texto);
  await m.relogio.avancar(12000);
  await fim;
  return m.envios.at(-1);
}
const perguntando = (sim: boolean, situacao = 'trabalhando') =>
  ({ missoes: [{ agentes: [{ id: 'ab-1', papel: 'orquestrador', precisa: sim, situacao }] }] }) as EstadoTela;

test('o que há por enviar no terminal, e a mensagem que ficou lá é avisada', async () => {
  const m = montar();
  assert.equal(m.c.porEnviar('ab-1'), 'nao');
  m.c.digitou('ab-1', 'meio de uma');
  assert.equal(m.c.porEnviar('ab-1'), 'sim');
  m.a.sair();
  assert.equal(m.c.porEnviar('ab-1'), 'nao');

  const outro = montar();
  outro.a.confirma = false;
  await mandar(outro, 'oi');
  assert.equal(outro.c.porEnviar('ab-1'), 'talvez');
  assert.deepEqual(outro.ficaram, ['ab-1']);
});

// ---------- a tabela 3.3 do plano ----------

test('cola, espera e só então manda o Enter, em outra escrita', async () => {
  const m = montar();
  const fim = m.c.enviar(1, 'ab-1', digitada('confere a task'));
  await m.relogio.avancar(299);
  assert.deepEqual(m.a.escritas, ['\x1b[200~confere a task\x1b[201~']);
  assert.deepEqual(m.envios, []);
  await m.relogio.avancar(100);
  await fim;
  assert.deepEqual(m.a.escritas.slice(1), ['\r']);
  assert.deepEqual(m.envios, ['1 enviada']);
});

test('texto longo vai em pedaços pequenos e chega inteiro', async () => {
  const texto = Array.from({ length: 40 }, (_, i) => `linha ${i} ${'palavra '.repeat(i * 4)}🙂`).join('\n');
  const pedacos = colagens(digitada(texto));
  assert.equal(pedacos.join(''), texto);
  for (const p of pedacos) {
    assert.ok(p.length <= 701 && p.split('\n').length <= 3);
    assert.equal(Buffer.from(p).toString(), p, 'emoji partido');
  }
  const m = montar();
  assert.equal(await mandar(m, texto), '1 enviada');
  assert.deepEqual(m.a.enviadas, [texto]);
});

test('texto que o dono colou vai num colar só', async () => {
  const colado = Array.from({ length: 30 }, (_, i) => `log ${i}`).join('\n');
  const m = montar();
  assert.equal(await mandar(m, [{ texto: 'veja ' }, { texto: colado, colado: true }]), '1 enviada');
  assert.equal(m.a.escritas[0], `\x1b[200~veja \x1b[201~\x1b[200~${colado.replace(/\n/g, '\r')}\x1b[201~`);
});

test('caminho de imagem no fim não é enviado; no meio do texto, é', async () => {
  const m = montar();
  for (const t of ['C:\\pasta teste\\ima gem.png', 'veja "/tmp/a.JPG" ', 'veja\nC:/a.webp'])
    assert.equal(await mandar(m, t), '1 recusada imagem');
  assert.deepEqual(m.a.escritas, []);
  for (const t of ['veja C:\\a.png por favor', 'troque o icone.png', 'https://exemplo.com/a.png'])
    assert.equal(await mandar(m, t), '1 enviada');
});

test('ocupado: a mensagem confirmada fica na fila', async () => {
  const m = montar();
  m.a.ocupado = true;
  assert.equal(await mandar(m, 'e os testes'), '1 na-fila');
});

test('"/" fica escrito no terminal, sem Enter, e segura o próximo envio', async () => {
  const m = montar();
  assert.equal(await mandar(m, '/model'), '1 no-terminal comando');
  assert.equal(m.a.caixa, '/model');
  assert.equal(m.a.enters, 0);
  assert.equal(await mandar(m, 'outra'), '1 recusada digitado');
  // o dono dá o Enter lá, e o comando aparece na transcrição
  m.c.digitou('ab-1', '\r');
  m.a.caixa = '';
  m.a.item('comando', '');
  assert.equal(await mandar(m, 'outra'), '1 enviada');
});

test('"!" não é escrito', async () => {
  const m = montar();
  assert.equal(await mandar(m, ' !dir'), '1 recusada comando-windows');
  assert.equal(await mandar(m, '  \n'), '1 recusada vazia');
  assert.deepEqual(m.a.escritas, []);
});

test('"@algo" ou "\\" no fim ganha um espaço', async () => {
  const m = montar();
  await mandar(m, 'olhe @src/no');
  await mandar(m, 'pasta C:\\');
  await mandar(m, 'fale com a@b');
  assert.deepEqual(m.a.enviadas, ['olhe @src/no ', 'pasta C:\\ ', 'fale com a@b']);
});

test('texto pela metade no terminal: não escreve; mandado por lá, libera', async () => {
  const m = montar();
  m.c.digitou('ab-1', 'a');
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
  assert.deepEqual(m.a.escritas, []);
  m.c.digitou('ab-1', '\r');
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado', 'Enter sem confirmação ainda não basta');
  m.a.item('dono', 'a');
  assert.equal(await mandar(m, 'oi'), '1 enviada');
  // texto depois do Enter: a confirmação é do que foi antes
  for (const t of ['b', '\r', 'c']) m.c.digitou('ab-1', t);
  m.a.item('dono', 'b');
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
});

test('"\\" + Enter e Alt+Enter quebram a linha: a caixa segue com texto', async () => {
  for (const teclas of [['a', '\\', '\r'], ['a', '\x1b\r'], ['\x1b[200~a\rb\x1b[201~']]) {
    const m = montar();
    for (const t of teclas) m.c.digitou('ab-1', t);
    m.a.item('dono', 'de antes, saindo da fila');
    assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
  }
});

test('com a conversa aberta, a confirmação do que foi mandado pelo terminal libera a caixa', async () => {
  const m = montar();
  m.c.ver('ab-1');
  await assentar();
  m.c.digitou('ab-1', 'x\r');
  m.a.receber('x'); // ocupado: a transcrição só mostra depois, mas o hook já confirmou
  await assentar();
  assert.equal(await mandar(m, 'oi'), '1 enviada');
  m.c.fechar();
});

test('respostas automáticas do terminal não contam como digitação', async () => {
  const m = montar();
  for (const r of [
    '\x1b[?1;2c',
    '\x1b[>0;276;0c',
    '\x1b[12;40R',
    '\x1b[?2026;2$y',
    '\x1b[I',
    '\x1b[O',
    '\x1b]11;rgb:0000/0000/0000\x1b\\',
    '\x1bP>|xterm.js(6.0.0)\x1b\\',
    '\x1b[<0;10;5M\x1b[<0;10;5m',
  ])
    m.c.digitou('ab-1', r);
  assert.equal(await mandar(m, 'oi'), '1 enviada');
  m.c.digitou('ab-1', '\x1b[A'); // seta: traz mensagem do histórico
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
});

test('digitado e apagado, ou tecla que não deixa texto: envia', async () => {
  const m = montar();
  for (const t of ['a', '\x7f', '\x1b[Z', '\x1b[B']) m.c.digitou('ab-1', t);
  assert.equal(await mandar(m, 'oi'), '1 enviada');
  // o Enter do terminal foi confirmado depois de o dono já ter digitado e apagado outra coisa
  for (const t of ['b', '\r', 'c', '\x7f']) m.c.digitou('ab-1', t);
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
  m.a.item('dono', 'b');
  assert.equal(await mandar(m, 'oi'), '1 enviada');
});

test('no modo vim, digitado e apagado não solta', async () => {
  const m = montar();
  m.c.mostrou('ab-1', '\x1b[40;3H-- INSERT -- manual');
  for (const t of ['k', '\x7f']) m.c.digitou('ab-1', t);
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
});

test('Esc antes da resposta devolve a mensagem para a caixa: recusa; com a interrupção gravada, envia', async () => {
  const m = montar();
  m.a.item('dono', 'faz isso');
  m.c.digitou('ab-1', '\x1b');
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
  assert.deepEqual(m.a.escritas, []);
  m.a.item('interrompida', '');
  assert.equal(await mandar(m, 'oi'), '1 enviada');
});

test('interromper pela conversa antes da resposta: o próximo envio não se junta à mensagem devolvida', async () => {
  for (const gravou of [false, true]) {
    const m = montar();
    m.a.item('dono', 'faz isso');
    m.a.ocupado = true;
    void m.c.interromper('ab-1');
    await m.relogio.avancar(500);
    m.a.ocupado = false;
    if (gravou) m.a.item('interrompida', '');
    assert.equal(await mandar(m, 'oi'), gravou ? '1 enviada' : '1 recusada digitado');
  }
});

test('responder a pergunta no terminal não prende a caixa; escrever depois da resposta, sim', async () => {
  const m = montar();
  m.c.estado(perguntando(true));
  for (const t of ['o', 'u', 't', 'r', 'a', '\r']) m.c.digitou('ab-1', t);
  m.c.digitou('ab-1', '2');
  assert.equal(await mandar(m, 'oi'), '1 enviada');
  // o estado ainda diz que há pergunta (o comando aprovado está rodando)
  for (const t of ['1', 'f', 'a', 'z', ' ', '3']) m.c.digitou('ab-1', t);
  m.c.estado(perguntando(false));
  assert.equal(await mandar(m, 'oi'), '1 recusada digitado');
});

test('aceitar o aviso de abertura no terminal não prende a caixa; tecla sem aviso à vista, sim', async () => {
  const BAIXO = '\x1b[B';
  // como o Claude Code 2.1.357 pinta o rodapé do aviso, e com espaços
  const rodapes = ['\x1b[12;2Henter\x1b[1Cto\x1b[1Cconfirm\x1b[1C·\x1b[1Cesc', ' Enter to confirm · Esc to exit'];
  const depois = async (passos: string[], situacao = 'abrindo') => {
    const m = montar();
    m.c.estado(perguntando(false, situacao));
    for (const p of passos) {
      if (/confirm/.test(p)) m.c.mostrou('ab-1', p);
      else m.c.digitou('ab-1', p);
    }
    m.c.estado(perguntando(false));
    return mandar(m, 'oi');
  };
  for (const aviso of rodapes) {
    assert.equal(await depois([aviso, BAIXO, '\r']), '1 enviada');
    assert.equal(await depois([aviso, BAIXO, '\r', aviso, BAIXO, BAIXO, '\r']), '1 enviada', 'dois avisos');
    assert.equal(await depois([aviso, '1']), '1 enviada');
    // o que vem depois da resposta cai na caixa, mesmo com o Claude ainda abrindo
    assert.equal(await depois([aviso, BAIXO, '\r', BAIXO, '\r']), '1 recusada digitado');
    assert.equal(await depois([aviso, '1', '1']), '1 recusada digitado');
    assert.equal(await depois([aviso, BAIXO, '\r', 'oi']), '1 recusada digitado');
    assert.equal(await depois([aviso, BAIXO, '\r'], 'trabalhando'), '1 recusada digitado', 'já aberto, é outro menu');
  }
  assert.equal(await depois([BAIXO, '\r']), '1 recusada digitado', 'nenhum aviso apareceu');
});

// ---------- o que muda no meio do caminho ----------

test('pergunta aberta: nada é escrito', async () => {
  const m = montar();
  m.a.esperando = true;
  assert.equal(await mandar(m, 'oi'), '1 recusada pergunta');
  assert.deepEqual(m.a.escritas, []);
});

test('pergunta que abre entre colar e o Enter não recebe Enter', async () => {
  const m = montar();
  const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
  await m.relogio.avancar(200);
  assert.equal(m.a.escritas.length, 1);
  m.a.esperando = true;
  await m.relogio.avancar(12000);
  await fim;
  assert.equal(m.a.enters, 0);
  assert.deepEqual(m.envios, ['1 no-terminal pergunta']);
  m.a.esperando = false;
  assert.equal(await mandar(m, 'outra'), '1 recusada digitado', 'a primeira ainda está na caixa');
});

test('servidor que cai entre colar e o Enter: sem conferir, não dá Enter', async () => {
  const m = montar();
  const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
  await m.relogio.avancar(200);
  m.falha = new Error('ECONNREFUSED');
  await m.relogio.avancar(12000);
  await fim;
  assert.equal(m.a.enters, 0);
  assert.deepEqual(m.envios, ['1 no-terminal servidor']);
});

test('tecla do dono entre colar e o Enter: não dá Enter', async () => {
  const m = montar();
  const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
  await m.relogio.avancar(200);
  m.c.digitou('ab-1', 'x');
  await m.relogio.avancar(12000);
  await fim;
  assert.equal(m.a.enters, 0);
  assert.deepEqual(m.envios, ['1 no-terminal digitado']);
});

test('entre colar e o Enter, até a tecla que não deixa texto segura o Enter', async () => {
  const m = montar();
  const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
  await m.relogio.avancar(200);
  m.c.digitou('ab-1', '\x1b[B');
  await m.relogio.avancar(12000);
  await fim;
  assert.equal(m.a.enters, 0);
  assert.deepEqual(m.envios, ['1 no-terminal digitado']);
});

test('trava do servidor: recusa sem escrever; sem ela, como antes', async () => {
  const m = montar();
  for (const trava of ['abrindo', 'incerto']) {
    m.a.trava = trava;
    assert.equal(await mandar(m, 'oi'), `1 recusada ${trava}`);
  }
  assert.deepEqual(m.a.escritas, []);
  m.a.esperando = true;
  assert.equal(await mandar(m, 'oi'), '1 recusada pergunta', 'a certeza vale mais');
  m.a.esperando = false;
  m.a.trava = undefined;
  assert.equal(await mandar(m, 'oi'), '1 enviada');
});

test('trava que aparece entre colar e o Enter: não dá Enter', async () => {
  for (const trava of ['abrindo', 'incerto']) {
    const m = montar();
    const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
    await m.relogio.avancar(200);
    m.a.trava = trava;
    await m.relogio.avancar(12000);
    await fim;
    assert.equal(m.a.enters, 0);
    assert.deepEqual(m.envios, [`1 no-terminal ${trava}`]);
    m.a.trava = undefined;
    assert.equal(await mandar(m, 'outra'), '1 recusada digitado', 'a primeira ainda está na caixa');
  }
});

test('processo que sai no meio: sem Enter, nem no processo que abrir no lugar', async () => {
  for (const reabre of [false, true]) {
    const m = montar();
    const fim = m.c.enviar(1, 'ab-1', digitada('sim'));
    await m.relogio.avancar(200);
    m.a.sair();
    if (reabre) {
      m.a.processo = new Promise(() => {});
      m.a.estado = 'vivo';
    }
    await m.relogio.avancar(12000);
    await fim;
    assert.equal(m.a.enters, 0);
    assert.deepEqual(m.envios, ['1 recusada fechado']);
  }
});

test('terminal fechado ou ainda abrindo: recusa', async () => {
  const m = montar();
  m.a.estado = 'abrindo';
  assert.equal(await mandar(m, 'oi'), '1 recusada abrindo');
  m.a.sair();
  assert.equal(await mandar(m, 'oi'), '1 recusada fechado');
  assert.deepEqual(m.a.escritas, []);
});

test('sem confirmação em 5 s avisa e não reenvia', async () => {
  const m = montar();
  m.a.confirma = false;
  const fim = m.c.enviar(1, 'ab-1', digitada('oi'));
  await m.relogio.avancar(5200);
  assert.deepEqual(m.envios, []);
  await m.relogio.avancar(200);
  await fim;
  assert.deepEqual(m.envios, ['1 sem-confirmacao']);
  await m.relogio.avancar(60000);
  assert.equal(m.a.enters, 1);
  assert.equal(m.a.escritas.length, 2);
  assert.equal(m.abertos, 0, 'pedido longo esquecido aberto');
  // pode ter ficado na caixa: segura o próximo até ela aparecer na conversa
  assert.equal(await mandar(m, 'outra'), '1 recusada digitado');
  m.a.item('dono', 'oi');
  m.a.confirma = true;
  m.a.caixa = '';
  assert.equal(await mandar(m, 'outra'), '1 enviada');
});

test('sem confirmação depois de uma pergunta respondida: a mensagem que aparece na conversa ainda solta a caixa', async () => {
  const m = montar();
  m.c.estado(perguntando(true));
  m.c.digitou('ab-1', '\r');
  m.a.confirma = false;
  assert.equal(await mandar(m, 'oi'), '1 sem-confirmacao');
  m.a.item('dono', 'oi');
  m.a.confirma = true;
  m.a.caixa = '';
  assert.equal(await mandar(m, 'outra'), '1 enviada');
});

test('outra mensagem recebida no meio não vale como confirmação', async () => {
  const m = montar();
  m.a.confirma = false;
  const fim = m.c.enviar(1, 'ab-1', digitada('roda os testes'));
  await m.relogio.avancar(1000);
  m.a.receber('outra coisa');
  await m.relogio.avancar(12000);
  await fim;
  assert.deepEqual(m.envios, ['1 sem-confirmacao']);
});

test('dois envios seguidos saem em ordem, um de cada vez', async () => {
  const m = montar();
  const fins = [m.c.enviar(1, 'ab-1', digitada('primeira')), m.c.enviar(2, 'ab-1', digitada('segunda'))];
  await m.relogio.avancar(200);
  assert.equal(m.a.escritas.length, 1);
  await m.relogio.avancar(12000);
  await Promise.all(fins);
  assert.deepEqual(m.a.enviadas, ['primeira', 'segunda']);
  assert.deepEqual(m.envios, ['1 enviada', '2 enviada']);
});

test('trocar de missão no meio do envio não escreve no terminal errado', async () => {
  const m = montar();
  m.c.ver('ab-1');
  const fim = m.c.enviar(1, 'ab-1', digitada('para o 1'));
  await m.relogio.avancar(200);
  m.c.ver('ab-2');
  await m.relogio.avancar(12000);
  await fim;
  assert.deepEqual(m.a.enviadas, ['para o 1']);
  assert.deepEqual(m.b.escritas, []);
  assert.deepEqual(m.envios, ['1 enviada']);
  m.c.fechar();
});

test('caracteres de controle não encerram o colar nem viram Enter', async () => {
  const m = montar();
  await mandar(m, 'a\x1b[201~\rb\x03\x9b\r\nc\td');
  assert.deepEqual(m.a.escritas, ['\x1b[200~a[201~\rb\rc\td\x1b[201~', '\r']);
});

test('confirmação: mesmo começo, com as marcas do texto colado', () => {
  const longa = 'palavra '.repeat(60);
  assert.ok(mesmoComeco(digitada('oi\n  tudo'), 'oi tudo'));
  assert.ok(mesmoComeco(digitada(longa), longa.slice(0, 200)));
  assert.ok(!mesmoComeco(digitada('roda os testes'), 'roda'), 'mensagem curta inteira, e é outra');
  assert.ok(!mesmoComeco(digitada('oi'), ''));
  const partes = [{ texto: 'veja ' }, { texto: 'log 1', colado: true }];
  assert.ok(mesmoComeco(partes, 'veja <pasted_content id="1">\nlog 1\n</pasted_content>'));
  assert.ok(mesmoComeco(partes.slice(1), '<pasted_content id="1">\nlog 1\n</pasted_content> e mais'));
  assert.ok(!mesmoComeco(partes.slice(1), 'outra coisa'));
});

test('o texto do dono não aparece no log nem nos erros', async t => {
  const log = mock.method(console, 'error', () => {});
  t.after(() => log.mock.restore());
  const m = montar();
  m.falha = new Error('ECONNREFUSED');
  assert.equal(await mandar(m, 'senha-secreta'), '1 recusada servidor');
  assert.equal(log.mock.callCount(), 1);
  assert.ok(!JSON.stringify([log.mock.calls.map(c => c.arguments), m.envios, m.erros]).includes('secreta'));
});

// ---------- interromper ----------

test('interromper: um Esc só, e trava até ele parar', async () => {
  const m = montar();
  await m.c.interromper('ab-1');
  assert.deepEqual(m.a.escritas, [], 'parado, não há o que interromper');
  m.a.ocupado = true;
  void m.c.interromper('ab-1');
  void m.c.interromper('ab-1');
  await m.relogio.avancar(1000);
  void m.c.interromper('ab-1');
  await m.relogio.avancar(1000);
  assert.deepEqual(m.a.escritas, ['\x1b']);
  m.a.ocupado = false;
  m.a.mudou();
  await assentar();
  m.a.ocupado = true;
  void m.c.interromper('ab-1');
  await m.relogio.avancar(1000);
  assert.deepEqual(m.a.escritas, ['\x1b', '\x1b']);
  await m.relogio.avancar(12000);
  assert.equal(m.abertos, 0);
});

test('interromper com pergunta aberta não manda Esc e diz por quê', async () => {
  const m = montar();
  m.a.ocupado = m.a.esperando = true;
  await m.c.interromper('ab-1');
  assert.deepEqual(m.a.escritas, []);
  assert.match(m.erros[0], /pergunta aberta/);
  m.a.esperando = false;
  m.a.trava = 'incerto';
  await m.c.interromper('ab-1');
  assert.deepEqual(m.a.escritas, []);
  assert.match(m.erros[1], /não sei se há uma pergunta aberta/);
});

// ---------- a ponte da conversa ----------

test('ver: a primeira página troca tudo, as outras acrescentam, um pedido por vez', async () => {
  const m = montar();
  m.a.item('dono', 'oi');
  m.c.ver('ab-1');
  await assentar();
  m.a.item('resposta', 'olá');
  await assentar();
  assert.deepEqual(
    m.paginas.map(([id, p]) => [id, p.parte, p.itens.map(i => i.texto), p.antes]),
    [
      ['ab-1', 'inicio', ['oi'], 's:7'],
      ['ab-1', 'novos', ['olá'], ''],
    ],
  );
  assert.equal(m.abertos, 1);
  m.c.ver('ab-2');
  await assentar();
  assert.equal(m.abertos, 1, 'o pedido da conversa anterior foi cancelado');
  m.a.item('resposta', 'tarde');
  m.c.fechar();
  await assentar();
  assert.equal(m.abertos, 0);
  assert.deepEqual(m.paginas.at(-1)![0], 'ab-2');
  assert.equal(m.paginas.length, 3);
});

test('servidor antigo: diz uma vez, para de pedir, e o envio é recusado sem escrever', async () => {
  const m = montar();
  m.falha = ANTIGO();
  m.c.ver('ab-1');
  await m.relogio.avancar(60000);
  assert.deepEqual(
    m.paginas.map(([, p]) => [p.parte, p.aviso]),
    [['situacao', 'servidor-antigo']],
  );
  assert.equal(m.pedidos.length, 1);
  assert.equal(await mandar(m, 'oi'), '1 recusada servidor-antigo');
  assert.deepEqual(m.a.escritas, []);
});

test('queda do servidor: avisa uma vez, tenta com intervalo e retoma de onde parou', async () => {
  const m = montar();
  m.a.item('dono', 'oi');
  m.c.ver('ab-1');
  await assentar();
  m.falha = new Error('ECONNREFUSED');
  m.a.mudou();
  await assentar();
  const antes = m.pedidos.length;
  await m.relogio.avancar(20000);
  assert.equal(m.pedidos.length - antes, 10);
  m.falha = undefined;
  await m.relogio.avancar(2000);
  assert.deepEqual(
    m.paginas.map(([, p]) => [p.parte, p.aviso]),
    [
      ['inicio', ''],
      ['situacao', 'sem-servidor'],
      ['situacao', ''],
    ],
    'a volta aparece mesmo sem novidade na conversa',
  );
  m.a.item('resposta', 'olá');
  await assentar();
  assert.deepEqual(
    m.paginas.at(-1)![1].itens.map(i => i.texto),
    ['olá'],
  );
  m.c.fechar();
});

test('posição recusada: recomeça do início', async () => {
  const m = montar();
  m.c.ver('ab-1');
  await assentar();
  m.falha = erroHttp(400, 'a posição é de uma sessão que não é deste agente');
  m.a.mudou();
  await assentar();
  m.falha = undefined;
  await m.relogio.avancar(2000);
  assert.deepEqual(
    m.paginas.map(([, p]) => [p.parte, p.aviso]),
    [
      ['inicio', ''],
      ['situacao', 'falhou'],
      ['inicio', ''],
    ],
  );
  m.c.fechar();
});

test('servidor que responde na hora sem novidade não vira laço apertado', async () => {
  const m = montar();
  m.c.ver('ab-1');
  await assentar();
  for (let i = 0; i < 5; i++) {
    m.a.mudou();
    await assentar();
  }
  assert.equal(m.pedidos.length, 2);
  assert.equal(m.paginas.length, 1);
  m.c.fechar();
});

test('antigos: só da conversa à vista; na falha, devolve a mesma posição', async () => {
  const m = montar();
  await m.c.antigos('ab-1', 's:7');
  assert.equal(m.paginas.length, 0);
  m.c.ver('ab-1');
  await assentar();
  await m.c.antigos('ab-1', 's:7');
  m.falha = new Error('ECONNREFUSED');
  await m.c.antigos('ab-1', 's:7');
  assert.deepEqual(
    m.paginas.slice(1).map(([, p]) => [p.parte, p.antes, p.aviso]),
    [
      ['antigos', '', ''],
      ['antigos', 's:7', 'falhou'],
    ],
  );
  m.c.fechar();
});

// ---------- com o Servidor de verdade, numa porta temporária ----------

test('pelo HTTP: renomeia a missão, reconhece o servidor antigo e cancela o pedido longo', async t => {
  const corpos: string[] = [];
  let antigo = false;
  let soltou = () => {};
  const cancelado = new Promise<void>(r => (soltou = r));
  let chegou = () => {};
  const longo = new Promise<void>(r => (chegou = r));
  const srv = http.createServer((req, res) => {
    let txt = '';
    req.on('data', d => (txt += d));
    req.on('end', () => {
      const u = new URL(req.url!, 'http://x');
      if (u.pathname === '/api/arvore')
        return void res.end(JSON.stringify({ ws: 'ab', nome: 'p', caminho: 'c', missoes: [] }));
      if (u.pathname === '/api/renomear') {
        corpos.push(txt);
        const longa = JSON.parse(txt).nome.length > 80;
        return void res.writeHead(longa ? 400 : 200).end(longa ? '{"erro":"nome longo"}' : '{"nome":"x"}');
      }
      if (u.pathname === '/api/missao/arquivar') return void res.writeHead(405).end();
      if (antigo) return void res.writeHead(404).end('404 page not found\n');
      assert.equal(u.searchParams.get('ws') + u.searchParams.get('agente')!, 'ab1');
      if (u.searchParams.get('depois') === 'sé:1:x y') {
        res.on('close', soltou);
        return chegou();
      }
      const p = { itens: [], depois: 'sé:1:x y', antes: '', ocupado: false, recebida: { n: 0, inicio: '' }, aviso: '' };
      res.end(JSON.stringify(p));
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const ptys = new Ptys({ dados: () => {}, saiu: () => {} });
  const servidor = new Servidor({
    porta: (srv.address() as AddressInfo).port,
    subir: async () => {},
    ptys,
    aba: () => {},
    aviso: () => {},
    estado: () => {},
    erro: () => {},
    falhas: new Falhas(() => {}),
  });
  await servidor.mostrarProjeto();
  const recebidas: unknown[] = [];
  let chamar = () => {};
  const c = new Conversa({ ptys, servidor, enviar: (...a) => void (recebidas.push(a), chamar()) });
  const proxima = () => new Promise<void>(r => (chamar = r));

  await c.renomear('M1', 'Tela nova');
  assert.deepEqual(JSON.parse(corpos[0]), { ws: 'ab', alvo: 'M1', nome: 'Tela nova' });
  await c.renomear('M1', 'x'.repeat(81));
  assert.deepEqual(recebidas, [['erro', 'Não renomeei a missão: nome longo']]);

  c.ver('ab-1');
  await longo;
  c.fechar();
  await cancelado;
  antigo = true;
  const veio = proxima();
  c.ver('ab-1');
  await veio;
  assert.match(JSON.stringify(recebidas.at(-1)), /"servidor-antigo"/);
});
