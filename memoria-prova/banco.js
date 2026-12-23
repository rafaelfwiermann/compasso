// Os dados de quem já usa: uma memória criada pela versão anterior do ai-memory abre na nova, com as páginas e as sessões.
// Diz também se a anterior ainda abre o banco depois (linha VOLTAR). ANTES e DEPOIS = os dois ai-memory.exe.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { stripVTControlCharacters } = require('util');
const { isolado, dormir, livre } = require('./comum');

const { ANTES, DEPOIS } = process.env;
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'memoria banco é '));
const projeto = path.join(raiz, 'Loja é');
const paginas = {
  'decisions/frete.md': '# Frete\n\nO frete ornitorrinco é grátis acima de 200.',
  'notes/ação.md': '# Ação\n\nAcentuação: maçã, coração.',
};
const TABELAS = ['sessions', 'observations', 'pages', 'projects'];

let porta;
const ambiente = () =>
  isolado(path.join(raiz, 'casa'), {
    AI_MEMORY_BIND: `127.0.0.1:${porta}`,
    AI_MEMORY_SERVER_URL: `http://127.0.0.1:${porta}`,
    AI_MEMORY_EMBEDDING_PROVIDER: 'none',
    AI_MEMORY_BACKFILL_ON_START: 'false',
  });

const rodar = (exe, dados, args, entrada = '') =>
  execFileSync(exe, ['--data-dir', dados, ...args], {
    cwd: projeto,
    env: ambiente(),
    encoding: 'utf8',
    input: entrada,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 60000,
    windowsHide: true,
  });

/** Sobe o servidor do programa sobre a pasta, roda o uso e o fecha pelo PID. */
async function servindo(exe, dados, uso) {
  porta = await livre();
  const saida = fs.openSync(path.join(raiz, 'serve.log'), 'a');
  const filho = spawn(exe, ['--data-dir', dados, 'serve', '--transport', 'http'], {
    env: ambiente(),
    stdio: ['ignore', saida, saida],
    windowsHide: true,
  });
  const fim = new Promise(r => filho.on('exit', r));
  try {
    for (let i = 0; ; i++) {
      const ok = await fetch(`http://127.0.0.1:${porta}/healthz`).then(
        r => r.ok,
        () => false,
      );
      if (ok) break;
      if (filho.exitCode !== null || i > 600) throw new Error(`o servidor não abriu o banco: ${cauda()}`);
      await dormir(50);
    }
    return await uso();
  } finally {
    filho.kill();
    await fim;
    fs.closeSync(saida);
  }
}

/** O erro que o servidor escreveu, sem as cores do terminal. */
function cauda() {
  const texto = stripVTControlCharacters(fs.readFileSync(path.join(raiz, 'serve.log'), 'utf8')).trim();
  const erro = texto.indexOf('Error:');
  return (erro >= 0 ? texto.slice(erro) : texto.split('\n').slice(-5).join('\n')).replace(/\s+/g, ' ').slice(0, 600);
}

function contar(dados) {
  const db = new DatabaseSync(path.join(dados, 'db', 'memory.sqlite'));
  try {
    return Object.fromEntries(TABELAS.map(t => [t, db.prepare(`select count(*) n from ${t}`).get().n]));
  } finally {
    db.close();
  }
}

const pagina = p => ['--workspace', 'default', '--project', 'loja', '--path', p];

function gravar(exe, dados) {
  for (const [p, corpo] of Object.entries(paginas)) rodar(exe, dados, ['write-page', ...pagina(p), '--body', corpo]);
  for (const sessao of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']) {
    for (const [evento, extra] of [
      ['session-start', { source: 'startup' }],
      ['user-prompt-submit', { prompt: 'calcular o frete do pedido' }],
      ['stop', {}],
      ['session-end', { reason: 'other' }],
    ]) {
      const entrada = JSON.stringify({ session_id: sessao, cwd: projeto, ...extra });
      rodar(exe, dados, ['hook', '--event', evento, '--agent', 'claude-code'], entrada);
    }
  }
}

function conferir(exe, dados) {
  for (const [p, corpo] of Object.entries(paginas)) {
    const lido = rodar(exe, dados, ['read-page', ...pagina(p)]);
    if (!lido.includes(corpo.split('\n\n')[1])) throw new Error(`a página ${p} não voltou inteira: ${lido}`);
  }
}

async function main() {
  fs.mkdirSync(projeto, { recursive: true });
  fs.writeFileSync(path.join(projeto, '.ai-memory.toml'), 'workspace = "default"\nproject = "loja"\n');
  const velha = path.join(raiz, 'velha');
  porta = await livre();
  rodar(ANTES, velha, ['init']);
  await servindo(ANTES, velha, async () => {
    gravar(ANTES, velha);
    await dormir(1500); // os hooks são gravados pelo servidor, depois de o comando voltar
  });
  const antes = contar(velha);
  console.log('gravado pela anterior:', JSON.stringify(antes));
  if (antes.sessions < 2 || !antes.observations) throw new Error('a anterior não gravou as sessões: a prova não vale');

  const nova = path.join(raiz, 'nova');
  // o cpSync do Node 22 derruba o processo, sem mensagem, em caminho com acento
  await fs.promises.cp(velha, nova, { recursive: true });
  await servindo(DEPOIS, nova, () => conferir(DEPOIS, nova));
  const depois = contar(nova);
  console.log('aberto pela nova:     ', JSON.stringify(depois));
  for (const t of TABELAS) if (depois[t] < antes[t]) throw new Error(`a nova perdeu linhas em ${t}`);

  const volta = path.join(raiz, 'volta');
  await fs.promises.cp(nova, volta, { recursive: true });
  try {
    await servindo(ANTES, volta, () => {
      conferir(ANTES, volta);
      rodar(ANTES, volta, ['write-page', ...pagina('notes/depois.md'), '--body', '# depois de voltar']);
    });
    console.log('VOLTAR: a versão anterior ainda abre, lê e grava o banco que a nova abriu.');
  } catch (e) {
    console.log(
      'VOLTAR: a versão anterior NÃO usa o banco que a nova abriu; voltar é restaurar a cópia que o compasso faz antes ' +
        `de trocar de versão. ${e.message}`,
    );
  }
  console.log('TUDO SIM');
}

main()
  .catch(e => {
    console.error('FALHA', e.message);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
