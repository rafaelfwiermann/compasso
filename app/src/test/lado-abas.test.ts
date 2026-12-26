// As abas Arquivos e Código ao lado da conversa (lado-arquivos.ts, lado-codigo.ts), com o DOM de mentira.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { PedidoCodigo, RespostaCodigo } from '../comum/codigo';
import type { ItemConversa, MissaoTela } from '../comum/ipc';
import { documento, El, focar } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = [
  'agentes',
  'marcas',
  'pecas-menu',
  'pecas',
  'pedidos-numerados',
  'caminhos',
  'leitor',
  'lado-arquivos',
  'lado-codigo',
]
  .map(ler)
  .join('\n');
const { LadoArquivos: Arquivos, LadoCodigo: Codigo } = runInThisContext(
  `(function (window, document) {${fonte}\nreturn { LadoArquivos, LadoCodigo }; })`,
)({}, documento) as { LadoArquivos: typeof LadoArquivos; LadoCodigo: typeof LadoCodigo };

afterEach(() => mock.timers.reset());

const missao = (codigo = 'M1') => ({ codigo, agentes: [] }) as unknown as MissaoTela;
/** A caixa de uma aba: na tela, sem nada por cima. */
function caixa() {
  const el = new El('div');
  Object.assign(el, { addEventListener() {}, getClientRects: () => [1] });
  documento.body.replaceChildren(el);
  focar(null);
  return el;
}
const assentar = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const botao = (el: El, k: string) => el.todos().find(e => e.attrs['data-k'] === k)!;
const clicar = (el: El, k: string) => (botao(el, k).onclick as () => void)();

test('citados na conversa: do mais novo para o mais velho, sem repetir, com negrito, colado e uso de ferramenta', () => {
  const item = (tipo: ItemConversa['tipo'], extra: Partial<ItemConversa>) => ({ id: tipo, tipo, em: '', ...extra });
  const trechos = Arquivos.citadosNa([
    item('dono', { texto: 'docs/plano.md', colado: ['erro em src/colado.ts:7'] }),
    item('resposta', { texto: 'Mudei **src/a.ts:12** e\ndepois `src/b.ts`, veja https://exemplo.com/x.html' }),
    item('uso', { nome: 'Read', resumo: 'docs/plano.md' }),
  ]);
  assert.deepEqual(
    trechos.map(t => [t.candidatos.at(-1)!.texto, t.linha]),
    [
      ['docs/plano.md', undefined],
      ['src/b.ts', undefined],
      ['src/a.ts', 12],
      ['src/colado.ts', 7],
    ],
  );
  assert.equal(Arquivos.citadosNa([item('uso-fim', {})]).length, 0);
});

test('aba Arquivos: os abertos, depois os citados que existem, sem os já abertos, e a conta', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const el = caixa();
  let abertos = [{ caminho: 'C:\\p\\b.ts', sumiu: false }];
  const abriu: unknown[] = [];
  let contou = 0;
  const aba = Arquivos.criar(el as unknown as HTMLElement, {
    arquivos: {
      abertos: () => abertos,
      abrir: (...a) => void abriu.push(a),
      // do mais novo para o mais velho: c.ts não existe
      procurar: async (_id, grupos) =>
        grupos.map(g => (g.at(-1) === 'c.ts' ? null : { i: 0, caminho: `C:\\p\\${g.at(-1)}` })),
    },
    conversa: {
      lido: () => ({ id: 'a1', itens: [{ id: '1', tipo: 'resposta', em: '', texto: 'a.ts c.ts b.ts' }] }),
    },
    projeto: () => 'C:\\p',
    contar: () => contou++,
  });
  aba.ver(missao(), true, true);
  assert.match(el.textContent, /Procurando…/);
  assert.equal(aba.quantos(), undefined);
  mock.timers.tick(400);
  await assentar();
  assert.equal(el.textContent, 'Abertos no leitorb.tsna raiz do projetoCitados na conversaa.tsna raiz do projeto');
  assert.deepEqual([aba.quantos(), contou], [2, 1]);
  clicar(el, 'a C:\\p\\a.ts');
  assert.deepEqual(abriu, [['C:\\p\\a.ts', { linha: undefined }]]);
  abertos = [];
  aba.mudou();
  assert.match(el.textContent, /Nenhum\. Clique.*Citados na conversab\.ts.*a\.ts/);
});

/** A aba Código com um lado principal de mentira: os pedidos que chegaram, e a resposta a cada um. */
function codigo(responder: (p: PedidoCodigo) => RespostaCodigo | null) {
  const el = caixa();
  const pedidos: PedidoCodigo[] = [];
  const abriu: string[] = [];
  let ouvir: (n: number, r: RespostaCodigo) => void = () => {};
  const aba = Codigo.criar(el as unknown as HTMLElement, {
    ponte: {
      codigo: (n, p) => {
        pedidos.push(p);
        const r = responder(p);
        if (r) queueMicrotask(() => ouvir(n, r));
      },
      aoCodigo: f => void (ouvir = f),
    },
    abrir: c => abriu.push(c),
    contar: () => {},
  });
  return { aba, el, pedidos, abriu };
}
const pastas = [
  { id: 0, nome: 'Pasta do projeto', caminho: 'C:\\p' },
  { id: 3, nome: 'A2: copia', caminho: 'C:\\copia' },
];
const lista = (p: PedidoCodigo): RespostaCodigo => ({
  tipo: 'lista',
  pastas,
  pasta: p.pasta,
  raiz: 'C:\\p',
  arquivos: [
    { nome: 'src/a b.ts', tipo: 'mudado', entrou: 2, saiu: 1 },
    { nome: '.env', tipo: 'novo', fora: true, segredo: true },
  ],
});

test('aba Código: nada é pedido fora da vista; à vista, a lista, a conta, e de novo de tempos em tempos', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { aba, el, pedidos } = codigo(lista);
  aba.ver(missao(), false);
  mock.timers.tick(60000);
  assert.deepEqual([pedidos.length, aba.quantos()], [0, undefined]);
  aba.ver(missao(), true);
  aba.ver(missao(), true); // cada estado que chega chama de novo
  await assentar();
  assert.deepEqual([pedidos.length, aba.quantos()], [1, 2]);
  assert.match(el.textContent, /2 arquivos\+2−1.*a b\.ts\+2−1mudadosrc.*\.envnovona raiz · parece senha ou chave/);
  mock.timers.tick(5000);
  await assentar();
  assert.equal(pedidos.length, 2);
  // coberta pelo leitor ou pelas Configurações: não roda, e volta quando descobre
  el.setAttribute('inert', '');
  mock.timers.tick(30000);
  await assentar();
  assert.equal(pedidos.length, 2);
  el.removeAttribute('inert');
  mock.timers.tick(5000);
  await assentar();
  assert.equal(pedidos.length, 3);
  aba.ver(missao(), false);
  mock.timers.tick(60000);
  await assentar();
  assert.equal(pedidos.length, 3);
});

test('aba Código: abrir um arquivo pede as mudanças pelo nome; o segredo só com o clique; "Ver o arquivo"', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { aba, el, pedidos, abriu } = codigo(p =>
    p.arquivo === undefined
      ? lista(p)
      : p.arquivo === '.env' && !p.mostrar
        ? { tipo: 'mudancas', linhas: [], segredo: true }
        : { tipo: 'mudancas', linhas: ['@@ -1,2 +7,3 @@ f()', '-velha', '+nova'] },
  );
  aba.ver(missao(), true);
  await assentar();
  clicar(el, 'f src/a b.ts');
  await assentar();
  assert.equal(pedidos.at(-1)!.arquivo, 'src/a b.ts');
  assert.match(el.textContent, /Ver o arquivoLinha 7 · f\(\)-velha\+nova/);
  clicar(el, 'ver src/a b.ts');
  assert.deepEqual(abriu, ['C:\\p\\src\\a b.ts']);
  clicar(el, 'f .env');
  await assentar();
  assert.match(el.textContent, /parece guardar senha ou chave/);
  assert.equal(pedidos.at(-1)!.mostrar, undefined);
  clicar(el, 'mostrar .env');
  await assentar();
  assert.equal(pedidos.at(-1)!.mostrar, true);
  assert.doesNotMatch(el.textContent, /parece guardar/);
});

test('aba Código: trocar de pasta, a cópia que some, e o lado principal que não responde', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let dePe = true;
  const { aba, el, pedidos } = codigo(p =>
    p.pasta && !dePe ? { tipo: 'sem', pastas: [pastas[0]], pasta: p.pasta, motivo: 'saiu' } : lista(p),
  );
  aba.ver(missao(), true);
  await assentar();
  const escolha = botao(el, 'pasta');
  (escolha.onchange as (e: unknown) => void)({ target: { value: '3' } });
  await assentar();
  assert.equal(pedidos.at(-1)!.pasta, 3);
  dePe = false;
  mock.timers.tick(5000);
  await assentar();
  assert.equal(pedidos.at(-1)!.pasta, 0);
  assert.doesNotMatch(el.textContent, /saiu/);
  const mudo = codigo(() => null); // lado principal antigo
  mudo.aba.ver(missao(), true);
  mock.timers.tick(60000);
  await assentar();
  assert.match(mudo.el.textContent, /feche e abra o compasso/);
});

test('o cabeçalho de um trecho vira "Linha N"', () => {
  assert.equal(Codigo.onde('@@ -0,0 +1 @@'), 'Linha 1');
  assert.equal(Codigo.onde('@@@ -1 -1 +4 @@@ x'), 'Linha 4 · x');
});
