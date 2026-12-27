// O teclado entre a tela do compasso e a página do site: quem o tem, as teclas que o levam de volta, e o clique ou a tecla
// que prova que o dono está mexendo na página. Do Electron, só os tipos.
import type { WebContents } from 'electron';

interface Opcoes {
  /** O teclado está numa página de site. */
  noSite(): boolean;
  mudouNoSite(sim: boolean): void;
  /** Esta é a aba à vista. */
  ativa(): boolean;
  /** Põe o teclado onde ele estava. */
  devolver(): void;
  /** O dono clicou ou teclou na página. */
  mexeu(): void;
  /** F6 ou Ctrl+Shift+B: o dono quer sair da página. */
  sair(para: 'endereco' | 'missao'): void;
}

export function ligarTeclado(wc: WebContents, o: Opcoes): void {
  // A aba que nasce de window.open toma o teclado a cada página que abre, logo antes do did-navigate: o focusOnNavigation
  // não chega a ela. O que se digitava num terminal iria para o site. Foco com clique, ou pedido pela tela, é do dono.
  let tomou = false;
  let antes = false;
  wc.on('focus', () => {
    // na mesma página que abre ele vem, vai e volta: vale quem tinha o teclado antes do primeiro
    if (!tomou) {
      antes = o.noSite();
      tomou = !antes || !o.ativa();
    }
    o.mudouNoSite(true);
  });
  wc.on('did-navigate', () => {
    if (!tomou) return;
    tomou = false;
    o.mudouNoSite(antes);
    o.devolver();
  });

  const mexeu = () => {
    tomou = false;
    o.mexeu();
  };
  // estes dois veem também o que acontece dentro de quadro de outro site (o botão "Entrar com o Google")
  wc.on('before-mouse-event', (_e, m) => m.type === 'mouseDown' && mexeu());
  wc.on('input-event', (_e, i) => i.type === 'gestureTap' && mexeu());
  wc.on('before-input-event', (e, t) => {
    if (t.type !== 'keyDown') return;
    mexeu();
    const f6 = t.key === 'F6' && !t.control && !t.alt && !t.shift;
    const atalho = t.control && t.shift && !t.alt && t.code === 'KeyB';
    if (!f6 && !atalho) return;
    e.preventDefault();
    o.sair(f6 ? 'endereco' : 'missao');
  });
}
