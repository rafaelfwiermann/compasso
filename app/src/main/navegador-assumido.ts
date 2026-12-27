// O dono no controle da aba de um agente: o que ele digita como senha é anotado na hora (o agente não viu a tela, e não pode
// ver depois), e Esc, F6 e os atalhos do app não chegam à página. Do Electron, só os tipos.
import type { Input, WebContents } from 'electron';

/** painel: o teclado volta ao "Devolver". missao: à missão. repetir: a tela recebe a mesma tecla. */
export type ParaOApp = 'painel' | 'missao' | 'repetir';

/** A tecla é do app, e não da página? null: é da página. Pura. */
export function doApp(t: Pick<Input, 'key' | 'code' | 'control' | 'shift' | 'alt' | 'meta'>): ParaOApp | null {
  if (t.alt || t.meta) return null;
  if (!t.control && !t.shift) return t.key === 'Escape' || t.key === 'F6' ? 'painel' : null;
  if (!t.control || !t.shift) return null;
  if (t.code === 'KeyB') return 'missao';
  return ['KeyT', 'KeyN', 'KeyF'].includes(t.code) || t.key === 'Enter' ? 'repetir' : null;
}

const PONTE = 'compassoSenha';
const MUNDO = 'compasso';
// Roda num mundo à parte, que a página não enxerga, e antes dela. Lembra o que já foi campo de senha: "mostrar senha" troca o
// tipo, e por isso os de senha são marcados também no clique, antes de a página o atender
const ESPIA = `(() => {
  const senhas = new WeakSet(), nomes = new WeakMap(), pagina = Math.random().toString(36).slice(2);
  let n = 0;
  const ver = e => {
    for (const c of document.querySelectorAll('input[type=password]')) senhas.add(c);
    const c = e.composedPath()[0];
    if (c.type === 'password') senhas.add(c);
    if (!senhas.has(c)) return;
    if (!nomes.has(c)) nomes.set(c, pagina + ++n);
    // change e Enter: a senha foi entregue, e fica mesmo que o campo continue a ser digitado
    ${PONTE}(JSON.stringify([nomes.get(c), String(c.value), e.type === 'change' || e.key === 'Enter']));
  };
  for (const tipo of ['input', 'change', 'focusin', 'pointerdown', 'keydown']) addEventListener(tipo, ver, true);
})()`;

/** Liga o aviso do que entra num campo de senha, em toda página que a aba abrir. O depurador já está ligado. */
export async function espiarSenhas(
  wc: WebContents,
  anotar: (campo: string, valor: string, entregue: boolean) => void,
): Promise<void> {
  wc.debugger.on('message', (_e, metodo, p: { name?: string; payload?: string }) => {
    if (metodo !== 'Runtime.bindingCalled' || p.name !== PONTE) return;
    anotar(...(JSON.parse(p.payload!) as [string, string, boolean]));
  });
  await wc.debugger.sendCommand('Runtime.enable');
  await wc.debugger.sendCommand('Runtime.addBinding', { name: PONTE, executionContextName: MUNDO });
  await wc.debugger.sendCommand('Page.enable');
  const script = { source: ESPIA, worldName: MUNDO, runImmediately: true };
  await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', script);
}
