import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// tema.js é script comum: avaliado dentro de uma função, com window e document de mentira.
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}`), 'utf8');
const html = { dataset: {} as Record<string, string> };
const guardado: Record<string, string> = { 'compasso.paleta': 'quente', 'compasso.letra': '15' };
const [lerGuardado, temas, inicial] = runInThisContext(
  `(function (window, document) {${ler('tema.js')}\nreturn [lerAparencia, TEMAS, aparencia]; })`,
)({ localStorage: { getItem: (k: string) => guardado[k] ?? null } }, { documentElement: html }) as [
  typeof lerAparencia,
  typeof TEMAS,
  Aparencia,
];

test('a paleta guardada vale já ao carregar o script', () => {
  assert.deepEqual(inicial, { paleta: 'quente', letra: 15 });
  assert.equal(html.dataset.cores, 'quente');
});

test('guardado vazio, estragado ou fora da faixa volta ao padrão', () => {
  const padrao = { paleta: 'preto', letra: 13 };
  for (const [p, l] of [
    [null, null],
    ['', ''],
    ['roxo', 'grande'],
    ['constructor', '11'],
    ['__proto__', '19'],
    ['Vivo', '13.5'],
    ['{}', '-14'],
  ])
    assert.deepEqual(lerGuardado(p, l), padrao, `${p} ${l}`);
  assert.deepEqual(lerGuardado('vivo', '12'), { paleta: 'vivo', letra: 12 });
  assert.deepEqual(lerGuardado('preto', '18'), { paleta: 'preto', letra: 18 });
});

test('as 3 paletas têm todas as variáveis e o mesmo fundo do terminal', () => {
  const css = ler('tema.css');
  const variaveis = (nome: string) => {
    const bloco = new RegExp(`\\[data-cores='${nome}'\\] \\{([^}]*)\\}`).exec(css)![1];
    return Object.fromEntries([...bloco.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]));
  };
  const usadas = ['tema', 'lateral', 'paineis', 'avisos', 'config'].flatMap(f => [
    ...ler(`${f}.css`).matchAll(/var\(--([a-z-]+)\)/g),
  ]);
  const fixas = ['fonte-mono', 'raio', 'lateral', 'cabeca', 'titulo', 'cor']; // não mudam com a paleta
  const preto = variaveis('preto');
  for (const [, nome] of usadas) if (!fixas.includes(nome)) assert.ok(preto[nome], `--${nome} sem valor`);
  assert.deepEqual(Object.keys(temas), ['preto', 'vivo', 'quente']);
  for (const [nome, tema] of Object.entries(temas)) {
    assert.deepEqual(Object.keys(variaveis(nome)), Object.keys(preto), nome);
    assert.deepEqual(Object.keys(tema), Object.keys(temas.preto), nome);
    assert.equal(tema.background, variaveis(nome).fundo, nome);
  }
});

// config.ts monta o menu a partir destas seções
test('cada categoria das Configurações tem nome, título e conteúdo', () => {
  const html = ler('index.html');
  const categorias = [...html.matchAll(/<section class="config-categoria"([^>]*)>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(
    categorias.map(c => /data-categoria="(\w+)"/.exec(c[1])![1]),
    ['aparencia', 'orquestrador'],
  );
  for (const [, , corpo] of categorias) assert.match(corpo, /<h1 id="[^"]+">[^<]+<\/h1>[\s\S]*<input /);
});
