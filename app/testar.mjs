// Escolhe e roda só os testes que a mudança toca. "npm run testar" roda os do app; o nucleo\testar.ps1 pergunta aqui
// (--go) quais são os do servidor, para a regra do que "mudou" ser uma só. Só usa o que vem com o Node.
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.dirname(APP);

/** O que mudou em relação à main do GitHub: os commits do ramo e o que não foi gravado, arquivo novo inclusive. */
export function mudados(raiz) {
  const git = (...a) =>
    execFileSync('git', ['-C', raiz, ...a], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 1 << 26,
    });
  const tem = ref => {
    try {
      return !!git('rev-parse', '--verify', '-q', `${ref}^{commit}`);
    } catch {
      return false;
    }
  };
  // sem buscar na rede: vale a main que este repositório já conhece
  const base = ['origin/main', 'main'].find(tem);
  const de = base ? git('merge-base', base, 'HEAD').trim() : 'HEAD';
  const contra = base
    ? `${base} (${de.slice(0, 7)}): commits do ramo e o que não foi gravado`
    : 'o último commit, porque não há main aqui: só o que não foi gravado';
  const nomes = s => s.split('\0').filter(Boolean);
  const arquivos = new Set([
    ...nomes(git('diff', '--name-only', '--no-renames', '-z', de)), // renomeado = o velho apagado e o novo
    ...nomes(git('ls-files', '--others', '--exclude-standard', '-z')),
  ]);
  return { contra, de, arquivos: [...arquivos].sort() };
}

/** Os textos que saíram dos .go do servidor (linhas tiradas do diff): o teste que espera um deles vai falhar. */
export function frasesTiradas(diff) {
  const frases = new Set();
  for (const linha of diff.split('\n').filter(l => /^-(?!--)/.test(l)))
    for (const [, a, b] of linha.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`/g))
      // os pedaços fixos: o teste vê o valor no lugar do %s
      for (const f of (a ?? b).split(/%[-+# \d.*]*[a-zA-Z]|\\n/).map(p => p.trim()))
        if (f.length >= 12 && f.includes(' ')) frases.add(f);
  return [...frases];
}

const literal = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Mudou um destes: roda tudo daquele lado.
const TUDO_APP = /^(app\/(package(-lock)?\.json|tsconfig\.json|testar\.mjs|patches\/)|nucleo\/testdata\/contrato\/)/;
const TUDO_GO = /^nucleo\/(go\.(mod|sum)|bancada_test\.go|testar\.ps1|testdata\/contrato\/)/;

/** O teste cita o arquivo pelo nome, como quem lê o fonte ou o script compilado como texto? */
function cita(texto, arquivo) {
  const nome = path.posix.basename(arquivo);
  const script = /^app\/src\/.*\.ts$/.test(arquivo);
  // a tela não tem import: os testes carregam cada script pelo nome, com ou sem a terminação
  if (arquivo.startsWith('app/src/renderer/') && script)
    return new RegExp(`['"\`/]${literal(nome.slice(0, -3))}(\\.[jt]s)?['"\`]`).test(texto);
  const comExt = script && nome !== 'index.ts' ? `${literal(nome.slice(0, -3))}\\.[jt]s` : literal(nome);
  return new RegExp(`['"\`/]${comExt}['"\`?]`).test(texto);
}

/**
 * Os testes do app que a mudança toca. `testes`: Map nome -> { usa: fontes de app\src que ele importa (ele mesmo
 * inclusive), texto: o código dele e dos apoios, sem os require }.
 */
export function escolherApp(arquivos, testes) {
  const tudo = arquivos.find(f => TUDO_APP.test(f));
  if (tudo) return { tudo, testes: [...testes.keys()], semTeste: [] };
  const escolhidos = new Set();
  const semTeste = [];
  for (const f of arquivos) {
    const rel = f.startsWith('app/src/') ? f.slice('app/src/'.length) : null;
    let proprios = 0;
    let dePasta = 0;
    for (const [nome, t] of testes) {
      if (t.usa.has(rel) || cita(t.texto, f)) {
        escolhidos.add(nome);
        proprios++;
      }
      // design, páginas: leem a pasta inteira do fonte e valem para qualquer arquivo dela
      const pasta = /['"]\.\.\/\.\.\/(src(\/[a-z]+)?)['"]/.exec(t.texto)?.[1];
      if (pasta && /readdirSync/.test(t.texto) && f.startsWith(`app/${pasta}/`)) {
        escolhidos.add(nome);
        dePasta++;
      }
    }
    if (proprios || f.startsWith('nucleo/') || f === 'atualizar.ps1') continue; // esses são do lado do servidor
    if (/\.(css|html)$/.test(f) && dePasta) continue;
    if (/\.(ts|js|mjs|cjs|ps1|cmd|css|html)$/.test(f) && !/(^|\/)eslint\.config\.mjs$/.test(f)) semTeste.push(f);
  }
  return { tudo: null, testes: [...escolhidos].sort(), semTeste };
}

const testesDe = texto => [...texto.matchAll(/^func ((?:Test|Fuzz|Example)\w*)\(/gm)].map(m => m[1]);

/** Os testes do servidor que a mudança toca. `textos`: Map com o conteúdo de cada .go da pasta nucleo. */
export function escolherGo(arquivos, textos, frases = []) {
  const atualizador = arquivos.some(f => f === 'atualizar.ps1' || f === 'nucleo/atualizar_test.go');
  const tudo = arquivos.find(f => TUDO_GO.test(f));
  if (tudo) return { tudo, atualizador, testes: [], arquivos: [], semTeste: [] };

  const nomes = [...textos.keys()];
  const deTeste = nomes.filter(n => n.endsWith('_test.go'));
  const fontes = nomes.filter(n => !n.endsWith('_test.go'));
  const semComentario = new Map(deTeste.map(n => [n, textos.get(n).replace(/^\s*\/\/.*$/gm, '')]));
  const declara = n =>
    [...textos.get(n).matchAll(/^(?:func (?:\([^)]*\) )?|type |var |const )([A-Za-z_]\w{4,})/gm)].map(m => m[1]);
  const donos = new Map();
  for (const n of nomes) for (const d of declara(n)) donos.set(d, (donos.get(d) ?? new Set()).add(n));

  const escolhidos = new Set();
  const semTeste = [];
  // quem usa algum nome que só este arquivo declara
  const usamDe = n => {
    const ids = declara(n).filter(d => donos.get(d).size === 1);
    if (!ids.length) return [];
    const re = new RegExp(`(?<![\\w"/-])(${ids.join('|')})(?![\\w"-])`);
    return deTeste.filter(t => t !== n && re.test(semComentario.get(t)));
  };
  const doFonte = n => {
    const base = n.slice(0, -3);
    // o de mesmo nome, e os "base_assunto_test.go" que não têm um "base_assunto.go"
    const seus = deTeste.filter(
      t => t === `${base}_test.go` || (t.startsWith(`${base}_`) && !fontes.includes(t.replace('_test.go', '.go'))),
    );
    return seus.length ? seus : usamDe(n);
  };
  const citam = s => deTeste.filter(t => textos.get(t).includes(s));

  let mudouCodigo = false;
  for (const f of arquivos) {
    if (!f.startsWith('nucleo/')) continue;
    const rel = f.slice('nucleo/'.length);
    const texto = textos.get(rel);
    let achados;
    if (rel.endsWith('.go') && !rel.includes('/')) {
      mudouCodigo = true;
      if (texto === undefined) {
        if (rel.endsWith('_test.go')) continue; // teste apagado: não há o que rodar
        return { tudo: `${f} (apagado)`, atualizador, testes: [], arquivos: [], semTeste: [] };
      }
      if (!rel.endsWith('_test.go')) {
        achados = doFonte(rel);
        // quase todo teste passa pelo servidor inteiro: ninguém citar o arquivo não quer dizer que ninguém o cobre
        if (!achados.length)
          return { tudo: `${f} (nenhum teste é ligado a ele)`, atualizador, testes: [], arquivos: [], semTeste: [] };
      } else achados = testesDe(texto).length ? [rel] : usamDe(rel); // sem teste dentro, é apoio
    } else {
      const quemEmbute = fontes.filter(n =>
        [...textos.get(n).matchAll(/^\/\/go:embed (\S+)/gm)].some(([, p]) =>
          new RegExp(`^${p.split('*').map(literal).join('[^/]*')}$`).test(rel),
        ),
      );
      if (quemEmbute.length) {
        mudouCodigo = true;
        achados = quemEmbute.flatMap(doFonte);
      } else if (rel.startsWith('testdata/')) achados = citam(`"${rel.split('/')[1]}"`);
      else achados = citam(path.posix.basename(rel));
      if (!achados.length && rel.endsWith('.md')) continue;
    }
    if (!achados.length) semTeste.push(f);
    for (const t of achados) escolhidos.add(t);
  }
  for (const f of frases) for (const t of citam(f)) escolhidos.add(t);
  // contrato, mensagens e tamanho leem todo o fonte: valem para qualquer mudança nele
  if (mudouCodigo) for (const t of citam('Glob("*.go")')) escolhidos.add(t);
  if (atualizador) escolhidos.add('atualizar_test.go');

  const rodar = [...escolhidos].filter(t => textos.has(t) && (atualizador || t !== 'atualizar_test.go')).sort();
  const testes = rodar.flatMap(t => testesDe(textos.get(t))).filter(t => t !== 'TestMain');
  return { tudo: null, atualizador, testes, arquivos: rodar, semTeste };
}

// ---------- o que lê o disco e roda ----------

const arvore = dir =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')) : [];

/** Lê de dist\test o que cada teste importa e o código dele. */
function lerTestes() {
  const dist = path.join(APP, 'dist');
  const testes = new Map();
  for (const f of arvore(path.join(APP, 'src/test')).filter(f => f.endsWith('.test.ts'))) {
    const nome = f.slice(0, -'.test.ts'.length);
    const usa = new Set();
    let texto = '';
    const fila = [path.join(dist, 'test', `${nome}.test.js`)];
    for (const js of fila) {
      const rel = path.relative(dist, js).replaceAll('\\', '/').replace(/\.js$/, '.ts');
      if (usa.has(rel) || !existsSync(js)) continue;
      usa.add(rel);
      const codigo = readFileSync(js, 'utf8');
      if (rel.startsWith('test/'))
        texto += codigo.replace(/require\([^()]*\)/g, '').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
      for (const [, de] of codigo.matchAll(/(?:require|import)\(["'](\.[^"']*)["']\)/g)) {
        const alvo = path.resolve(path.dirname(js), de);
        fila.push(existsSync(`${alvo}.js`) ? `${alvo}.js` : path.join(alvo, 'index.js'));
      }
    }
    testes.set(nome, { usa, texto });
  }
  return testes;
}

/** Compila como o build e deixa o dist igual ao fonte: sem sobra de arquivo apagado e sem faltar saída. */
function compilar() {
  const tsc = () => execSync('npm run --silent compilar', { cwd: APP, stdio: 'inherit' });
  tsc();
  const src = path.join(APP, 'src');
  const dist = path.join(APP, 'dist');
  for (const f of arvore(dist)) {
    const fonte = f.endsWith('.js') ? f.replace(/\.js$/, '.ts') : /\.(css|html)$/.test(f) ? f : null;
    if (fonte && !existsSync(path.join(src, fonte))) rmSync(path.join(dist, f));
  }
  // o tsc incremental não refaz saída apagada à mão: sem o registro dele, refaz tudo
  const falta = arvore(src).some(
    f => f.endsWith('.ts') && !f.endsWith('.d.ts') && !existsSync(path.join(dist, f.replace(/\.ts$/, '.js'))),
  );
  if (!falta) return;
  rmSync(path.join(dist, '.tsbuildinfo'), { force: true });
  tsc();
}

const TUDO_COMANDO = 'npm run build; npm test';

function rodarApp() {
  // o que este processo abrir herda a prioridade, e o computador continua usável
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  let contra, arquivos;
  try {
    ({ contra, arquivos } = mudados(RAIZ));
  } catch (e) {
    console.error(`Não consegui ver o que mudou pelo git (${e.message.trim()}).\nRode tudo: ${TUDO_COMANDO}`);
    return 1;
  }
  console.log(`Comparado com ${contra}. ${arquivos.length} arquivo(s) mudado(s).`);
  if (!arquivos.length) {
    console.log(`Nada mudou: nenhum teste rodou. Tudo: ${TUDO_COMANDO}`);
    return 0;
  }
  try {
    compilar();
  } catch {
    console.error('\nRESULTADO: FALHOU na compilação; nenhum teste rodou.');
    return 1;
  }
  const testes = lerTestes();
  const escolha = escolherApp(arquivos, testes);
  let codigo = 0;
  if (escolha.testes.length) {
    const alvos = escolha.testes.map(n => `dist/test/${n}.test.js`);
    const r = spawnSync(process.execPath, ['--test', '--test-timeout=60000', '--test-reporter=dot', ...alvos], {
      cwd: APP,
      stdio: 'inherit',
    });
    codigo = r.status === 0 ? 0 : 1;
  }
  const n = escolha.testes.length;
  console.log('');
  if (escolha.tudo) console.log(`Rodou tudo (${n} arquivos de teste), porque mudou ${escolha.tudo}.`);
  else {
    console.log(`Rodou ${n} de ${testes.size} arquivos de teste${n ? `: ${escolha.testes.join(', ')}` : ''}.`);
    console.log(`Ficaram de fora ${testes.size - n}. Lint e formato também não: ${TUDO_COMANDO} roda tudo.`);
  }
  if (arquivos.some(f => f.startsWith('nucleo/')))
    console.log('Há mudança em nucleo\\: rode também nucleo\\testar.ps1 -Mudou.');
  if (escolha.semTeste.length)
    console.log(
      `\nSEM TESTE: nenhum teste usa estes, e nada foi provado sobre eles:\n  ${escolha.semTeste.join('\n  ')}`,
    );
  if (codigo) console.log('\nRESULTADO: FALHOU.');
  else if (escolha.semTeste.length)
    console.log('\nRESULTADO: o que rodou passou, mas há arquivo SEM TESTE (código 2).');
  else console.log(n ? '\nRESULTADO: passou.' : '\nRESULTADO: nada do app a testar.');
  return codigo || (escolha.semTeste.length ? 2 : 0);
}

/** O diff dos .go de produção, para saber que textos saíram. */
const diffDoServidor = de =>
  execFileSync('git', ['-C', RAIZ, 'diff', '-U0', '--no-renames', de, '--', 'nucleo/*.go', ':!nucleo/*_test.go'], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });

function perguntaGo() {
  const { contra, de, arquivos } = mudados(RAIZ);
  const nucleo = path.join(RAIZ, 'nucleo');
  const textos = new Map(
    readdirSync(nucleo)
      .filter(f => f.endsWith('.go'))
      .map(f => [f, readFileSync(path.join(nucleo, f), 'utf8')]),
  );
  const mudou = arquivos.filter(f => f.startsWith('nucleo/') || f === 'atualizar.ps1').length;
  console.log(JSON.stringify({ contra, mudou, ...escolherGo(arquivos, textos, frasesTiradas(diffDoServidor(de))) }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  try {
    process.exitCode = process.argv[2] === '--go' ? perguntaGo() : rodarApp();
  } catch (e) {
    console.error(`testar.mjs: ${e.message.trim()}`); // só o motivo: quem chamou diz o que fazer
    process.exitCode = 1;
  }
