// A aba Código: que pastas a página pode escolher (a do projeto e as cópias de trabalho dos ajudantes de pé) e o que mudou
// em cada uma e ainda não foi gravado no git. Só leitura (git.ts), um pedido por vez. Sem Electron aqui
// (test/codigo.test.ts e codigo-armado.test.ts).
import * as fs from 'fs';
import * as path from 'path';
import type { ArquivoMudado, PastaCodigo, PedidoCodigo, RespostaCodigo } from '../comum/codigo';
import { decodificar } from './arquivos';
import { acharGit, ambiente, rodar, type Saida } from './git';
import { comoNovo, filtrosDoProjeto, lerNumstat, lerPatch, lerStatus, pareceSegredo } from './git-saida';
import type { Mandar, Receber } from './pagina';

type Mudancas = Extract<RespostaCodigo, { tipo: 'mudancas' }>;

const PRAZO = 15_000;
const TETO_LISTA = 4 * 1024 * 1024;
const TETO_PATCH = 400 * 1024;
export const MAX_ARQUIVOS = 2000;
const MAX_CONTADO = 1024 * 1024; // um arquivo novo maior que isto fica sem a conta de linhas
const MAX_CONTADOS = 16 * 1024 * 1024; // e a soma deles para aqui

const SEM_GIT = 'O git não está instalado neste computador, ou não está no PATH. Instale o Git para Windows.';
const GIT_VELHO = 'O git deste computador é antigo demais para isto. Atualize para o 2.31 ou mais novo.';

/** Para a página ler; o resto da mensagem do git não vai. */
function motivoDe(r: Saida, pasta: string): string {
  if (r.demorou) return 'O git demorou demais para responder. Tente atualizar daqui a pouco.';
  if (/not a git repository|must be run in a work tree/i.test(r.erro))
    return temAcima(pasta, '.svn')
      ? 'Este projeto usa SVN, e a aba Código só lê git. Veja as mudanças no TortoiseSVN.'
      : 'Esta pasta não usa git: não há o que comparar.';
  if (/dubious ownership/i.test(r.erro))
    return 'O git não confia nesta pasta, que é de outro usuário do Windows. Libere com "git config --global --add safe.directory".';
  const linha = r.erro.split('\n').find(l => l.trim()) ?? '';
  return `O git não respondeu${linha ? `: ${linha.trim().slice(0, 200)}` : '.'}`;
}

function temAcima(pasta: string, nome: string): boolean {
  for (let p = pasta; ; p = path.dirname(p)) {
    if (fs.existsSync(path.join(p, nome))) return true;
    if (path.dirname(p) === p) return false;
  }
}

/** O que ficou pela metade: o git guarda um arquivo ou uma pasta enquanto isso. */
const PELA_METADE: [string, string][] = [
  ['MERGE_HEAD', 'uma junção'],
  ['rebase-merge', 'um rebase'],
  ['rebase-apply', 'um rebase'],
  ['CHERRY_PICK_HEAD', 'um cherry-pick'],
  ['REVERT_HEAD', 'um revert'],
];

/** As linhas de um arquivo que o git não acompanha, e se é binário. */
async function ler(arquivo: string, teto: number) {
  const info = await fs.promises.lstat(arquivo);
  // link não se segue: apontaria para fora do repositório
  if (!info.isFile())
    return { outro: info.isSymbolicLink() ? 'É um atalho (link) para outro lugar.' : 'Não é um arquivo.' };
  if (info.size > teto) return { grande: true };
  const d = decodificar(await fs.promises.readFile(arquivo), false);
  return d ? { texto: d.texto, tamanho: info.size } : { binario: true };
}

/** Conta o que entrou nos arquivos novos, que o git não conta. */
async function contarNovos(raiz: string, arquivos: ArquivoMudado[]) {
  let sobra = MAX_CONTADOS;
  for (const a of arquivos) {
    if (!a.fora || a.nome.endsWith('/') || sobra <= 0) continue;
    const l = await ler(path.join(raiz, a.nome), Math.min(MAX_CONTADO, sobra)).catch(() => undefined);
    if (l?.binario) a.binario = true;
    if (l?.texto === undefined) continue;
    sobra -= l.tamanho!;
    a.entrou = l.texto.split('\n').length - (l.texto === '' || l.texto.endsWith('\n') ? 1 : 0);
    a.saiu = 0;
  }
}

interface Repositorio {
  git: string;
  raiz: string;
  pastaGit: string;
  env: NodeJS.ProcessEnv;
}

export interface OpcoesCodigo {
  receber: Receber;
  enviar: Mandar;
  /** A pasta do projeto. */
  projeto: string;
  /** Os ajudantes de pé da missão e a pasta em que cada um abriu. */
  ajudantes(missao: string): { codigo: string; pasta: string }[];
  /** A janela e a página estão à vista; sem isto, sempre. */
  aVista?(): boolean;
  env?: NodeJS.ProcessEnv;
}

export function ligarCodigo({ receber, enviar, projeto, ajudantes, aVista, env = process.env }: OpcoesCodigo) {
  const chave = (p: string) => path.resolve(p).toLowerCase();
  const numeros = new Map<string, number>([[chave(projeto), 0]]); // o número de cada pasta não muda enquanto o app vive
  const listas = new Map<string, Map<string, ArquivoMudado>>(); // a última de cada pasta
  const versoes = new Map<string, boolean>(); // por executável: serve?

  function pastas(missao: string): PastaCodigo[] {
    const copias = new Map<string, { caminho: string; donos: string[] }>();
    for (const { codigo, pasta } of ajudantes(missao)) {
      const k = chave(pasta);
      if (k === chave(projeto)) continue;
      const c = copias.get(k) ?? { caminho: path.resolve(pasta), donos: [] };
      c.donos.push(codigo);
      copias.set(k, c);
    }
    return [
      { id: 0, nome: 'Pasta do projeto', caminho: projeto },
      ...[...copias].map(([k, c]) => {
        if (!numeros.has(k)) numeros.set(k, numeros.size);
        return { id: numeros.get(k)!, nome: `${c.donos.join(', ')}: ${path.basename(c.caminho)}`, caminho: c.caminho };
      }),
    ];
  }

  const roda = (r: Repositorio, args: string[], teto = TETO_LISTA) =>
    rodar(r.git, args, { cwd: r.raiz, env: r.env, prazo: PRAZO, teto });

  /** O repositório da pasta, já com os filtros dele desligados; um texto: por que não dá. */
  async function abrir(pasta: string): Promise<Repositorio | string> {
    if (!fs.existsSync(pasta)) return 'Esta pasta não existe mais.';
    const git = acharGit(env);
    if (!git) return SEM_GIT;
    const r: Repositorio = { git, raiz: pasta, pastaGit: '', env: ambiente(env) };
    if (!versoes.has(git)) {
      const v = await roda(r, ['--version']);
      const [, maior, menor] = /(\d+)\.(\d+)/.exec(v.saida.toString()) ?? [];
      if (v.codigo) return motivoDe(v, pasta);
      versoes.set(git, Number(maior) > 2 || (Number(maior) === 2 && Number(menor) >= 31));
    }
    if (!versoes.get(git)) return GIT_VELHO;
    const onde = await roda(r, ['rev-parse', '--show-toplevel', '--absolute-git-dir']);
    if (onde.codigo) return motivoDe(onde, pasta);
    const [raiz, pastaGit] = onde.saida.toString().split('\n');
    Object.assign(r, { raiz: path.resolve(raiz), pastaGit: path.resolve(pastaGit) });
    const filtros = await roda(r, ['config', '-z', '--show-scope', '--get-regexp', '^filter\\.']);
    // 1: não há nenhum. Outra falha: sem saber quais há, nada que os rodaria pode rodar
    if (filtros.codigo !== 0 && filtros.codigo !== 1) return motivoDe(filtros, pasta);
    r.env = ambiente(env, filtrosDoProjeto(filtros.saida.toString()));
    return r;
  }

  /** O commit com que se compara; sem nenhum ainda, a árvore vazia. */
  async function base(r: Repositorio): Promise<string> {
    const head = await roda(r, ['rev-parse', '--verify', '-q', 'HEAD']);
    if (!head.codigo) return 'HEAD';
    return (await roda(r, ['hash-object', '-t', 'tree', '--stdin'])).saida.toString().trim();
  }

  // --ignore-submodules=dirty: olhar dentro de um submódulo rodaria o git com a configuração dele
  const SEM_PROGRAMAS = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short', '-M'];

  async function listar(pasta: PastaCodigo, ofertadas: PastaCodigo[]): Promise<RespostaCodigo> {
    const sem = (motivo: string): RespostaCodigo => ({ tipo: 'sem', pastas: ofertadas, pasta: pasta.id, motivo });
    const r = await abrir(pasta.caminho);
    if (typeof r === 'string') return sem(r);
    const status = await roda(r, [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--renames',
      '--ignore-submodules=dirty',
    ]);
    if (status.codigo && !status.cortada) return sem(motivoDe(status, pasta.caminho));
    const numstat = await roda(r, ['diff-index', '--numstat', '-z', ...SEM_PROGRAMAS, await base(r), '--']);
    const contas = lerNumstat(numstat.saida.toString());
    const todos = lerStatus(status.saida.toString()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const arquivos = todos.slice(0, MAX_ARQUIVOS);
    for (const a of arquivos) {
      Object.assign(a, contas.get(a.nome));
      if (pareceSegredo(a.nome) || (a.de && pareceSegredo(a.de))) a.segredo = true;
    }
    await contarNovos(r.raiz, arquivos);
    listas.set(chave(pasta.caminho), new Map(arquivos.map(a => [a.nome, a])));
    return {
      tipo: 'lista',
      pastas: ofertadas,
      pasta: pasta.id,
      raiz: r.raiz,
      arquivos,
      cortada: status.cortada || todos.length > MAX_ARQUIVOS,
      juncao: PELA_METADE.find(([nome]) => fs.existsSync(path.join(r.pastaGit, nome)))?.[1],
    };
  }

  /** O arquivo do disco, como está: o novo, que o git não compara, e o que está em conflito. */
  async function doDisco(raiz: string, a: ArquivoMudado): Promise<Mudancas> {
    const l = await ler(path.join(raiz, a.nome), TETO_PATCH);
    if (l.texto !== undefined) return { tipo: 'mudancas', ...comoNovo(l.texto) };
    if (l.binario) return { tipo: 'mudancas', linhas: [], binario: true };
    return { tipo: 'mudancas', linhas: [], nota: l.outro ?? 'Grande demais para mostrar aqui. Abra o arquivo.' };
  }

  async function mudancas(pasta: PastaCodigo, nome: string, mostrar: boolean): Promise<RespostaCodigo> {
    const dizer = (nota: string): RespostaCodigo => ({ tipo: 'mudancas', linhas: [], nota });
    // o nome só vale se veio na lista que este lado fez
    const a = listas.get(chave(pasta.caminho))?.get(nome);
    if (!a) return dizer('A lista mudou. Atualize para ver.');
    if (a.segredo && !mostrar) return { tipo: 'mudancas', linhas: [], segredo: true };
    if (a.nome.endsWith('/')) return dizer('É outro repositório git dentro deste: escolha a pasta dele para ver.');
    const r = await abrir(pasta.caminho);
    if (typeof r === 'string') return dizer(r);
    if (a.fora) return doDisco(r.raiz, a);
    if (a.tipo === 'conflito')
      return { ...(await doDisco(r.raiz, a)), nota: 'Em conflito: o arquivo como está, com as marcas <<<<<<<.' };
    const p = await roda(
      r,
      [
        '--literal-pathspecs',
        'diff-index',
        '-p',
        ...SEM_PROGRAMAS,
        await base(r),
        '--',
        ...(a.de ? [a.de] : []),
        a.nome,
      ],
      TETO_PATCH,
    );
    if (p.codigo && !p.cortada) return dizer(motivoDe(p, pasta.caminho));
    const d = decodificar(p.saida, p.cortada);
    if (!d) return { tipo: 'mudancas', linhas: [], binario: true };
    const lido = lerPatch(d.texto);
    return { tipo: 'mudancas', ...lido, cortada: lido.cortada || p.cortada };
  }

  async function atender({ missao, pasta, arquivo, mostrar }: PedidoCodigo): Promise<RespostaCodigo> {
    if (aVista && !aVista()) return { tipo: 'parado' };
    const ofertadas = pastas(missao);
    const escolhida = ofertadas.find(p => p.id === pasta);
    if (!escolhida)
      return { tipo: 'sem', pastas: ofertadas, pasta, motivo: 'Essa cópia de trabalho não está mais aberta.' };
    return arquivo === undefined ? listar(escolhida, ofertadas) : mudancas(escolhida, arquivo, !!mostrar);
  }

  let fila = Promise.resolve();
  receber('codigo', (n, pedido) => {
    fila = fila
      .then(() => atender(pedido))
      .catch((e: Error): RespostaCodigo => {
        console.error(`[codigo] ${e.message}`);
        const motivo = `Não consegui ler as mudanças (${(e as NodeJS.ErrnoException).code ?? e.message}).`;
        return pedido.arquivo === undefined
          ? { tipo: 'sem', pastas: pastas(pedido.missao), pasta: pedido.pasta, motivo }
          : { tipo: 'mudancas', linhas: [], nota: motivo };
      })
      .then(r => enviar('codigo-resposta', n, r));
  });
}
