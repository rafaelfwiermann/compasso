// Carrega os scripts da tela (dist\renderer) num teste. São scripts comuns, sem import nem export: entram juntos, na
// ordem dada, dentro de uma função que recebe no lugar do navegador o que o teste passar.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

/** As classes de campo do navegador, para script que pergunta `instanceof` com o DOM falso. */
const CAMPOS = 'class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}';

function ler(nome: string): string {
  try {
    return readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  } catch (e) {
    throw new Error(`não li o script da tela "${nome}.js" em dist\\renderer: confira o nome e compile`, { cause: e });
  }
}

/**
 * Lê os scripts uma vez e devolve a função que monta a tela: cada chamada é uma tela nova, com o estado zerado.
 * `devolve` é o que sai dela (expressão JS); `globais`, os nomes que ela recebe, na ordem dos argumentos; `campos`
 * declara as classes de campo; `depois` roda após os scripts, para trocar o que só existe no navegador.
 */
// Sem <T>, o que sai é `any`, como o do runInThisContext: os nomes da tela já são globais com tipo.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function carregar<T = any>(
  scripts: string[],
  devolve: string,
  globais: string[] = [],
  { campos = false, depois = '' } = {},
): (...valores: unknown[]) => T {
  const falta = JSON.stringify(`não saiu dos scripts da tela (${scripts.join(', ')}): `);
  return runInThisContext(`(function (${globais.join(', ')}) {${campos ? CAMPOS : ''}
${scripts.map(ler).join('\n')}
${depois}
try { return (${devolve}); } catch (e) { throw new Error(${falta} + e.message); }
})`) as (...valores: unknown[]) => T;
}
