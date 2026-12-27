// Aonde um agente vai: qualquer site, só os da lista do dono ou nenhum; e a rede interna, com chave própria. Este computador,
// sempre. Quem confere cada pedido é o perfil dele (navegador-agente-perfil.ts); aqui só a regra e o que se diz. Puro.
import type { Config } from '../comum/config';
import { daMaquina, nomeDe } from './navegador-regras';

export interface Alcance {
  sites: 'todos' | 'lista' | 'nenhum';
  /** Vale o nome e o que vem antes dele com ponto. */
  lista: readonly string[];
  rede: boolean;
  /** O config.json tem erro: não se sabe o que o dono quis. */
  comErro?: boolean;
  /** O servidor é de uma versão sem essa escolha. */
  antigo?: boolean;
}
export const SO_DAQUI: Alcance = { sites: 'nenhum', lista: [], rede: false };

/** Servidor antigo, sem os campos, ou configuração com erro: só este computador. */
export function alcanceDe(c: Config): Alcance {
  if (c.estragado) return { ...SO_DAQUI, comErro: true };
  if (!c.navegador_sites) return { ...SO_DAQUI, antigo: true };
  return { sites: c.navegador_sites, lista: c.navegador_sites_lista ?? [], rede: c.navegador_rede === true };
}

/** O host já vem do URL: minúsculas, acento em xn--, sem porta nem usuário. */
export function naLista(host: string, lista: readonly string[]): boolean {
  const n = nomeDe(host);
  return lista.some(s => n === s || n.endsWith(`.${s}`));
}

const ONDE = 'Peça a ele, se precisar: Configurações, Navegador,';
/**
 * Por que o agente não abre esta página ou quadro, dizendo o que o dono pode mudar; '' se abre. dentro: o nome é ou responde
 * da rede interna ou desta máquina. Um nome que só aponta para esta máquina conta como rede: o dono dele pode mudá-lo.
 */
export function recusaDe(host: string, dentro: boolean, a: Alcance, ips: readonly string[]): string {
  if (daMaquina(host, ips)) return '';
  if (dentro ? a.rede : a.sites === 'todos' || (a.sites === 'lista' && naLista(host, a.lista))) return '';
  if (a.comErro)
    return 'as configurações do compasso estão com erro e, até o dono consertar, os agentes só abrem este computador (o sino diz qual é o arquivo)';
  if (a.antigo)
    return 'a versão do compasso que está aberta só deixa os agentes neste computador. Peça ao dono para fechar e abrir o compasso';
  if (dentro)
    return `esse endereço é da rede interna, ou um nome que aponta para ela, e o dono a deixou fechada para os agentes. ${ONDE} "Agentes na rede interna"`;
  if (a.sites === 'lista') return `esse site não está na lista do dono. ${ONDE} "Sites da lista"`;
  return `o dono deixou os agentes só neste computador (localhost ou o IP dele). ${ONDE} "Aonde os agentes vão"`;
}

/** Um quadro destes pergunta se quem usa é gente: o agente não mexe nele. */
export const verificaRobo = (url: string) =>
  /^https?:\/\/([^/?#]*\.)?(hcaptcha\.com|recaptcha\.net|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com)([:/?#]|$)|^https:\/\/www\.google\.com\/recaptcha\//.test(
    url,
  );
