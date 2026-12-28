// Alarme do design (issue #44): as medidas moram em tema.css. Valor solto novo de cor, letra, peso, espaço, canto,
// camada ou tempo, no CSS ou no estilo escrito pelo TypeScript da tela, reprova aqui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

type Categoria = 'cor' | 'letra' | 'peso' | 'espaco' | 'canto' | 'camada' | 'tempo' | 'variavel';
type Tetos = Record<string, Partial<Record<Categoria, string>>>;
interface Excecao {
  arquivo: string;
  seletor: string;
  valor: string;
  motivo: string;
}
interface Declaracao {
  linha: number;
  seletor: string;
  prop: string;
  valor: string;
}
type Solto = Declaracao & { categoria: Categoria; solto: string };

// O que já existia quando o alarme entrou: "valor*vezes", com "_" no lugar do espaço. Só pode baixar: trocou um valor
// por variável, tire daqui (o teste cobra). Não aumente; arquivo novo não entra, começa em zero.
const TETOS: Tetos = {
  'abrir.css': { espaco: '1px 6px*2 8px' },
  'avisos.css': {
    letra: '12px 14px',
    espaco: '2px 4px 5px 8px*2 10px*2 14px 16px*3',
    peso: '600*3',
  },
  'config.css': {
    espaco: '-16px 2px*2 4px 5px 6px*8 8px*9 10px*3 12px*4 14px*2 16px*2 20px 24px 28px 40px*2 56px',
    letra: '11px 12px 13px*3 16px',
    peso: '500*3 600*3',
  },
  'inicio.css': {
    espaco: '-3px 3px 4px*3 6px 8px*5 10px*3 11px 12px*4 14px 16px*2 18px*3 24px 48px',
    letra: '13px*6',
    peso: '500 600*2',
  },
  'lateral.css': {
    espaco: '3px 7px',
    peso: '700',
    letra: '10px',
  },
  'mapa.css': {
    letra: '12px 13px*3 14px 18px',
    espaco: '4px*2 6px 7px 8px*2 12px 18px',
    peso: '400 500*2 600*3',
  },
  'paineis.css': {
    espaco: '1px 3px 5px 8px*3 16px',
    peso: '500 600*2',
    letra: '13px',
  },
  'pecas.css': {
    letra: '12px*2 13px*3 14px 16px 20px 24px',
    peso: '400*2 500 600*7',
    espaco: '2px*4 4px*5 5px 6px 7px*2 8px*7 10px*4 12px*8 14px 16px*3 20px*4 24px*3 32px*2',
    cor: 'color-mix(in_srgb,_var(--erro)_22%,_var(--erro-fundo))',
  },
  'tema.css': {
    letra: '10px 12px*2',
    peso: '500 600*2 700',
    espaco: '3px 4px 6px*2 7px 8px 10px 40px',
  },
};

// Valor que fica solto de propósito: não é degrau da escala.
const EXCECOES: Excecao[] = [
  {
    arquivo: 'avisos.css',
    seletor: '#avisos header',
    valor: '1',
    motivo: 'ordem dentro da própria caixa de avisos, não é camada da tela',
  },
  { arquivo: 'lateral.css', seletor: '.selo', valor: '6px', motivo: 'redondo: metade da altura do selo (12px)' },
  { arquivo: 'lateral.css', seletor: '.selo.falhou', valor: '2px', motivo: 'o selo de falha é quase quadrado' },
  { arquivo: 'tema.css', seletor: '#sino b', valor: '7px', motivo: 'pílula: metade da altura do número (14px)' },
  {
    arquivo: 'pecas.css',
    seletor: ".p-chave [role='switch']",
    valor: '10px',
    motivo: 'pílula: metade da altura da chave (20px)',
  },
  {
    arquivo: 'mapa.css',
    seletor: '.mapa-zoom .p-botao-icone',
    valor: '7px',
    motivo: 'canto de dentro: o da caixa menos o respiro e a borda',
  },
];

function declaracoes(css: string, linha = 1): Declaracao[] {
  const saida: Declaracao[] = [];
  const pilha: string[] = [];
  let buf = '';
  let inicio = linha;
  let parenteses = 0;
  let aspas = '';
  // o "}" do fim fecha a última declaração de um style="..." sem chaves
  for (const c of css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')) + '}') {
    if (aspas) aspas = c === aspas ? '' : aspas;
    else if (c === "'" || c === '"') aspas = c;
    else if (c === '(') parenteses++;
    else if (c === ')') parenteses--;
    if (!aspas && !parenteses && (c === '{' || c === '}' || c === ';')) {
      const t = buf.trim();
      if (c === '{') pilha.push(t.replace(/\s+/g, ' '));
      else {
        const m = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec(t);
        if (m) {
          const prop = m[1].startsWith('--') ? m[1] : m[1].toLowerCase();
          saida.push({ linha: inicio, seletor: pilha.join(' '), prop, valor: m[2].replace(/\s+/g, ' ') });
        }
        if (c === '}') pilha.pop();
      }
      buf = '';
    } else {
      if (!buf.trim() && c.trim()) inicio = linha;
      buf += c;
    }
    if (c === '\n') linha++;
  }
  return saida;
}

const NOMES_DE_COR =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
  'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod ' +
  'darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon ' +
  'darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray ' +
  'dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green ' +
  'greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon ' +
  'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon ' +
  'lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta ' +
  'maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
  'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive ' +
  'olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
  'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen ' +
  'seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato ' +
  'turquoise violet wheat white whitesmoke yellow yellowgreen';
const COR = new RegExp(
  '#[\\da-f]{3,8}\\b|(?<![\\w-])(?:(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)' +
    '\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)|(?:' +
    NOMES_DE_COR.replace(/ /g, '|') +
    ')(?![\\w-]))',
  'gi',
);
const MEDIDA = /(?<![\w.-])-?(?:\d*\.)?\d+(?:px|r?em|pt)(?![\w%])/g;
const LETRA = /(?<![\w.-])(?:(?:\d*\.)?\d+(?:px|r?em|pt|%)|xx?-small|small|medium|large|xx?-large|smaller|larger)/g;
const PESO = /(?<![\w.-])(?:[1-9]00|normal|bold|bolder|lighter)(?![\w.%-])/g;
const TEMPO = /(?<![\w.-])(?:\d*\.)?\d+m?s(?![\w-])/g;
const ESPACO = /^(?:scroll-)?(?:margin|padding)(?:-[a-z-]+)?$|^(?:grid-)?(?:(?:row|column)-)?gap$/;

/** Os valores soltos de uma declaração. tema: variável definida em tema.css é o lugar certo do valor. */
function soltos(d: Declaracao, tema: boolean): [Categoria, string][] {
  const semTexto = d.valor.replace(/url\([^)]*\)|'[^']*'|"[^"]*"/g, ' ');
  const numeros = semTexto.replace(/--[\w-]+/g, ' ');
  if (d.prop.startsWith('--')) {
    if (tema) return [];
    return /\d/.test(numeros) || semTexto.match(COR) ? [['variavel', d.valor]] : [];
  }
  const achados: [Categoria, string][] = [];
  const pegar = (categoria: Categoria, re: RegExp, texto = numeros) => {
    for (const m of texto.match(re) ?? []) if (!/^-?[0.]+(?![\d.])/.test(m)) achados.push([categoria, m]);
  };
  pegar('cor', COR, semTexto);
  if (d.prop === 'font-size') pegar('letra', LETRA);
  if (d.prop === 'font-weight') pegar('peso', PESO);
  if (d.prop === 'font') {
    const semAltura = numeros.replace(/\/\s*[\w.%]+/, ' ');
    pegar('letra', LETRA, semAltura);
    pegar('peso', PESO, semAltura);
    if (/[a-z]/i.test(d.valor) && !/var\(--fonte-|^(inherit|initial|unset)$|§/.test(d.valor))
      achados.push(['letra', d.valor]);
  }
  if (d.prop === 'font-family' && !/^(var\(|inherit$|initial$|unset$)|§/.test(d.valor))
    achados.push(['letra', d.valor]);
  if (ESPACO.test(d.prop)) pegar('espaco', MEDIDA);
  if (d.prop.endsWith('radius')) pegar('canto', MEDIDA);
  if (d.prop === 'z-index') pegar('camada', /(?<![\w.-])-?\d+(?![\w.])/g);
  if (/^(transition|animation)/.test(d.prop)) pegar('tempo', TEMPO);
  return achados;
}

/** Declarações escritas pelo TypeScript em style, cssText e setAttribute('style'). O que vem de conta vira "§". */
function doTypeScript(nome: string, fonte: string): Declaracao[] {
  const arq = ts.createSourceFile(nome, fonte, ts.ScriptTarget.Latest, true);
  const saida: Declaracao[] = [];
  const ehStyle = (n: ts.Node) =>
    (ts.isPropertyAccessExpression(n) && n.name.text === 'style') || (ts.isIdentifier(n) && n.text === 'style');
  const textos = (n: ts.Node): string[] => {
    if (ts.isStringLiteralLike(n)) return [n.text];
    if (ts.isTemplateExpression(n))
      return [n.head.text + n.templateSpans.map(s => '§' + s.literal.text).join('')].concat(
        n.templateSpans.flatMap(s => textos(s.expression)),
      );
    return n.getChildren(arq).flatMap(textos);
  };
  const anotar = (prop: string, valor: ts.Node) => {
    const linha = arq.getLineAndCharacterOfPosition(valor.getStart(arq)).line + 1;
    const nomeCss = prop.startsWith('--') ? prop : prop.replace(/[A-Z]/g, l => '-' + l.toLowerCase());
    for (const t of textos(valor))
      if (prop === 'cssText' || prop === 'style') saida.push(...declaracoes(t, linha));
      else saida.push({ linha, seletor: '', prop: nomeCss, valor: t });
  };
  const visitar = (n: ts.Node) => {
    if (ts.isBinaryExpression(n) && ts.isPropertyAccessExpression(n.left) && ehStyle(n.left.expression))
      anotar(n.left.name.text, n.right);
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const { name, expression } = n.expression;
      const [a, b] = n.arguments;
      if (name.text === 'setProperty' && ehStyle(expression) && a && b && ts.isStringLiteralLike(a)) anotar(a.text, b);
      if (name.text === 'setAttribute' && b && ts.isStringLiteralLike(a) && a.text === 'style') anotar('style', b);
      if (name.text === 'assign' && a && ehStyle(a))
        for (const o of n.arguments.slice(1))
          if (ts.isObjectLiteralExpression(o))
            for (const p of o.properties) if (ts.isPropertyAssignment(p)) anotar(p.name.getText(arq), p.initializer);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(arq);
  return saida;
}

// Cada caso confere a tela inteira e só muda um arquivo: os outros não são lidos de novo.
const lidos = new Map<string, Solto[]>();
function doArquivo(nome: string, texto: string): Solto[] {
  const chave = `${nome}\0${texto}`;
  let soltosDele = lidos.get(chave);
  if (!soltosDele) lidos.set(chave, (soltosDele = lerArquivo(nome, texto)));
  return soltosDele;
}

function lerArquivo(nome: string, texto: string): Solto[] {
  let decls: Declaracao[];
  if (nome.endsWith('.ts')) decls = doTypeScript(nome, texto);
  else if (nome.endsWith('.html'))
    decls = [...texto.matchAll(/<style[^>]*>([\s\S]*?)<\/style>|\sstyle="([^"]*)"/g)].flatMap(m =>
      declaracoes(m[1] ?? m[2], texto.slice(0, m.index).split('\n').length),
    );
  else decls = declaracoes(texto);
  return decls.flatMap(d => soltos(d, nome === 'tema.css').map(([categoria, solto]) => ({ ...d, categoria, solto })));
}

/** Qual variável usar, lendo a escala do próprio tema.css. */
function sugestao(tema: string, { categoria, solto, prop }: Solto): string {
  const vars = declaracoes(tema)
    .filter(d => d.seletor === ':root')
    .map(d => [d.prop, d.valor]);
  const comNome = (re: RegExp) => vars.filter(([v]) => re.test(v));
  const usar = (lista: string[][]) => lista.map(([v]) => `var(${v})`).join(' ou ');
  if (categoria === 'cor') return 'use uma variável de cor de tema.css (cor nova entra lá, nas três paletas)';
  if (categoria === 'variavel') return 'declare a variável em tema.css';
  if (categoria === 'tempo') return 'use var(--tempo)';
  if (categoria === 'camada') return `use ${usar(comNome(/^--camada-/))}`;
  if (prop === 'font-family' || (categoria === 'letra' && solto.includes(' ')))
    return `use ${usar(comNome(/^--fonte-/))}`;
  const escala = comNome({ letra: /^--letra-/, peso: /^--peso-/, espaco: /^--esp-/, canto: /^--(p-)?raio/ }[categoria]);
  const n = Math.abs(parseFloat(solto === 'bold' ? '700' : solto === 'normal' ? '400' : solto));
  const exato = escala.filter(([, v]) => parseFloat(v) === n);
  if (exato.length) return `use ${solto.startsWith('-') ? 'o negativo, com calc(-1 * …), de ' : ''}${usar(exato)}`;
  const perto = [...escala].sort((a, b) => Math.abs(parseFloat(a[1]) - n) - Math.abs(parseFloat(b[1]) - n)).slice(0, 2);
  return `não há degrau de ${solto}; os mais perto são ${usar(perto)}`;
}

function conferir(arquivos: Record<string, string>, tetos: Tetos, excecoes: Excecao[]): string[] {
  const erros: string[] = [];
  const usadas = new Set<Excecao>();
  for (const nome of new Set([...Object.keys(arquivos), ...Object.keys(tetos)])) {
    const grupos = new Map<string, Solto[]>();
    for (const s of doArquivo(nome, arquivos[nome] ?? '')) {
      const e = excecoes.find(e => e.arquivo === nome && e.seletor === s.seletor && e.valor === s.solto);
      if (e) {
        usadas.add(e);
        continue;
      }
      const chave = `${s.categoria} ${s.solto.replace(/ /g, '_')}`;
      grupos.set(chave, [...(grupos.get(chave) ?? []), s]);
    }
    const teto = new Map<string, number>();
    for (const [categoria, lista] of Object.entries(tetos[nome] ?? {}))
      for (const item of lista.split(' ')) {
        const [valor, vezes] = item.split('*');
        teto.set(`${categoria} ${valor}`, Number(vezes ?? 1));
      }
    for (const chave of new Set([...grupos.keys(), ...teto.keys()])) {
      const achados = grupos.get(chave) ?? [];
      const max = teto.get(chave) ?? 0;
      if (achados.length > max)
        for (const s of achados)
          erros.push(
            `${nome}:${s.linha}: ${s.categoria} solto "${s.solto}" em ${s.prop} ` +
              `(${achados.length} no arquivo, teto ${max}): ${sugestao(arquivos['tema.css'], s)}`,
          );
      else if (achados.length < max)
        erros.push(
          `${nome}: "${chave}" aparece ${achados.length}x e o teto diz ${max}: baixe o teto em design.test.ts`,
        );
    }
  }
  for (const e of excecoes)
    if (!usadas.has(e)) erros.push(`${e.arquivo}: a exceção "${e.seletor}" ${e.valor} não acha nada: apague-a`);
  return erros;
}

// Da fonte, não de dist: lá ficam cópias de arquivo apagado.
const RENDERER = join(__dirname, '../../src/renderer');
const tela = Object.fromEntries(
  (readdirSync(RENDERER, { recursive: true }) as string[])
    .filter(f => /\.(css|html|ts)$/.test(f))
    .map(f => [f.replace(/\\/g, '/'), readFileSync(join(RENDERER, f), 'utf8')]),
);

test('nenhum valor solto novo na tela, e os tetos acompanham o que baixou', () => {
  const erros = conferir(tela, TETOS, EXCECOES);
  assert.equal(erros.length, 0, `\n${erros.join('\n')}`);
});

// Acrescenta no fim de um arquivo, novo ou de verdade, e confere a tela inteira com os tetos de verdade.
const acrescentado = (arquivo: string, extra: string) =>
  conferir({ ...tela, [arquivo]: `${tela[arquivo] ?? ''}\n${extra}` }, TETOS, EXCECOES);

test('um valor solto de cada tipo é reprovado, dizendo arquivo, linha, valor e variável', () => {
  const casos: [string, string, string][] = [
    ['color: #123456', '#123456', 'variável de cor'],
    ['color: rebeccapurple', 'rebeccapurple', 'variável de cor'],
    ['border: 1px solid rgb(0 0 0 / 5%)', 'rgb(0 0 0 / 5%)', 'variável de cor'],
    ['font-size: 15px', '15px', 'var(--letra-14) ou var(--letra-16)'],
    ['font: 13px var(--fonte-tela)', '13px', 'var(--letra-13)'],
    ["font-family: 'Arial'", "'Arial'", 'var(--fonte-tela)'],
    ['font-weight: bold', 'bold', 'var(--peso-forte)'],
    ['padding: 0 7px', '7px', 'var(--esp-6) ou var(--esp-8)'],
    ['gap: var(--x, 8px)', '8px', 'var(--esp-8)'],
    ['margin-top: -4px', '-4px', 'var(--esp-4)'],
    ['border-radius: 6px', '6px', 'var(--p-raio)'],
    ['z-index: 99', '99', 'var(--camada-aviso)'],
    ['transition: color 200ms', '200ms', 'var(--tempo)'],
    ['--meu: #fff', '--meu', 'em tema.css'],
  ];
  for (const [decl, valor, variavel] of casos)
    for (const arquivo of ['novo.css', 'config.css']) {
      const erros = acrescentado(arquivo, `.x {\n  ${decl};\n}`);
      // num arquivo que já tem o mesmo valor, a mensagem lista todos os lugares dele, o novo entre eles
      const linha = (tela[arquivo] ?? '').split('\n').length + 2;
      const meu = erros.find(e => e.startsWith(`${arquivo}:${linha}: `));
      assert.ok(meu?.includes(variavel) && (meu.includes(valor) || decl.startsWith('--')), `${decl}: ${erros.join()}`);
      assert.ok(
        erros.every(e => e.startsWith(`${arquivo}:`)),
        erros.join(),
      );
    }
});

test('o que não é valor solto passa', () => {
  const limpo = `.x { margin: 0 auto; border-radius: 50%; z-index: 0; border: 1px solid transparent; color: var(--ok);
    font: var(--peso-forte) var(--letra-13)/20px var(--fonte-tela); font-size: 0; transition: var(--tempo);
    white-space: nowrap; width: 224px; padding: var(--esp-8) 0; background: linear-gradient(45deg, currentcolor 50%); }
  @media (max-width: 1000px) { .x { display: none; } } /* #fff 7px */`;
  assert.deepEqual(acrescentado('novo.css', limpo), []);
  assert.deepEqual(acrescentado('config.css', limpo), []);
});

test('o teto não deixa subir nem sobrar, e exceção sem uso reprova', () => {
  const css = { 'tema.css': tela['tema.css'], 'a.css': '.x { gap: 7px; } .y { gap: 7px; }' };
  const com = (n: number) =>
    conferir({ 'a.css': css['a.css'], 'tema.css': '' }, { 'a.css': { espaco: `7px*${n}` } }, []);
  assert.deepEqual(com(2), []);
  assert.equal(conferir(css, { 'a.css': { espaco: '7px' } }, []).filter(e => e.startsWith('a.css:1:')).length, 2);
  assert.match(com(3).join(), /baixe o teto/);
  const excecao = { arquivo: 'a.css', seletor: '.z', valor: '7px', motivo: 'teste' };
  assert.match(conferir(css, {}, [excecao]).join(), /não acha nada/);
});

test('estilo escrito pelo TypeScript entra na conta; o que é calculado não', () => {
  const ruim = [
    "el.style.color = '#fff';",
    "el.style.padding = aberto ? '7px' : '';",
    'el.style.cssText = `left: ${x}px; font-size: 15px`;',
    "el.style.setProperty('z-index', '9');",
    "el.setAttribute('style', 'border-radius: 3px');",
    "Object.assign(el.style, { fontWeight: '700' });",
  ];
  ruim.forEach(linha => assert.equal(acrescentado('novo.ts', linha).length, 1, linha));
  const bom = `painel.style.left = \`\${p.left}px\`; a.style.fontSize = \`\${letra}px\`; g.style.gridColumn = c ?? '';
    m.style.transform = \`translate(\${x}px, \${y}px) scale(\${z})\`; const id = '#add'; // el.style.color = 'red'`;
  assert.deepEqual(acrescentado('novo.ts', bom), []);
});

// Pedido do dono: nada de janela por cima. Ficam sair do app e fechar projeto, que não têm outro lugar, e duas de consulta.
test('só abre janela por cima quem já podia', () => {
  const pasta = join(__dirname, '../../src/renderer');
  const abrem = readdirSync(pasta).filter(
    n =>
      /\.(ts|html)$/.test(n) &&
      n !== 'pecas.ts' &&
      /Pecas\.(janela|confirmar)\b|<dialog|createElement\('dialog'|\{[^{}]*\b(janela|confirmar)\b[^{}]*\} = Pecas/.test(
        readFileSync(join(pasta, n), 'utf8'),
      ),
  );
  assert.deepEqual(abrem.sort(), ['arquivos.ts', 'fechar-projeto.ts', 'opcoes.ts', 'saida.ts']);
});
