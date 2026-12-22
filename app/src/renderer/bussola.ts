// A bússola da marca: a agulha gira e aponta para quem precisa do dono. Script comum (sem import), antes de renderer.js;
// as cores e o tempo do giro estão em tema.css.

type CaixaTela = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;

const REPOUSO = 45; // como no ícone do app

/**
 * O alvo da agulha e quantos graus ela gira (0: para cima; 90: para a direita). chamada: o "precisa de você" da barra;
 * null: ninguém chama. terminal: o de quem espera há mais tempo; null, ou sem tamanho, está fora da vista (outra missão,
 * outro ampliado, ou Mapa, Início e Configurações na frente), e aí a agulha mostra a chamada, que leva até ele. Pura.
 */
function apontarAgulha(marca: CaixaTela, chamada: CaixaTela | null, terminal: CaixaTela | null) {
  if (!chamada) return { alvo: 'ninguem', graus: REPOUSO } as const;
  const alvo = terminal?.width && terminal.height ? 'terminal' : 'chamada';
  const { x, y, width, height } = alvo === 'terminal' ? terminal! : chamada;
  const dx = x + width / 2 - (marca.x + marca.width / 2);
  const dy = y + height / 2 - (marca.y + marca.height / 2);
  return { alvo, graus: Math.round((Math.atan2(dy, dx) * 180) / Math.PI + 90) } as const;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
const Bussola = {
  /** area: onde ficam os terminais. A chamada fica forte só quando é para ela que a agulha aponta. */
  criar(marca: HTMLElement, chamada: HTMLElement, area: HTMLElement) {
    const desenho = marca.querySelector('svg')!;
    const agulha = desenho.querySelector('g')!;
    let terminal: HTMLElement | null = null;
    function virar() {
      const { alvo, graus } = apontarAgulha(
        desenho.getBoundingClientRect(),
        chamada.hidden ? null : chamada.getBoundingClientRect(),
        terminal && terminal.getBoundingClientRect(),
      );
      agulha.style.transform = `rotate(${graus}deg)`;
      marca.classList.toggle('chamando', alvo !== 'ninguem');
      chamada.classList.toggle('forte', alvo === 'chamada');
    }
    // a janela, a lateral e a letra dos terminais mudam o lugar dele sem passar por apontar()
    const tamanho = new ResizeObserver(virar);
    tamanho.observe(area);
    return {
      /** novo: o terminal de quem espera há mais tempo; null: não há, ou outra tela está por cima. */
      apontar(novo: HTMLElement | null) {
        if (novo !== terminal) {
          if (terminal) tamanho.unobserve(terminal);
          if (novo) tamanho.observe(novo);
          terminal = novo;
        }
        virar();
      },
    };
  },
};
