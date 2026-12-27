// A aba Código diante de um repositório preparado para rodar programa em quem o lê. Arquivo próprio, para correr ao lado
// do resto (codigo.test.ts) e ficar longe do prazo de um arquivo com o computador carregado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { escrever, git, ligado, repo, resumo, temp } from './codigo-git';

test('um repositório armado não roda nada: filtro, diff externo, textconv, monitor, hook nem submódulo', async () => {
  const marcas = path.join(temp, 'marcas');
  fs.mkdirSync(marcas);
  // roda no sh do git: deixa a marca e devolve o que recebeu
  const marca = (nome: string) => `sh -c 'echo x >> "${marcas.replaceAll('\\', '/')}/${nome}"; cat'`;
  const filho = repo('filho', { 'dentro.txt': 'f\n' });
  const p = repo('armado', {
    '.gitattributes': '*.f filter=mau\n*.g filter=a=b\n*.d diff=mau\n*.i filter=incl\n*.t diff=conv\n',
  });
  for (const [a, t] of Object.entries({
    'um.f': 'um\n',
    'dois.g': 'dois\n',
    'tres.d': 'tres\n',
    'quatro.i': 'q\n',
    'cinco.t': 'c\n',
  }))
    escrever(p, a, t);
  git(p, 'submodule', 'add', '-q', filho, 'sub');
  git(p, 'add', '-A');
  git(p, 'commit', '-qm', 'dois');

  // numa gravação só: um "git config" por linha é um processo por linha
  const q = (nome: string) => JSON.stringify(marca(nome)); // as aspas do git são as do JSON
  escrever(p, '.git/mais', `[filter "incl"]\n\tclean = ${q('clean-incluido')}\n`);
  fs.appendFileSync(
    path.join(p, '.git', 'config'),
    [
      '[filter "mau"]',
      `clean = ${q('clean')}`,
      `smudge = ${q('smudge')}`,
      'required = true',
      '[filter "a=b"]',
      `clean = ${q('clean-igual')}`,
      '[include]',
      'path = mais',
      '[diff]',
      `external = ${q('externo')}`,
      'submodule = diff',
      '[diff "mau"]',
      `command = ${q('comando')}`,
      '[diff "conv"]',
      `textconv = ${q('textconv')}`,
      '[core]',
      `fsmonitor = ${q('monitor')}`,
      '',
    ].join('\n'),
  );
  escrever(p, '.git/hooks/post-index-change', `#!/bin/sh\necho x >> "${marcas.replaceAll('\\', '/')}/hook"\n`);
  // o submódulo tem a configuração dele, que o git de cima não desliga
  const sub = path.join(p, 'sub');
  escrever(p, '.git/modules/sub/info/attributes', '*.txt filter=dosub\n');
  git(sub, 'config', 'filter.dosub.clean', marca('clean-do-submodulo'));

  const sujar = (conteudo: string) => {
    for (const a of ['um.f', 'dois.g', 'tres.d', 'quatro.i', 'cinco.t', 'sub/dentro.txt'])
      escrever(p, a, `${conteudo}\n`);
  };
  // o teste só vale se o git comum de fato rodar estas coisas
  sujar('com o git comum');
  git(p, 'status');
  git(p, 'diff');
  git(p, 'diff', '--no-ext-diff'); // o textconv só roda sem o diff externo na frente
  const rodou = fs.readdirSync(marcas);
  for (const m of [
    'clean',
    'clean-igual',
    'clean-incluido',
    'externo',
    'textconv',
    'monitor',
    'clean-do-submodulo',
    'hook',
  ])
    assert.ok(rodou.includes(m), `a armadilha "${m}" não disparou no git comum: ${rodou.join(' ')}`);
  for (const m of rodou) fs.rmSync(path.join(marcas, m));

  sujar('pela aba Codigo');
  const pedir = ligado(p);
  const r = await pedir();
  assert.deepEqual(Object.keys(resumo(r)), ['cinco.t', 'dois.g', 'quatro.i', 'tres.d', 'um.f']);
  for (const a of r.arquivos) assert.ok((await pedir<'mudancas'>({ arquivo: a.nome })).linhas.length, a.nome);
  assert.deepEqual(fs.readdirSync(marcas), []);
});
