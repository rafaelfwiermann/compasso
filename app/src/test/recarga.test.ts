// Hot-reload da interface sem Electron: vigia, escolha CSS x recarga e reposicao da tela. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { EstadoTela } from '../comum/ipc';
import { aplicar, ehF5, f5Ligado, Tela, Trecho, vigiar } from '../main/recarga';
import { paginaFalsa } from './pagina-falsa';

const pausa = (ms: number) => new Promise(r => setTimeout(r, ms));
// o rmSync do Node 22 ignora a insistência no Windows
const apagar = (d: string) => fs.promises.rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

// Pagina de mentira: o script de reposicao roda de verdade, sobre uma emenda que so anota.
function tela(limite?: number) {
  const msgs: unknown[][] = [];
  const anotar = (...m: unknown[]) => void msgs.push(m);
  const executar = async (script: string) => {
    const abas = {
      get: (id: string) => ({
        emenda: {
          repor: async (trechos: Trecho[]) => {
            for (const x of trechos) {
              if (x.cols) anotar('resize', x.cols, x.rows);
              if (x.dados) anotar('pty-dados', id, x.dados);
            }
          },
          escrever: async (dados: string) => anotar('pty-dados', id, dados),
        },
        ajustar: () => {},
      }),
    };
    await new Function('abas', `return ${script}`)(abas);
  };
  const t = new Tela(anotar as ConstructorParameters<typeof Tela>[0], executar, limite);
  const recarregar = () => {
    t.prender();
    msgs.length = 0;
    t.repor();
  };
  return { t, msgs, recarregar };
}

function projeto(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'recarga-'));
  for (const p of ['src/renderer', 'dist/renderer']) fs.mkdirSync(path.join(d, p), { recursive: true });
  // sem as bibliotecas do navegador e sem conferi-las: o teste é do que se copia e recarrega, não do tsc
  const opcoes = { rootDir: 'src', outDir: 'dist', types: [], lib: ['es5'], skipLibCheck: true };
  fs.writeFileSync(path.join(d, 'tsconfig.json'), JSON.stringify({ compilerOptions: opcoes }));
  fs.writeFileSync(path.join(d, 'src/renderer/a.css'), 'a{}');
  return d;
}

test('rajada de mudancas vira uma entrega so; temporario de editor e ignorado', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-'));
  t.after(() => apagar(d));
  const lotes: string[][] = [];
  // o vigia de verdade, que avisa o teste quando o evento de cada gravação chegou; o relógio do agrupamento é falso
  let chegou: (nome: string) => void = () => {};
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- o modulo que o recarga.ts le, nao a copia do import
  const disco: typeof fs = require('fs');
  const vigiaReal = disco.watch;
  t.mock.method(disco, 'watch', (dir: string, o: fs.WatchOptions, ouvir: (e: string, nome: string) => void) =>
    vigiaReal(dir, o, (e, nome) => {
      ouvir(e, String(nome));
      chegou(String(nome));
    }),
  );
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parar = vigiar([d], a => lotes.push(a.map(f => path.basename(f)).sort()), 300);
  try {
    for (const n of ['a.css', 'b.ts', 'a.css', 'c.tmp', 'b.ts']) {
      const evento = new Promise<void>(ok => (chegou = nome => void (nome === n && ok())));
      fs.writeFileSync(path.join(d, n), n);
      await evento;
      t.mock.timers.tick(299); // cada mudança recomeça a espera: nada sai no meio da rajada
    }
    await new Promise(setImmediate);
    assert.deepEqual(lotes, []);
    t.mock.timers.tick(300);
    await new Promise(setImmediate);
    assert.deepEqual(lotes, [['a.css', 'b.ts']]);
  } finally {
    parar();
    t.mock.timers.reset(); // a insistência do apagar usa o relógio de verdade
  }
});

test('so CSS copia e nao recarrega; script recarrega; erro de compilacao nao mexe na tela', async t => {
  const d = projeto();
  t.after(() => apagar(d));
  const chamadas: string[] = [];
  const pagina = {
    trocarCss: (n: string[]) => chamadas.push(`css ${n.join()}`),
    recarregar: () => chamadas.push('recarregar'),
  };
  const css = path.join(d, 'src/renderer/a.css');
  const ts = path.join(d, 'src/renderer/b.ts');
  const dist = (n: string) => path.join(d, 'dist/renderer', n);

  await aplicar(d, [css], pagina);
  assert.deepEqual(chamadas, ['css a.css']);
  assert.equal(fs.readFileSync(dist('a.css'), 'utf8'), 'a{}');

  fs.writeFileSync(ts, 'const b: number = "erro";');
  fs.writeFileSync(css, 'b{}');
  await assert.rejects(aplicar(d, [css, ts], pagina), /compilacao falhou/);
  assert.equal(chamadas.length, 1);
  assert.ok(!fs.existsSync(dist('b.js')));
  assert.equal(fs.readFileSync(dist('a.css'), 'utf8'), 'a{}');

  fs.writeFileSync(ts, 'const b: number = 1;');
  await aplicar(d, [ts], pagina);
  assert.deepEqual(chamadas.slice(1), ['recarregar']);
  assert.ok(fs.existsSync(dist('b.js')));
  assert.equal(fs.readFileSync(dist('a.css'), 'utf8'), 'b{}');
});

test('saida guardada respeita o limite, mantem os modos do terminal e nao repete perguntas', () => {
  const { t, msgs, recarregar } = tela(100);
  t.enviar('aba-abrir', 'p1', 'claude', 1);
  t.enviar('pty-dados', 'p1', '\x1b[?2004h\x1b[c\n');
  for (let i = 0; i < 50; i++) t.enviar('pty-dados', 'p1', `linha ${i}\n`);
  t.enviar('pty-dados', 'p1', '\x1b[6nfim');
  recarregar();
  msgs.length = 0;
  t.abrir('p1', true);
  const d = msgs[0][2] as string;
  assert.ok(d.startsWith('\x1b[?2004hlinha '), JSON.stringify(d));
  assert.ok(d.endsWith('linha 49\nfim'), JSON.stringify(d));
  assert.ok(d.length <= 100 + '\x1b[?2004h'.length);
});

test('a recarga não repete a cópia de um programa (OSC 52): o que o dono copiou depois fica', () => {
  const { t, msgs, recarregar } = tela();
  t.enviar('aba-abrir', 'p1', 'claude', 1);
  const copias = '\x1b]52;c;dGV4dG8=\x07 meio \x1b]52;c;dGV4dG8=\x1b\\';
  t.enviar('pty-dados', 'p1', `antes ${copias} \x1b]8;;https://exemplo.invalid\x07link\x1b]8;;\x07 depois`);
  assert.ok((msgs.at(-1)![2] as string).includes(copias), 'ao vivo, a cópia chega à tela');
  recarregar();
  msgs.length = 0;
  t.abrir('p1', true);
  assert.equal(msgs[0][2], 'antes  meio  \x1b]8;;https://exemplo.invalid\x07link\x1b]8;;\x07 depois');
});

test('a saida e reposta nos tamanhos em que foi gerada; so a primeira entrega deixa o tamanho com a pagina', async () => {
  const { t, msgs, recarregar } = tela();
  t.enviar('aba-abrir', 'a', 'A', 1);
  assert.equal(t.presa('a'), false); // primeira abertura: o pedido da pagina ainda ajusta o pty
  t.tamanho('a', 80, 24);
  t.tamanho('a', 200, 50); // sem saida no meio: vale o ultimo
  t.enviar('pty-dados', 'a', 'largo');
  t.tamanho('a', 200, 50);
  t.enviar('pty-dados', 'a', ' mais');
  t.tamanho('a', 70, 50);
  t.enviar('pty-dados', 'a', 'estreito');
  recarregar();
  assert.equal(t.presa('a'), true);
  msgs.length = 0;
  t.abrir('a', true);
  await pausa(0);
  assert.equal(t.presa('a'), false);
  assert.deepEqual(msgs, [
    ['resize', 200, 50],
    ['pty-dados', 'a', 'largo mais'],
    ['resize', 70, 50],
    ['pty-dados', 'a', 'estreito'],
  ]);
});

test('o corte do limite descarta trechos velhos inteiros, sem perder os modos deles nem o tamanho do resto', () => {
  const { t, msgs, recarregar } = tela(100);
  t.enviar('aba-abrir', 'a', 'A', 1);
  t.tamanho('a', 200, 50);
  t.enviar('pty-dados', 'a', `\x1b[?2004h${'a'.repeat(40)}`);
  t.tamanho('a', 70, 50);
  t.enviar('pty-dados', 'a', `${'b'.repeat(30)}\n`);
  t.enviar('pty-dados', 'a', 'c'.repeat(60));
  recarregar();
  msgs.length = 0;
  t.abrir('a', true);
  assert.deepEqual(msgs, [
    ['resize', 70, 50],
    ['pty-dados', 'a', `\x1b[?2004h${'c'.repeat(60)}`],
  ]);
});

/** Uma página que só confirma cada script quando o teste manda. */
function telaLenta(agora?: () => number) {
  const msgs: unknown[][] = [];
  const scripts: { nome: string; script: string; feito: () => void }[] = [];
  const t = new Tela(
    ((...m: unknown[]) => void msgs.push(m)) as ConstructorParameters<typeof Tela>[0],
    script =>
      new Promise<void>(ok => {
        scripts.push({ nome: /(repor|escrever|ajustar)\(/.exec(script)![1], script, feito: ok });
      }),
    undefined,
    agora,
  );
  const recarregar = () => {
    t.prender();
    t.repor();
    msgs.length = 0;
    t.abrir('a', true);
  };
  const confirmar = async (n: number) => {
    scripts[n].feito();
    await pausa(0);
  };
  return { t, msgs, scripts, recarregar, confirmar, nomes: () => scripts.map(x => x.nome).join() };
}

test('o que sai durante a reposicao entra antes de o terminal mudar de tamanho; outra recarga no meio descarta', async () => {
  const { t, msgs, scripts, recarregar, confirmar, nomes } = telaLenta();
  t.enviar('aba-abrir', 'a', 'A', 1);
  recarregar();
  t.enviar('pty-dados', 'a', 'velho');
  recarregar(); // a confirmacao da primeira pagina chega tarde
  await confirmar(0);
  assert.equal(nomes(), 'repor,repor');
  t.enviar('pty-dados', 'a', 'no ');
  t.enviar('pty-dados', 'a', 'tamanho velho');
  await confirmar(1);
  assert.equal(nomes(), 'repor,repor,escrever');
  assert.match(scripts[2].script, /no tamanho velho/);
  await confirmar(2);
  assert.equal(nomes(), 'repor,repor,escrever,ajustar');
  t.enviar('pty-dados', 'a', 'novo');
  t.enviar('pty-saiu', 'a', 0);
  assert.deepEqual(msgs, []);
  await confirmar(3);
  assert.deepEqual(msgs, [
    ['pty-dados', 'a', 'novo'],
    ['pty-saiu', 'a', 0],
  ]);
});

test('os lotes de logo depois de cada tamanho vão junto, sem o que não se repete; passado o prazo, não', () => {
  let agora = 0;
  const { t, scripts, recarregar } = telaLenta(() => agora);
  t.enviar('aba-abrir', 'a', 'A', 1);
  t.tamanho('a', 80, 24);
  t.enviar('pty-dados', 'a', 'antes');
  t.tamanho('a', 60, 24);
  for (const d of ['um\x1b[', 'c dois', '\x1b[6n', 'três']) t.enviar('pty-dados', 'a', d); // a pergunta chega partida
  agora = 1501;
  t.enviar('pty-dados', 'a', 'tarde');
  recarregar();
  const [velho, novo] = JSON.parse(/repor\((.*)\)$/s.exec(scripts[0].script)![1]) as Trecho[];
  assert.deepEqual(velho, { cols: 80, rows: 24, dados: 'antes', lotes: [] });
  assert.deepEqual(novo, { cols: 60, rows: 24, dados: 'um doistrêstarde', lotes: [2, 5, 0, 4] });
});

test('pagina que nao aceita o script recebe a saida inteira do jeito antigo', async () => {
  const msgs: unknown[][] = [];
  const t = new Tela(((...m: unknown[]) => void msgs.push(m)) as ConstructorParameters<typeof Tela>[0], () =>
    Promise.reject(new Error('sem abas')),
  );
  t.prender();
  t.enviar('aba-abrir', 'a', 'A', 1);
  t.tamanho('a', 90, 30);
  t.enviar('pty-dados', 'a', 'um');
  t.tamanho('a', 60, 30);
  t.enviar('pty-dados', 'a', 'dois');
  t.repor();
  msgs.length = 0;
  t.abrir('a', true);
  await pausa(10);
  assert.deepEqual(msgs, [['pty-dados', 'a', 'umdois']]);
});

test('reabrir um id vivo repoe a saida na ordem, sem abrir processo nem duplicar o que chega na recarga', async () => {
  const { t, msgs } = tela();
  const estado = { projeto: 'x', caminho: 'x', missoes: [] };
  t.enviar('aba-abrir', 'o1', 'orquestrador', 1);
  t.enviar('aba-abrir', 'a1', 'ajudante', 1);
  t.enviar('estado', estado);
  assert.equal(t.abrir('o1', false), false); // primeira abertura: abre o processo
  t.enviar('pty-dados', 'o1', 'antes ');

  msgs.length = 0;
  t.prender();
  t.enviar('pty-dados', 'o1', 'durante ');
  assert.equal(t.abrir('o1', true), true); // resto da pagina velha
  assert.deepEqual(msgs, []);
  t.repor();
  t.enviar('pty-dados', 'o1', 'depois');
  assert.deepEqual(msgs, [
    ['aba-abrir', 'o1', 'orquestrador', 1],
    ['aba-abrir', 'a1', 'ajudante', 1],
    ['estado', estado],
  ]);

  msgs.length = 0;
  assert.equal(t.abrir('o1', true), true);
  await pausa(0);
  t.enviar('pty-dados', 'o1', '!');
  assert.deepEqual(msgs, [
    ['pty-dados', 'o1', 'antes durante depois'],
    ['pty-dados', 'o1', '!'],
  ]);
  assert.equal(t.abrir('a1', false), false); // aba ainda sem processo: segue o caminho normal
});

test('sessao que saiu volta com a saida e o aviso, sem abrir processo; a de agente fechado nao volta', async () => {
  const { t, msgs, recarregar } = tela();
  t.enviar('aba-abrir', 'a', 'A', 1);
  t.enviar('pty-dados', 'a', 'fim de a');
  t.enviar('pty-saiu', 'a', 0);
  t.enviar('aba-abrir', 'b', 'B', 1);
  t.enviar('pty-dados', 'b', 'tchau');
  recarregar();
  assert.deepEqual(msgs, [
    ['aba-abrir', 'a', 'A', 1],
    ['aba-abrir', 'b', 'B', 1],
  ]);

  msgs.length = 0;
  t.enviar('pty-saiu', 'b', 3); // saiu antes de a pagina pedir
  await pausa(0);
  assert.equal(t.abrir('a', false), true);
  assert.equal(t.abrir('b', false), true);
  await pausa(0);
  assert.deepEqual(
    msgs.filter(m => m[1] === 'a'),
    [
      ['pty-dados', 'a', 'fim de a'],
      ['pty-saiu', 'a', 0],
    ],
  );
  assert.deepEqual(
    msgs.filter(m => m[1] === 'b'),
    [
      ['pty-dados', 'b', 'tchau'],
      ['pty-saiu', 'b', 3],
    ],
  );

  const fechado = { id: 'a', fechado: true };
  t.enviar('estado', { projeto: 'p', caminho: 'c', missoes: [{ agentes: [fechado] }] } as unknown as EstadoTela);
  recarregar();
  assert.deepEqual(
    msgs.map(m => m.slice(0, 2)).filter(m => m[0] === 'aba-abrir'),
    [['aba-abrir', 'b']],
  );
});

test('so o F5 puro reorganiza: com Ctrl, Shift ou Alt a tecla vai ao programa de dentro', () => {
  const tecla = { type: 'keyDown', key: 'F5', control: false, shift: false, alt: false, meta: false };
  assert.equal(ehF5(tecla), true);
  for (const m of ['control', 'shift', 'alt', 'meta']) assert.equal(ehF5({ ...tecla, [m]: true }), false);
  assert.equal(ehF5({ ...tecla, type: 'keyUp' }), false);
  assert.equal(ehF5({ ...tecla, key: 'F6' }), false);
});

test('F5 vale ligado sem o campo (servidor antigo) e guarda o que valia quando o servidor não responde', () => {
  const base = { bypass_orquestrador: true };
  assert.equal(f5Ligado(base, false), true);
  assert.equal(f5Ligado({ ...base, f5_reorganiza: false }, true), false);
  assert.equal(f5Ligado(null, false), false);
});

test('id reaberto troca a aba: sem a saida velha, com a missao, e reposto depois da recarga', () => {
  const { t, msgs, recarregar } = tela();
  t.enviar('aba-abrir', 'a', 'A', 1);
  t.enviar('pty-dados', 'a', 'velho');
  t.enviar('pty-saiu', 'a', 0);
  t.enviar('aba-abrir', 'a', 'A', 2);
  assert.equal(t.abrir('a', false), false); // a aba nova abre processo
  t.enviar('pty-dados', 'a', 'novo');
  recarregar();
  assert.deepEqual(msgs, [['aba-abrir', 'a', 'A', 2]]);
  msgs.length = 0;
  t.abrir('a', true);
  assert.deepEqual(msgs, [['pty-dados', 'a', 'novo']]);
});

test('aba criada durante a recarga (aberta pela reserva) repõe a saída quando a página pede', () => {
  const { t, msgs } = tela();
  t.prender();
  t.enviar('aba-abrir', 'p1', 'claude', 1);
  t.enviar('pty-dados', 'p1', 'oi');
  t.repor();
  assert.equal(t.abrir('p1', true), true);
  assert.deepEqual(msgs, [
    ['aba-abrir', 'p1', 'claude', 1],
    ['pty-dados', 'p1', 'oi'],
  ]);
});

test('os limites das contas voltam na recarga, e o que mudou durante ela também', () => {
  const { t, msgs, recarregar } = tela();
  const uso = (lendo: boolean) => ({ ligado: true, lendo, teto5h: 90, tetoSemana: 90, ias: [] });
  recarregar();
  assert.deepEqual(msgs, []); // servidor antigo: nada a repor
  t.enviar('uso', uso(true));
  recarregar();
  assert.deepEqual(msgs, [['uso', uso(true)]]);
  t.prender();
  t.enviar('uso', uso(false));
  msgs.length = 0;
  t.repor();
  assert.deepEqual(msgs, [['uso', uso(false)]]);
});

test('a pergunta do cofre volta na recarga, e a respondida não', () => {
  const { t, msgs, recarregar } = tela();
  const p = { id: 1, credencial: 'Loja', site: 'https://loja.exemplo', agente: 'A3', missao: 'M2', projeto: 'Loja' };
  t.enviar('cofre-perguntas', [p]);
  recarregar();
  assert.deepEqual(msgs, [['cofre-perguntas', [p]]]);
  t.prender();
  t.enviar('cofre-perguntas', []);
  msgs.length = 0;
  t.repor();
  assert.deepEqual(msgs, [['cofre-perguntas', []]]);
});

test('o que respondeu com a página ainda carregando chega depois: Vamos começar, projetos e abas', async () => {
  const { pagina, de } = paginaFalsa();
  const wc = pagina.wc as unknown as { loadFile: () => Promise<void> };
  let ouvindo = false;
  wc.loadFile = async () => {
    pagina.enviar('abas', []); // a página pediu, e ainda não acabou de carregar
    ouvindo = true;
  };
  await pagina.carregar('home.html');
  assert.ok(ouvindo);
  assert.equal(de('abas').length, 2, 'uma antes de ela ouvir, outra depois');

  const { t, msgs } = tela();
  t.prender(); // o F5
  t.enviar('projetos', []);
  t.enviar('projetos', null);
  t.repor();
  assert.deepEqual(msgs, [['projetos', null]]);
});
