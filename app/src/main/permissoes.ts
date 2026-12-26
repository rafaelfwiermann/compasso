// O que as páginas podem pedir ao Chromium. Sem tratador o Electron aprova tudo; com estes passam só o microfone (nunca
// vídeo), a escolha do alto-falante e a área de transferência (copiar.ts), e só para as páginas do próprio app. Do Electron,
// só os tipos.
import type { Session } from 'electron';
import * as path from 'path';
import { fileURLToPath } from 'url';

const SEMPRE = new Set(['clipboard-read', 'clipboard-sanitized-write', 'speaker-selection']);

/** O endereço é o de um arquivo da pasta das páginas? Compara o caminho, que o endereço escreve de mais de um jeito. */
function doApp(endereco: string, pasta: string): boolean {
  try {
    return path.dirname(fileURLToPath(endereco)).toLowerCase() === pasta.toLowerCase();
  } catch {
    return false; // não é file://
  }
}

/** midias: o que um pedido de 'media' quer. */
export function permitido(permissao: string, endereco: string, pasta: string, midias: readonly string[] = []): boolean {
  if (!doApp(endereco, pasta)) return false;
  if (permissao === 'media') return midias.length > 0 && midias.every(m => m === 'audio');
  return SEMPRE.has(permissao);
}

export function limitarPermissoes(
  sessao: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>,
  pasta: string,
): void {
  sessao.setPermissionRequestHandler((_wc, permissao, responder, d) =>
    responder(permitido(permissao, d.requestingUrl, pasta, (d as { mediaTypes?: string[] }).mediaTypes)),
  );
  // a conferência nem sempre diz a página inteira: vale a de quem pergunta
  sessao.setPermissionCheckHandler((wc, permissao, _origem, d) =>
    permitido(permissao, d.requestingUrl || wc?.getURL() || '', pasta, d.mediaType ? [d.mediaType] : []),
  );
}
