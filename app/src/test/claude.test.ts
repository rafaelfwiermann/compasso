// Onde o Claude Code é achado e como o que se achou abre (.exe e .cmd), com programas de mentira. Roda com: npm test
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { acharClaude, faltaClaude, linhaDeComando } from '../main/claude';
import { lerIas } from '../main/avulsos';
import { envLimpo, Ptys } from '../main/ptys';
import { nodeFalso } from './node-falso';
import { apagarPasta } from './apagar-pasta';

const DO_NPM = 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
const OFICIAL = 'u/.local/bin/claude.exe';
const LINKS = 'l/Microsoft/WinGet/Links/claude.exe';
const PACOTE = 'l/Microsoft/WinGet/Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe';

/** Pasta temporária com espaço e acento, como um usuário "João da Silva". */
function pasta(t: TestContext, ...arquivos: string[]) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'João da Silva ')));
  t.after(() => apagarPasta(dir));
  const em = (f: string) => path.join(dir, f);
  const criar = (f: string, texto = '') => {
    fs.mkdirSync(path.dirname(em(f)), { recursive: true });
    fs.writeFileSync(em(f), texto);
  };
  for (const f of arquivos) criar(f);
  const env = (...noPath: string[]): NodeJS.ProcessEnv => ({
    Path: noPath.map(p => em(p)).join(';'),
    USERPROFILE: em('u'),
    LOCALAPPDATA: em('l'),
    SystemRoot: process.env.SystemRoot,
  });
  return { em, criar, env };
}

test('a ordem: variável, PATH, instalador oficial, winget', t => {
  const casos: [string, string[], string[], string][] = [
    // caso, arquivos, pastas no PATH, achado
    ['só npm', ['npm/claude', 'npm/claude.cmd', DO_NPM], ['npm'], DO_NPM],
    ['npm sem o .exe do pacote', ['npm/claude.cmd'], ['npm'], 'npm/claude.cmd'],
    ['.exe no PATH', ['bin/claude.exe'], ['vazia', 'bin'], 'bin/claude.exe'],
    ['oficial fora do PATH', [OFICIAL], [], OFICIAL],
    ['winget, link', [LINKS], [], LINKS],
    ['winget, pasta do pacote', [PACOTE], [], PACOTE],
    ['oficial antes do winget', [OFICIAL, LINKS], [], OFICIAL],
    ['npm no PATH e oficial fora', ['npm/claude.cmd', DO_NPM, OFICIAL], ['npm'], DO_NPM],
    ['oficial no PATH antes do npm', ['npm/claude.cmd', DO_NPM, OFICIAL], ['u/.local/bin', 'npm'], OFICIAL],
    ['script sem extensão não serve', ['npm/claude', OFICIAL], ['npm'], OFICIAL],
    ['nenhum', [], ['vazia'], ''],
  ];
  for (const [caso, arquivos, noPath, achado] of casos) {
    const p = pasta(t, ...arquivos);
    assert.equal(acharClaude(p.env(...noPath)).caminho, achado && p.em(achado), caso);
  }
});

test('PATH com aspas é lido, e pasta relativa é ignorada', t => {
  const p = pasta(t, 'bin/claude.exe');
  assert.equal(acharClaude({ PATH: `"${p.em('bin')}"` }).caminho, p.em('bin/claude.exe'));
  const antes = process.cwd();
  process.chdir(p.em('.')); // de dentro dela: entre discos (D: e C:, no GitHub) não há caminho relativo
  try {
    assert.equal(acharClaude({ PATH: 'bin' }).caminho, '');
  } finally {
    process.chdir(antes); // antes do t.after, que apaga a pasta
  }
});

test('nenhum: diz onde procurou e como instalar', t => {
  const p = pasta(t);
  const achado = acharClaude(p.env());
  assert.deepEqual(achado.procurado, ['claude no PATH', p.em(OFICIAL), p.em(LINKS), p.em(PACOTE)]);
  assert.match(faltaClaude(achado), /claude\.ai\/install\.ps1[\s\S]*winget[\s\S]*João da Silva/);
});

test('COMPASSO_APP_CLAUDE vale mais que tudo; apontando para o nada é erro, sem cair em outro', t => {
  const p = pasta(t, 'bin/claude.exe', 'meu.cmd');
  const env = p.env('bin');
  env.COMPASSO_APP_CLAUDE = p.em('meu.cmd');
  assert.equal(acharClaude(env).caminho, p.em('meu.cmd'));
  env.COMPASSO_APP_CLAUDE = p.em('sumiu.exe');
  const achado = acharClaude(env);
  assert.equal(achado.caminho, '');
  assert.match(faltaClaude(achado), /COMPASSO_APP_CLAUDE=.*sumiu\.exe \(não existe\)/);
});

test('só o .cmd passa pelo cmd.exe, e não aceita quebra de linha', () => {
  assert.deepEqual(linhaDeComando('C:\\a b\\claude.exe', ['x & y']), { exe: 'C:\\a b\\claude.exe', args: ['x & y'] });
  assert.match(linhaDeComando('C:\\a\\claude.CMD', []).exe, /cmd\.exe$/);
  assert.throws(() => linhaDeComando('C:\\a\\claude.cmd', ['a\nb']), /quebra de linha/);
});

test('tela de IAs: o claude.cmd sem .exe ao lado também responde a versão', async t => {
  const p = pasta(t);
  p.criar('npm/claude.cmd', '@echo 2.1.200 (Claude Code)\r\n');
  const [claude] = await lerIas(p.env('npm'));
  assert.deepEqual([claude.instalada, claude.versao, claude.caminho], [true, '2.1.200', p.em('npm/claude.cmd')]);
});

// Os argumentos de um ajudante, mais o que o cmd.exe interpretaria se a citação falhasse.
const ARGS = [
  '--session-id',
  '8d1f',
  '-n',
  'ajudante com espaço',
  'Voce e o A1 (task ação): chame c-my-task. Ao terminar, c-deliver.',
  '--disallowedTools',
  'Bash(git commit *),PowerShell(git push *)',
  'aspas "duplas" e \'simples\'',
  'a " & echo INJETADO & " b',
  '| < > ^ & ( )',
  '%PATH% 100% !x!',
  'C:\\termina em barra\\',
  'barra antes de aspas \\" fim',
  '',
  'é ã ç ü — ✓',
];

// Grava os argumentos e o pid, depois grava cada entrada que chega.
const FALSO = `const fs=require('fs'),[dir,...args]=process.argv.slice(2);
process.stdin.setRawMode(true);let lido='';
process.stdin.on('data',d=>{lido+=d;fs.writeFileSync(dir+'/entrada',lido)});
fs.writeFileSync(dir+'/args.tmp',JSON.stringify({args,pid:process.pid}));fs.renameSync(dir+'/args.tmp',dir+'/args.json');`;

async function esperar(f: () => boolean, ms = 30000) {
  for (const fim = Date.now() + ms; Date.now() < fim; await new Promise(r => setTimeout(r, 50))) if (f()) return;
  throw new Error('tempo esgotado');
}

const vivo = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

for (const tipo of ['exe', 'cmd'] as const)
  test(`abre o claude.${tipo} de mentira: argumentos, colar, Ctrl+C e fechar sem sobra`, async t => {
    // registrado antes da pasta: o programa que roda nela fecha antes de ela ser apagada
    let saida = '';
    const ptys = new Ptys({ dados: (_id, d) => void (saida += d), saiu: () => {} });
    t.after(() => ptys.fecharTodos());
    const p = pasta(t);
    p.criar('falso.js', FALSO);
    const node = p.em('npm/claude.exe');
    fs.mkdirSync(path.dirname(node), { recursive: true });
    nodeFalso(node);
    let exe = node;
    let antes = [p.em('falso.js'), p.em('.')];
    if (tipo === 'cmd') {
      // como o do npm: acha a própria pasta e repassa tudo com %*
      exe = p.em('npm/claude.cmd');
      p.criar('npm/claude.cmd', '@ECHO off\r\nSETLOCAL\r\n"%~dp0claude.exe" "%~dp0..\\falso.js" "%~dp0.." %*\r\n');
      antes = [];
    }
    const pid = ptys.abrir('a', exe, [...antes, ...ARGS], p.em('.'), 80, 24, envLimpo());
    await esperar(() => fs.existsSync(p.em('args.json')));
    const lido = JSON.parse(fs.readFileSync(p.em('args.json'), 'utf8')) as { args: string[]; pid: number };
    assert.deepEqual(lido.args, ARGS);

    const colado = '\x1b[200~colado "com aspas" & ção\x1b[201~';
    ptys.escrever('a', colado);
    ptys.escrever('a', '\x03');
    const entrada = () => (fs.existsSync(p.em('entrada')) ? fs.readFileSync(p.em('entrada'), 'utf8') : '');
    await esperar(() => entrada().includes('\x03'));
    assert.match(entrada(), /colado "com aspas" & ção/);
    assert.ok(vivo(lido.pid), 'Ctrl+C derrubou o programa: ' + saida);

    await ptys.fecharTodos();
    await esperar(() => !vivo(pid) && !vivo(lido.pid));
  });
