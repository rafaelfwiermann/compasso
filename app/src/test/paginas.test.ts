// Confere cada página da tela contra o que ela carrega. Os arquivos de src\renderer são scripts comuns, sem import: o
// TypeScript os enxerga todos juntos, e só as listas de <script> dizem o que existe em cada página, e em que ordem.
// "Ao carregar" segue as funções chamadas direto e os callbacks de lista (map, forEach...); um callback que a própria
// função do projeto chama na hora não é seguido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import ts from 'typescript';

const pasta = join(__dirname, '../../src/renderer');
const arquivos = readdirSync(pasta);

/** O que os arquivos só declaram (`declare const`) e o script que entrega; null = vem do preload. */
const DE_FORA: Record<string, string | null> = {
  ponte: null,
  Terminal: 'xterm.js',
  FitAddon: 'addon-fit.js',
  Unicode11Addon: 'addon-unicode11.js',
  SearchAddon: 'addon-search.js',
};

/** "página script nome": motivo. Só entra o que não roda naquela página; exceção que sobrar é acusada. */
const EXCECOES: Record<string, string> = {
  'janela-terminal.html abrir.js usoNoMenu':
    'é do menu de abrir terminal, que a janela não tem; dali ela só usa o nome de cada esforço',
  'janela-terminal.html config-audio.js LinhaChave':
    'só a página das Configurações o usa; o ditado da janela usa dali o microfone, o medidor e o alto-falante',
  'primeira.html agentes.js Abrir':
    'só modeloEsforco usa (e apoioAvulso e apoioAgente, que o chamam); a primeira tela não chama nenhuma das três',
};

const CALLBACK_NA_HORA = /^(map|forEach|filter|find|findIndex|some|every|reduce|flatMap|sort|from|replace)$/;

const programa = ts.createProgram(
  arquivos.filter(f => f.endsWith('.ts')).map(f => join(pasta, f)),
  // types vazio: nome que só o Node tem não passa por nome do navegador
  {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
    noResolve: true,
  },
);
const checador = programa.getTypeChecker();
const fontes = new Map(
  programa
    .getSourceFiles()
    .filter(f => !f.isDeclarationFile && basename(join(f.fileName, '..')) === 'renderer')
    .map(f => [basename(f.fileName).replace(/\.ts$/, '.js'), f]),
);
const scriptDe = new Map([...fontes].map(([nome, f]) => [f, nome]));

/** Nome de propriedade, rótulo etc.: identificador que não procura nada no escopo. */
function soNome(id: ts.Identifier): boolean {
  const pai = id.parent;
  if (ts.isShorthandPropertyAssignment(pai)) return false;
  if (ts.isBindingElement(pai) && pai.propertyName === id) return true;
  if (ts.isBreakStatement(pai) || ts.isContinueStatement(pai) || ts.isLabeledStatement(pai)) return true;
  return (pai as { name?: ts.Node }).name === id;
}

const simboloDe = (id: ts.Identifier) =>
  ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
    ? checador.getShorthandAssignmentValueSymbol(id.parent)
    : checador.getSymbolAtLocation(id);

/** O script que declara o nome no topo, se ele é um global da tela. */
function dono(s: ts.Symbol): string | undefined {
  for (const declaracao of s.declarations ?? []) {
    let d: ts.Node = declaracao;
    while (ts.isBindingElement(d) || ts.isObjectBindingPattern(d) || ts.isArrayBindingPattern(d)) d = d.parent;
    if (ts.isVariableDeclaration(d)) d = d.parent.parent;
    if (ts.isSourceFile(d.parent)) {
      const script = scriptDe.get(d.parent);
      if (script) return script;
    }
  }
}

/** As funções da tela que rodam quando `e` é chamado. */
function corpos(e: ts.Node, vistos = new Set<ts.Symbol>()): ts.FunctionLikeDeclaration[] {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) return [e];
  const id = ts.isPropertyAccessExpression(e) ? e.name : e;
  if (!ts.isIdentifier(id)) return [];
  const s = simboloDe(id);
  if (!s || vistos.has(s)) return [];
  vistos.add(s);
  return (s.declarations ?? []).flatMap(d => {
    if (!scriptDe.has(d.getSourceFile())) return [];
    if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) return [d];
    if (ts.isClassDeclaration(d)) return d.members.filter(ts.isConstructorDeclaration);
    if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer)
      return corpos(d.initializer, vistos);
    if (ts.isShorthandPropertyAssignment(d)) {
      const valor = checador.getShorthandAssignmentValueSymbol(d)?.valueDeclaration;
      if (valor && ts.isFunctionDeclaration(valor)) return [valor];
      if (valor && ts.isVariableDeclaration(valor) && valor.initializer) return corpos(valor.initializer, vistos);
    }
    return [];
  });
}

/** Os nomes que o script usa: todos, ou (aoCarregar) só os do que roda enquanto ele carrega. */
function usos(raiz: ts.SourceFile, aoCarregar: boolean): Map<string, ts.Symbol | undefined> {
  const achados = new Map<string, ts.Symbol | undefined>();
  const corridas = new Set<ts.Node>();
  const rodar = (f: ts.FunctionLikeDeclaration) => {
    if (corridas.has(f)) return;
    corridas.add(f);
    ts.forEachChild(f, ver);
  };
  const ver = (no: ts.Node): void => {
    if (ts.isTypeNode(no) || ts.isInterfaceDeclaration(no) || ts.isTypeAliasDeclaration(no)) return;
    if (ts.canHaveModifiers(no) && ts.getModifiers(no)?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword)) return;
    if (aoCarregar && ts.isFunctionLike(no)) return;
    if (ts.isIdentifier(no) && !soNome(no)) achados.set(no.text, simboloDe(no));
    // window.x e globalThis.x também são o global x
    if (ts.isPropertyAccessExpression(no) && /^(window|globalThis)$/.test(no.expression.getText())) {
      const s = checador.getSymbolAtLocation(no.name);
      if (s && dono(s)) achados.set(no.name.text, s);
    }
    if (aoCarregar && (ts.isCallExpression(no) || ts.isNewExpression(no))) {
      corpos(no.expression).forEach(rodar);
      const chamado = no.expression;
      if (ts.isPropertyAccessExpression(chamado) && CALLBACK_NA_HORA.test(chamado.name.text))
        for (const a of no.arguments ?? []) corpos(a).forEach(rodar);
    }
    ts.forEachChild(no, ver);
  };
  ts.forEachChild(raiz, ver);
  return achados;
}

const memo = new Map([...fontes].map(([n, f]) => [n, { todos: usos(f, false), carga: usos(f, true) }]));

const carregados = (html: string, padrao: RegExp) =>
  [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(padrao)].map(m => m[1]);
const paginas = new Map(
  arquivos
    .filter(f => f.endsWith('.html'))
    .map(f => {
      const html = readFileSync(join(pasta, f), 'utf8');
      return [
        f,
        {
          scripts: carregados(html, /<script\b[^>]*?\ssrc="([^"]+)"/g),
          folhas: carregados(html, /<link\b[^>]*?\shref="([^"]+)"/g),
        },
      ];
    }),
);

/** O que há de errado nos scripts de uma página; `usadas` recebe as exceções que serviram. */
function falhas(pagina: string, scripts: string[], usadas = new Set<string>()): string[] {
  const erros: string[] = [];
  const nomes = scripts.map(s => basename(s));
  scripts.forEach((caminho, i) => {
    const script = nomes[i];
    if (nomes.indexOf(script) !== i) erros.push(`${pagina}: ${script} aparece duas vezes`);
    // os da pasta saem do .ts; os de fora têm de estar no disco
    const existe = caminho.includes('/') ? existsSync(join(pasta, caminho)) : fontes.has(caminho);
    if (!existe) erros.push(`${pagina}: ${caminho} não existe`);
    const uso = memo.get(caminho);
    if (!uso) return;
    for (const [nome, s] of uso.todos) {
      if (nome === 'undefined' || nome === 'globalThis') continue;
      const aqui = `${pagina}: ${script} usa "${nome}"`;
      const carga = uso.carga.has(nome);
      let de: string | null | undefined;
      if (Object.hasOwn(DE_FORA, nome) && s && dono(s)) de = DE_FORA[nome];
      else if (s) de = dono(s);
      else erros.push(`${aqui}, que nem a página, nem o navegador, nem a ponte declaram`);
      if (!de) continue;
      const onde = nomes.indexOf(de);
      const excecao = `${pagina} ${script} ${nome}`;
      if (onde < 0 && !carga && excecao in EXCECOES) usadas.add(excecao);
      else if (onde < 0) erros.push(`${aqui}: falta carregar ${de}`);
      else if (carga && onde > i) erros.push(`${aqui} ao carregar: ${de} tem de vir antes de ${script}`);
    }
  });
  return erros;
}

test('cada página carrega o que os seus scripts usam, na ordem', () => {
  assert.ok(paginas.size >= 3 && fontes.size > 0, 'não li as páginas');
  const usadas = new Set<string>();
  const erros = [...paginas].flatMap(([pagina, { scripts }]) => falhas(pagina, scripts, usadas));
  assert.deepEqual(erros, [], erros.join('\n'));
  assert.deepEqual(Object.keys(EXCECOES), [...usadas], 'exceção que não vale mais: tire de EXCECOES');
});

test('todo nome declarado só com declare tem quem o entregue', () => {
  const soltos = [...fontes.values()].flatMap(f =>
    f.statements
      .filter(ts.isVariableStatement)
      .filter(v => v.modifiers?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword))
      .flatMap(v => v.declarationList.declarations.map(d => d.name.getText()))
      .filter(nome => !Object.hasOwn(DE_FORA, nome)),
  );
  assert.deepEqual(soltos, [], 'ponha em DE_FORA o script que entrega');
});

test('a conferência acusa script que falta, fora de ordem, inexistente e repetido', () => {
  const { scripts } = paginas.get('home.html')!;
  const acusa = (lista: string[], trecho: RegExp) => assert.match(falhas('home.html', lista).join('\n'), trecho);
  acusa(
    scripts.filter(s => s !== 'barra.js'),
    /falta carregar barra\.js/,
  );
  acusa([...scripts.filter(s => s !== 'pecas.js'), 'pecas.js'], /ao carregar: pecas\.js tem de vir antes/);
  acusa([...scripts, 'sumiu.js'], /sumiu\.js não existe/);
  acusa([...scripts, 'barra.js'], /barra\.js aparece duas vezes/);
});

test('nenhuma página pede folha de estilo que falta, e nada da tela fica sem página', () => {
  const pedidos = [...paginas].flatMap(([pagina, p]) => p.folhas.map(f => ({ pagina, f })));
  const faltam = pedidos.filter(({ f }) => !existsSync(join(pasta, f))).map(p => `${p.pagina}: ${p.f} não existe`);
  const repetidas = [...paginas].flatMap(([pagina, p]) =>
    p.folhas.filter((f, i) => p.folhas.indexOf(f) !== i).map(f => `${pagina}: ${f} aparece duas vezes`),
  );
  const citados = new Set([...paginas.values()].flatMap(p => [...p.scripts, ...p.folhas]));
  const orfaos = arquivos
    .filter(f => /\.(ts|css)$/.test(f) && !citados.has(f.replace(/\.ts$/, '.js')))
    .map(f => `${f}: nenhuma página carrega`);
  const erros = [...faltam, ...repetidas, ...orfaos];
  assert.deepEqual(erros, [], erros.join('\n'));
});
