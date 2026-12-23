// Traz a versão mais nova do ai-memory ao preparar uma versão do compasso: mostra o que mudou, troca a versão fixada em
// nucleo\memoria-versao.json e roda as provas (memoria-prova\). Nada aqui faz commit: quem decide seguir olha o resultado.
// Como e quando: docs\instalador.md. Testado em app\src\test\atualizar-memoria.test.ts.
//   node atualizar-memoria.mjs            só mostra
//   node atualizar-memoria.mjs --trocar   mostra, troca e roda as provas
//   node atualizar-memoria.mjs --provar   só roda as provas, com a versão que está fixada
//   node atualizar-memoria.mjs --avisar   avisa se há mais nova, sem nunca reprovar (publicar.yml)
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import comum from './memoria-prova/comum.js';

const RAIZ = import.meta.dirname;
const PROJETO = 'akitaonrails/ai-memory';
const ZIP = 'ai-memory-windows-x86_64.zip';

const arqFixa = raiz => join(raiz, 'nucleo', 'memoria-versao.json');
const lerFixa = raiz => JSON.parse(readFileSync(arqFixa(raiz), 'utf8'));
const sha256 = dados => createHash('sha256').update(dados).digest('hex');

// ---------- versões publicadas ----------

const numeros = v => v.split('.').map(Number);
const comparaVersao = (a, b) => {
  const [x, y] = [numeros(a), numeros(b)];
  return x[0] - y[0] || x[1] - y[1] || (x[2] ?? 0) - (y[2] ?? 0);
};

async function pedir(endereco, buscar, cabecalhos = {}) {
  let resposta, corpo;
  try {
    resposta = await buscar(endereco, { headers: { 'User-Agent': 'compasso', ...cabecalhos } });
    corpo = Buffer.from(await resposta.arrayBuffer());
  } catch (e) {
    throw new Error(`Não consegui baixar ${endereco}. Confira a internet e rode de novo. Detalhe: ${e.message}`);
  }
  if (!resposta.ok) throw new Error(`Não consegui baixar ${endereco} (HTTP ${resposta.status}).`);
  return corpo;
}

/** As versões finais (nunca prévia nem rascunho), da mais antiga para a mais nova, até passar para trás de "desde". */
export async function finais(desde, buscar = fetch) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN; // sem ele o GitHub aceita 60 pedidos por hora
  const cabecalhos = token ? { Authorization: `Bearer ${token}` } : {};
  const achadas = [];
  for (let pagina = 1; pagina <= 10; pagina++) {
    const endereco = `https://api.github.com/repos/${PROJETO}/releases?per_page=50&page=${pagina}`;
    const lista = JSON.parse(await pedir(endereco, buscar, cabecalhos));
    for (const r of lista) {
      const versao = /^v(\d+\.\d+\.\d+)$/.exec(r.tag_name)?.[1];
      if (!versao || r.prerelease || r.draft) continue;
      const arquivos = Object.fromEntries(r.assets.map(a => [a.name, a]));
      achadas.push({ versao, notas: r.body ?? '', arquivos });
    }
    if (!lista.length || achadas.some(r => comparaVersao(r.versao, desde) < 0)) break;
  }
  if (!achadas.length) throw new Error('O GitHub não devolveu nenhuma versão final do ai-memory.');
  return achadas.sort((a, b) => comparaVersao(a.versao, b.versao));
}

/** As que são mais novas que a fixada; a última é a mais nova. */
export const depoisDe = (lista, fixada) => lista.filter(r => comparaVersao(r.versao, fixada) > 0);

/**
 * As seções do CHANGELOG.md das versões pedidas: o texto inteiro e um resumo com a primeira frase de cada item.
 * null se faltar a de alguma.
 */
export function notasDe(changelog, versoes) {
  const secoes = changelog.replace(/\r/g, '').split(/^(?=## )/m);
  const achadas = versoes.map(v => secoes.find(s => s.startsWith(`## [${v}]`))?.trim());
  if (achadas.includes(undefined)) return null;
  const inteiro = achadas.join('\n\n');
  const resumo = inteiro
    .split(/\n(?=- |#|\n)/)
    .map(item => item.trim().replace(/\s+/g, ' '))
    .filter(item => /^(- |##)/.test(item))
    .map(item => /^- .*?[.!?](?= |$)/.exec(item)?.[0] ?? item);
  return { inteiro, resumo: resumo.join('\n') };
}

/** O Release do ai-memory só traz somas e como instalar: o que mudou está no CHANGELOG.md. */
async function mostrarNotas(raiz, novas) {
  const { versao } = novas.at(-1);
  let notas;
  try {
    const endereco = `https://raw.githubusercontent.com/${PROJETO}/v${versao}/CHANGELOG.md`;
    const changelog = String(await pedir(endereco, fetch));
    notas = notasDe(
      changelog,
      novas.map(r => r.versao),
    );
  } catch (e) {
    console.log(`AVISO: ${e.message}`);
  }
  if (!notas) {
    console.log('AVISO: não achei as versões novas no CHANGELOG.md; seguem as notas dos Releases.');
    for (const r of novas) console.log(`===== Notas da ${r.versao} =====\n${r.notas.replace(/\r/g, '').trim()}\n`);
    return;
  }
  const arq = join(raiz, '.compasso', 'memoria-prova', versao, 'notas.md');
  mkdirSync(join(arq, '..'), { recursive: true });
  writeFileSync(arq, `${notas.inteiro}\n`);
  console.log(`===== O que o projeto diz que mudou (o texto inteiro em ${arq}) =====\n${notas.resumo}\n`);
}

// ---------- baixar, conferir e trocar ----------

const extrairZip = (zip, pasta) =>
  // o tar do Windows abre zip; o do Git Bash, que pode estar na frente no PATH, não
  execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', pasta]);

/** Baixa o zip de uma versão, confere o sha256 com o publicado e o abre em pasta\<versão>. */
export async function baixar({ release, pasta, buscar = fetch, extrair = extrairZip, avisar = console.log }) {
  const zip = release.arquivos[ZIP];
  if (!zip) throw new Error(`A versão ${release.versao} não publicou o ${ZIP}.`);
  const endereco = zip.browser_download_url;
  if (!endereco.startsWith(`https://github.com/${PROJETO}/`)) throw new Error(`Endereço estranho: ${endereco}`);
  let publicado = /^sha256:([0-9a-f]{64})$/i.exec(zip.digest ?? '')?.[1];
  const arqSha = release.arquivos[`${ZIP}.sha256`];
  if (!publicado && arqSha)
    publicado = String(await pedir(arqSha.browser_download_url, buscar))
      .trim()
      .split(/\s+/)[0];
  if (!publicado) avisar(`AVISO: a versão ${release.versao} não publica o sha256 do zip; vale o que veio agora.`);

  const dados = await pedir(endereco, buscar);
  const soma = sha256(dados);
  if (publicado && soma !== publicado.toLowerCase())
    throw new Error(
      `O que veio de ${endereco} não confere (sha256 diferente do publicado): veio cortado ou não é o oficial.`,
    );
  const destino = join(pasta, release.versao);
  mkdirSync(destino, { recursive: true });
  writeFileSync(join(destino, ZIP), dados);
  extrair(join(destino, ZIP), destino);
  const exe = join(destino, 'ai-memory.exe');
  return { versao: release.versao, endereco, sha256_zip: soma, sha256_exe: sha256(readFileSync(exe)), exe };
}

/** Grava a versão nova inteira de uma vez; os campos vc_* e sha256_dll ficam como estão. */
function gravarFixa(raiz, { versao, endereco, sha256_zip, sha256_exe }) {
  const arq = arqFixa(raiz);
  const nova = { ...lerFixa(raiz), versao, endereco, sha256_zip, sha256_exe };
  writeFileSync(`${arq}.tmp`, `${JSON.stringify(nova, null, 2)}\n`);
  renameSync(`${arq}.tmp`, arq);
}

/** Troca a versão fixada. O que falhar antes da gravação deixa tudo como estava. */
export async function trocar({ raiz, pacote, conferirDll, ...download }) {
  const novo = pacote ?? (await baixar(download));
  conferirDll(novo.exe);
  gravarFixa(raiz, novo);
  return novo;
}

/** Aviso quando as ferramentas que compilaram o exe são mais novas que a DLL do Visual C++ que vai ao lado dele. */
export function dllAntiga(exe, vcVersao) {
  const opcional = exe.readUInt32LE(60) + 24; // cabeçalho PE: a versão do ligador da Microsoft
  const ligador = `${exe[opcional + 2]}.${exe[opcional + 3]}`;
  if (comparaVersao(ligador, numeros(vcVersao).slice(0, 2).join('.')) <= 0) return '';
  return (
    `AVISO: o ai-memory.exe foi compilado com o Visual C++ ${ligador} e a DLL fixada é a ${vcVersao}. ` +
    'Troque os campos vc_* e sha256_dll em nucleo\\memoria-versao.json (docs\\instalador.md).'
  );
}

const powershell = (raiz, script, ...args) => {
  const opcoes = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(raiz, script), ...args];
  return ['powershell', opcoes, { env: comum.paraPowershell() }];
};

/** A conferência de DLLs é a do instalador.ps1, com a DLL que o compasso leva ao lado do exe. */
function conferirDll(raiz, exe) {
  const dll = join(raiz, 'nucleo', 'bin', 'memoria', 'vcruntime140.dll');
  if (!existsSync(dll)) execFileSync(...powershell(raiz, 'memoria.ps1'));
  copyFileSync(dll, join(exe, '..', 'vcruntime140.dll'));
  const [programa, args, opcoes] = powershell(raiz, 'instalador.ps1', '-ConferirPrograma', exe);
  const r = spawnSync(programa, args, { ...opcoes, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`O ${exe} não passou na conferência de DLLs:\n${r.stdout}${r.stderr}`);
}

// ---------- o que um programa oferece ----------

/** As opções do config.toml, "seção.nome" → valor, inclusive as que o programa traz comentadas com o padrão. */
export function opcoesDoConfig(texto) {
  const opcoes = {};
  let secao = '';
  for (const linha of texto.split(/\r?\n/)) {
    const titulo = /^\s*#?\s*\[([A-Za-z0-9_.-]+)\]\s*(#.*)?$/.exec(linha);
    if (titulo) {
      secao = `${titulo[1]}.`;
      continue;
    }
    const par = /^\s*#?\s*([a-z][a-z0-9_]*)\s*=\s*("[^"]*"|'[^']*'|\[.*\]|\[|\{.*\}|-?\d[\d_.]*|true|false)/.exec(
      linha,
    );
    if (!par) continue;
    const nome = secao + par[1];
    // o segredo que o init sorteia muda a cada pasta
    const valor = /^"[0-9a-f]{32,}"$/.test(par[2]) ? '(sorteado)' : par[2];
    const antes = opcoes[nome]?.split(' | ') ?? [];
    opcoes[nome] = [...new Set([...antes, valor])].sort().join(' | ');
  }
  return opcoes;
}

/** Os comandos e, em cada um, as opções e os valores que a ajuda lista. */
function ajuda(rodar, caminho = [], achados = {}) {
  const texto = rodar([...caminho, '--help']);
  const opcoes = [...texto.matchAll(/^ {2,}(?:-\w, )?(--[a-z0-9-]+)/gm)].map(m => m[1]);
  const valores = [...texto.matchAll(/^ {10,}- ([a-z0-9-]+):/gm)].map(m => `valor:${m[1]}`);
  achados[caminho.join(' ') || '(geral)'] = [...new Set([...opcoes, ...valores])];
  const comandos = /^Commands:\r?\n((?: .*\r?\n|\r?\n {3,}.*\r?\n)+)/m.exec(texto)?.[1] ?? '';
  for (const [, nome] of comandos.matchAll(/^ {2}([a-z][a-z0-9-]*)/gm)) {
    if (nome !== 'help' && caminho.length < 3) ajuda(rodar, [...caminho, nome], achados);
  }
  return achados;
}

/** As ferramentas do MCP e os parâmetros de cada uma, pelo servidor do programa na entrada e saída padrão. */
function ferramentas(exe, args, env) {
  return new Promise((ok, falha) => {
    const p = spawn(exe, args, { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const prazo = setTimeout(() => acabar(new Error('o programa não respondeu a lista de ferramentas')), 30000);
    const achadas = {};
    let resto = '';
    let id = 1;
    function acabar(erro) {
      clearTimeout(prazo);
      p.kill();
      p.once('close', () => (erro ? falha(erro) : ok(achadas)));
    }
    const mandar = m => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    const listar = cursor => mandar({ id: ++id, method: 'tools/list', params: cursor ? { cursor } : {} });
    p.on('error', falha);
    p.stdout.setEncoding('utf8').on('data', pedaco => {
      const linhas = (resto + pedaco).split('\n');
      resto = linhas.pop();
      for (const linha of linhas.filter(Boolean)) {
        const m = JSON.parse(linha);
        if (m.error) return acabar(new Error(`o MCP do programa recusou: ${m.error.message}`));
        if (m.id === 1) {
          mandar({ method: 'notifications/initialized' });
          listar();
        } else if (m.id === id) {
          for (const t of m.result.tools) {
            const obrigatorios = new Set(t.inputSchema?.required ?? []);
            achadas[t.name] = Object.keys(t.inputSchema?.properties ?? {}).map(n =>
              obrigatorios.has(n) ? `${n}*` : n,
            );
          }
          if (m.result.nextCursor) listar(m.result.nextCursor);
          else return acabar();
        }
      }
    });
    const clientInfo = { name: 'compasso', version: '1' };
    mandar({ id, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo } });
  });
}

function skills(rodar, pasta) {
  rodar(['install-skills', '--target-dir', pasta]);
  return Object.fromEntries(
    readdirSync(pasta).map(nome => {
      const arquivos = readdirSync(join(pasta, nome), { recursive: true, withFileTypes: true }).filter(e => e.isFile());
      const textos = arquivos.map(e => readFileSync(join(e.parentPath, e.name), 'utf8')).sort();
      return [nome, sha256(textos.join('\0'))];
    }),
  );
}

/** Os eventos que o instalador do programa liga no Claude Code. */
export function eventos(saida) {
  const { hooks } = JSON.parse(saida.slice(saida.indexOf('\n{'), saida.lastIndexOf('}') + 1));
  return Object.fromEntries(
    Object.entries(hooks).map(([evento, grupos]) => {
      const h = grupos[0].hooks[0];
      const qual = h.args?.[h.args.indexOf('--event') + 1] ?? '';
      return [evento, `${qual}, até ${h.timeout} s${h.async ? ', sem segurar o turno' : ''}`];
    }),
  );
}

/** Pergunta ao próprio programa o que ele tem, numa pasta e num perfil temporários e sem rede. */
async function sondar(exe, temp) {
  const pasta = join(temp, 'sonda'); // a mesma para as duas versões: os caminhos não contam como diferença
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(join(pasta, 'casa'), { recursive: true });
  const env = comum.isolado(join(pasta, 'casa'), {
    AI_MEMORY_SERVER_URL: 'http://127.0.0.1:9',
    HTTP_PROXY: 'http://127.0.0.1:9',
    HTTPS_PROXY: 'http://127.0.0.1:9',
  });
  const dados = join(pasta, 'dados');
  const rodar = args =>
    execFileSync(exe, ['--data-dir', dados, ...args], {
      cwd: pasta,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60000,
      windowsHide: true,
    });
  rodar(['init']);
  const config = join(pasta, 'sem-rede.toml');
  writeFileSync(config, 'embedding_provider = "none"\nbackfill_on_start = false\n');
  const servir = ['--data-dir', dados, '--config', config, 'serve', '--transport', 'stdio'];
  return {
    ferramentas: await ferramentas(exe, servir, env),
    skills: skills(rodar, join(pasta, 'skills')),
    eventos: eventos(rodar(['install-hooks', '--agent', 'claude-code'])),
    opcoes: opcoesDoConfig(readFileSync(join(dados, 'config.toml'), 'utf8')),
    comandos: ajuda(rodar),
  };
}

const TITULOS = {
  ferramentas: 'Ferramentas do MCP (* = parâmetro obrigatório)',
  skills: 'Skills',
  eventos: 'Eventos do Claude Code',
  opcoes: 'Opções do config.toml (com o valor que o programa mostra: o padrão ou um exemplo)',
  comandos: 'Comandos e opções da ajuda',
};

/** O que surgiu, sumiu e mudou entre o que as duas versões oferecem, e o que alguém precisa decidir. */
export function comparar(antes, depois) {
  const secoes = [];
  const decidir = [];
  for (const [chave, titulo] of Object.entries(TITULOS)) {
    const [a, d] = [antes[chave], depois[chave]];
    const linhas = [];
    for (const nome of Object.keys({ ...a, ...d }).sort()) {
      const [x, y] = [a[nome], d[nome]];
      if (x === undefined) linhas.push(`  surgiu  ${nome}${descrever(chave, y)}`);
      else if (y === undefined) linhas.push(`  sumiu   ${nome}`);
      else if (String(x) !== String(y)) linhas.push(`  mudou   ${nome}${diferenca(chave, x, y)}`);
      if (chave !== 'comandos' && (x === undefined || y === undefined))
        decidir.push(`${x === undefined ? 'surgiu' : 'sumiu'} em ${titulo.split(' (')[0]}: ${nome}`);
    }
    secoes.push(`${titulo}\n${linhas.join('\n') || '  nada mudou'}`);
  }
  return { secoes, decidir };
}

const descrever = (chave, valor) => {
  if (chave === 'skills') return '';
  return Array.isArray(valor) ? ` (${valor.join(' ')})` : ` = ${valor}`;
};

function diferenca(chave, x, y) {
  if (chave === 'skills') return ' (o texto dela mudou)';
  if (!Array.isArray(x)) return `: ${x} → ${y}`;
  // o * de obrigatório não faz um parâmetro novo
  const nome = v => v.replace(/\*$/, '');
  const tem = (lista, v) => lista.some(w => nome(w) === nome(v));
  const partes = [
    ['ganhou', y.filter(v => !tem(x, v))],
    ['perdeu', x.filter(v => !tem(y, v))],
    ['passou a exigir', y.filter(v => v.endsWith('*') && x.includes(nome(v))).map(nome)],
    ['deixou de exigir', x.filter(v => v.endsWith('*') && y.includes(nome(v))).map(nome)],
  ].flatMap(([verbo, lista]) => (lista.length ? [`${verbo} ${lista.join(' ')}`] : []));
  return `: ${partes.join('; ') || 'mesma lista, em outra ordem'}`;
}

// ---------- as provas ----------

/** Uma pasta temporária que não saiu não pode esconder o resultado das provas. */
function apagar(pasta) {
  try {
    rmSync(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (e) {
    console.log(`Não consegui apagar ${pasta} (${e.code}): há processo da prova aberto? Apague depois.`);
  }
}

const claudeExe = () =>
  [
    process.env.CLAUDE_EXE,
    join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe'),
  ].find(c => c && existsSync(c));

/** Os roteiros do Claude precisam rodar fora do perfil de quem prova: lá em cima há CLAUDE.md e .ai-memory.toml dele. */
function unidade(pasta) {
  for (const letra of 'ZYXWVUTSRQ') {
    if (!existsSync(`${letra}:\\`) && spawnSync('subst', [`${letra}:`, pasta]).status === 0) return `${letra}:`;
  }
  throw new Error('Não achei letra de unidade livre para o subst.');
}

function passo(nome, logs, [programa, args, opcoes = {}], minutos = 6) {
  const de = Date.now();
  process.stdout.write(`  ... ${nome}\n`);
  const r = spawnSync(programa, args, {
    ...opcoes,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    timeout: minutos * 60000,
  });
  const saida = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
  const log = join(logs, `${nome.split(':')[0].replace(/[^\p{L}\d]+/gu, '-')}.log`);
  writeFileSync(log, saida);
  const passou = r.status === 0;
  console.log(`  ${passou ? 'passou' : 'FALHOU'}  ${nome} (${Math.round((Date.now() - de) / 1000)} s)`);
  if (!passou) console.log(`${saida.trim().split('\n').slice(-30).join('\n')}\n  inteiro em ${log}`);
  for (const linha of saida.split('\n').filter(l => l.startsWith('VOLTAR'))) console.log(`          ${linha}`);
  return passou;
}

/** A versão de onde a memória de quem usa vem: a fixada no último commit ou, se é a mesma, a publicada antes dela. */
async function anterior(raiz) {
  const { versao } = lerFixa(raiz);
  const r = spawnSync('git', ['show', 'HEAD:nucleo/memoria-versao.json'], { cwd: raiz, encoding: 'utf8' });
  const noGit = r.status === 0 ? JSON.parse(r.stdout).versao : versao;
  const lista = await finais(noGit);
  if (noGit !== versao) return lista.find(v => v.versao === noGit);
  return lista.filter(v => comparaVersao(v.versao, versao) < 0).at(-1);
}

/** Roda tudo o que prova a versão fixada. antes = o ai-memory.exe da versão anterior. Devolve se passou. */
function provar(raiz, antes, temp) {
  const fixa = lerFixa(raiz);
  const logs = join(raiz, '.compasso', 'memoria-prova', fixa.versao);
  const programa = join(temp, 'programa');
  const nucleo = join(raiz, 'nucleo');
  mkdirSync(logs, { recursive: true });
  mkdirSync(programa, { recursive: true });
  console.log(`\nProvas da ${fixa.versao} (10 a 15 minutos; o registro de cada uma fica em ${logs})`);

  if (!passo('baixar o programa fixado (memoria.ps1)', logs, powershell(raiz, 'memoria.ps1'))) return false;
  const lista = readFileSync(join(nucleo, 'THIRD_PARTY_LICENSES_AI_MEMORY'), 'utf8');
  let tudo = true;
  if (!lista.includes(`ai-memory ${fixa.versao}, sha256 do exe ${fixa.sha256_exe}`)) {
    tudo = passo(
      'refazer as licenças (node licencas.mjs, pede cargo)',
      logs,
      [process.execPath, ['licencas.mjs'], { cwd: raiz }],
      15,
    );
  }
  const compilar = ['go', ['build', '-o', join(programa, 'nucleo.exe'), '.'], { cwd: nucleo }];
  if (!passo('compilar o servidor', logs, compilar)) return false;
  const memoria = join(programa, 'memoria');
  mkdirSync(memoria, { recursive: true });
  for (const a of ['ai-memory.exe', 'vcruntime140.dll'])
    copyFileSync(join(nucleo, 'bin', 'memoria', a), join(memoria, a));
  copyFileSync(join(memoria, 'vcruntime140.dll'), join(antes, '..', 'vcruntime140.dll'));

  const real = { ...process.env, COMPASSO_MEMORIA_REAL: '1' };
  const testes = ['go', ['test', '-count=1', './...'], { cwd: nucleo, env: real }];
  tudo = passo('testes do servidor, com o programa real', logs, testes, 15) && tudo;
  const node = (roteiro, env) => [process.execPath, ['--no-warnings', join(raiz, 'memoria-prova', roteiro)], { env }];
  const banco = { ...process.env, ANTES: antes, DEPOIS: join(memoria, 'ai-memory.exe') };
  tudo = passo('banco: a memória da versão anterior abre na fixada', logs, node('banco.js', banco)) && tudo;
  return comClaude(raiz, programa, logs, node) && tudo;
}

function comClaude(raiz, programa, logs, node) {
  const claude = claudeExe();
  const falta = [
    !claude && 'o claude.exe (instale o Claude Code ou aponte CLAUDE_EXE)',
    !existsSync(join(raiz, 'app', 'node_modules', 'node-pty')) && 'o app\\node_modules (rode npm ci em app)',
  ].filter(Boolean);
  if (falta.length) {
    console.log(`  FALHOU  vazamento, recado e fluxo não rodaram: falta ${falta.join(' e ')}.`);
    return false;
  }
  const base = mkdtempSync(join(tmpdir(), 'memoria-prova-'));
  const letra = unidade(base);
  try {
    const env = { ...process.env, PROGRAMA: programa, BASE: `${letra}\\`, CLAUDE_EXE: claude };
    let tudo = true;
    for (const [roteiro, nome] of [
      ['vazamento.js', 'vazamento: nada do que as ferramentas mostram fica gravado'],
      ['recado.js', 'recado: entre conversas, preferências e skills'],
      ['fluxo.js', 'fluxo: um projeto do começo ao fim'],
    ]) {
      tudo = passo(nome, logs, node(roteiro, env)) && tudo;
    }
    return tudo;
  } finally {
    spawnSync('subst', [letra, '/D']);
    apagar(base);
  }
}

// ---------- o comando ----------

/** O aviso da rotina publicar versão: nunca reprova, nem quando não consegue conferir. */
export async function avisar({ raiz = RAIZ, buscar = fetch, dizer = console.log } = {}) {
  const marca = process.env.GITHUB_ACTIONS ? '::warning title=ai-memory::' : 'AVISO: ';
  try {
    const { versao } = lerFixa(raiz);
    const nova = depoisDe(await finais(versao, buscar), versao).at(-1);
    if (nova)
      dizer(`${marca}Há o ai-memory ${nova.versao} e o compasso leva o ${versao}. Ver: node atualizar-memoria.mjs`);
    else dizer(`O ai-memory ${versao} é o mais novo.`);
  } catch (e) {
    dizer(`${marca}Não consegui ver se há ai-memory mais novo. ${e.message}`);
  }
}

async function mostrar(raiz, temp) {
  const fixa = lerFixa(raiz);
  const lista = await finais(fixa.versao);
  const novas = depoisDe(lista, fixa.versao);
  if (!novas.length) {
    console.log(`O ai-memory ${fixa.versao}, fixado no compasso, já é a versão mais nova.`);
    return {};
  }
  const nova = novas.at(-1);
  console.log(`Fixada: ${fixa.versao}. Mais nova: ${nova.versao}.\n`);
  await mostrarNotas(raiz, novas);

  const atual = lista.find(r => r.versao === fixa.versao);
  if (!atual) throw new Error(`Não achei a versão fixada, ${fixa.versao}, entre as publicadas.`);
  const antes = await baixar({ release: atual, pasta: temp });
  if (antes.sha256_zip !== fixa.sha256_zip || antes.sha256_exe !== fixa.sha256_exe)
    throw new Error(
      `O zip publicado da ${fixa.versao} não é o fixado em memoria-versao.json: confira antes de seguir.`,
    );
  const pacote = await baixar({ release: nova, pasta: temp });
  for (const p of [antes, pacote]) conferirDll(raiz, p.exe);

  const { secoes, decidir } = comparar(await sondar(antes.exe, temp), await sondar(pacote.exe, temp));
  console.log(`===== O que muda para nós (${fixa.versao} → ${nova.versao}) =====\n${secoes.join('\n\n')}\n`);
  const aviso = dllAntiga(readFileSync(pacote.exe), fixa.vc_versao);
  if (aviso) console.log(aviso);
  return { antes, pacote, decidir };
}

const listarDecidir = decidir =>
  console.log(
    `\nDecidir (o compasso não libera sozinho: as listas estão em nucleo\\memoria_ligar.go e a configuração em ` +
      `nucleo\\memoria.go):\n${decidir.map(d => `  - ${d}`).join('\n') || '  nada'}`,
  );

async function principal(acao, raiz, temp) {
  if (acao === '--avisar') return avisar({ raiz });
  if (!['', '--trocar', '--provar'].includes(acao))
    throw new Error('Uso: node atualizar-memoria.mjs [--trocar | --provar | --avisar]');

  let antes, decidir;
  if (acao === '--provar') antes = await baixar({ release: await anterior(raiz), pasta: temp });
  else {
    const visto = await mostrar(raiz, temp);
    if (!visto.pacote) return;
    ({ antes, decidir } = visto);
    if (acao === '') {
      listarDecidir(decidir);
      console.log('\nNada foi mudado. Para trocar e provar: node atualizar-memoria.mjs --trocar');
      return;
    }
    await trocar({ raiz, pacote: visto.pacote, conferirDll: exe => conferirDll(raiz, exe) });
    console.log(`Trocado em nucleo\\memoria-versao.json: ${visto.pacote.versao}.`);
    // dito antes das provas: interrompidas, a troca fica feita
    console.log(
      'Para desfazer: git checkout -- nucleo/memoria-versao.json nucleo/THIRD_PARTY_LICENSES_AI_MEMORY ' +
        'nucleo/THIRD_PARTY_LICENSES app/THIRD_PARTY_LICENSES',
    );
  }
  const passou = provar(raiz, antes.exe, temp);
  if (decidir) listarDecidir(decidir);
  console.log(
    passou
      ? '\nAs provas passaram. Para seguir: resolva o que há em "decidir" e olhe o git diff.'
      : '\nNÃO SIGA: há prova que falhou.',
  );
  if (!passou) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const temp = mkdtempSync(join(tmpdir(), 'atualizar-memoria-'));
  try {
    await principal(process.argv[2] ?? '', RAIZ, temp);
  } catch (e) {
    console.error(`Não terminei: ${e.message}`);
    process.exitCode = 1;
  } finally {
    apagar(temp);
  }
}
