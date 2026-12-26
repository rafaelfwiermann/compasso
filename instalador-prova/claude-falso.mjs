// Claude Code de mentira da prova do instalador (prova.mjs): responde --version e auth status e, aberto como orquestrador
// ou ajudante, faz o que o de verdade faria com o compasso: os hooks do --settings, as ferramentas c-* do .mcp.json e uma
// consulta à memória pelo servidor do --mcp-config. Nada vai para a Anthropic. O que ele fez fica em claude.log, ao lado dele, que o prova.mjs confere.
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('2.1.357 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') process.exit(0); // já entrou na conta

const opcao = nome => args[args.indexOf(nome) + 1];
const ajudante = args.some(a => a.includes('c-my-task'));
const papel = ajudante ? 'ajudante' : 'orquestrador';
const diz = texto => {
  fs.appendFileSync(path.join(import.meta.dirname, 'claude.log'), `[${papel}] ${texto}\n`);
  console.log(texto);
};

let ajustes, sessao, transcricao;

/** Um hook do tipo command: exe + args, sem shell, com o JSON no stdin, como o Claude Code faz. */
const comando = (h, entrada) =>
  new Promise((ok, erro) => {
    const p = spawn(h.command, h.args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let texto = '';
    p.stderr.setEncoding('utf8').on('data', d => (texto += d));
    p.on('error', erro);
    p.on('close', codigo => ok({ codigo, texto: texto.trim() }));
    p.stdin.end(entrada);
  });

/** $VAR e ${VAR:-} pelo ambiente, como o Claude faz nos headers dos hooks e do .mcp.json. */
const expandir = headers =>
  Object.fromEntries(
    Object.entries(headers ?? {}).map(([k, v]) => [k, v.replace(/\$(?:\{(\w+):-\}|(\w+))/g, (_, a, b) => process.env[a ?? b] ?? '')]),
  );

/** Roda os hooks do evento; devolve o que o de asyncRewake respondeu (é ele que acorda a sessão). */
async function hooks(evento) {
  const entrada = JSON.stringify({ hook_event_name: evento, session_id: sessao, transcript_path: transcricao, source: 'startup' });
  let acordou;
  for (const h of (ajustes.hooks[evento] ?? []).flatMap(g => g.hooks)) {
    if (h.type === 'http') {
      const r = await fetch(h.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...expandir(h.headers) }, body: entrada });
      if (!r.ok) throw new Error(`hook ${evento}: ${r.status} ${await r.text()}`);
    } else if (h.asyncRewake) acordou = comando(h, entrada);
    else {
      const { codigo, texto } = await comando(h, entrada);
      if (codigo !== 0) throw new Error(`hook ${evento} saiu com ${codigo}: ${texto}`);
    }
  }
  return acordou;
}

/** Uma ferramenta do compasso, com os headers do .mcp.json da pasta. O Node manda o header em latin1, como o Claude. */
async function ferramenta(nome, argumentos) {
  const { url, headers } = JSON.parse(fs.readFileSync('.mcp.json', 'utf8')).mcpServers.compasso;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...expandir(headers) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: nome, arguments: argumentos } }),
  });
  const corpo = await r.text();
  const dados = corpo.split('\n').find(l => l.startsWith('data:'));
  let resposta;
  try {
    resposta = JSON.parse(dados ? dados.slice(5) : corpo);
  } catch {
    throw new Error(`${nome}: ${r.status} ${corpo.slice(0, 300)}`);
  }
  const texto = resposta.result?.content?.map(c => c.text).join('\n');
  if (resposta.error || resposta.result?.isError) throw new Error(`${nome}: ${resposta.error?.message ?? texto}`);
  return texto;
}

/** A memória como o Claude a usa: o servidor MCP do --mcp-config, por stdio. Devolve o projeto que ela mostrou. */
async function memoria() {
  if (!args.includes('--mcp-config')) throw new Error('aberto sem a memória (não veio o --mcp-config)');
  const { command, args: a } = JSON.parse(fs.readFileSync(opcao('--mcp-config'), 'utf8')).mcpServers['ai-memory'];
  const marca = fs.readFileSync(path.join(process.env.AI_MEMORY_HOME, '.ai-memory.toml'), 'utf8');
  const project = /project = "([^"]+)"/.exec(marca)[1];
  const ponte = spawn(command, a, { cwd: process.env.AI_MEMORY_HOME, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const manda = m => ponte.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  let prazo;
  try {
    return await new Promise((ok, erro) => {
      prazo = setTimeout(() => erro(new Error('a memória não respondeu à consulta em 20 s')), 20000);
      ponte.on('error', erro);
      ponte.on('exit', codigo => erro(new Error(`a ponte da memória saiu com ${codigo}`)));
      let texto = '';
      ponte.stdout.setEncoding('utf8').on('data', d => {
        const linhas = (texto += d).split('\n');
        texto = linhas.pop();
        for (const r of linhas.filter(l => l.trim()).map(l => JSON.parse(l))) {
          if (r.id === 1) {
            manda({ method: 'notifications/initialized' });
            const params = { name: 'memory_recent', arguments: { workspace: 'default', project } };
            manda({ id: 2, method: 'tools/call', params });
          }
          if (r.id !== 2) continue;
          if (JSON.stringify(r).includes('_slots/projeto.md')) ok(project);
          else erro(new Error(`a memória não mostrou o projeto ${project}: ${JSON.stringify(r).slice(0, 300)}`));
        }
      });
      const cliente = { name: 'prova', version: '1' };
      manda({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: cliente } });
    });
  } finally {
    clearTimeout(prazo);
    ponte.kill();
  }
}

try {
  diz(`CLAUDE FALSO VIVO em ${process.cwd()}`);
  ajustes = JSON.parse(fs.readFileSync(opcao('--settings'), 'utf8'));
  sessao = opcao('--session-id');
  transcricao = path.join(import.meta.dirname, `${sessao}.jsonl`);
  fs.writeFileSync(transcricao, '{}\n');
  await hooks('SessionStart');
  await hooks('UserPromptSubmit');
  diz(`MEMÓRIA OK: ${await memoria()}`);
  if (ajudante) {
    diz((await ferramenta('c-my-task', {})).split('\n')[0]);
    diz(await ferramenta('c-deliver', { estado: 'done', resumo: 'Entrega do ajudante de mentira da prova do instalador.' }));
    await hooks('Stop');
  } else {
    const criada = await ferramenta('c-prepare-task', { pedido: 'Prova do instalador' });
    const id = /^id: (\S+)/m.exec(criada)?.[1];
    const task = '# Prova do instalador\nNada a fazer: entregue.';
    diz(await ferramenta('c-delegate', { id, task, cli: 'claude', modelo: 'haiku', effort: 'low' }));
    const aviso = await hooks('Stop'); // só volta quando o compasso tem o que avisar
    if (aviso?.codigo !== 2) throw new Error(`a espera do aviso saiu com ${aviso?.codigo}: ${aviso?.texto}`);
    diz(`ORQUESTRADOR ACORDADO: ${aviso.texto}`);
    diz(await ferramenta('c-result', { id }));
    diz('FIM DO ORQUESTRADOR');
  }
} catch (e) {
  diz(`ERRO: ${e.message}`);
}
setInterval(() => {}, 1 << 30); // fica aberto, como o Claude, até o compasso fechar
