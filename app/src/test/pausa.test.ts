// Pausar e continuar. O lado principal com os Terminais e a Conversa de verdade (servidor e processos falsos, sem espera de
// relógio), e as regras puras da tela. Roda com: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EstadoTela, ParaMain } from '../comum/ipc';
import type { RespostaPausa } from '../comum/pausa';
import { Conversa } from '../main/conversa';
import type { Arvore } from '../main/estado';
import { Pausa, soDigitado } from '../main/pausa';
import { Terminais } from '../main/terminais';
import { carregar } from './carregar';

const ID = 'ws-3';
const assentar = async () => {
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
};

/** Um agente de pé, com o terminal ligado à tela e a Conversa vendo as teclas dele, como no projeto.ts. */
function montar() {
  const escritos: string[] = [];
  const pedidos: { rota: string; corpo?: Record<string, unknown> }[] = [];
  const respostas: RespostaPausa[] = [];
  const saidas: [string, number][] = [];
  const caidos: [string, number][] = [];
  const mundo = {
    arvore: { estado: 'vivo' } as { estado: string; trava?: string; pausado?: { desde: string; falha?: string } },
    itens: [] as { tipo: string; em: string }[],
    pausar: async (): Promise<unknown> => ({ memoria: 1000 }),
    continuar: async (): Promise<unknown> => ({}),
    ver: { agente: 3, pode: true, memoria: 2000, processos: 4 } as object,
    vivos: [ID],
    sessao: new Promise<number>(() => {}),
  };
  const pedir = async <T>(rota: string, corpo?: Record<string, unknown>): Promise<T> => {
    pedidos.push({ rota: rota.split('?')[0], corpo });
    if (rota.startsWith('/api/conversa'))
      return { itens: mundo.itens, depois: '1', antes: '', ocupado: false, recebida: { n: 0, inicio: '' } } as T;
    if (rota.startsWith('/api/arvore'))
      return { missoes: [{ agentes: [{ id: 3, ...mundo.arvore }] }] } as unknown as Arvore as T;
    if (rota === '/api/agente/continuar') return (await mundo.continuar()) as T;
    return (await (corpo ? mundo.pausar() : Promise.resolve(mundo.ver))) as T;
  };
  const servidor = { pedir: pedir as never, alvo: () => ({ ws: 'ws', agente: 3 }), ws: () => 'ws' };
  const ouvintes: Record<string, (...a: never[]) => void> = {};
  const pagina = {
    enviar: () => {},
    receber: (canal: string, f: (...a: never[]) => void) => void (ouvintes[canal] = f),
    tela: { tamanho: () => {}, presa: () => false, abrir: () => false },
  };
  const terminais: Terminais = new Terminais(pagina as never, {
    digitou: (id, d) => conversa.digitou(id, d),
    saiu: (id, c) => void caidos.push([id, c]) as undefined,
    mudou: () => {},
  });
  terminais.ptys.escrever = (_id, d) => void escritos.push(d);
  const ptys = { escrever: terminais.ptys.escrever, vivos: () => mundo.vivos, saida: () => mundo.sessao };
  const conversa: Conversa = new Conversa({ ptys: ptys as never, servidor, enviar: () => {} });
  const pausa = new Pausa({
    ...{ servidor, terminais, conversa, ptys: ptys as never, passo: assentar },
    responder: (_id, r) => void respostas.push(r),
    mostrarSaida: (id, c) => void saidas.push([id, c]),
  });
  const tecla = (d: string) => (ouvintes['pty-escrever'] as (...a: ParaMain['pty-escrever']) => void)(ID, d);
  const posts = () => pedidos.filter(p => p.corpo).map(p => p.corpo!);
  return { pausa, conversa, mundo, tecla, escritos, pedidos, posts, respostas, saidas, caidos };
}

/** O estado que a tela recebe, só com o que a pausa olha. */
const estado = (agente: object): EstadoTela =>
  ({ missoes: [{ agentes: [{ id: ID, codigo: 'A3', situacao: 'trabalhando', ...agente }] }] }) as unknown as EstadoTela;

/** Um pedido que só responde quando o teste manda. */
function seguro<T>() {
  let ok!: (v: T) => void;
  let erro!: (e: Error) => void;
  const promessa = new Promise<T>((a, b) => ([ok, erro] = [a, b]));
  return { promessa, ok, erro };
}

test('recusa: as teclas digitadas durante o pedido vão ao processo, na ordem, e o dono sabe o motivo', async () => {
  const m = montar();
  const r = seguro<unknown>();
  m.mundo.pausar = () => r.promessa;
  void m.pausa.pedir(ID, 'pausar');
  await assentar();
  assert.equal(m.posts()[0].texto, 'nao');
  m.tecla('o');
  m.tecla('i');
  assert.deepEqual(m.escritos, [], 'com o pedido no ar, nada chega ao processo');
  r.erro(Object.assign(new Error('A3 está trabalhando: dá para pausar quando ele parar'), { status: 409 }));
  await assentar();
  assert.deepEqual(m.escritos, ['o', 'i']);
  assert.match(m.respostas[0].motivo, /está trabalhando/);
  assert.equal(await m.conversa.textoPorEnviar(ID), 'sim', 'o que foi solto conta como texto na caixa');
  m.tecla('!');
  assert.deepEqual(m.escritos, ['o', 'i', '!'], 'o terminal ficou solto');
});

test('pausou: a saída é esperada, e o digitado vai para a caixa quando ele volta, sem o Enter', async () => {
  for (const saidaAntes of [true, false]) {
    const m = montar();
    const r = seguro<unknown>();
    m.mundo.pausar = () => r.promessa;
    void m.pausa.pedir(ID, 'pausar');
    await assentar();
    m.tecla('faz o x');
    m.tecla('\r');
    if (saidaAntes) assert.equal(m.pausa.saiu(ID, 1), true);
    r.ok({ memoria: 1234 });
    await assentar();
    if (!saidaAntes) assert.equal(m.pausa.saiu(ID, 1), true);
    assert.deepEqual([m.saidas, m.caidos, m.escritos], [[[ID, 1]], [], []]);
    assert.deepEqual(m.respostas, [{ acao: 'pausar', motivo: '', codigo: '', memoria: 1234 }]);
    assert.equal(m.pausa.saiu(ID, 0), false, 'a saída seguinte é uma saída comum');

    // árvore de antes da pausa: não entrega nada ao processo que está morrendo
    m.pausa.estado(estado({}));
    await assentar();
    assert.deepEqual(m.escritos, []);
    m.pausa.estado(estado({ situacao: 'encerrado', pausado: { desde: '', falha: '' } }));
    m.mundo.arvore = { estado: 'vivo' };
    m.pausa.estado(estado({}));
    await assentar();
    assert.deepEqual(m.escritos, ['\x1b[200~faz o x\x1b[201~']);
  }
});

test('o processo que saiu sozinho no meio de um pedido recusado é uma queda comum', async () => {
  const m = montar();
  const r = seguro<unknown>();
  m.mundo.pausar = () => r.promessa;
  void m.pausa.pedir(ID, 'pausar');
  await assentar();
  m.pausa.saiu(ID, 7);
  r.erro(new Error('não deu'));
  await assentar();
  assert.deepEqual([m.caidos, m.saidas], [[[ID, 7]], []]);
});

test('o texto que vai ao servidor: nao só com a caixa vazia com certeza', async () => {
  const m = montar();
  assert.equal(await m.conversa.textoPorEnviar(ID), 'nao');
  m.tecla('olá');
  assert.equal(await m.conversa.textoPorEnviar(ID), 'sim');
  m.tecla('\r'); // a mensagem está a caminho, e a conversa ainda não a mostrou
  assert.equal(await m.conversa.textoPorEnviar(ID), 'talvez');
  m.mundo.itens = [{ tipo: 'dono', em: new Date(Date.now() + 1000).toISOString() }];
  assert.equal(await m.conversa.textoPorEnviar(ID), 'nao', 'a transcrição confirmou o Enter');
});

test('o menu: a memória e, com texto na caixa, o motivo, mesmo que o servidor deixe pausar', async () => {
  const m = montar();
  m.pausa.estado(estado({}));
  await m.pausa.pedir(ID, 'ver');
  assert.deepEqual(m.respostas[0], { acao: 'ver', motivo: '', codigo: '', memoria: 2000 });
  m.tecla('rascunho');
  await m.pausa.pedir(ID, 'ver');
  assert.equal(m.respostas[1].codigo, 'texto');
  assert.match(m.respostas[1].motivo, /^A3 tem texto escrito e não enviado/);
  m.mundo.ver = { pode: false, codigo: 'segundo-plano', motivo: 'A3 tem um comando rodando', memoria: 5 };
  await m.pausa.pedir(ID, 'ver');
  assert.deepEqual(m.respostas[2], {
    ...{ acao: 'ver', motivo: 'A3 tem um comando rodando', codigo: 'segundo-plano', memoria: 5 },
  });
});

test('a conversa acorda o pausado e espera ele poder receber; sem voltar, a mensagem não vai', async () => {
  const m = montar();
  assert.equal(await m.pausa.acordar(ID), true);
  assert.equal(m.pedidos.length, 0, 'quem não está pausado não custa pedido nenhum');

  m.pausa.estado(estado({ situacao: 'encerrado', pausado: { desde: '', falha: '' } }));
  m.mundo.arvore = { estado: 'encerrado', pausado: { desde: '' } };
  m.mundo.continuar = async () => void (m.mundo.arvore = { estado: 'vivo', trava: 'abrindo' });
  let pronto: boolean | undefined;
  void m.pausa.acordar(ID).then(x => (pronto = x));
  await assentar();
  assert.equal(pronto, undefined, 'ainda abrindo');
  m.mundo.arvore = { estado: 'vivo' };
  await assentar();
  await assentar();
  assert.equal(pronto, true);

  m.mundo.arvore = { estado: 'encerrado', pausado: { desde: '' } };
  m.mundo.continuar = async () =>
    void (m.mundo.arvore = { estado: 'encerrado', pausado: { desde: '', falha: 'caiu' } });
  assert.equal(await m.pausa.acordar(ID), false);
  m.mundo.arvore = { estado: 'encerrado', pausado: { desde: '' } };
  m.mundo.continuar = () => Promise.reject(Object.assign(new Error('o app não está conectado'), { status: 409 }));
  assert.equal(await m.pausa.acordar(ID), false);
  assert.match(m.respostas.at(-1)!.motivo, /não está conectado/);
});

test('só o digitado fica: apagar apaga, e Enter, setas e respostas do terminal não entram', () => {
  assert.equal(soDigitado(['ab', '\x7f', 'c', '\r', '\x1b[A', '\x1b[?1;2c']), 'ac');
  assert.equal(soDigitado(['\x1b[200~um\rdois\x1b[201~']), 'um\ndois');
  assert.equal(soDigitado(['\r', '\x1b']), '');
});

// ---------- a tela ----------

const SCRIPTS = [
  'agentes',
  'marcas',
  'pecas-menu',
  'pecas',
  'grade',
  'arrastar',
  'arranjo',
  'paineis',
  'lateral',
  'pausa',
];
const tela = carregar(
  SCRIPTS,
  '{ visual, estaEncerrado, fechaSemPerguntar, placaDoPausado, emMemoria, arranjarPaineis, decidirClique, missaoFechada, resumoMissao }',
  ['window', 'document'],
)({}, {}) as {
  visual: typeof visual;
  estaEncerrado: typeof estaEncerrado;
  fechaSemPerguntar: typeof fechaSemPerguntar;
  placaDoPausado: typeof placaDoPausado;
  emMemoria: typeof emMemoria;
  arranjarPaineis: typeof arranjarPaineis;
  decidirClique: typeof decidirClique;
  missaoFechada: typeof missaoFechada;
  resumoMissao: typeof resumoMissao;
};

const agente = (mais: Partial<AgenteTela> = {}): AgenteTela =>
  ({
    ...{ id: ID, pai: null, codigo: 'A3', papel: 'ajudante', situacao: 'encerrado', fechado: false, task: '001-a' },
    ...{ anterior: false, reaberto: false, precisa: false, pergunta: '', desde: '', resumo: '', prova: null },
    ...{ modelo: '', effort: '', pausado: { desde: '2026-12-26T10:00:00Z', falha: '' } },
    ...mais,
  }) as AgenteTela;

test('o pausado não é encerrado, não trabalha nem falha, e fechar o que deve a task pergunta', () => {
  assert.equal(tela.visual(agente()), 'pausado');
  assert.equal(tela.estaEncerrado(agente(), false), false);
  assert.equal(tela.estaEncerrado(agente({ situacao: 'entregou' }), false), false, 'entregou e pausou: fica à vista');
  assert.equal(tela.estaEncerrado(agente({ anterior: true }), false), true);
  assert.equal(tela.fechaSemPerguntar(agente(), false), false);
  assert.equal(tela.fechaSemPerguntar(agente({ situacao: 'entregou' }), false), true);
  const orq = agente({ id: 'ws-1', papel: 'orquestrador', codigo: 'O1', task: null });
  const m = { codigo: 'M1', nome: 'x', aberta: false, agentes: [orq], perguntas: [], frentes: [], atual: true };
  assert.equal(tela.resumoMissao(m, () => false).situacao, '1 pausado');
  assert.equal(tela.missaoFechada(m), false, 'clicar na missão só a mostra');
  assert.equal(tela.decidirClique(orq, 'saiu'), 'focar');
  assert.equal(tela.decidirClique(orq, null), 'missao');
});

test('o painel do pausado fica no lugar: não é um morto que dá a vaga a outro', () => {
  let a = { ids: [], mortos: [], orq: null, vista: [], ativo: null, foco: [], vagas: 1 } as Arranjo;
  for (const id of ['o', 'a', 'b']) a = tela.arranjarPaineis(a, 'adicionar', id);
  assert.deepEqual(a.vista, ['a']);
  const morto = tela.arranjarPaineis(a, 'saiu', 'a');
  assert.deepEqual([morto.vista, morto.mortos], [['b'], ['a']]);
  // a saída chegou antes de a árvore dizer que foi pausa (depois de uma recarga): ele volta a valer como os outros
  assert.deepEqual(tela.arranjarPaineis(morto, 'pausou', 'a').mortos, []);
});

test('o que a placa diz em cada momento', () => {
  const p = tela.placaDoPausado;
  assert.deepEqual(p(agente(), {}), {
    antes: 'Pausado ',
    desde: '2026-12-26T10:00:00Z',
    depois: '. A conversa está guardada.',
    botao: 'Continuar',
  });
  assert.match(p(agente(), { liberou: '350 MB' })!.depois!, /Liberou cerca de 350 MB\./);
  assert.match(p(agente({ situacao: 'entregou' }), {})!.antes, /^Já entregou/);
  assert.match(p(agente({ pausado: { desde: '', falha: '', avisos: 2 } }), {})!.depois!, /2 avisos esperam por ele/);
  const falhou = p(agente({ pausado: { desde: '', falha: 'não ficou pronto a tempo' } }), {})!;
  assert.deepEqual([falhou.erro, falhou.botao], [true, 'Tentar de novo']);
  assert.equal(falhou.antes, 'Não voltou: não ficou pronto a tempo. A conversa continua guardada.');
  assert.equal(p(agente(), { pedindo: 'continuar' })!.botao, 'Voltando…');
  assert.match(p(agente({ pausado: undefined }), { pedindo: 'pausar' })!.antes, /^Pausando/);
  assert.match(p(agente({ pausado: undefined }), { abrindo: true })!.antes, /^Abrindo de novo/);
  assert.equal(p(agente({ pausado: undefined }), { recusa: 'A3 está trabalhando' })!.botao, 'fechar');
  assert.equal(p(agente({ pausado: undefined }), {}), null);
  assert.deepEqual(
    [0, 350 * 1048576, 1500 * 1048576].map(b => tela.emMemoria(b)),
    ['', '350 MB', '1,5 GB'],
  );
});

test('com um ditado gravando para o terminal, o item fica desligado e nada é pedido; e avulso não tem item', () => {
  const pedidos: string[] = [];
  const no = () => ({ setAttribute: () => {}, toggleAttribute: () => {}, append: () => {} });
  const document = { createElement: no, createTextNode: (t: string) => t, addEventListener: () => {} };
  // o Pausa da tela é outro: o daqui de cima é a classe do lado principal
  const Tela = carregar(SCRIPTS, 'Pausa', ['window', 'document'])({}, document) as {
    criar(tela: object): { itens(id: string, vivo: boolean): ItemMenu[] };
  };
  let gravando = true;
  const pausa = Tela.criar({
    ...{ abas: new Map(), gravando: () => gravando, paineis: {} },
    ponte: { pausa: (_id: string, acao: string) => void pedidos.push(acao), aoPausa: () => {} },
    estado: () => ({ ...estado({ pausado: undefined, anterior: false }), pausa: true }) as EstadoTela,
  });
  const marcas: Record<string, string> = {};
  const nota = { textContent: 'medindo…' };
  const botao = {
    ...{ querySelector: () => nota, append: () => {}, dispatchEvent: () => true },
    setAttribute: (k: string, v: string) => void (marcas[k] = v),
  };
  const abrir = () => {
    const [item] = pausa.itens(ID, true) as Extract<ItemMenu, { texto: string }>[];
    item.aoDesenhar!(botao as unknown as HTMLButtonElement);
  };
  abrir();
  assert.deepEqual([marcas['aria-disabled'], nota.textContent, pedidos], ['true', '', []]);
  gravando = false;
  abrir();
  assert.deepEqual(pedidos, ['ver']);
  assert.deepEqual(pausa.itens('v1', true), [], 'o app não sabe se um avulso está trabalhando');
});

test('o pausado que não tem terminal ganha um lugar sem processo, e o resto da tela o trata como um que saiu', () => {
  const t = carregar(['agentes', 'terminal', 'pausa'], 'Pausa', ['window', 'document', 'ResizeObserver', 'Pecas'])(
    {},
    { addEventListener: () => {} },
    class {},
    {},
  ) as { criar(o: object): { estado(e: EstadoTela): void } };
  const abas = new Map<string, Aba>();
  const corpo = {} as HTMLElement;
  const paineis = { adicionar: () => corpo, agente: () => {}, quadro: () => null, pausado: () => {} };
  const agentes = [agente()];
  const e = { missoes: [{ codigo: 'M1', nome: 'm', agentes, perguntas: [] }] } as unknown as EstadoTela;
  t.criar({ ponte: {}, abas, paineis, estado: () => e, gravando: () => false }).estado(e);
  const aba = abas.get(ID)!;
  assert.deepEqual([aba.pausado, aba.semTerminal, aba.saiu, aba.term.element === corpo], [true, true, 0, true]);
});
