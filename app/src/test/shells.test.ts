// O programa do terminal comum (main/shells.ts), com arquivos de mentira, e o cartão dele nas Configurações (config-shell.ts).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runInThisContext } from 'node:vm';
import { TERMINAIS, type TerminalComum } from '../comum/config';
import { Avulsos, soPadrao } from '../main/avulsos';
import { Falhas } from '../main/falhas';
import { acharShells, terminalComum } from '../main/shells';
import { documento, El } from './dom-falso';

const ARQUIVOS = {
  pwsh: 'P S/pwsh.exe',
  windows: 'Win/System32/WindowsPowerShell/v1.0/powershell.exe',
  cmd: 'Win/System32/cmd.exe',
  bash: 'Arquivos/Git/bin/bash.exe',
  git: 'Arquivos/Git/cmd/git.exe',
  wsl: 'Win/System32/bash.exe',
};

function maquina(t: TestContext, ...tem: (keyof typeof ARQUIVOS)[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shells João '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const em = (f: string) => path.join(dir, f);
  for (const nome of tem) {
    fs.mkdirSync(path.dirname(em(ARQUIVOS[nome])), { recursive: true });
    fs.writeFileSync(em(ARQUIVOS[nome]), '');
  }
  const env: NodeJS.ProcessEnv = {
    PATH: [em('P S'), em('Win/System32')].join(';'),
    SystemRoot: em('Win'),
    ProgramFiles: em('Arquivos'),
  };
  return { em, env };
}

test('só o instalado aparece, em cada combinação; o "novo" está sempre', t => {
  const opcionais = ['windows', 'cmd', 'bash'] as const;
  for (let n = 0; n < 8; n++) {
    const tem = opcionais.filter((_, i) => n & (1 << i));
    const p = maquina(t, ...tem, ...(tem.includes('bash') ? (['git'] as const) : []));
    const nomes: TerminalComum[] = ['novo', ...tem.map(x => (x === 'bash' ? 'gitbash' : x))];
    assert.deepEqual(Object.keys(acharShells(p.env)).sort(), nomes.sort(), tem.join());
    for (const escolha of TERMINAIS) {
      const s = terminalComum(p.env, escolha);
      if (nomes.includes(escolha)) assert.equal(s.aviso, '', escolha);
      else {
        // sumiu: abre no padrão e diz qual era
        assert.equal(s.exe, terminalComum(p.env).exe);
        assert.match(s.aviso, /não está neste computador/);
        assert.deepEqual([s.args, s.env], [[], {}]);
      }
    }
  }
});

test('o padrão é o pwsh; o Git Bash é o do Git, em login interativo, e nunca o do WSL', t => {
  const p = maquina(t, 'pwsh', 'windows', 'cmd', 'bash', 'git', 'wsl');
  assert.equal(terminalComum(p.env).exe, p.em(ARQUIVOS.pwsh));
  assert.equal(terminalComum(p.env, 'windows').exe, p.em(ARQUIVOS.windows));
  assert.deepEqual(terminalComum(p.env, 'gitbash'), {
    exe: p.em(ARQUIVOS.bash),
    args: ['--login', '-i'],
    env: { CHERE_INVOKING: '1' },
    aviso: '',
  });
  assert.equal(acharShells(maquina(t, 'wsl').env).gitbash, undefined);
  // Git fora das pastas de sempre: acha pelo git.exe do PATH
  const fora = { ...p.env, ProgramFiles: p.em('vazia'), PATH: p.em('Arquivos/Git/cmd') };
  assert.equal(acharShells(fora).gitbash, p.em(ARQUIVOS.bash));
});

test('o terminal comum abre no escolhido; o comando de uma IA não muda', async t => {
  const p = maquina(t, 'pwsh', 'bash', 'git');
  const abertos: unknown[][] = [];
  const erros: string[] = [];
  let escolha: TerminalComum = 'gitbash';
  const avulsos = new Avulsos({
    pasta: os.tmpdir(),
    ptys: {
      abrir: (_id, exe, args, _cwd, _c, _r, env) => abertos.push([exe, args, env?.CHERE_INVOKING]),
      fechar: () => {},
      saida: async () => {},
    },
    estado: () => {},
    aba: () => {},
    falhas: new Falhas(() => {}),
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: m => void erros.push(m),
    modo: async x => soPadrao(x),
    env: p.env,
    shell: () => escolha,
  });
  const abrir = () => avulsos.abrir({ tipo: 'terminal', modelo: '', effort: '', missao: '' });
  await abrir();
  escolha = 'cmd'; // não está nesta máquina
  await abrir();
  assert.deepEqual(abertos, [
    [p.em(ARQUIVOS.bash), ['--login', '-i'], '1'],
    [p.em(ARQUIVOS.pwsh), [], undefined],
  ]);
  assert.equal(erros.length, 1);
});

test('a opção some com servidor ou lado principal antigo, e mostra só os instalados', () => {
  const fonte = fs.readFileSync(path.join(__dirname, '../renderer/config-shell.js'), 'utf8');
  const pecas = ['pecas-menu', 'pecas']
    .map(n => fs.readFileSync(path.join(__dirname, `../renderer/${n}.js`), 'utf8'))
    .join('\n');
  const agentes = fs.readFileSync(path.join(__dirname, '../renderer/agentes.js'), 'utf8');
  const ConfigShell = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${agentes}\n${pecas}\n${fonte}\nreturn ConfigShell; })`)({}, documento) as {
    criar(g: () => void): { opcao: El; pintar(c: object | null): void };
  };
  const { opcao, pintar } = ConfigShell.criar(() => {});
  const lista = () => opcao.todos().find(e => e.tag === 'select')!;
  const base = { bypass_orquestrador: true };
  for (const antigo of [null, base, { ...base, terminal_comum: 'novo' }]) {
    pintar(antigo);
    assert.equal(opcao.hidden, true);
  }
  pintar({ ...base, terminal_comum: 'gitbash', terminal_instalados: ['novo', 'gitbash'] });
  assert.equal(opcao.hidden, false);
  assert.deepEqual(
    lista().children.map(o => o.textContent),
    ['PowerShell mais novo (Padrão)', 'Git Bash'],
  );
  assert.equal(lista().value, 'gitbash');
  pintar({ ...base, terminal_comum: 'cmd', terminal_instalados: ['novo'] });
  assert.equal(lista().value, 'novo');
  assert.match(opcao.textContent, /Prompt de comando, a sua escolha, não está neste computador/);
});
