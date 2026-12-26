// Bancada das provas com o Claude real: claude.exe de verdade, o nucleo.exe deste repositório abrindo e ligando a memória
// sozinho, o ai-memory de verdade, uma API de mentira no lugar da Anthropic e um proxy que barra a saída para a rede. O
// roteiro faz o papel do app: abre o que o servidor manda abrir. Quem roda é o atualizar-memoria.mjs, que define
// PROGRAMA (pasta com nucleo.exe e memoria\ai-memory.exe), BASE (pasta temporária fora do perfil, num subst) e CLAUDE_EXE.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { isolado, dormir, livre, paraPowershell } = require('./comum');

const APP = path.join(__dirname, '..', 'app', 'node_modules');
globalThis.window ??= globalThis; // o xterm é de navegador
globalThis.self ??= globalThis;
const pty = require(path.join(APP, 'node-pty'));
const { Terminal } = require(path.join(APP, '@xterm', 'xterm'));

const { PROGRAMA, BASE, CLAUDE_EXE: CLAUDE } = process.env;
if (!PROGRAMA || !BASE || !CLAUDE) throw new Error('Rode pelo comando: node atualizar-memoria.mjs --provar');
const NUCLEO = path.join(PROGRAMA, 'nucleo.exe');
const gravar = (arq, o) => {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq, typeof o === 'string' ? o : JSON.stringify(o, null, 1));
  return arq;
};

// barra e anota toda saída para fora, em <pasta>\fora.jsonl
const proxy = pasta =>
  new Promise(r => {
    const reg = o => fs.appendFileSync(path.join(pasta, 'fora.jsonl'), JSON.stringify({ em: Date.now(), ...o }) + '\n');
    const s = http.createServer((q, a) => {
      reg({ metodo: q.method, url: q.url });
      a.writeHead(403);
      a.end();
    });
    s.on('connect', (q, sock) => {
      reg({ metodo: 'CONNECT', url: q.url });
      sock.on('error', () => {}); // depois do CONNECT o http larga o socket, e o Claude o corta
      sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    s.on('clientError', (_, sock) => sock.destroy());
    s.listen(0, '127.0.0.1', () => r(s));
  });

// "#usa <ferramenta> <json>#" no que chegou desde a última resposta faz o "modelo" chamar a ferramenta.
const api = () =>
  new Promise(r => {
    const pedidos = [];
    let n = 0;
    const s = http.createServer((q, a) => {
      let b = '';
      q.on('data', d => (b += d)).on('end', () => {
        const u = q.url.split('?')[0],
          j = o => {
            a.writeHead(200, { 'content-type': 'application/json' });
            a.end(JSON.stringify(o));
          };
        if (u.endsWith('/count_tokens')) return j({ input_tokens: 100 });
        if (!u.endsWith('/messages')) {
          a.writeHead(404, { 'content-type': 'application/json' });
          return a.end('{"type":"error","error":{"type":"not_found_error","message":"x"}}');
        }
        const c = JSON.parse(b),
          id = 'msg_sim' + ++n;
        const blocos = m => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content);
        const desde = c.messages
          .slice(c.messages.map(m => m.role).lastIndexOf('assistant') + 1)
          .filter(m => m.role === 'user')
          .flatMap(blocos);
        const resultados = desde
          .filter(x => x.type === 'tool_result')
          .map(x => (typeof x.content === 'string' ? x.content : (x.content ?? []).map(y => y.text ?? '').join('\n')));
        const dito = desde
            .filter(x => x.type === 'text')
            .map(x => x.text)
            .join('\n'),
          principal = !!c.tools?.length;
        pedidos.push({
          n,
          em: Date.now(),
          principal,
          dito,
          resultados,
          corpo: c,
          sistema: JSON.stringify(c.system ?? ''),
        });
        let m = principal && !resultados.length && /#usa (\S+) (\{.*?\})#/s.exec(dito);
        if (!m && principal && !resultados.length && dito.includes('PROCURE-O-FRETE'))
          m = [
            0,
            'mcp__ai-memory__memory_query',
            JSON.stringify({ query: 'ornitorrinco', workspace: 'default', project: s.projeto }),
          ];
        const visto = JSON.stringify(c.messages).match(/MARCA\w+/g); // o "modelo" cita na resposta o que as ferramentas mostraram
        const texto = 'resposta-' + n + ' fim' + (visto ? ' vi ' + [...new Set(visto)].join(' ') : '');
        if (dito.includes('DEMORE') && principal) {
          s.demorando = true;
          return;
        } // nunca responde: o Esc interrompe
        if (!c.stream)
          return j({
            id,
            type: 'message',
            role: 'assistant',
            model: c.model,
            content: [{ type: 'text', text: texto }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 5 },
          });
        a.writeHead(200, { 'content-type': 'text/event-stream' });
        const e = o => a.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
        e({
          type: 'message_start',
          message: {
            id,
            type: 'message',
            role: 'assistant',
            model: c.model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        });
        e({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
        e({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } });
        e({ type: 'content_block_stop', index: 0 });
        if (m) {
          e({
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'tool_use', id: 'toolu_' + n + '_' + Date.now(), name: m[1], input: {} },
          });
          e({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: m[2] } });
          e({ type: 'content_block_stop', index: 1 });
        }
        e({
          type: 'message_delta',
          delta: { stop_reason: m ? 'tool_use' : 'end_turn', stop_sequence: null },
          usage: { output_tokens: 5 },
        });
        e({ type: 'message_stop' });
        a.end();
      });
    });
    s.pedidos = pedidos;
    s.listen(0, '127.0.0.1', () => r(s));
  });

// O "nucleo aguardar" de um hook escapa do fim da sessão e religa o servidor que morreu, que prende a pasta por 30 s.
// Fecha de uma vez, pelo PID, tudo o que roda do nucleo.exe desta prova (o caminho é temporário: nada mais usa).
function fecharNucleos() {
  const lista = `Get-CimInstance Win32_Process -Filter "Name='nucleo.exe'" |
    Where-Object ExecutablePath -eq $env:PROVA_NUCLEO | ForEach-Object ProcessId`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', lista], {
    env: paraPowershell({ PROVA_NUCLEO: NUCLEO }),
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0)
    console.log('AVISO: não consegui listar o que sobrou do nucleo.exe:', r.stderr || r.error?.message);
  for (const pid of (r.stdout ?? '').split(/\s+/).filter(Boolean)) {
    try {
      process.kill(Number(pid));
    } catch {} // saiu entre a lista e aqui
  }
}

module.exports = async nome => {
  const raiz = fs.mkdtempSync(path.join(BASE, nome + '-')),
    t0 = Date.now();
  // erro solto ou prazo estourado: fecha o que abriu antes de sair, senão a memória fica de pé e presa na pasta
  let desistindo = false;
  const desistir = async porque => {
    if (desistindo) return;
    desistindo = true;
    console.log(porque);
    t.falhas++;
    setTimeout(() => process.exit(1), 30000);
    try {
      await t.fechar();
    } finally {
      process.exit(1);
    }
  };
  process.on('uncaughtException', e => e.code !== 'EPIPE' && desistir(e));
  const t = { raiz, dormir, gravar, falhas: 0 };
  t.log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a);
  t.prova = (oque, ok, extra = '') => {
    if (!ok) t.falhas++;
    t.log(ok ? 'SIM  ' : 'FALHA', oque, extra);
    return ok;
  };
  const prox = await proxy(raiz),
    falsa = await api();
  t.api = falsa;
  const P = `http://127.0.0.1:${prox.address().port}`,
    casa = path.join(raiz, 'casa'),
    cfg = path.join(raiz, 'cfg');
  const limpo = isolado(casa, { HTTP_PROXY: P, HTTPS_PROXY: P, NO_PROXY: '127.0.0.1,localhost' });
  for (const d of [cfg, limpo.APPDATA, limpo.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  t.casa = casa;
  t.cfg = cfg;
  const claudeEnv = {
    ...limpo,
    CLAUDE_CONFIG_DIR: cfg,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${falsa.address().port}`,
    ANTHROPIC_AUTH_TOKEN: 'prova',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    AI_MEMORY_SERVER_URL: 'http://127.0.0.1:9',
    AI_MEMORY_DATA_DIR: path.join(raiz, 'da-pessoa'),
  }; // herdadas do computador: não podem valer
  t.dados = path.join(casa, '.compasso', 'dev', 'memoria');
  gravar(path.join(cfg, 'settings.json'), { skipDangerousModePermissionPrompt: true });
  const projetos = [];
  t.projeto = pasta => {
    const p = path.join(raiz, pasta);
    fs.mkdirSync(path.join(p, '.compasso', 'dev'), { recursive: true });
    projetos.push(p);
    gravar(path.join(p, '.mcp.json'), {
      mcpServers: {
        'compasso-dev': {
          type: 'http',
          url: `http://127.0.0.1:${t.porta}/mcp`,
          headers: {
            'X-Nucleo-Projeto': t.header(p),
            'X-Compasso-Agente': '${COMPASSO_AGENTE:-}',
            'X-Compasso-WS': '${COMPASSO_WS:-}',
          },
        },
      },
    });
    fs.writeFileSync(
      path.join(p, '.compasso', 'dev', 'clis.json'),
      JSON.stringify({
        claude:
          '"' + CLAUDE + '" --model {modelo} --effort {effort} --dangerously-skip-permissions -n worker-{id} {prompt}',
      }),
    );
    gravar(path.join(cfg, '.claude.json'), {
      hasCompletedOnboarding: true,
      theme: 'dark',
      projects: Object.fromEntries(
        projetos.map(p => [
          p.replace(/\\/g, '/'),
          { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true },
        ]),
      ),
    });
    return p;
  };
  // o header do projeto vai como o "nucleo instalar" o grava
  t.header = p => {
    const r = spawnSync(NUCLEO, ['instalar', '-projeto', p, '-porta', String(t.porta), '-sem-wt', '-atalho', ''], {
      env: limpo,
      encoding: 'utf8',
      windowsHide: true,
    });
    if (r.status) throw Error(r.stderr);
    return JSON.parse(fs.readFileSync(path.join(p, '.mcp.json'), 'utf8')).mcpServers['compasso-dev'].headers[
      'X-Nucleo-Projeto'
    ];
  };
  t.porta = await livre();
  // o roteiro faz o papel do app: a chave do servidor, que muda a cada partida, é lida a cada pedido
  const chave = () => {
    try {
      const arq = path.join(casa, '.compasso', 'dev', `servidor-${t.porta}.chave`);
      return { 'x-compasso-chave': fs.readFileSync(arq, 'utf8') };
    } catch {
      return {}; // ainda subindo: o servidor recusa, e quem chamou tenta de novo ou mostra o 401
    }
  };
  t.chamar = async (rota, corpo) => {
    const r = await fetch(
      `http://127.0.0.1:${t.porta}${rota}`,
      corpo
        ? { method: 'POST', headers: { ...chave(), 'content-type': 'application/json' }, body: JSON.stringify(corpo) }
        : { headers: chave() },
    );
    const s = await r.text();
    if (!r.ok) throw Error(rota + ' ' + r.status + ' ' + s);
    return s ? JSON.parse(s) : null;
  };
  t.memoria = ws => t.chamar('/api/memoria' + (ws ? '?ws=' + ws : ''));
  t.config = o => t.chamar('/api/config', o);
  t.aberta = () => {
    try {
      const a = JSON.parse(fs.readFileSync(path.join(t.dados, 'servidor.json'), 'utf8'));
      process.kill(a.pid, 0);
      return a;
    } catch {
      return null;
    }
  };
  t.subir = async () => {
    const s = spawn(NUCLEO, ['serve', '-porta', String(t.porta)], {
      env: limpo,
      stdio: ['ignore', fs.openSync(path.join(raiz, 'serve.log'), 'a'), fs.openSync(path.join(raiz, 'serve.log'), 'a')],
      windowsHide: true,
    });
    t.serve = s;
    for (let i = 0; i < 400; i++) {
      try {
        await fetch(`http://127.0.0.1:${t.porta}/api/config`, { headers: chave() }).then(r => {
          if (!r.ok) throw 0;
        });
        break;
      } catch {
        await dormir(25);
      }
    }
    // ligada, o servidor perguntaria o uso às contas de IA instaladas: rede e programas que a prova não quer
    await t.config({ uso_ligado: false });
    t.ouvir();
  };
  // o app: guarda os pedidos de abrir
  const abrir = [];
  t.abrir = abrir;
  t.ouvir = () => {
    http
      .get(`http://127.0.0.1:${t.porta}/api/eventos`, { headers: chave() }, r => {
        let b = '';
        r.on('data', d => {
          b += d;
          let i;
          while ((i = b.indexOf('\n')) >= 0) {
            const l = b.slice(0, i);
            b = b.slice(i + 1);
            if (l.startsWith('data: ')) {
              const e = JSON.parse(l.slice(6));
              if (e.tipo === 'abrir') abrir.push(e);
            }
          }
        });
        r.on('error', () => {});
      })
      .on('error', () => {});
  };
  t.ate = async (oque, f, ms = 30000) => {
    const fim = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > fim) {
        t.prova('esperar ' + oque, false);
        return null;
      }
      await dormir(20);
    }
  };

  const vivos = [];
  // roda o comando que o servidor montou, como o app faria
  t.rodar = async (rotulo, projeto, ws, agente, comando) => {
    const env = { ...claudeEnv };
    for (const e of comando.env ?? []) env[e.slice(0, e.indexOf('='))] = e.slice(e.indexOf('=') + 1);
    const args = [...comando.args];
    if (!args.includes('--model')) args.splice(args.indexOf('-n'), 0, '--model', 'haiku');
    const debug = path.join(raiz, rotulo + '-debug.log');
    args.splice(args.indexOf('-n'), 0, '--debug-file', debug);
    const n0 = falsa.pedidos.length,
      inicio = Date.now(),
      p = pty.spawn(CLAUDE, args, { cwd: projeto, env, cols: 140, rows: 50 });
    const term = new Terminal({ cols: 140, rows: 50, allowProposedApi: true, scrollback: 3000 });
    let saiu = false;
    p.onData(d => term.write(d));
    p.onExit(() => (saiu = true));
    term.onData(d => saiu || p.write(d));
    await t.chamar('/interno/ola', { ws, agente, pid: p.pid });
    const s = { p, ws, agente, projeto, inicio, n0, debug, args, comando };
    s.tela = () => {
      const b = term.buffer.active,
        l = [];
      for (let i = 0; i < b.length; i++) l.push(b.getLine(i).translateToString(true));
      return l.filter(x => x.trim()).join('\n');
    };
    s.digitar = async texto => {
      p.write('\x1b[200~' + texto + '\x1b[201~');
      await dormir(300);
      p.write('\r');
    };
    // manda a frase e devolve o resultado da ferramenta que ela pede
    s.usar = async (ferramenta, entrada) => {
      const n = falsa.pedidos.length,
        marca = 'ref' + n + 'x' + agente;
      await s.digitar(`${marca} #usa ${ferramenta} ${JSON.stringify(entrada)}#`);
      const r = await t.ate(
        ferramenta,
        () =>
          falsa.pedidos
            .slice(n)
            .find(x => x.principal && x.resultados.length && JSON.stringify(x.corpo.messages).includes(marca)),
        20000,
      );
      if (!r) {
        console.log(s.tela().split('\n').slice(-25).join('\n'));
        const u = falsa.pedidos
          .slice(n)
          .map(x => [
            x.principal,
            x.resultados.length,
            x.corpo.messages.slice(-3).map(m => m.role + ':' + JSON.stringify(m.content).slice(0, 200)),
          ]);
        console.log(JSON.stringify(u, null, 1));
        throw Error('parei em ' + ferramenta);
      }
      await t.ate('fim do turno', () => s.tela().includes('resposta-' + r.n + ' fim'));
      await dormir(400);
      return r.resultados.join('\n');
    };
    s.matar = async () => {
      if (saiu) return;
      spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true });
      for (let i = 0; i < 50 && !saiu; i++) await dormir(100);
    };
    s.saiu = () => saiu;
    vivos.push(s);
    s.primeiro = await t.ate(
      '1º pedido de ' + rotulo,
      () =>
        falsa.pedidos
          .slice(n0)
          .find(
            x =>
              x.principal &&
              x.dito.includes('Voce e o') &&
              JSON.stringify(x.corpo).includes(JSON.stringify(projeto).slice(1, -1)),
          ),
      45000,
    );
    if (s.primeiro) {
      s.abrir = s.primeiro.em - inicio;
      await t.ate('1ª resposta', () => s.tela().includes('resposta-' + s.primeiro.n + ' fim'));
      await dormir(600);
    }
    return s;
  };
  t.orq = async (rotulo, projeto, o = {}) => {
    const de = Date.now(),
      r = await t.chamar('/api/orquestrador', { projeto, terminal: 'app', modelo: 'haiku', ...o }),
      servidor = Date.now() - de;
    const s = await t.rodar(rotulo, projeto, r.ws, r.agente, r.comando);
    return Object.assign(s, { servidor, dir: r.dir, slug: r.slug });
  };
  t.banco = sql => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(t.dados, 'db', 'memory.sqlite'), { readOnly: true });
    try {
      return db.prepare(sql).all();
    } finally {
      db.close();
    }
  };
  const hex = v => (typeof v === 'string' ? v.replace(/-/g, '') : Buffer.from(v).toString('hex'));
  // páginas como "projeto: caminho"
  t.paginas = () => {
    const id = Object.fromEntries(t.banco('select id, name from projects').map(p => [hex(p.id), p.name])),
      l = [];
    const wiki = path.join(t.dados, 'wiki');
    const anda = d => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== '.git') anda(f);
        } else if (f.endsWith('.md')) {
          const [, pr, ...r] = path.relative(wiki, f).split(path.sep);
          l.push({
            projeto: id[(pr ?? '').replace(/-/g, '')] ?? pr,
            pagina: r.join('/'),
            texto: fs.readFileSync(f, 'utf8'),
          });
        }
      }
    };
    anda(wiki);
    return l;
  };
  t.gitInit = p => spawnSync('git', ['init', '-q', p], { env: limpo, windowsHide: true });
  t.fechar = async () => {
    const a = t.aberta();
    if (a) t.prova('a memória não usou porta reservada', a.porta < 7777 || a.porta > 7780, 'porta ' + a.porta);
    for (const s of vivos) await s.matar();
    try {
      await t.config({ memoria_ligada: false });
      await t.ate('a memória fechar', () => !t.aberta(), 8000);
    } catch {}
    fecharNucleos();
    t.serve?.kill();
    const orfa = t.aberta(); // o servidor saiu sem a fechar: o PID é o do registro que ele gravou na pasta da prova
    if (orfa) process.kill(orfa.pid);
    prox.closeAllConnections();
    prox.close();
    falsa.closeAllConnections();
    falsa.close();
    const fora = path.join(raiz, 'fora.jsonl'),
      l = fs.existsSync(fora)
        ? fs
            .readFileSync(fora, 'utf8')
            .trim()
            .split('\n')
            .map(x => JSON.parse(x).url)
        : [];
    t.prova(
      'nada foi para a Anthropic nem para o ai-memory da pessoa',
      !l.some(u => /anthropic\.com|:9\b/.test(u)) && !fs.existsSync(path.join(raiz, 'da-pessoa')),
      'barrados: ' + [...new Set(l)].join(' '),
    );
    t.log(t.falhas ? t.falhas + ' FALHAS' : 'TUDO SIM');
  };
  t.fim = async f => {
    const prazo = setTimeout(() => desistir('PRAZO'), 240000);
    try {
      await f();
    } catch (e) {
      t.falhas++;
      console.log(e);
    }
    await t.fechar();
    clearTimeout(prazo);
    process.exit(t.falhas ? 1 : 0);
  };
  return t;
};
