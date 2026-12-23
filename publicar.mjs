// Publica a versão como rascunho de Release (.github\workflows\publicar.yml). Quem confere e publica é o dono do
// repositório. Nada aqui apaga ou troca Release que já existe.
//   node publicar.mjs conferir                                        recusa antes de gastar a prova
//   node publicar.mjs rascunho "<Compasso Setup.exe>" <sha256 da prova>
// Pede o gh e as variáveis do GitHub Actions (GITHUB_REF, GITHUB_SHA). Testado em app\src\test\publicar.test.ts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const noGh = args => execFileSync('gh', args, { encoding: 'utf8' });

/** Devolve a versão a publicar; o que impede sai como erro. */
export function conferir({ raiz, ramo, gh = noGh }) {
  if (ramo !== 'refs/heads/main') throw new Error(`Só se publica a partir da main, e esta execução é de "${ramo}".`);
  const { version: versao } = JSON.parse(readFileSync(join(raiz, 'app', 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(versao ?? '')) throw new Error(`Versão estranha no app\\package.json: "${versao}".`);
  const texto = join(raiz, 'docs', 'versoes', `${versao}.md`);
  if (!existsSync(texto) || !readFileSync(texto, 'utf8').trim())
    throw new Error(`Falta o texto da versão: escreva docs\\versoes\\${versao}.md.`);
  const etiqueta = `v${versao}`;
  // a busca de etiquetas é por começo do nome (beta.2 traz a beta.20); os rascunhos só aparecem na lista de Releases
  const usadas = [
    ...gh(['api', '--paginate', `repos/{owner}/{repo}/git/matching-refs/tags/${etiqueta}`, '--jq', '.[].ref']).split('\n'),
    ...gh(['api', '--paginate', 'repos/{owner}/{repo}/releases', '--jq', '.[].tag_name']).split('\n'),
  ].map(l => l.trim().replace(/^refs\/tags\//, ''));
  if (usadas.includes(etiqueta))
    throw new Error(
      `A etiqueta ${etiqueta} já existe (etiqueta, Release ou rascunho). Suba a versão no app\\package.json; ` +
        'se for um rascunho que não serviu, apague-o à mão antes.',
    );
  return versao;
}

/** Cria o rascunho com o mesmo arquivo que passou na prova, renomeado com a versão, e o sha256 dele. */
export function rascunho({ raiz, ramo, commit, exe, sha256, gh = noGh }) {
  const versao = conferir({ raiz, ramo, gh });
  const nome = `Compasso-Setup-${versao}.exe`;
  const copia = join(dirname(resolve(exe)), nome);
  copyFileSync(exe, copia);
  const achado = createHash('sha256').update(readFileSync(copia)).digest('hex');
  if (achado !== sha256?.toLowerCase())
    throw new Error(`O instalador não é o que passou na prova: sha256 ${achado}, e a prova mediu ${sha256 || '(nada)'}.`);
  writeFileSync(`${copia}.sha256`, `${achado}  ${basename(copia)}\n`);
  gh([
    'release', 'create', `v${versao}`, copia, `${copia}.sha256`,
    '--draft', '--prerelease',
    '--target', commit,
    '--title', `compasso ${versao.replace(/-([a-z]+)\./i, ' $1 ')}`,
    '--notes-file', join(raiz, 'docs', 'versoes', `${versao}.md`),
  ]);
  return { versao, sha256: achado };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [acao, exe, sha256] = process.argv.slice(2);
  const pedido = { raiz: dirname(fileURLToPath(import.meta.url)), ramo: process.env.GITHUB_REF };
  try {
    if (acao === 'conferir') console.log(`Pode publicar a v${conferir(pedido)}.`);
    else if (acao === 'rascunho' && exe) {
      const r = rascunho({ ...pedido, commit: process.env.GITHUB_SHA, exe, sha256 });
      console.log(`Rascunho da v${r.versao} criado. sha256: ${r.sha256}`);
    } else throw new Error('Uso: node publicar.mjs conferir | rascunho "<Compasso Setup.exe>" <sha256>');
  } catch (e) {
    console.error(`Não publiquei: ${e.message}`);
    process.exit(1);
  }
}
