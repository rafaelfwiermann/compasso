// O que o Windows faz com um arquivo que o dono manda abrir: se roda (programa, atalho, roteiro) ou se abre num programa; e
// a conferência antes de entregar a ele. Quem decide é este lado, pelo nome e pelo registro, nunca a página. O aviso do
// próprio Windows não é contornado: o arquivo vai como num clique duplo. Sem Electron aqui (test/programas.test.ts).
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { FichaArquivo, Fora, PedidoAbrir } from '../comum/arquivos';

/** Rodam, instalam ou mudam o Windows por si: sempre perguntam. */
const PROGRAMAS =
  /^(exe|com|scr|pif|bat|cmd|msi|msp|mst|msu|cpl|msc|jar|hta|lnk|url|reg|inf|scf|application|appref-ms|appx|appxbundle|msix|msixbundle|appinstaller|gadget|diagcab|settingcontent-ms|library-ms|search-ms|searchconnector-ms|website|theme|themepack|deskthemepack|wsb|rdp|chm|hlp|jnlp|xll)$/;
/** Roteiros: rodam, a não ser que o programa escolhido neste computador seja um editor (o .ps1 costuma ser). */
const ROTEIROS =
  /^(js|jse|vbs|vbe|wsf|wsh|ws|sct|wsc|ps1|ps1xml|ps2|psc1|psc2|psm1|psd1|msh|py|pyw|pyz|pyc|rb|rbw|pl|php|sh|ahk|au3|tcl|lua)$/;
// shortcut: editor que não está aqui faz o roteiro perguntar "Executar…"; pôr o nome quando alguém reclamar
const EDITOR = /notepad|sublime|vscode|\bcode( - insiders)?\.exe|cursor\.exe|devenv|idea64|powershell_ise|\bg?vim\b/i;

/** Ponto, espaço e letra que não se vê: o Windows os ignora ou o olho não os pega. */
const NO_FIM = /[.\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+$/u;
/** Os que viram a ordem das letras: "fdp.exe" aparece como "exe.pdf". */
const VIRA = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

export const nomeEngana = (caminho: string) => NO_FIM.test(caminho) || VIRA.test(caminho);
export const extensaoDe = (caminho: string) =>
  /\.([^.\\/]*)$/.exec(caminho.replace(NO_FIM, ''))?.[1].toLowerCase() ?? '';

/** reg query; '' quando a chave não existe. */
export type Registro = (chave: string, ...args: string[]) => Promise<string>;
const doRegistro: Registro = (chave, ...args) =>
  new Promise((ok, erro) => {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    execFile(reg, ['query', chave, ...args], { windowsHide: true, timeout: 5000 }, (e, saida) =>
      !e ? ok(saida) : e.code === 1 ? ok('') : erro(e),
    );
  });
// o reg escreve "(valor não definido)", no idioma do Windows, quando não há valor
const valor = (saida: string) => {
  const v = /REG_(?:EXPAND_)?SZ[ \t]+([^\r\n]*)/.exec(saida)?.[1].trim() ?? '';
  return v.startsWith('(') ? '' : v;
};

/** O que o registro diz do programa que abre a extensão. '': nenhum. '?': há um, ou não deu para saber. */
export async function programaDe(ext: string, registro = doRegistro): Promise<string> {
  try {
    const escolha = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${ext}\\UserChoice`;
    const id = valor(await registro(escolha, '/v', 'ProgId')) || valor(await registro(`HKCR\\.${ext}`, '/ve'));
    if (!id) return (await registro(`HKCR\\.${ext}\\OpenWithProgids`)).includes('REG_') ? '?' : '';
    const verbo = valor(await registro(`HKCR\\${id}\\shell`, '/ve')) || 'open';
    return `${id}\n${await registro(`HKCR\\${id}\\shell\\${verbo}`, '/s')}`;
  } catch {
    return '?';
  }
}

export async function oQueFaz(caminho: string, programa: (ext: string) => Promise<string>): Promise<Fora> {
  const ext = extensaoDe(caminho);
  if (PROGRAMAS.test(ext)) return 'executar';
  // PATHEXT: o que este computador executa pelo nome, inclusive o que o dono acrescentou
  const roda = ROTEIROS.test(ext) || (process.env.PATHEXT ?? '').toLowerCase().split(';').includes(`.${ext}`);
  return roda && !EDITOR.test(await programa(ext)) ? 'executar' : 'abrir';
}

/** Muda se o arquivo for escrito, trocado ou remarcado, mesmo com a data e o tamanho de antes. */
export const marcaDe = (i: fs.Stats) => `${i.size}-${i.mtimeMs}-${i.ctimeMs}-${i.ino}`;

/** A marca do Windows no que veio de fora (zonas 3 e 4). Só se lê: ela fica no arquivo, e o Windows avisa como sempre. */
const daInternet = (p: string) =>
  fs.promises.readFile(`${p}:Zone.Identifier`, 'utf8').then(
    t => /^ZoneId=[34]\b/m.test(t),
    () => false,
  );

/** A ficha lida, mais o que o botão de fora vai fazer. */
export async function comFora(f: FichaArquivo, programa?: (ext: string) => Promise<string>): Promise<FichaArquivo> {
  if (f.tipo === 'erro' || !programa) return f;
  const fora = await oQueFaz(f.caminho, programa);
  return { ...f, fora, internet: fora === 'executar' && (await daInternet(f.caminho)) };
}

export interface AbreFora {
  /** shell.openPath: '' deu certo. */
  abrir(caminho: string): Promise<string>;
  programaDe(ext: string): Promise<string>;
}

/** Confere de novo e entrega ao Windows. '': entregue; senão, o que houve. O erro de disco sobe para quem chama. */
export async function abrirFora({ caminho, executar, marca }: PedidoAbrir, windows: AbreFora): Promise<string> {
  if (nomeEngana(caminho))
    return 'O nome deste arquivo engana (ponto, espaço ou letra invisível). Não abri: confira e renomeie na pasta.';
  const p = path.win32.resolve(caminho);
  const info = await fs.promises.stat(p);
  if (!info.isFile()) return 'Isto não é um arquivo que se abra.';
  // sem extensão o Windows pode rodar o vizinho de mesmo nome com .exe ou .bat
  const ext = extensaoDe(p);
  const programa = ext && (await windows.programaDe(ext));
  if (!programa)
    return `Este computador não tem programa para ${ext ? `arquivos .${ext}` : 'arquivo sem extensão'}. Use "Mostrar na pasta" e escolha um em "Abrir com".`;
  if ((await oQueFaz(p, async () => programa)) === 'executar') {
    if (!executar) return 'Abrir este arquivo o executa. Não abri: confira e use "Executar…".';
    if (marcaDe(info) !== marca)
      return 'O arquivo mudou desde que foi mostrado, e não foi executado. Confira de novo antes.';
  }
  await (await fs.promises.open(p, 'r')).close(); // preso ou sem permissão: o openPath não diz por quê
  return (await windows.abrir(p))
    ? 'O Windows não abriu este arquivo. Confira a permissão e o programa deste tipo.'
    : '';
}
