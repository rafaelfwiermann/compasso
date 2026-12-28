// A lista da caixinha do que não abriu: juntar, atualizar, sumir, o andamento da partida e os textos. Sem relógio de
// verdade. Roda com: npm test
import { test, TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { join } from 'node:path';
import type { EstadoTela, FalhasTela } from '../comum/ipc';
import { FaltaPrograma } from '../main/claude';
import {
  Falha,
  Falhas,
  motivoDaRecusa,
  motivoDoErro,
  motivoForaDoAr,
  nomeDaSessao,
  saiuNaHora,
  semSegredo,
  SERVIDOR,
} from '../main/falhas';
import { ErroHttp } from '../main/pedido';
import { Tela } from '../main/recarga';
import { carregar } from './carregar';
import { documento, focar } from './dom-falso';

function montar(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let tela: FalhasTela = { itens: [], andamento: null };
  let mandadas = 0;
  const f = new Falhas(x => ((tela = x), mandadas++));
  const falha = (chave: string, extra: Partial<Falha> = {}): Falha => ({
    chave,
    nome: chave,
    motivo: 'm',
    detalhe: '',
    ...extra,
  });
  return {
    f,
    falha,
    itens: () => tela.itens.map(i => `${i.chave} ${i.motivo} ${i.vez}${i.tentando ? ' tentando' : ''}`),
    andamento: () => tela.andamento && `${tela.andamento.feitos + 1} de ${tela.andamento.total} ${tela.andamento.nome}`,
    mandadas: () => mandadas,
  };
}

test('a mesma coisa atualiza o item, no lugar dele; outra entra depois; resolver e fechar tiram', t => {
  const { f, falha, itens, mandadas } = montar(t);
  f.registrar(falha('a'));
  f.registrar(falha('b'));
  f.registrar(falha('a', { motivo: 'outro' }));
  assert.deepEqual(itens(), ['a outro 2', 'b m 1']);
  f.resolver('a');
  f.fechar('b');
  assert.deepEqual(itens(), []);
  const antes = mandadas();
  f.resolver('a'); // repetido: a tela nem fica sabendo
  assert.equal(mandadas(), antes);
  f.registrar(falha('b')); // fechado pelo dono, e falhou de novo
  assert.deepEqual(itens(), ['b m 1']);
});

test('o servidor, que o app tenta sozinho em volta: não repete o anúncio, e fechado só volta depois de resolver', async t => {
  const { f, falha, itens } = montar(t);
  let vezes = 0;
  const cair = () => f.registrar(falha(SERVIDOR, { repete: true, tentar: async () => void vezes++ }));
  cair();
  cair();
  assert.deepEqual(itens(), ['servidor m 1']);
  await f.tentar(SERVIDOR); // agora foi o dono: se falhar, ele precisa saber
  cair();
  assert.deepEqual([itens(), vezes], [['servidor m 2'], 1]);
  f.fechar(SERVIDOR);
  cair();
  assert.deepEqual(itens(), []);
  f.resolver(SERVIDOR);
  cair();
  assert.deepEqual(itens(), ['servidor m 1']);
});

test('dois cliques, uma tentativa; sem resposta o botão volta; tentar que dá erro vira falha nova', async t => {
  const { f, falha, itens } = montar(t);
  let vezes = 0;
  f.registrar(falha('a', { tentar: async () => void vezes++ }));
  void f.tentar('a');
  void f.tentar('a');
  await f.tentar('não existe');
  assert.deepEqual([vezes, itens(), f.tentando('a')], [1, ['a m 1 tentando'], true]);
  t.mock.timers.tick(74999);
  assert.equal(f.tentando('a'), true);
  t.mock.timers.tick(1);
  assert.deepEqual(itens(), ['a m 1']);

  f.registrar(falha('a', { tentar: () => Promise.reject(new Error('caiu')) }));
  await f.tentar('a');
  assert.deepEqual(itens(), ['a m 3']);
  t.mock.timers.tick(75000); // o prazo da tentativa que acabou não mexe mais
  assert.deepEqual(itens(), ['a m 3']);
});

test('andamento da partida: conta quem chega no meio, acaba bem ou mal, e fora dela não aparece', t => {
  const { f, andamento } = montar(t);
  f.passo('x', 'x');
  assert.equal(andamento(), null);
  f.comecar([
    ['s', 'servidor'],
    ['o', 'orquestrador'],
  ]);
  assert.equal(andamento(), '1 de 2 servidor');
  f.acabou('s');
  assert.equal(andamento(), '2 de 2 orquestrador');
  f.passo('a', 'A1');
  f.passo('a', 'A1');
  f.acabou('o');
  f.acabou('o');
  assert.equal(andamento(), '3 de 3 A1');
  f.acabou('a');
  assert.equal(andamento(), null);
});

test('a recarga da tela repõe a lista, depois do estado', () => {
  const mandadas: unknown[][] = [];
  const tela = new Tela(
    (canal, ...a) => void mandadas.push([canal, ...a]),
    async () => {},
  );
  tela.enviar('estado', { projeto: 'p', caminho: 'c', missoes: [] });
  tela.enviar('falhas', { itens: [], andamento: null });
  mandadas.length = 0;
  tela.prender();
  tela.repor();
  assert.deepEqual(
    mandadas.map(m => m[0]),
    ['estado', 'falhas'],
  );
});

test('saiu na hora: com erro até 15 s; sem erro, só antes de dar tempo de digitar "exit"', () => {
  assert.deepEqual(
    [
      [14999, 1],
      [15000, 1],
      [2999, 0],
      [3000, 0],
    ].map(([ms, codigo]) => saiuNaHora(ms, codigo)),
    [true, false, true, false],
  );
});

test('motivos: programa que falta, variável errada, pasta apagada, erro do Windows', () => {
  const de = (e: Error, pasta = os.tmpdir()) => motivoDoErro(e, pasta).motivo;
  assert.match(de(new FaltaPrograma('Codex', 'x')), /^Não achei o Codex neste computador\. Instale/);
  assert.match(de(new FaltaPrograma('Claude Code', 'x', 'COMPASSO_APP_CLAUDE')), /variável COMPASSO_APP_CLAUDE/);
  assert.match(de(new Error('error code: 267'), join(os.tmpdir(), 'não existe 171')), /pasta do projeto não existe/);
  assert.match(de(new Error('error code: 5')), /Windows não abriu/);
  const porta =
    'A porta 7000, que o compasso usa, está ocupada por outro programa: node.exe (PID 12). Feche esse programa';
  assert.match(motivoForaDoAr(new Error(porta)).motivo, /ocupada por outro programa: node\.exe\. Feche/);
  assert.match(motivoForaDoAr(new Error('não respondeu em 5 s')).motivo, /^Fora do ar\. .*Tente de novo\.$/);
});

test('recusa do servidor: só a conversa perdida muda o botão, e cada papel tem a sua saída', () => {
  const de = (e: Error, orquestrador = true) => {
    const { acao, recado } = motivoDaRecusa(e, orquestrador);
    return `${acao}${recado ? ' recado' : ''}`;
  };
  // os textos do nucleo (sessao.go, delegar.go, orquestrador.go)
  const perdida = 'a conversa do O1 não existe mais: não achei x; para começar outra com o mesmo O1, abra com -do-zero';
  assert.equal(de(new ErroHttp(409, perdida)), 'do-zero');
  const deOutra =
    'a conversa do O1 não existe mais na conta dele: a última que há nasceu noutra conta, e não continua nesta; para começar ' +
    'outra com o mesmo O1, abra com -do-zero';
  const semContas =
    'As contas desta missão não se leem, ou não são as do O1 (C:\\x\\contas.json). Nada abre até o dono...';
  for (const [recusa, motivo] of [
    [deOutra, /^A conversa anterior é de outra conta, e não continua nesta\. Começar do zero/],
    [semContas, /^Não consegui ler em que conta .* Começar do zero/],
  ] as const) {
    assert.equal(de(new ErroHttp(409, recusa)), 'do-zero');
    assert.match(motivoDaRecusa(new ErroHttp(409, recusa), true).motivo, motivo);
  }
  assert.equal(
    motivoDaRecusa(new ErroHttp(409, 'a M1 já tem O1 vivo'), true).motivo,
    'O servidor recusou: a M1 já tem O1 vivo.',
  );
  assert.equal(de(new ErroHttp(409, 'a conversa do A3 não existe mais: não achei x'), false), 'orquestrador');
  assert.equal(de(new ErroHttp(409, 'A3 não tem conversa gravada para continuar'), false), 'orquestrador');
  assert.equal(de(new ErroHttp(409, 'a M1 já tem O1 vivo')), 'tentar recado');
  assert.equal(de(new ErroHttp(400, 'disco cheio')), 'tentar');
  assert.match(
    motivoDaRecusa(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }), true).motivo,
    /não respondeu/,
  );
  assert.match(motivoDaRecusa(new ErroHttp(503, 'servidor saindo'), true).motivo, /não respondeu/);
});

test('o nome da sessão não vai à tela: só o código', () => {
  assert.deepEqual(['aj-projeto-acao-dev-M1-A12', 'O2', 'aj'].map(nomeDaSessao), ['A12', 'O2', 'Agente']);
});

test('o detalhe sai sem chave nem senha', () => {
  const s = semSegredo(
    'exe sk-ant-api03-abcdefgh ANTHROPIC_API_KEY=segredo1 Bearer segredo2 "senha": segredo3 C:\\pasta',
  );
  assert.doesNotMatch(s, /abcdefgh|segredo/);
  assert.match(s, /^exe .*C:\\pasta$/);
});

test('o nome do item é o da lateral; com mais de uma missão, diz de qual é o orquestrador', () => {
  const SCRIPTS = ['agentes', 'falhas'];
  const nome = carregar(SCRIPTS, 'nomeFalha')() as typeof nomeFalha;
  const agente = (id: string, codigo: string, papel: string, task: string | null, anterior = false) =>
    ({ id, codigo, papel, task, anterior }) as AgenteTela;
  const missao = (codigo: string, n: string, ...agentes: AgenteTela[]) => ({ codigo, nome: n, agentes }) as MissaoTela;
  const m1 = missao(
    'M1',
    'Tela',
    agente('ab-0', 'O1', 'orquestrador', null, true),
    agente('ab-1', 'O2', 'orquestrador', null),
    agente('ab-2', 'A1', 'ajudante', '001-ajustar-tela'),
  );
  const uma = { missoes: [m1] } as EstadoTela;
  const duas = { missoes: [m1, missao('M2', 'Banco')] } as EstadoTela;
  const de = (chave: string, e: EstadoTela, m = '') => nome({ chave, nome: 'reserva', missao: m }, e);
  assert.deepEqual(
    [de('ab-2', uma), de('ab-1', uma), de('missao:M1', uma, 'M1'), de('ab-1', duas), de('missao:M2', duas, 'M2')],
    ['A1, ajustar tela', 'O2, orquestrador', 'O2, orquestrador', 'O2, orquestrador de Tela', 'reserva'],
  );
});

test('o "Copiar" dos detalhes não diz "copiado" quando o Windows recusa calado', async () => {
  const SCRIPTS = ['agentes', 'copiar', 'falhas'];
  let fica = '';
  let recusa = false;
  const area = { writeText: async (t: string) => void (fica = recusa ? '' : t), readText: async () => fica };
  // só o que a caixinha usa da página: cada botão feito fica guardado pelo nome, para o teste clicar
  const botoes = new Map<string, () => unknown>();
  const no = (): object => ({
    append: () => {},
    addEventListener: () => {},
    setAttribute: () => {},
    hasAttribute: () => false,
    toggleAttribute: () => {},
    replaceChildren: () => {},
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  const Pecas = {
    h: no,
    icone: no,
    botao: (nome: string, fazer: () => unknown) => (botoes.set(nome, fazer), no()),
  };
  const F = carregar(SCRIPTS, 'Falhas', ['window', 'document', 'navigator', 'Pecas'])(
    { innerHeight: 900, addEventListener: () => {} },
    { activeElement: null, body: null },
    { clipboard: area },
    Pecas,
  ) as { criar(a: HTMLElement, t: TelaFalhas): { mostrar(f: FalhasTela): boolean } };
  const recados: unknown[][] = [];
  const tela = { estado: () => undefined, coberta: () => false, avisar: (...a: unknown[]) => void recados.push(a) };
  F.criar(no() as HTMLElement, tela as unknown as TelaFalhas).mostrar({
    itens: [{ chave: 'ab-1', nome: 'A1', motivo: 'não abriu', detalhe: 'exe', acao: 'tentar', missao: '', vez: 1 }],
    andamento: null,
  } as unknown as FalhasTela);
  botoes.get('Detalhes')!();
  const copiar = async () => {
    botoes.get('Copiar')!();
    await new Promise(setImmediate);
    return recados.at(-1);
  };
  assert.deepEqual(await copiar(), ['copiado', 1500]);
  recusa = true;
  assert.deepEqual(await copiar(), ['Não consegui copiar. Selecione o texto e use Ctrl+C.', 8000, 'erro']);
});

test('"Detalhes" abre na própria caixa, sem janela: Esc fecha, o teclado fica no botão, e o que se resolve leva o detalhe', () => {
  focar(null);
  documento.body.replaceChildren();
  const F = carregar(
    ['agentes', 'marcas', 'pecas-menu', 'pecas', 'copiar', 'falhas'],
    'Falhas',
    ['window', 'document'],
    { campos: true },
  )({ innerHeight: 900, addEventListener() {} }, documento) as {
    criar(a: HTMLElement, t: TelaFalhas): { mostrar(f: FalhasTela): boolean };
  };
  const lateral = documento.createElement('nav');
  documento.body.append(lateral);
  const tela = { estado: () => undefined, coberta: () => false, avisar() {}, largarFoco() {} };
  const falhas = F.criar(lateral as unknown as HTMLElement, tela as unknown as TelaFalhas);
  const item = { chave: 'ab-1', nome: 'A1', motivo: 'não abriu', detalhe: 'saiu com 1', acao: 'tentar', missao: '' };
  falhas.mostrar({ itens: [{ ...item, vez: 1 }], andamento: null } as unknown as FalhasTela);

  const botao = () => documento.querySelectorAll('button').find(b => b.textContent === 'Detalhes')!;
  const aberto = () => documento.querySelectorAll('.falhas-detalhe').map(p => p.textContent);
  const clicar = () => (botao().onclick as () => void)();
  assert.deepEqual([aberto(), botao().getAttribute('aria-expanded')], [[], 'false']);
  clicar();
  assert.deepEqual([aberto(), botao().getAttribute('aria-expanded')], [['saiu com 1'], 'true']);
  assert.equal(documento.activeElement, botao());
  assert.deepEqual(documento.querySelectorAll('dialog'), []);

  const raiz = lateral.querySelector('.falhas')!;
  const texto = documento.querySelector('.falhas-detalhe')!;
  (raiz.onkeydown as (e: object) => void)({ key: 'Escape', target: texto, stopPropagation() {} });
  assert.deepEqual([aberto(), documento.activeElement], [[], botao()]);
  clicar();
  falhas.mostrar({ itens: [], andamento: null });
  falhas.mostrar({ itens: [{ ...item, vez: 2 }], andamento: null } as unknown as FalhasTela);
  assert.deepEqual(aberto(), [], 'a falha nova começa fechada');
});
