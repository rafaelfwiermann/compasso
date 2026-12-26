// A leitura do que o git responde para a aba Código. Só funções puras (test/codigo.test.ts); quem roda o git é o codigo.ts.
import type { ArquivoMudado, TipoMudanca } from '../comum/codigo';

/** Os pedaços de uma saída com "-z". Cortada: o último, sem o fim, sai. */
function pedacos(saida: string): string[] {
  const p = saida.split('\0');
  p.pop(); // depois do último "\0" não há nada; cortada, há um pedaço pela metade
  return p;
}

const CONFLITOS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** "git status --porcelain=v1 -z": o que mudou desde o último commit, por arquivo. */
export function lerStatus(saida: string): ArquivoMudado[] {
  const p = pedacos(saida);
  const arquivos = new Map<string, ArquivoMudado>();
  for (let i = 0; i < p.length; i++) {
    const xy = p[i].slice(0, 2);
    let nome = p[i].slice(3);
    // renomeado e copiado trazem o nome de antes no pedaço seguinte
    const de = /[RC]/.test(xy) ? p[++i] : undefined;
    if (/[RC]/.test(xy) && de === undefined) break;
    let tipo: TipoMudanca;
    if (CONFLITOS.has(xy)) tipo = 'conflito';
    else if (xy === 'AD')
      continue; // entrou e saiu antes do commit: nada muda
    else if (xy[0] === 'R' || xy[1] === 'R') {
      tipo = 'renomeado';
      if (xy === 'RD') [tipo, nome] = ['apagado', de!];
    } else if (xy === '??' || xy[0] === 'A' || xy.includes('C')) tipo = 'novo';
    else if (xy.includes('D')) tipo = 'apagado';
    else tipo = 'mudado';
    const a: ArquivoMudado = { nome, tipo };
    if (tipo === 'renomeado') a.de = de;
    if (xy === '??') a.fora = true;
    // tirado do git e ainda no disco ("git rm --cached") aparece duas vezes
    arquivos.set(nome, arquivos.has(nome) ? { nome, tipo: 'mudado' } : a);
  }
  return [...arquivos.values()];
}

export interface Conta {
  entrou?: number;
  saiu?: number;
  binario?: boolean;
}

/** "git diff-index --numstat -z -M": as linhas de cada arquivo, pelo nome de agora. */
export function lerNumstat(saida: string): Map<string, Conta> {
  const p = pedacos(saida);
  const contas = new Map<string, Conta>();
  for (let i = 0; i < p.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(p[i]);
    if (!m) continue;
    let nome = m[3];
    if (!nome) nome = p[(i += 2)]; // renomeado: "a\td\t\0antes\0agora\0"
    if (nome === undefined) break;
    contas.set(nome, m[1] === '-' ? { binario: true } : { entrou: Number(m[1]), saiu: Number(m[2]) });
  }
  return contas;
}

const MAX_LINHAS = 3000;
const MAX_NA_LINHA = 2000;
export const curta = (l: string) => (l.length > MAX_NA_LINHA ? `${l.slice(0, MAX_NA_LINHA)} … (linha cortada)` : l);

/** O patch de um arquivo, sem o cabeçalho do git. */
export function lerPatch(texto: string): { linhas: string[]; binario?: boolean; cortada?: boolean } {
  const linhas: string[] = [];
  let dentro = false;
  let binario = false;
  for (const l of texto.split('\n')) {
    if (l.startsWith('@@')) dentro = true;
    else if (l.startsWith('diff --git ')) dentro = false;
    else if (!dentro && /^(Binary files .* differ|GIT binary patch)/.test(l)) binario = true;
    if (!dentro || l === '') continue;
    if (linhas.length === MAX_LINHAS) return { linhas, cortada: true };
    linhas.push(curta(l.replace(/\r$/, '')));
  }
  return binario ? { linhas, binario } : { linhas };
}

/** Um arquivo que o git ainda não acompanha: tudo é o que entrou. */
export function comoNovo(texto: string): { linhas: string[]; cortada?: boolean } {
  const t = texto.split('\n');
  if (t.at(-1) === '') t.pop();
  const linhas = t.slice(0, MAX_LINHAS).map(l => curta(`+${l.replace(/\r$/, '')}`));
  return t.length > MAX_LINHAS ? { linhas, cortada: true } : { linhas };
}

// pelo nome: .env, chaves, certificados e os arquivos de senha conhecidos
const SEGREDO =
  /(^|\/)(\.env(\..*)?|[^/]*\.env|\.npmrc|\.netrc|\.pgpass|\.htpasswd|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml|ini|env)|[^/]*\.(pem|key|pfx|p12|ppk|jks|keystore|crt|cer|der|asc|gpg|kdbx))$/i;
export const pareceSegredo = (nome: string) => SEGREDO.test(nome);

/**
 * "git config -z --show-scope --get-regexp ^filter\.": os filtros que o próprio repositório configura. Os do computador
 * do dono (git-lfs, por exemplo) seguem valendo.
 */
export function filtrosDoProjeto(saida: string): string[] {
  const p = pedacos(saida);
  const nomes = new Set<string>();
  for (let i = 0; i + 1 < p.length; i += 2) {
    const chave = p[i + 1].split('\n')[0];
    if ((p[i] === 'local' || p[i] === 'worktree') && chave.startsWith('filter.'))
      nomes.add(chave.slice('filter.'.length, chave.lastIndexOf('.')));
  }
  return [...nomes];
}
