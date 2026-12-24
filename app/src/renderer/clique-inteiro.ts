// O clique que o estado novo cortava: a tela refaz os botões a cada estado, e o navegador só entrega o clique se o botão
// que recebeu o apertar ainda está lá ao soltar. Script comum (sem import), antes do renderer.js.

/**
 * Devolve quem recebe no lugar de aplicar. Com o mouse apertado num botão, só o último valor fica guardado, e entra logo
 * depois do clique; no resto do tempo passa direto. Arrastar terminal começa fora de botão, e não segura nada.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
function semCortarClique<T>(aplicar: (valor: T) => void): (valor: T) => void {
  let apertado = false;
  let guardado: { valor: T } | undefined;
  const largar = () => {
    if (!apertado) return;
    apertado = false;
    // o clique vem depois do soltar, ainda nesta volta do navegador
    setTimeout(() => {
      if (apertado || !guardado) return;
      const { valor } = guardado;
      guardado = undefined;
      aplicar(valor);
    });
  };
  const ouvir = <K extends 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'blur'>(
    tipo: K,
    fazer: (e: WindowEventMap[K]) => void,
  ) => window.addEventListener(tipo, fazer, true);
  ouvir('pointerdown', e => {
    if (!e.button && (e.target as Element).closest('button')) apertado = true;
  });
  ouvir('pointerup', largar);
  ouvir('pointercancel', largar);
  ouvir('pointermove', e => {
    if (!(e.buttons & 1)) largar(); // soltou onde a janela não viu
  });
  ouvir('blur', e => {
    if (e.target === window) largar(); // o de um campo ou terminal também passa aqui
  });
  return valor => {
    if (apertado) return void (guardado = { valor });
    guardado = undefined; // o mais novo ganha do que ia entrar
    aplicar(valor);
  };
}
