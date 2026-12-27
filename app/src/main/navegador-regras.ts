// As regras do navegador do dono: o que é endereço, o que se bloqueia e os textos. Puras, sem Electron.
import { BlockList, isIP } from 'net';
import { MAX_ENDERECO } from '../comum/navegador';

/** As portas que o compasso usa de fábrica (servidor e memória, nos dois canais). */
export const PORTAS_DO_COMPASSO = [7777, 7778, 7779, 7780];
/** E as deste app, quando aberto com outra porta: a memória fica duas acima (nucleo/memoria.go). */
export const portasDoCompasso = (porta: number): ReadonlySet<number> =>
  new Set([...PORTAS_DO_COMPASSO, ...(porta > 0 ? [porta, porta + 2] : [])]);

// loopback, rede de casa e de empresa, link-local e o que não é endereço de ninguém na internet; o IPv4 escrito dentro de um
// IPv6 (::ffff:127.0.0.1) cai nas regras de IPv4
const DE_DENTRO = new BlockList();
for (const [rede, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  DE_DENTRO.addSubnet(rede, bits, 'ipv4');
  DE_DENTRO.addSubnet(`64:ff9b::${rede}`, 96 + bits, 'ipv6'); // o mesmo, pelo tradutor de IPv6 da rede (NAT64)
}
for (const [rede, bits] of [
  ['::', 96],
  ['64:ff9b:1::', 48],
  ['2001::', 32], // Teredo e 6to4: levam um IPv4 dentro, e nenhum site mora neles
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  DE_DENTRO.addSubnet(rede, bits, 'ipv6');

/** O nome sem os colchetes do IPv6, o ponto do fim e as maiúsculas. */
export const nomeDe = (host: string) =>
  host
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.$/, '');

export function ipDeDentro(ip: string): boolean {
  const tipo = isIP(ip);
  return tipo > 0 && DE_DENTRO.check(ip, tipo === 4 ? 'ipv4' : 'ipv6');
}

export const esteComputador = (host: string) => {
  const n = nomeDe(host);
  return (
    n === 'localhost' ||
    n.endsWith('.localhost') ||
    n === '::1' ||
    n === '0.0.0.0' ||
    (isIP(n) === 4 && /^127\./.test(n))
  );
};

/** Pelo nome já se sabe que é desta máquina ou da rede interna. null: só resolvendo o nome. */
export function dentroPeloNome(host: string): boolean | null {
  const n = nomeDe(host);
  if (isIP(n)) return ipDeDentro(n);
  if (esteComputador(n) || !n.includes('.') || /\.(local|lan|internal|intranet|home\.arpa)$/.test(n)) return true;
  return null;
}

const ler = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/** O perfil do projeto. Só o que o Windows distingue em nome de pasta fica como está: dois ids nunca dão o mesmo perfil. */
export const particaoDe = (ws: string) =>
  `persist:nav-${ws.replace(/[^a-z0-9-]/g, c => `_${c.charCodeAt(0).toString(16)}_`)}`;

/**
 * O endereço que se mostra e se guarda: sem o "usuario:senha@", que passaria por nome de site (https://banco.com@outro.com).
 * Comprido demais, só o site: um deles teria milhões de letras, em cada estado e em cada gravação.
 */
export function enderecoLimpo(url: string): string {
  const u = ler(url);
  if (!u || !/^https?:$/.test(u.protocol)) return url.slice(0, MAX_ENDERECO);
  if (url.length > MAX_ENDERECO) return `${u.origin}/`;
  if (!u.username && !u.password) return url;
  u.username = u.password = '';
  return u.href;
}

export const daWeb = (url: string) => /^https?:$/.test(ler(url)?.protocol ?? '');
/** O que um quadro pode abrir: a página inteira, só web e about:blank; um quadro de dentro, também o que ela mesma cria. */
export function navegavel(url: string, principal: boolean): boolean {
  if (daWeb(url) || url === 'about:blank') return true;
  return !principal && /^(about|blob|data):/.test(url);
}

const PROTOCOLOS = new Set(['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:', 'about:']);
/** Por que esta requisição não sai, só pelo endereço dela; '' se pode. */
export function proibida(url: string, portas: ReadonlySet<number>): string {
  const u = ler(url);
  if (!u) return 'endereço que não se lê';
  if (!PROTOCOLOS.has(u.protocol)) return `o navegador só abre páginas http e https, e não ${u.protocol}`;
  if (!/^(https?|wss?):$/.test(u.protocol)) return '';
  const porta = Number(u.port) || (/s:$/.test(u.protocol) ? 443 : 80);
  // em qualquer endereço: um nome de fora pode apontar para esta máquina
  return portas.has(porta) ? `a porta ${porta} é do próprio compasso` : '';
}

export interface Requisicao {
  url: string;
  /** resourceType do Electron. */
  tipo: string;
  metodo: string;
  /** Quem pediu; ausente: o navegador (o dono digitou o endereço); 'null': origem sem nome (data:, quadro isolado). */
  origem?: string;
  /** O endereço que redirecionou para este: a origem continua a de quem pediu o primeiro. */
  veioDe?: string;
}

/**
 * Um site de fora não chama esta máquina nem a rede interna: 'barrada'. Se o que ele quer é abrir na própria aba um endereço
 * daqui ('pagina': link, redirecionamento, volta de um login), quem decide é a aba; mandar um formulário, não pode.
 * dentro: o nome é desta máquina ou da rede interna (dentroPeloNome e, sem saber, a resolução dele).
 * eraDeFora: o nome já respondeu da internet. O dono de um domínio pode apontá-lo para cá depois que a página abriu, e ela
 * passaria a ler o que é daqui como se fosse dela.
 */
export async function chamaParaDentro(
  r: Requisicao,
  dentro: (host: string) => Promise<boolean>,
  eraDeFora: (host: string) => boolean = () => false,
): Promise<'livre' | 'pagina' | 'barrada'> {
  const quem = [r.origem, r.veioDe].filter(o => o !== undefined).map(o => ler(o)?.hostname ?? '');
  const destino = ler(r.url)?.hostname;
  if (!quem.length || !destino) return 'livre'; // data: e blob: não saem da máquina
  if (quem.every(h => nomeDe(h) === nomeDe(destino) && !eraDeFora(h))) return 'livre';
  if (!(await dentro(destino))) return 'livre';
  const deFora = await Promise.all(quem.map(async h => !h || eraDeFora(h) || !(await dentro(h))));
  if (!deFora.includes(true)) return 'livre';
  return r.tipo === 'mainFrame' && /^(GET|HEAD)$/i.test(r.metodo) ? 'pagina' : 'barrada';
}

/**
 * O que foi digitado vira endereço: sem protocolo, https, ou http se for desta máquina. O que não parece endereço é
 * recusado aqui, sem ir a buscador nenhum.
 */
export function endereco(texto: string): { url: string } | { recusa: string } {
  const t = texto.trim();
  const recusa = (motivo: string) => ({ recusa: motivo });
  if (!t) return recusa('Escreva um endereço, como example.com ou localhost:4200.');
  const naoParece = () =>
    recusa(
      `"${t.slice(0, 80)}" não parece um endereço. O navegador não procura na internet: escreva o endereço do site.`,
    );
  const comProtocolo = /^https?:\/\//i.test(t);
  // "localhost:4200" tem dois-pontos e não é protocolo: depois deles vem a porta
  if (!comProtocolo && /^[a-z][a-z0-9+.-]*:(?!\d+([/?#]|$))/i.test(t))
    return recusa(`O navegador só abre http e https, e não "${t.slice(0, t.indexOf(':') + 1)}".`);
  if (/\s/.test(comProtocolo ? t.split(/[?#]/)[0] : t)) return naoParece();
  const u = ler(comProtocolo ? t : `https://${t}`);
  if (!u || !u.hostname || u.username || u.password) return naoParece();
  if (!comProtocolo) {
    const escrito = t.split(/[/?#]/)[0];
    const n = nomeDe(u.hostname);
    const temPorta = /:\d+$/.test(escrito);
    const temCaminho = t.length > escrito.length;
    const numero = isIP(n) === 4 && !/^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(escrito); // "2024" e "1.5" viram IPv4 na URL
    const ponto = n.includes('.') && !/\.\d+$/.test(n);
    if (numero || !(esteComputador(n) || isIP(n) || ponto || temPorta || temCaminho)) return naoParece();
    if (esteComputador(n)) u.protocol = 'http:';
  }
  return { url: u.href };
}

/** ips: os desta máquina na rede. */
export const daMaquina = (host: string, ips: readonly string[]) => esteComputador(host) || ips.includes(nomeDe(host));

/**
 * O endereço que o agente escreveu; se ele pode ir lá é outra conferência (navegador-sites.ts). A recusa não repete o que ele
 * escreveu, porque vai para o log do servidor.
 */
export function enderecoDoAgente(
  texto: string,
  ips: readonly string[],
  portas: ReadonlySet<number>,
): { url: string } | { recusa: string } {
  const r = endereco(texto);
  if ('recusa' in r)
    return {
      recusa:
        'Isso não é um endereço que o navegador abra. Use http ou https, como localhost:4200/tela ou exemplo.com.br.',
    };
  const u = new URL(r.url);
  // o IP desta máquina na rede, como o localhost
  if (!/^https?:/i.test(texto.trim()) && daMaquina(u.hostname, ips)) u.protocol = 'http:';
  if (proibida(u.href, portas)) return { recusa: 'Essa porta é do próprio compasso, e o navegador não a abre.' };
  return { url: u.href };
}

/** O erro de carga do Chromium, em português. */
export function erroDeCarga(codigo: number): string {
  if (codigo === -20) return 'O compasso bloqueou este endereço.';
  if (codigo === -105 || codigo === -137) return 'Não achei esse endereço. Confira se o nome está certo.';
  if (codigo === -102) return 'Ninguém respondeu nesse endereço. Se for um sistema seu, confira se ele está ligado.';
  if (codigo === -106) return 'Este computador está sem internet.';
  if (codigo === -120 || codigo === -121) return 'Não consegui me ligar a esse endereço.';
  if (codigo === -7 || codigo === -118) return 'O site demorou demais para responder.';
  if (codigo <= -200 && codigo >= -219)
    return 'O certificado do site não é válido, e a página não foi aberta para proteger os seus dados.';
  if (codigo === -312) return 'O navegador não abre essa porta, reservada a outro serviço.';
  if (codigo === -310) return 'O site fica mandando de um endereço para outro sem parar.';
  return `A página não abriu (erro ${codigo}).`;
}

/** O que dizer ao agente da página que abriu. */
export function abriuAssim(status: number, carregando: boolean): string {
  const resto = carregando ? ' Uma parte dela ainda está carregando; já dá para usar.' : '';
  const robo = [401, 403, 429].includes(status)
    ? ' Se for bloqueio de robô, não insista: chame o dono, que pode assumir a aba.'
    : '';
  return `Abri${status >= 400 ? `, e o servidor respondeu com erro ${status}` : ''}.${robo}${resto}`;
}

const PERMISSOES: Record<string, string> = {
  media: 'usar a câmera ou o microfone',
  geolocation: 'saber onde você está',
  notifications: 'mandar notificações',
  'clipboard-read': 'ler a área de transferência',
  'clipboard-sanitized-write': 'escrever na área de transferência',
  'display-capture': 'gravar a tela',
  fullscreen: 'ocupar a tela inteira',
  openExternal: 'abrir outro programa do computador',
  'local-network-access': 'falar com a sua rede interna',
  'loopback-network': 'falar com programas deste computador',
  'local-network': 'falar com a sua rede interna',
  midi: 'usar instrumentos musicais',
  midiSysex: 'usar instrumentos musicais',
  pointerLock: 'prender o mouse',
  fileSystem: 'mexer nos seus arquivos',
};
export const negado = (permissao: string) =>
  `O site pediu para ${PERMISSOES[permissao] ?? `usar "${permissao}"`}, e o compasso negou.`;

const ZOOMS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
/** O próximo passo de zoom, em %; 0 volta a 100. */
export function proximoZoom(agora: number, passo: -1 | 0 | 1): number {
  if (!passo) return 100;
  const acima = ZOOMS.find(z => z > agora + 1);
  const abaixo = ZOOMS.filter(z => z < agora - 1).pop();
  return (passo > 0 ? acima : abaixo) ?? agora;
}

/** O Google e outros recusam quem se apresenta como programa embutido: o nome do app e o do Electron saem. */
export const agente = (ua: string) => ua.replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/\S+/g, '');

export interface AbasGuardadas {
  abas: { url: string; titulo: string }[];
  /** O índice da que estava à vista. */
  ativa: number;
}
/** O navegador.json inteiro: um conjunto de abas por projeto. O que estiver estragado fica de fora. */
export function abasDoArquivo(texto: string): Record<string, AbasGuardadas> {
  let cru: unknown;
  try {
    cru = JSON.parse(texto);
  } catch {
    return {};
  }
  const ok: Record<string, AbasGuardadas> = {};
  for (const [ws, v] of Object.entries((cru as Record<string, AbasGuardadas>) ?? {})) {
    if (!Array.isArray(v?.abas)) continue;
    const abas = v.abas
      .filter(a => typeof a?.url === 'string' && (!a.url || daWeb(a.url)))
      .map(a => ({ url: a.url, titulo: typeof a.titulo === 'string' ? a.titulo : '' }));
    ok[ws] = { abas, ativa: Number.isInteger(v.ativa) && abas[v.ativa] ? v.ativa : 0 };
  }
  return ok;
}
