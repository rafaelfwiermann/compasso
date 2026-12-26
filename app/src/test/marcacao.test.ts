import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext, runInThisContext } from 'node:vm';

// marcacao.js é script comum. Um Pecas.h de mentira escreve o que seria criado: [tag, ...filhos].
type No = string | [string, ...No[]];
const criados = new Set<string>();
let celulas = 0;
const h = (tag: string, props: Record<string, unknown> | null, ...filhos: unknown[]) => {
  criados.add(tag);
  if (tag === 'td' || tag === 'th') celulas++;
  for (const p of Object.keys(props ?? {})) assert.ok(['class', 'start', 'scope'].includes(p), `atributo ${p}`);
  return [props?.start ? `${tag}@${String(props.start)}` : tag, ...filhos.flatMap(f => achatar(f))];
};
// lista de elementos se espalha; elemento (começa com o nome da tag) fica inteiro
const achatar = (f: unknown): unknown[] =>
  Array.isArray(f) ? (typeof f[0] === 'string' && criados.has(f[0].split('@')[0]) ? [f] : f.flatMap(achatar)) : [f];
const fonte = readFileSync(join(__dirname, '../renderer/marcacao.js'), 'utf8');
const { montar } = runInThisContext(`(function (Pecas) {${fonte}\nreturn Marcacao; })`)({ h }) as {
  montar(t: string): No[];
};
const ver = (texto: string) => montar(texto).slice(1);

test('código, negrito e itálico na linha', () => {
  assert.deepEqual(ver('a `x*y*` **b** *c* _d_ ***e***.'), [
    [
      'p',
      'a ',
      ['code', 'x*y*'],
      ' ',
      ['strong', 'b'],
      ' ',
      ['em', 'c'],
      ' ',
      ['em', 'd'],
      ' ',
      ['strong', ['em', 'e']],
      '.',
    ],
  ]);
  assert.deepEqual(ver('**rode `npm test` já**'), [['p', ['strong', 'rode ', ['code', 'npm test'], ' já']]]);
  assert.deepEqual(ver('``a ` b``'), [['p', ['code', 'a ` b']]]);
});

test('o que parece marca e não é fica como foi escrito', () => {
  for (const t of [
    'nome_de_arquivo_longo',
    '2 * 3 * 4 e 2*3*4',
    'aberto **sem fim',
    'crase ` solta',
    '****',
    String.raw`C:\Users\dono e \\servidor\pasta`,
    '#sem-espaco',
    '-sem espaço',
    '[sem endereço]',
    'a | b',
  ])
    assert.deepEqual(ver(t), [['p', t]], t);
});

test('link vira texto com o endereço; imagem, "1 imagem"', () => {
  assert.deepEqual(ver('veja [o guia](https://a.b/c) e ![foto](x.png)'), [
    ['p', 'veja o guia (https://a.b/c) e 1 imagem'],
  ]);
  assert.deepEqual(ver('[x](javascript:alert(1))'), [['p', '[x](javascript:alert(1))']]);
});

test('títulos, parágrafos e quebras de linha', () => {
  assert.deepEqual(ver('# Um\ntexto\nsegue\n\n### Três'), [
    ['h3', 'Um'],
    ['p', 'texto\nsegue'],
    ['h4', 'Três'],
  ]);
});

test('listas de dois níveis, com número e com código dentro', () => {
  assert.deepEqual(ver('- a\n  - b\n    - c\n- d\n  segue'), [
    ['ul', ['li', 'a', ['ul', ['li', 'b'], ['li', 'c']]], ['li', 'd\nsegue']],
  ]);
  assert.deepEqual(ver('3. x\n   ```sh\n   ls\n   ```\n\n4. y\n\nfim'), [
    ['ol@3', ['li', 'x', ['pre', ['code', 'ls']]], ['li', 'y']],
    ['p', 'fim'],
  ]);
  assert.deepEqual(ver('- a\n1. b'), [
    ['ul', ['li', 'a']],
    ['ol@1', ['li', 'b']],
  ]);
});

test('o que vem depois de um bloco num item sai depois dele', () => {
  const codigo = ['pre', ['code', 'npm test']];
  assert.deepEqual(ver('1. Rode:\n   ```\n   npm test\n   ```\n   Depois, confira\n\n   a tela.\n2. Fim'), [
    ['ol@1', ['li', 'Rode:', codigo, ['p', 'Depois, confira\na tela.']], ['li', 'Fim']],
  ]);
  // citação e tabela ficam como texto dentro do item, e também não podem passar à frente
  assert.deepEqual(ver('- a\n  ```\n  npm test\n  ```\n  > citado\n  | x | y |'), [
    ['ul', ['li', 'a', codigo, ['p', '> citado\n| x | y |']]],
  ]);
  // lista de dentro: com linha em branco e sem o recuo dela, o texto é do item de cima
  assert.deepEqual(ver('- a\n  - b\n\n  volta ao a\n  - c'), [
    ['ul', ['li', 'a', ['ul', ['li', 'b']], ['p', 'volta ao a'], ['ul', ['li', 'c']]]],
  ]);
  // sem linha em branco, ou com o recuo, continua no item de dentro
  assert.deepEqual(ver('- a\n  - b\n  segue\n\n    ainda b'), [
    ['ul', ['li', 'a', ['ul', ['li', 'b\nsegue\nainda b']]]],
  ]);
  // código depois do item de dentro: o texto seguinte não volta para antes dele
  assert.deepEqual(ver('- a\n  - b\n    ```\n    npm test\n    ```\n    segue'), [
    ['ul', ['li', 'a', ['ul', ['li', 'b']], codigo, ['p', 'segue']]],
  ]);
});

test('tabela grande continua tabela; a que passa do teto aparece como foi escrita', () => {
  const tabela = (colunas: number, linhas: number) =>
    [`${'a|'.repeat(colunas)}`, '-|'.repeat(colunas), ...Array<string>(linhas).fill('|')].join('\n');
  const contar = (t: string) => {
    celulas = 0;
    const saida = ver(t);
    return [celulas, saida] as const;
  };
  assert.equal(contar(tabela(10, 200))[0], 2010);
  // poucos KB que viravam mais de um milhão de células
  const larga = tabela(750, 1500);
  const [criadas, saida] = contar(`${larga}\n\n**fim**`);
  assert.equal(criadas, 0);
  assert.deepEqual(saida, [
    ['p', larga],
    ['p', ['strong', 'fim']],
  ]);
  // o teto vale para a soma: muitas tabelas que cabem, juntas, também param
  assert.ok(contar(`${tabela(100, 99)}\n\n`.repeat(40))[0] <= 50_000);
});

test('tabela: célula que falta fica vazia e a que sobra não some', () => {
  assert.deepEqual(ver('| a | b |\n|---|:-:|\n| 1 |\n| 2 | **3** | 4 |\n| x \\| y | z |'), [
    [
      'div',
      [
        'table',
        ['thead', ['tr', ['th', 'a'], ['th', 'b']]],
        [
          'tbody',
          ['tr', ['td', '1'], ['td']],
          ['tr', ['td', '2'], ['td', ['strong', '3'], ' | 4']],
          ['tr', ['td', 'x | y'], ['td', 'z']],
        ],
      ],
    ],
  ]);
  assert.deepEqual(ver('a | b\n--- | --- | ---'), [['p', 'a | b\n--- | --- | ---']]);
});

test('bloco de código não é formatado; sem fechar, o resto aparece cru', () => {
  assert.deepEqual(ver('```js\n# a **b**\n\n- c\n```\nfim'), [
    ['pre', ['code', '# a **b**\n\n- c']],
    ['p', 'fim'],
  ]);
  assert.deepEqual(ver('antes\n```js\n# a **b**\n- c'), [
    ['p', 'antes'],
    ['p', '```js\n# a **b**\n- c'],
  ]);
  assert.deepEqual(ver('- a\n  ```\n  b'), [['ul', ['li', 'a\n```\nb']]]);
});

test('texto hostil só cria elemento da lista, e o HTML dele aparece como texto', () => {
  const ruim = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  assert.deepEqual(ver(ruim), [['p', ruim]]);
  criados.clear();
  for (const t of [
    `# ${ruim}`,
    `- ${ruim}`,
    `|${ruim}|b|\n|-|-|\n|${ruim}|c|`,
    `\`${ruim}\``,
    `**${ruim}**`,
    `[${ruim}](a)`,
  ])
    assert.ok(JSON.stringify(ver(t)).includes('<script>'), t);
  const podem = 'p h3 h4 pre code strong em ul ol li div table thead tbody tr th td'.split(' ');
  for (const tag of criados) assert.ok(podem.includes(tag), tag);
});

test('cerca que não fecha, em lista, não lê o resto do texto a cada vez', () => {
  // o custo é em linhas lidas: cada uma passa por trim
  const original = String.prototype.trim;
  const custo = (n: number) => {
    let lidas = 0;
    String.prototype.trim = function (this: string) {
      lidas++;
      return original.call(this);
    };
    try {
      montar(`- a\n${'  ```x\n'.repeat(n)}`);
      montar(`- a\n${'  ~~~~\n  x\n  `````x\n'.repeat(n)}`);
    } finally {
      String.prototype.trim = original;
    }
    return lidas;
  };
  const [um, dois] = [custo(500), custo(1000)];
  assert.ok(dois <= um * 2.5, `${um} e ${dois}`);
});

test('expressões que voltavam atrás acabam num texto grande', () => {
  // o vai e volta é por dentro da expressão, sem passo que se conte: o corte é folgado dos dois lados
  // (em linha reta são milissegundos; voltando atrás, dezenas de segundos)
  for (const t of [`${'~'.repeat(400_000)}\``, `\` ${'a'.repeat(400_000)}\``])
    assert.doesNotThrow(() => runInNewContext('montar(t)', { montar, t }, { timeout: 5000 }), t.slice(0, 3));
});

test('texto montado para travar a leitura cresce em linha reta', () => {
  // o custo é medido em leituras de texto, não em tempo: não depende da máquina
  const original = String.prototype.indexOf;
  const custo = (t: string) => {
    let n = 0;
    String.prototype.indexOf = function (this: string, m: string, de = 0) {
      const r = original.call(this, m, de);
      n += (r < 0 ? this.length : r) - de + 1;
      return r;
    };
    try {
      montar(t);
    } finally {
      String.prototype.indexOf = original;
    }
    return n;
  };
  // crases cada vez mais compridas: cada tamanho novo procurava o fecho até o fim
  const crescentes = (n: number) => {
    let t = '';
    for (let i = 1; t.length < n; i++) t += `${'`'.repeat(i)}a`;
    return t;
  };
  const repetidos = ['*a ', '**a ', '_a ', '`', '`a ``b ', '[a](', '***a *b '].map(p => (n: number) => p.repeat(n / 4));
  for (const texto of [...repetidos, crescentes]) {
    const [um, dois] = [custo(texto(8000)), custo(texto(16000))];
    assert.ok(dois <= um * 2.5 + 100, `${texto(20)}: ${um} e ${dois}`);
  }
});

test('num arquivo: link, imagem, caixa de marcar, citação e divisa saem de quem chama; nada vira HTML', () => {
  const pedidos: unknown[][] = [];
  const extras = {
    link: (...a: unknown[]) => (pedidos.push(a), 'LINK'),
    titulo: (nivel: number, nos: unknown[]) => h('titulo' + nivel, null, ...nos),
    tarefa: (feita: boolean) => (feita ? 'SIM' : 'NAO'),
  };
  const deArquivo = montar as unknown as (t: string, x: typeof extras) => No[];
  const texto = '# T\n[a](b.md) ![c](d.png)\n\n- [x] um\n- [ ] dois\n\n> cita **x**\n> > mais\n\n---\n<script>';
  assert.deepEqual(deArquivo(texto, extras).slice(1), [
    ['titulo1', 'T'],
    ['p', 'LINK', ' ', 'LINK'],
    ['ul', ['li', 'SIM', 'um'], ['li', 'NAO', 'dois']],
    ['blockquote', ['p', 'cita ', ['strong', 'x']], ['blockquote', ['p', 'mais']]],
    ['hr'],
    ['p', '<script>'],
  ]);
  assert.deepEqual(pedidos, [
    [false, 'a', 'b.md'],
    [true, 'c', 'd.png'],
  ]);
  // e a conversa continua como era
  assert.deepEqual(ver('> x\n\n---\n\n- [x] um'), [
    ['p', '> x'],
    ['p', '---'],
    ['ul', ['li', '[x] um']],
  ]);
});
