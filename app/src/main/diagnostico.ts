// O que o "claude doctor" escreve, virando uma lista simples. A saída é texto em inglês, sem formato prometido (lida na
// 2.1.357): o que não se reconhece aparece como aviso, com o texto dele, e nunca some.
import type { ItemDiagnostico } from '../comum/ia-claude';

const INSTALADO: Record<string, string> = { 'npm-global': 'pelo npm', native: 'pelo instalador oficial' };
const SEM_INTERESSE = /^(Remote Control|This machine|For a full setup checkup)/;

const item = (nivel: ItemDiagnostico['nivel'], texto: string, detalhe = ''): ItemDiagnostico => ({
  nivel,
  texto,
  detalhe,
});

/** Cada "- " do bloco, com as linhas recuadas dele. */
const pontos = (linhas: string[]) =>
  linhas
    .join('\n')
    .split(/^- /m)
    .map(p => p.trim())
    .filter(p => p);

function doPrograma(bloco: string): ItemDiagnostico[] {
  const campo = (nome: string) => new RegExp(`^${nome}: (.+)$`, 'm').exec(bloco)?.[1] ?? '';
  const [, como, versao] = /^(.+) \((.+)\)$/.exec(campo('Running')) ?? ['', campo('Running'), ''];
  const busca = campo('Search');
  const sozinho = campo('Auto-updates');
  return [
    item('ok', `Instalado ${INSTALADO[como] ?? `(${como})`}${versao && `, versão ${versao}`}`),
    ...(sozinho
      ? [item('ok', `Atualização automática ${/^enabled/.test(sozinho) ? 'ligada' : 'desligada'}`, sozinho)]
      : []),
    ...(busca && !/^OK/.test(busca) ? [item('aviso', 'Busca nos arquivos com problema', busca)] : []),
  ];
}

function daRede(linhas: string[]): ItemDiagnostico[] {
  return pontos(linhas).flatMap(p => {
    const [, quem, resposta] = /^(API|Sign-in)[^:]*: ([^\n]*)/.exec(p) ?? [];
    if (!quem) return /^ANTHROPIC_BASE_URL:/.test(p) ? [] : [item('aviso', 'Conexão não testada por inteiro', p)];
    const nome = quem === 'API' ? 'A Anthropic' : 'A página de entrar na conta';
    return /^answered HTTP 200\b/.test(resposta)
      ? [item('ok', `${nome} respondeu`)]
      : [item('erro', `${nome} não respondeu como devia: confira a internet, o proxy e o antivírus`, resposta)];
  });
}

// eslint-disable-next-line no-control-regex
export const semCores = (saida: string) => saida.replace(/\x1b\[[0-9;]*[A-Za-z]|\r/g, '').trim();

/** Espera a saída já sem as cores. */
export function lerDiagnostico(saida: string): ItemDiagnostico[] {
  const blocos = saida
    .split(/\n\s*\n/)
    .map(b => b.trim())
    .filter(b => b && b !== 'Claude Code doctor');
  const programa = blocos.find(b => /^Running: /m.test(b));
  if (!programa)
    return [item('aviso', 'O claude doctor respondeu de um jeito que esta versão do compasso não entende')];
  const itens = doPrograma(programa);
  const configuracao: ItemDiagnostico[] = [];
  for (const b of blocos) {
    if (b === programa || SEM_INTERESSE.test(b)) continue;
    const [titulo, ...linhas] = b.split('\n');
    if (titulo === 'No installation issues found.') itens.push(item('ok', 'Nenhum problema na instalação'));
    else if (titulo === 'API connectivity') itens.push(...daRede(linhas));
    else if (titulo === 'Invalid settings')
      configuracao.push(...pontos(linhas).map(p => item('erro', 'Erro num arquivo de configuração do Claude', p)));
    else itens.push(item('aviso', titulo, linhas.join('\n').trim()));
  }
  return [...itens, ...(configuracao.length ? configuracao : [item('ok', 'Arquivos de configuração sem erros')])];
}
