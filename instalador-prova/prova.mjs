// Prova do instalador (docs\instalador.md): abre o compasso com um Claude de mentira (claude-falso.mjs), faz um ajudante
// entregar e confere o que sobra. Cada conferência sai com nome, resultado e motivo; alguma falhou, o código de saída é 1.
//   node instalador-prova\prova.mjs abrir <pasta win-unpacked> [--saida <pasta>]
//       só abre e confere, com usuário (com acento) e porta temporários; as janelas ficam fora da tela (mesa.ps1)
//   node instalador-prova\prova.mjs instalado "<Compasso Setup.exe>" [--saida <pasta>]
//       instala, abre, confere e desinstala neste computador: só no GitHub Actions
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

const emActions = process.env.GITHUB_ACTIONS === 'true';
const { values: opcoes, positionals } = parseArgs({
  allowPositionals: true,
  options: { saida: { type: 'string' } },
});
const [modo, alvo] = positionals;
const sair = (texto, codigo) => {
  console.error(texto);
  process.exit(codigo);
};
if (!['abrir', 'instalado'].includes(modo) || !alvo)
  sair('Uso: node instalador-prova\\prova.mjs abrir <win-unpacked> | instalado <Compasso Setup.exe> [--saida <pasta>]', 2);
if (modo === 'instalado' && !emActions)
  sair(
    'Recusado: "instalado" instala e desinstala o compasso no computador em que roda, e por isso só roda no GitHub ' +
      'Actions (GITHUB_ACTIONS=true). Aqui, use: node instalador-prova\\prova.mjs abrir <pasta win-unpacked>',
    1,
  );

// o powershell 5 herdaria o PSModulePath do 7 e perderia comandos
const envPs = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));

// Fora do Actions, o roteiro inteiro roda numa área de trabalho própria do Windows, para não pegar o foco de ninguém.
if (!emActions && !process.env.PROVA_LINHA) {
  // barra no fim (o Tab do PowerShell põe) escaparia a aspa
  const PROVA_LINHA = [process.execPath, ...process.argv.slice(1)].map(a => `"${a.replace(/(\\+)$/, '$1$1')}"`).join(' ');
  const mesa = path.join(import.meta.dirname, 'mesa.ps1');
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', mesa], {
    stdio: 'inherit',
    env: { ...envPs(), PROVA_LINHA },
  });
  process.exit(r.status ?? 1);
}

const ps = script =>
  execFileSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], {
    encoding: 'utf8',
    env: envPs(),
    maxBuffer: 1 << 26,
  }).trim();
const dorme = ms => new Promise(r => setTimeout(r, ms));
const ler = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

// ---- pastas, usuário e porta ----
// Usuário e pastas com acento, sempre: é onde o caminho se estraga (header, console, código de página).
const e = process.env;
// native: o TEMP do GitHub vem no formato curto (RUNNER~1), que não bate com o caminho dos processos
const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'prova compasso é '));
const saida = path.resolve(opcoes.saida ?? `${base} saida`);
fs.mkdirSync(saida, { recursive: true });
const casa = modo === 'instalado' ? e.USERPROFILE : path.join(base, 'João da Silva');
const appData = modo === 'instalado' ? e.APPDATA : path.join(casa, 'AppData', 'Roaming');
const localAppData = modo === 'instalado' ? e.LOCALAPPDATA : path.join(casa, 'AppData', 'Local');
fs.mkdirSync(appData, { recursive: true });
const inst = path.join(localAppData, 'Programs', 'Compasso');
const exe = path.join(inst, 'Compasso.exe');
const projeto = path.join(casa, 'Compasso', 'Meu projeto');
const dados = path.join(casa, '.compasso');
const dirFalso = path.join(base, 'claude falso');
const logFalso = path.join(dirFalso, 'claude.log');
fs.mkdirSync(dirFalso);
fs.copyFileSync(path.join(import.meta.dirname, 'claude-falso.mjs'), path.join(dirFalso, 'claude-falso.mjs'));
fs.writeFileSync(path.join(dirFalso, 'claude.cmd'), `@"${process.execPath}" "%~dp0claude-falso.mjs" %*\r\n`);

const portaLivre = () =>
  new Promise(ok => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
// instalado, o clique é o de verdade, sem argumento: a porta é a do compasso
const porta = modo === 'instalado' ? 7777 : await portaLivre();
/** Um GET ao servidor, como o app faz: com a chave que ele deixa na pasta dele. */
const doServidor = async rota => {
  const headers = { 'X-Compasso-Chave': ler(path.join(dados, `servidor-${porta}.chave`)) };
  return (await fetch(`http://127.0.0.1:${porta}${rota}`, { headers })).json();
};
const argsClique = modo === 'instalado' ? [] : ['-porta', String(porta)];

// O computador de quem não programa: nada de Go, Node, npm ou Git no PATH.
const sr = e.SystemRoot;
const env = {
  ...Object.fromEntries(
    ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramData', 'ProgramFiles', 'NUMBER_OF_PROCESSORS']
      .filter(k => e[k])
      .map(k => [k, e[k]]),
  ),
  PATH: `${sr}\\System32;${sr};${sr}\\System32\\Wbem;${sr}\\System32\\WindowsPowerShell\\v1.0`,
  USERPROFILE: casa,
  APPDATA: appData,
  LOCALAPPDATA: localAppData,
  TEMP: base,
  TMP: base,
  COMPASSO_APP_CLAUDE: path.join(dirFalso, 'claude.cmd'),
};

// ---- conferências ----
const feitas = [];
/** Falha para a sequência: o que vem depois depende do que falhou. */
async function conferir(nome, f) {
  try {
    await f();
    feitas.push({ nome, motivo: '' });
    console.log(`ok     ${nome}`);
  } catch (x) {
    const motivo = String(x.message).replace(/\s+/g, ' ').slice(0, 600);
    feitas.push({ nome, motivo });
    console.log(`FALHOU ${nome}: ${motivo}`);
    throw x;
  }
}
const exigir = (certo, motivo) => {
  if (!certo) throw new Error(motivo);
};
/** Espera f devolver algo verdadeiro. O erro de dentro só aparece se o prazo acabar. */
async function ate(que, f, ms = 30000) {
  let ultimo = '';
  for (const fim = Date.now() + ms; Date.now() < fim; await dorme(200)) {
    try {
      const r = await f();
      if (r) return r;
    } catch (x) {
      ultimo = ` (${x.message})`;
    }
  }
  throw new Error(`em ${ms / 1000} s não aconteceu: ${que}${ultimo}`);
}
/** Uma linha do claude.log. Um ERRO do Claude de mentira acaba a espera na hora. */
async function noLog(que, re) {
  const r = await ate(que, () => /^.*ERRO: .*$/m.exec(ler(logFalso))?.[0] ?? re.test(ler(logFalso)));
  exigir(r === true, r);
}

// ---- processos: só os desta prova ----
const vistos = new Map(); // pid -> hora de criação, para achar quem ficou órfão
function meus() {
  const todos = JSON.parse(
    ps(
      "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,@{n='c';e={$_.CreationDate.Ticks}})",
    ),
  );
  const minusculo = t => (t ?? '').toLowerCase();
  const meu = p =>
    p.ProcessId !== process.pid &&
    (minusculo(p.ExecutablePath).startsWith(minusculo(inst) + '\\') ||
      minusculo(p.CommandLine).includes(minusculo(dirFalso)) ||
      vistos.get(p.ProcessId) === p.c);
  const ids = new Map(todos.filter(meu).map(p => [p.ProcessId, p]));
  for (let n = -1; n !== ids.size; ) {
    n = ids.size;
    // filho nasce depois do pai: sem isto, um PID reaproveitado traria processo alheio
    for (const p of todos) if (p.c >= ids.get(p.ParentProcessId)?.c) ids.set(p.ProcessId, p);
  }
  for (const p of ids.values()) vistos.set(p.ProcessId, p.c);
  return [...ids.values()];
}
const nomes = l => l.map(p => `${p.Name} (${p.ProcessId})`).join(', ');
/** O Electron que o nucleo abriu; os de apoio dele levam --type=. */
const apps = () => meus().filter(p => p.ExecutablePath === exe && / --nucleo /.test(p.CommandLine) && !/--type=/.test(p.CommandLine));
function encerrar() {
  for (const p of meus()) {
    console.log(`encerrando o que a prova abriu: ${p.Name} (${p.ProcessId})`);
    try {
      process.kill(p.ProcessId);
    } catch {
      /* já saiu */
    }
  }
}

/** Abre e espera sair com 0. Sem canais: o desinstalador deixa uma cópia rodando, que os seguraria abertos. */
const rodar = (arquivo, args, ms, opcoes) =>
  new Promise((ok, erro) => {
    const p = spawn(arquivo, args, { ...opcoes, stdio: 'ignore' });
    const nome = path.basename(arquivo);
    const prazo = setTimeout(() => erro(new Error(`o ${nome} não saiu em ${ms / 1000} s (caixa de erro aberta?)`)), ms);
    p.on('error', erro);
    p.on('exit', codigo => {
      clearTimeout(prazo);
      if (codigo === 0) ok();
      else erro(new Error(`o ${nome} saiu com ${codigo}`));
    });
    p.unref();
  });
/** Um clique no programa: ele chama o nucleo e sai. */
const clique = () => rodar(exe, argsClique, 30000, { env, cwd: base });

// ---- a janela, pelo depurador do processo principal ----
let ws;
const esperas = new Map();
let pedidos = 0;
const noMain = expression =>
  new Promise((ok, erro) => {
    const id = ++pedidos;
    const prazo = setTimeout(() => erro(new Error('a janela não respondeu em 15 s')), 15000);
    esperas.set(id, r => {
      clearTimeout(prazo);
      if (r.exceptionDetails) erro(new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
      else ok(r.result.value);
    });
    const params = { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true };
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params }));
  });
const janelas = "require('electron').BrowserWindow.getAllWindows()";
// cada projeto é uma página por cima da Home, que é a da própria janela
const pagina = `(w => w.contentView.children.findLast(v => v.webContents && v.getVisible()) ?? w)(${janelas}[0]).webContents`;
const naPagina = js => noMain(`${pagina}.executeJavaScript(${JSON.stringify(js)})`);
const botao = texto => `[...document.querySelectorAll('button')].find(b => b.textContent === '${texto}' && !b.disabled)`;
const noTerminal = texto =>
  ate(`"${texto}" aparecer num terminal da tela`, () =>
    naPagina(`[...document.querySelectorAll('.xterm-rows')].some(x => x.innerText.includes('${texto}'))`),
  );
const clicar = texto =>
  ate(`o botão "${texto}" acender`, () => naPagina(`(b => (b?.click(), !!b))(${botao(texto)})`));

async function ligar(pid) {
  process._debugProcess(pid);
  const alvos = await ate('o depurador da janela responder', async () => (await fetch('http://127.0.0.1:9229/json')).json());
  ws = new WebSocket(alvos[0].webSocketDebuggerUrl);
  await new Promise((ok, erro) => {
    ws.onopen = ok;
    ws.onerror = () => erro(new Error('não conectei no depurador da janela'));
  });
  ws.onmessage = x => {
    const r = JSON.parse(x.data);
    esperas.get(r.id)?.(r.result);
  };
  exigir((await noMain('process.pid')) === pid, 'a porta 9229 é de outro programa: feche o depurador do Node que está aberto');
}
async function foto(nome) {
  await dorme(1000); // fora da tela, a janela desenha cerca de um quadro por segundo
  const png = await noMain(`${pagina}.capturePage().then(i => i.toPNG().toString('base64'))`);
  fs.writeFileSync(path.join(saida, nome), Buffer.from(png, 'base64'));
}

// ---- abrir e conferir (o programa já está na pasta) ----
async function abrirEConferir() {
  await conferir('sem Go, Node, npm e Git no PATH', () => {
    const achados = ['go', 'node', 'npm', 'git', 'claude'].filter(p => {
      const r = spawnSync(`${sr}\\System32\\where.exe`, [p], { env, cwd: base });
      return r.status === 0;
    });
    exigir(!achados.length, `ainda no PATH: ${achados.join(', ')}`);
  });
  await conferir('abre pelo Compasso.exe', async () => {
    await clique();
    const app = await ate('a janela do app abrir', () => apps()[0]);
    await ligar(app.ProcessId);
  });
  await conferir('com o Claude e a conta em ordem, abre na Home, sem agente', async () => {
    await ate('a Home sem projeto', () => naPagina("/Vamos começar[\\s\\S]*Abrir pasta/.test(document.getElementById('home')?.innerText)"));
    await foto('1-home.png');
    exigir(!/VIVO/.test(ler(logFalso)), 'um agente abriu sozinho');
  });
  await conferir('pasta nova: nada é gravado antes do ok', async () => {
    fs.mkdirSync(projeto, { recursive: true });
    // o seletor é do Windows, e o depurador não alcança: responde por ele
    const resposta = JSON.stringify({ canceled: false, filePaths: [projeto] });
    await noMain(`void (require('electron').dialog.showOpenDialog = async () => (${resposta}))`);
    await clicar('Abrir pasta');
    await ate('o que vai ser gravado', () => naPagina("document.getElementById('home').innerText.includes('.mcp.json')"));
    await foto('2-pasta-nova.png');
    exigir(!fs.readdirSync(projeto).length, `gravou antes do ok: ${fs.readdirSync(projeto)}`);
    await clicar('Gravar e abrir');
    await ate('o projeto abrir no Início', () => naPagina("!!document.getElementById('inicio-pedido')?.offsetParent"));
    exigir(!/VIVO/.test(ler(logFalso)), 'um agente abriu sem pedido');
  });
  await conferir('missão com orquestrador de mentira', async () => {
    await naPagina(
      "(e => { e.value = 'Site da loja'; e.dispatchEvent(new Event('input', { bubbles: true })); })(document.getElementById('inicio-pedido'))",
    );
    await clicar('Começar');
    await noLog('o orquestrador de mentira abrir na pasta', /\[orquestrador\] CLAUDE FALSO VIVO em .*Meu projeto/);
    await noTerminal('CLAUDE FALSO');
  });
  await conferir('um ajudante delegado e entregue', async () => {
    await noLog('o ajudante entregar', /\[ajudante\] Entregue \(done\)/);
    const arvore = await doServidor(`/api/arvore?projeto=${encodeURIComponent(projeto)}`);
    const m = arvore.missoes?.[0];
    const papeis = m?.agentes.map(a => `${a.codigo} ${a.papel} ${a.estado}`).join(', ');
    exigir(m?.agentes.some(a => a.papel === 'ajudante'), `o servidor não registrou o ajudante: ${papeis}`);
    exigir(m.tasks[0]?.resumo?.includes('ajudante de mentira'), `o servidor não registrou a entrega: ${JSON.stringify(m.tasks)}`);
  });
  await conferir('a memória é a do compasso, e os dois agentes abrem com ela', async () => {
    let v;
    await ate('GET /api/memoria responder "nossa"', async () => {
      v = await doServidor('/api/memoria');
      return v.modo === 'nossa';
    }).catch(x => {
      throw new Error(`${x.message}; veio ${JSON.stringify(v)}`);
    });
    exigir(v.pasta === path.join(dados, 'memoria'), `os dados da memória estão em ${v.pasta}`);
    for (const papel of ['orquestrador', 'ajudante'])
      await noLog(`o ${papel} de mentira consultar a memória`, new RegExp(`\\[${papel}\\] MEMÓRIA OK`));
  });
  await conferir('a memória carrega a DLL do pacote, e não a do Windows', () => {
    const pasta = path.join(inst, 'resources', 'nucleo', 'memoria').toLowerCase();
    const abertos = meus().filter(p => p.Name === 'ai-memory.exe');
    exigir(abertos.length, 'nenhum ai-memory.exe aberto');
    const dlls = JSON.parse(
      ps(
        `ConvertTo-Json -Compress @(Get-Process -Id ${abertos.map(p => p.ProcessId)} | ForEach-Object { $_.Modules } | ` +
          "Where-Object ModuleName -eq 'vcruntime140.dll' | ForEach-Object FileName)",
      ),
    );
    exigir(dlls.length === abertos.length, `${abertos.length} ai-memory.exe e ${dlls.length} vcruntime140.dll carregadas`);
    for (const f of [...abertos.map(p => p.ExecutablePath), ...dlls])
      exigir(path.dirname(f).toLowerCase() === pasta, `veio de fora do pacote: ${f}`);
    console.log(`       ${dlls[0]}`);
  });
  await conferir('o orquestrador é acordado pelo aviso', async () => {
    await noLog('o aviso acordar o orquestrador e ele ler a entrega', /FIM DO ORQUESTRADOR/);
    const log = ler(logFalso);
    exigir(/ORQUESTRADOR ACORDADO: [\s\S]*entreg/i.test(log), 'o aviso não fala da entrega');
    exigir(/# Resultado — 001[\s\S]*ajudante de mentira/.test(log), 'o c-result não trouxe a entrega do ajudante');
    await noTerminal('ORQUESTRADOR ACORDADO');
    await foto('3-entregue.png');
  });
  await conferir('segundo clique volta para a janela, sem abrir outra', async () => {
    await noMain(`${janelas}[0].minimize()`);
    await clique();
    await ate('a janela voltar', () => noMain(`!${janelas}[0].isMinimized()`));
    await ate('sobrar um app só', () => apps().length === 1);
    exigir((await noMain(`${janelas}.length`)) === 1, 'abriu outra janela');
    exigir(ler(logFalso).match(/\[orquestrador\] CLAUDE FALSO VIVO/g).length === 1, 'abriu outro orquestrador');
  });
  await conferir('fechar avisa quantos processos vão encerrar', async () => {
    await noMain(`${janelas}[0].close()`);
    await ate('o aviso de fechar', () =>
      naPagina(
        "(d => !!d && d.querySelector('h2').textContent === 'Tem certeza que deseja sair do compasso?'" +
          " && d.querySelector('p').textContent.startsWith('1 orquestrador')" +
          " && /^Encerrar \\d+ processos?$/.test(d.querySelector('[type=submit]').textContent))" +
          "(document.querySelector('dialog[open]'))",
      ),
    );
    await foto('4-fechar.png');
  });
  await conferir('fechar não deixa processo', async () => {
    const antes = meus();
    exigir(antes.length > 1, 'não achei os processos do compasso: esta conferência não vale');
    exigir(antes.some(p => p.Name === 'ai-memory.exe'), 'a memória já não estava aberta: esta conferência não vale');
    await naPagina(`void setTimeout(() => document.querySelector('dialog[open] [type="submit"]').click(), 200)`);
    ws.close(); // com o depurador ligado, o processo não sai
    ws = undefined;
    let sobra;
    await ate('os processos saírem', () => !(sobra = meus()).length).catch(x => {
      throw new Error(`${x.message}; sobraram: ${nomes(sobra)}`);
    });
  });
}

// ---- instalar e desinstalar (só no Actions) ----
const noRegistro = raiz => spawnSync('reg', ['query', raiz, '/s', '/f', 'Compasso', '/d'], { encoding: 'utf8' }).status === 0;
const CHAVE = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const instaladoNoUsuario = () => noRegistro(`HKCU\\${CHAVE}`);
const atalhos = () =>
  JSON.parse(
    ps(
      "$s = New-Object -ComObject WScript.Shell; ConvertTo-Json -Compress @(foreach ($p in 'Desktop','Programs') { " +
        "$f = Join-Path ([Environment]::GetFolderPath($p)) 'Compasso.lnk'; " +
        "[pscustomobject]@{ arquivo = $f; alvo = $(if (Test-Path -LiteralPath $f) { $s.CreateShortcut($f).TargetPath } else { '' }) } })",
    ),
  );

async function instalar() {
  const setup = path.resolve(alvo);
  await conferir('computador sem o compasso antes', () => {
    exigir(!fs.existsSync(inst) && !instaladoNoUsuario(), `já há um compasso instalado em ${inst}`);
  });
  await conferir('o instalador não pede administrador', () => {
    exigir(fs.readFileSync(setup).includes('requestedExecutionLevel level="asInvoker"'), 'o manifesto não é asInvoker');
  });
  await conferir('instala em silêncio', () => rodar(setup, ['/S'], 300000));
  await conferir('programa na pasta do usuário', () => {
    for (const f of [exe, path.join(inst, 'resources', 'nucleo', 'nucleo.exe'), path.join(inst, 'Uninstall Compasso.exe')])
      exigir(fs.existsSync(f), `falta ${f}`);
    exigir(instaladoNoUsuario(), 'sem registro de desinstalação em HKCU');
    for (const raiz of [`HKLM\\${CHAVE}`, `HKLM\\${CHAVE.replace('Software', 'Software\\WOW6432Node')}`])
      exigir(!noRegistro(raiz), `registrado para o computador todo, em ${raiz}`);
  });
  await conferir('atalhos na área de trabalho e no menu Iniciar', () => {
    for (const a of atalhos()) exigir(a.alvo.toLowerCase() === exe.toLowerCase(), `${a.arquivo} aponta para "${a.alvo}"`);
  });
}

async function desinstalar() {
  await conferir('desinstala em silêncio', async () => {
    await rodar(path.join(inst, 'Uninstall Compasso.exe'), ['/currentuser', '/S'], 300000);
    // o desinstalador se copia para o TEMP e volta antes de terminar
    await ate('o desinstalador terminar', () => !fs.existsSync(exe) && !instaladoNoUsuario(), 120000);
  });
  await conferir('desinstalar tira o programa e os atalhos', async () => {
    await ate(`a pasta ${inst} sumir`, () => !fs.existsSync(inst));
    for (const a of atalhos()) exigir(!a.alvo, `ficou o atalho ${a.arquivo}`);
  });
  await conferir('ficam ~\\.compasso, a memória e a pasta do projeto', () => {
    exigir(fs.existsSync(path.join(dados, 'lancador.json')), `sumiu ${dados}`);
    exigir(fs.existsSync(path.join(dados, 'memoria', 'config.toml')), 'sumiram os dados da memória');
    exigir(fs.existsSync(path.join(projeto, '.compasso')), `sumiram os dados do compasso em ${projeto}`);
  });
}

// ---- execução ----
/** Uma sequência de conferências. A falha dela já está anotada; o erro fora de uma conferência, não. */
async function parte(f) {
  const antes = feitas.length;
  try {
    await f();
    return true;
  } catch (x) {
    if (!feitas.slice(antes).some(c => c.motivo)) feitas.push({ nome: 'o roteiro da prova', motivo: String(x.message) });
    console.log(x.stack);
    if (ws) await foto('falha.png').catch(y => console.log(`sem captura da falha: ${y.message}`));
    return false;
  }
}
async function abrirELimpar() {
  await parte(abrirEConferir);
  ws?.close();
  ws = undefined;
  await parte(async () => {
    encerrar();
    await ate('os processos encerrados saírem', () => !meus().length, 15000);
  });
}

if (modo === 'instalado') {
  if (await parte(instalar)) {
    await abrirELimpar();
    await parte(desinstalar);
  }
} else
  await parte(async () => {
    await conferir('pacote copiado', () => {
      const r = spawnSync('robocopy', [path.resolve(alvo), inst, '/E', '/MT:16', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1']);
      exigir(r.status < 8, `não copiei ${path.resolve(alvo)} (robocopy saiu com ${r.status})`);
      exigir(fs.existsSync(exe), `não há Compasso.exe em ${path.resolve(alvo)}`);
    });
    await abrirELimpar();
  });

// ---- resumo ----
for (const [de, nome] of [
  [logFalso, 'claude-falso.log'],
  [path.join(dados, 'app.log'), 'app.log'],
])
  if (fs.existsSync(de)) fs.copyFileSync(de, path.join(saida, nome));
// os eventos do servidor: é neles que está por que um agente abriu sem a memória, ou por que ela caiu
for (const [quem, pasta] of [
  ['casa', dados],
  ['projeto', path.join(projeto, '.compasso')],
])
  for (const f of fs.existsSync(pasta) ? fs.readdirSync(pasta, { recursive: true }) : [])
    if (/eventos-[\d-]+\.jsonl$/.test(f)) fs.copyFileSync(path.join(pasta, f), path.join(saida, `${quem}-${path.basename(f)}`));
const ruins = feitas.filter(c => c.motivo).length;
const resumo = [
  `## Prova do instalador (${modo}): ${ruins ? `${ruins} conferência(s) falharam` : `as ${feitas.length} conferências passaram`}`,
  '',
  '| Conferência | Resultado | Motivo da falha |',
  '|---|---|---|',
  ...feitas.map(c => `| ${c.nome} | ${c.motivo ? '❌ falhou' : '✅ ok'} | ${c.motivo.replace(/\s+/g, ' ').replaceAll('|', '\\|')} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(saida, 'resumo.md'), resumo);
if (e.GITHUB_STEP_SUMMARY) fs.appendFileSync(e.GITHUB_STEP_SUMMARY, resumo);
console.log(`\n${resumo}\nCapturas e logs em: ${saida}`);
try {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); // a cópia do pacote é grande
} catch (x) {
  console.log(`não apaguei ${base}: ${x.message}`);
}
process.exit(ruins ? 1 : 0);
