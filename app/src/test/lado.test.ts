// A vista da missão (conversa ou terminais) e o painel ao lado, com um DOM de mentira que tem só o que lado.ts usa.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Config, EstadoTela, FrenteTela, MissaoTela } from '../comum/ipc';
import { carregar } from './carregar';

class No {
  attrs: Record<string, string> = {};
  filhos: (No | string)[] = [];
  classes = new Set<string>();
  dataset: Record<string, string> = {};
  hidden = false;
  inert = false;
  title = '';
  open?: boolean;
  tabIndex = 0;
  innerHTML = '';
  onclick?: () => void;
  classList = {
    add: (c: string) => this.classes.add(c),
    toggle: (c: string, liga: boolean) => (liga ? this.classes.add(c) : this.classes.delete(c)),
  };
  set className(c: string) {
    this.classes = new Set(c.split(' '));
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  toggleAttribute(k: string) {
    this.attrs[k] = '';
  }
  append(...n: (No | string)[]) {
    this.filhos.push(...n);
  }
  replaceChildren(...n: (No | string)[]) {
    this.filhos = n;
  }
  contains(o: unknown): boolean {
    return o === this || this.filhos.some(f => f instanceof No && f.contains(o));
  }
  focus() {
    focar(this);
  }
  querySelectorAll() {
    return [];
  }
  /** Só ".classe". */
  querySelector(seletor: string): No | null {
    for (const f of this.filhos) {
      if (!(f instanceof No)) continue;
      const achado = f.classes.has(seletor.slice(1)) ? f : f.querySelector(seletor);
      if (achado) return achado;
    }
    return null;
  }
  hasChildNodes() {
    return this.filhos.length > 0;
  }
  get textContent(): string {
    return this.filhos.map(f => (f instanceof No ? f.textContent : f)).join('');
  }
  set textContent(t: string) {
    this.filhos = [t];
  }
  achar(texto: string): No | undefined {
    if (this.textContent === texto && this.onclick) return this;
    return this.filhos.flatMap(f => (f instanceof No ? (f.achar(texto) ?? []) : []))[0];
  }
}
let foco: No | undefined;
const focar = (n: No) => void (foco = n);
const deposito = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
let sessao = deposito();
let guardado = deposito();
beforeEach(() => {
  sessao = deposito();
  guardado = deposito();
});

const abrirTela = carregar(
  [
    'agentes',
    'marcas',
    'pecas-menu',
    'pecas',
    'abrir',
    'menu-missao',
    'frentes-estado',
    'pedidos-numerados',
    'lado-time',
    'lado',
  ],
  '{ Lado, porTempo }',
  ['window', 'document', 'sessionStorage', 'localStorage'],
  { campos: true },
) as (janela: object, documento: object) => { Lado: typeof Lado };

const missao = (codigo: string, extra: Partial<MissaoTela> = {}): MissaoTela => {
  const agente = {
    pai: null,
    fechado: false,
    modelo: '',
    effort: '',
    anterior: false,
    reaberto: false,
    precisa: false,
  };
  const resto = { pergunta: '', desde: '', resumo: '', prova: null, situacao: 'trabalhando' as const };
  return {
    codigo,
    nome: `Missão ${codigo}`,
    atual: false,
    aberta: true,
    frentes: [],
    perguntas: [],
    agentes: [
      { ...agente, ...resto, id: `${codigo}-o`, codigo: 'O1', papel: 'orquestrador', task: null },
      { ...agente, ...resto, id: `${codigo}-a`, codigo: 'A1', papel: 'ajudante', task: '001-tela' },
    ],
    ...extra,
  };
};

/** Uma janela do app. O depósito da sessão passa de uma para outra na recarga; o guardado, sempre. */
function janela({ largura = 1280 } = {}) {
  const nos: Record<string, No> = {};
  const documento = {
    createElement: () => new No(),
    getElementById: (id: string) => (nos[id] ??= new No()),
    get activeElement() {
      return foco;
    },
    querySelectorAll: () => [],
  };
  const { Lado: L } = abrirTela({ innerWidth: largura, sessionStorage: sessao, localStorage: guardado }, documento);
  const passos: string[] = [];
  let ampliados: string[] = [];
  let aoConfig: (c: Config | null) => void = () => {};
  const lado = L.criar(
    {
      lerConfig: () => passos.push('lerConfig'),
      aoConfig: f => (aoConfig = f),
    },
    {
      mostrar: m => passos.push(`mostrar ${m?.codigo}`),
      ocultar: () => passos.push('ocultar'),
      focar: () => passos.push('caixa'),
    },
    {
      ver: (m, sem) => void passos.push(`grade ${m}${sem ? ' sem orquestrador' : ''}`),
      ampliados: () => ampliados,
      ampliar: id => void (ampliados = ampliados.includes(id!) ? [] : [id!]),
    },
    {
      vivo: () => true,
      mudou: f => {
        passos.push(`mudou ${f}`);
        lado.aplicar(atual, true);
      },
      escolher: () => {},
      terminal: () => {},
      itensMenu: () => [],
    },
  );
  let atual = 'M1';
  const estado = (missoes = [missao('M1'), missao('M2')]) =>
    lado.estado({ projeto: 'p', caminho: 'C:\\p', missoes } as EstadoTela);
  return {
    lado,
    nos,
    passos,
    estado,
    ampliar: (id: string) => (ampliados = [id]),
    ampliados: () => ampliados,
    config: (c: Partial<Config> | null) => aoConfig(c && ({ bypass_orquestrador: true, ...c } as Config)),
    ver: (codigo: string, frente = true) => {
      atual = codigo;
      lado.aplicar(codigo, frente);
    },
    /** onde o dono está: "conversa missao", "conversa " (painel fechado) ou "terminais" */
    vista: () =>
      nos.conversa.hidden
        ? 'terminais'
        : `conversa ${!nos['lado-missao'].hidden ? 'missao' : !nos.paineis.hidden ? 'agentes' : ''}`,
  };
}
/** Já com estado e configuração. */
function pronta(c: Partial<Config> | null = {}, opcoes = {}) {
  const j = janela(opcoes);
  j.estado();
  j.config(c);
  j.ver('M1');
  return j;
}

test('como a missão abre: a configuração, com terminais no lugar do que falta', () => {
  assert.equal(pronta({}).vista(), 'terminais'); // servidor sem o campo
  sessao = deposito();
  assert.equal(pronta(null).vista(), 'terminais'); // servidor antigo, ou app sem núcleo
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'terminais' }).vista(), 'terminais');
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'conversa' }).vista(), 'conversa missao');
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'ultima' }).vista(), 'terminais'); // nunca deixada de outro jeito
});

test('a configuração que chega depois da missão ainda vale; dali em diante, mudá-la não troca o que está à vista', () => {
  const j = janela();
  j.estado();
  j.ver('M1');
  assert.deepEqual([j.vista(), j.passos.filter(p => p === 'lerConfig').length], ['terminais', 1]);
  j.config({ abrir_missao_em: 'conversa' });
  assert.equal(j.vista(), 'conversa missao');
  j.config({ abrir_missao_em: 'terminais' });
  j.ver('M1');
  assert.equal(j.vista(), 'conversa missao');
  j.ver('M2');
  assert.equal(j.vista(), 'terminais');
});

test('cada missão lembra a vista e a aba, na recarga e, com "como eu deixei", depois de fechar o app', () => {
  const a = pronta({ abrir_missao_em: 'terminais' });
  a.lado.alternar();
  a.lado.mostrarAgentes();
  a.ver('M2');
  assert.equal(a.vista(), 'terminais');
  a.ver('M1');
  assert.equal(a.vista(), 'conversa agentes');
  const recarregada = janela();
  recarregada.ver('M1'); // antes mesmo do primeiro estado
  assert.equal(recarregada.vista(), 'conversa agentes');
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'ultima' }).vista(), 'conversa agentes');
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'terminais' }).vista(), 'terminais');
});

test('dois projetos abertos: a escolha de um não apaga a que o outro guardou depois', () => {
  const a = pronta();
  sessao = deposito();
  const b = janela(); // aberta antes de o projeto A escolher, como outra aba do app
  b.lado.estado({ projeto: 'q', caminho: 'C:\\q', missoes: [missao('M1')] } as EstadoTela);
  b.config({});
  b.ver('M1');
  a.lado.alternar();
  b.lado.alternar();
  b.lado.mostrarAgentes();
  const salvo = JSON.parse(guardado.getItem('compasso.vistas')!);
  assert.deepEqual(salvo, { 'C:\\p|M1': { vista: 'conversa' }, 'C:\\q|M1': { vista: 'conversa', aba: 'agentes' } });
});

test('guardado estragado, ou de uma versão com outra aba, não derruba a tela', () => {
  sessao.setItem('compasso.vistas', '{');
  guardado.setItem('compasso.vistas', JSON.stringify({ 'C:\\p|M1': { vista: 'conversa', aba: 'quadros' } }));
  assert.equal(pronta({ abrir_missao_em: 'ultima' }).vista(), 'conversa missao');
});

test('as quatro abas: as setas andam em roda, e cada uma lembra por missão', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  const abas = j.nos['lado-topo'].filhos[0] as No & { onkeydown(e: object): void };
  const onde = () => ['lado-missao', 'paineis', 'lado-arquivos', 'lado-codigo'].filter(id => !j.nos[id].hidden).join();
  const tecla = (key: string) => {
    abas.onkeydown({ key, preventDefault() {} });
    return onde();
  };
  assert.deepEqual(['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].map(tecla), [
    'paineis',
    'lado-arquivos',
    'lado-codigo',
    'lado-missao',
    'lado-codigo',
    'lado-missao',
    'lado-codigo',
  ]);
  assert.equal(foco!.attrs.id, 'aba-codigo');
  j.ver('M2');
  j.ver('M1');
  assert.equal(onde(), 'lado-codigo');
});

test('o painel começa fechado na janela estreita, e o botão abre em Missão', () => {
  const j = pronta({ abrir_missao_em: 'conversa' }, { largura: 800 });
  assert.equal(j.vista(), 'conversa ');
  assert.ok(j.nos.lado.classes.has('fechado'));
  (j.nos['lado-topo'].filhos[1] as No).onclick!();
  assert.equal(j.vista(), 'conversa missao');
});

test('a grade recebe a troca depois do lugar novo, e a conversa só lê quando está na frente', () => {
  const j = pronta();
  j.passos.length = 0;
  j.lado.alternar();
  assert.deepEqual(j.passos, ['mudou true', 'grade M1 sem orquestrador', 'mostrar M1']);
  j.passos.length = 0;
  j.ver('M1', false); // Mapa ou Início
  assert.deepEqual(j.passos, ['grade M1 sem orquestrador', 'ocultar']);
  assert.ok(j.nos.lado.hidden && j.nos['vista-missao'].hidden);
  j.passos.length = 0;
  j.lado.alternar(); // o atalho não age no que está escondido, nem atrás das Configurações
  j.ver('M1');
  j.nos.lado.inert = true;
  j.passos.length = 0;
  j.lado.alternar();
  assert.deepEqual(j.passos, []);
});

test('salto: terminais com o caminho de volta, que sobrevive à recarga e devolve a grade', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  j.lado.saltar();
  j.ampliar('M1-o');
  assert.deepEqual([j.vista(), j.lado.saltou()], ['terminais', true]);
  const outra = janela();
  outra.estado();
  outra.ver('M1');
  assert.ok(outra.lado.saltou());
  j.lado.alternar();
  assert.deepEqual([j.vista(), j.lado.saltou(), j.ampliados()], ['conversa missao', false, []]);
  // fechado no meio do salto, "como eu deixei" é a conversa
  j.lado.saltar();
  sessao = deposito();
  assert.equal(pronta({ abrir_missao_em: 'ultima' }).vista(), 'conversa missao');
});

test('sem missão à vista não há controle; estado sem frentes nem perguntas (servidor antigo) desenha o painel', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  j.ver('M0');
  assert.ok(j.nos['vista-missao'].hidden);
  assert.equal(j.vista(), 'terminais');
  const antiga = missao('M1') as Partial<MissaoTela>;
  delete antiga.frentes;
  delete antiga.perguntas;
  j.estado([antiga as MissaoTela]);
  j.ver('M1');
  assert.match(j.nos['lado-missao'].textContent, /O1 Orquestrador.*Sem frentes ainda.*Nenhuma pergunta/);
});

test('painel Missão: etapas de quem está aberto, uma linha para a guardada, e a pergunta', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  const etapa = (codigo: string, nome: string, situacao: 'andando' | 'feita') => ({
    codigo,
    nome,
    situacao,
    agente: 'M1-a',
  });
  j.estado([
    missao('M1', {
      frentes: [
        { codigo: 'F1', nome: 'Tela', parada: false, etapas: [etapa('F1.1', 'Balões', 'andando')] },
        { codigo: 'F2', nome: 'Contas', parada: false, etapas: [etapa('F2.1', 'Guardar', 'feita')] },
      ],
      perguntas: [
        { codigo: 'P1', texto: 'Qual banco?', vence: '', por: '' },
        { codigo: 'P2', texto: 'Posso?', vence: '', por: '', frente: 'F2' },
      ],
    }),
  ]);
  j.ver('M1');
  const texto = j.nos['lado-missao'].textContent;
  assert.match(texto, /F1 Tela0\/1andando: BalõesA1F2 Contasconcluída1\/1/);
  assert.match(texto, /P1 Qual banco\?.*P2 · F2 Posso\?/);
  assert.doesNotMatch(texto, /Guardar/);
});

test('painel Missão: o orquestrador sem turno em curso está parado', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  const m = missao('M1', {});
  const com = (parado?: boolean) => {
    j.estado([{ ...m, agentes: m.agentes.map(a => (a.papel === 'orquestrador' ? { ...a, parado } : a)) }]);
    j.ver('M1');
    return j.nos['lado-missao'].textContent;
  };
  assert.match(com(true), /Orquestradorparado/);
  assert.match(com(), /Orquestradortrabalhando/);
});

/** Os <details> desenhados, na ordem, pela chave do resumo (data-k). */
function dobras(n: No): [string, No][] {
  const [resumo] = n.filhos;
  const eu: [string, No][] = n.open !== undefined && resumo instanceof No ? [[resumo.attrs['data-k'], n]] : [];
  return [...eu, ...n.filhos.flatMap(f => (f instanceof No ? dobras(f) : []))];
}
const clicar = (j: ReturnType<typeof janela>, chave: string) =>
  (dobras(j.nos['lado-missao']).find(([k]) => k === chave)![1].filhos[0] as No).onclick!();
const abertas = (j: ReturnType<typeof janela>) =>
  Object.fromEntries(dobras(j.nos['lado-missao']).map(([k, d]) => [k, d.open]));

const frente = (n: number, estado: FrenteTela['estado'], extra: Partial<FrenteTela> = {}): FrenteTela => ({
  codigo: `F${n}`,
  nome: `Assunto ${n}`,
  parada: estado === 'adiado',
  estado,
  etapas: [{ codigo: `F${n}.1`, nome: `Passo ${n}`, situacao: 'a fazer', agente: null }],
  ...extra,
});

test('painel Missão: as frentes em grupos por estado, na ordem, com a conta e o que falta do dono', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  const travada = { codigo: 'F4.1', nome: 'Passo 4', situacao: 'travou' as const, agente: null };
  j.estado([
    missao('M1', {
      frentes: [
        frente(1, 'concluído'),
        frente(2, 'adiado', { espera: 'comprar o domínio' }),
        frente(3, 'pensado', { etapas: [] }),
        frente(4, 'andamento', { etapas: [travada] }),
        frente(5, 'esperando você', { espera: 'testar a tela' }),
        frente(6, 'andamento'),
      ],
    }),
  ]);
  j.ver('M1');
  const texto = j.nos['lado-missao'].textContent;
  // sem Decidido: grupo vazio não aparece; a que travou vem antes no grupo dela
  assert.match(
    texto,
    /Esperando você1F5 Assunto 5Falta: testar a tela0\/1.*Andamento2F4 Assunto 4tem etapa que travou0\/1.*F6 Assunto 6.*Pensado1F3 Assunto 3Adiado1F2 Assunto 2Falta: comprar o domínio0\/1.*Concluído1F1 Assunto 1/,
  );
  assert.doesNotMatch(texto, /Decidido|parada|concluída/);
  assert.deepEqual(abertas(j), {
    'g esperando você': true,
    F5: false,
    'g andamento': true,
    F4: false,
    F6: false,
    'g pensado': false, // sem etapa não há o que abrir
    'g adiado': false,
    F2: false,
    'g concluído': false,
    F1: false,
  });
});

test('painel Missão: o que foi aberto ou fechado volta depois de recarregar', () => {
  const frentes = [frente(1, 'andamento'), frente(2, 'adiado')];
  const a = pronta({ abrir_missao_em: 'conversa' });
  a.estado([missao('M1', { frentes })]);
  a.ver('M1');
  for (const chave of ['g andamento', 'g adiado', 'F2']) clicar(a, chave);
  sessao = deposito(); // fechou o app
  const b = pronta({ abrir_missao_em: 'conversa' });
  b.estado([missao('M1', { frentes })]);
  b.ver('M1');
  assert.deepEqual(abertas(b), { 'g andamento': false, F1: false, 'g adiado': true, F2: true });
});

test('painel Missão: frente sem estado (servidor antigo) fica como era', () => {
  const j = pronta({ abrir_missao_em: 'conversa' });
  j.estado([missao('M1', { frentes: [frente(1, undefined)] })]);
  j.ver('M1');
  assert.match(j.nos['lado-missao'].textContent, /FrentesF1 Assunto 10\/1a fazer: Passo 1/);
  assert.deepEqual(dobras(j.nos['lado-missao']), []);
});

test('"Arquivos" do menu: dos terminais, leva à conversa na aba deles, com o teclado lá; de novo, fica nela', () => {
  const j = pronta({});
  assert.equal(j.vista(), 'terminais');
  for (let vez = 0; vez < 2; vez++) {
    foco = undefined;
    j.lado.verArquivos();
    assert.deepEqual([j.nos.conversa.hidden, j.nos['lado-arquivos'].hidden], [false, false]);
    assert.equal((foco as unknown as { textContent: string }).textContent, 'Arquivos');
  }
});

test('"Informações" do menu: a conversa na aba Missão, com o teclado no bloco delas; sem janela, e a conta acompanha', () => {
  const j = pronta({});
  j.estado([missao('M1')]);
  j.ver('M1');
  foco = undefined;
  j.lado.verMissao();
  assert.equal(j.vista(), 'conversa missao');
  const no = foco as unknown as { textContent: string };
  assert.ok((foco as unknown as { classes: Set<string> }).classes.has('lado-informacoes'));
  assert.match(no.textContent, /^InformaçõesCódigoM1SituaçãoabertaAgentes abertos2Ajudantes/);
  j.estado([missao('M1', { aberta: false })]); // mudou no meio: o bloco diz o de agora
  j.ver('M1');
  assert.match(j.nos['lado-missao'].textContent, /Situaçãofechada/);
});
