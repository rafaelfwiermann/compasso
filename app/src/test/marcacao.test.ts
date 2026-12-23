import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// marcacao.js é script comum. Um Pecas.h de mentira escreve o que seria criado: [tag, ...filhos].
type No = string | [string, ...No[]];
const criados = new Set<string>();
const h = (tag: string, props: Record<string, unknown> | null, ...filhos: unknown[]) => {
  criados.add(tag);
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
  for (const p of ['*a ', '**a ', '_a ', '`', '`a ``b ', '[a](', '***a *b ']) {
    const [um, dois] = [custo(p.repeat(2000)), custo(p.repeat(4000))];
    assert.ok(dois <= um * 2.5 + 100, `${p}: ${um} e ${dois}`);
  }
});
