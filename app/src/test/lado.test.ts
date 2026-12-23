// A vista da missão (conversa ou terminais) e o painel ao lado, com um DOM de mentira que tem só o que lado.ts usa.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { Config, EstadoTela, MissaoTela } from '../comum/ipc';

class No {
  attrs: Record<string, string> = {};
  filhos: (No | string)[] = [];
  classes = new Set<string>();
  dataset: Record<string, string> = {};
  hidden = false;
  inert = false;
  title = '';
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

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas', 'lateral', 'abrir', 'lado'].map(ler).join('\n');
const carregar = runInThisContext(
  `(function (window, document, sessionStorage, localStorage) {${fonte}\nreturn { Lado, porTempo }; })`,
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
function janela({ largura = 1280, renomear = true } = {}) {
  const nos: Record<string, No> = {};
  const documento = {
    createElement: () => new No(),
    getElementById: (id: string) => (nos[id] ??= new No()),
    get activeElement() {
      return foco;
    },
    querySelectorAll: () => [],
    querySelector: () => (janelaAberta ? new No() : null), // o único que o lado.js procura é a janela aberta
  };
  let janelaAberta = false;
  let f5: (() => void) | undefined;
  const { Lado: L } = carregar({ innerWidth: largura, sessionStorage: sessao, localStorage: guardado }, documento);
  const passos: string[] = [];
  let ampliados: string[] = [];
  let aoConfig: (c: Config | null) => void = () => {};
  const lado = L.criar(
    {
      lerConfig: () => passos.push('lerConfig'),
      aoConfig: f => (aoConfig = f),
      aoErro: () => {},
      ...(renomear && { renomearMissao: () => {} }),
      reorganizarTela: () => void passos.push('reorganizar'),
      aoF5: f => (f5 = f),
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
      mapa: () => {},
      abrirTerminal: () => {},
      avisar: (_m, _ms, tom) => void (tom === 'erro' && passos.push('avisou')),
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
    f5: (comJanela = false) => {
      janelaAberta = comJanela;
      f5!();
    },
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

test('guardado estragado, ou de uma versão com outra aba, não derruba a tela', () => {
  sessao.setItem('compasso.vistas', '{');
  guardado.setItem('compasso.vistas', JSON.stringify({ 'C:\\p|M1': { vista: 'conversa', aba: 'arquivos' } }));
  assert.equal(pronta({ abrir_missao_em: 'ultima' }).vista(), 'conversa missao');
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
      perguntas: [{ codigo: 'P1', texto: 'Qual banco?', vence: '', por: '' }],
    }),
  ]);
  j.ver('M1');
  const texto = j.nos['lado-missao'].textContent;
  assert.match(texto, /F1 Tela0\/1andando: BalõesA1F2 Contasconcluída1\/1/);
  assert.match(texto, /P1 Qual banco\?/);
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

test('F5 pede a recarga; com uma janela aberta avisa e não recarrega, para não perder o digitado', () => {
  const j = pronta();
  j.passos.length = 0;
  j.f5(true);
  j.f5();
  assert.deepEqual(j.passos, ['avisou', 'reorganizar']);
});
