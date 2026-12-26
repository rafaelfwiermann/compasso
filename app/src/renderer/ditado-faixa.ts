// A faixa do ditado: o que está acontecendo com a fala (gravando, transcrevendo, ou por que o texto não entrou) e os botões
// de cada caso. Fica no destino, por cima do terminal, sem tirar linha nem coluna dele, ou acima da caixa da conversa; com o
// destino fora da vista, vai para o alto da página e diz de quem é. Script comum (sem import), depois de config-audio.js; o
// estilo está em ditado.css.

interface BotaoFaixa {
  texto: string;
  fazer(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o ditado.js
const FaixaDitado = (() => {
  let soltas: HTMLElement | undefined; // onde ficam as que estão sem o destino à vista

  /** para: de quem é. desistir: o × dela, e o Esc com o teclado nela. */
  function criar(para: string, desistir: () => void) {
    const { h, icone, botaoIcone } = Pecas;
    const dizer = h('span', { class: 'faixa-texto', role: 'status' });
    const tempo = h('span', { class: 'faixa-tempo' });
    const { el: nivel, marcar } = ConfigAudio.barraNivel();
    const dica = h('span', { class: 'faixa-dica' }, 'Esc cancela');
    const falado = h('span', { class: 'faixa-falado' });
    const botoes = h('span', { class: 'faixa-botoes' });
    const el = h(
      'div',
      {
        class: 'faixa-ditado p-tela',
        role: 'group',
        'aria-label': `Ditado para ${para}`,
        onclick: (e: Event) => e.stopPropagation(), // o clique no painel leva o teclado ao terminal
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          desistir();
        },
      },
      icone('microfone', 16),
      h('span', { class: 'faixa-para' }, `Para ${para}:`),
      dizer,
      tempo,
      nivel,
      dica,
      falado,
      botoes,
      botaoIcone('fechar', 'Cancelar', () => desistir()),
    );
    const fechar = el.lastElementChild as HTMLElement;

    return {
      el,
      /** Outra situação. vivo: grava ou transcreve, e o Esc cancela de onde o teclado estiver. */
      mostrar(
        texto: string,
        o: { gravando?: boolean; vivo?: boolean; erro?: boolean; falado?: string; botoes?: BotaoFaixa[] },
      ) {
        dizer.textContent = texto;
        dizer.className = `faixa-texto ${o.erro ? 'p-erro' : ''}`;
        tempo.hidden = nivel.hidden = !o.gravando;
        dica.hidden = !o.vivo;
        fechar.title = o.vivo ? 'Cancelar' : 'Descartar';
        fechar.setAttribute('aria-label', fechar.title);
        falado.textContent = falado.title = o.falado ?? '';
        falado.hidden = !o.falado;
        botoes.replaceChildren(...(o.botoes ?? []).map(b => Pecas.botao(b.texto, () => b.fazer())));
        botoes.hidden = !o.botoes?.length;
      },
      /** Sem trocar o que o leitor de tela ouve: o aviso de que está acabando entra uma vez só. */
      gravando(relogio: string, pico: number, aviso: string) {
        if (tempo.textContent !== relogio) tempo.textContent = relogio;
        marcar(pico);
        if (dizer.textContent !== aviso) dizer.textContent = aviso;
      },
      /** O primeiro botão espera: diz quanto falta. '': pode apertar. */
      esperar(rotulo: string) {
        const b = botoes.firstElementChild;
        if (!b || b.textContent === rotulo) return;
        b.textContent = rotulo;
      },
      /** lugar: o elemento do destino; null: ele não está à vista. */
      por(lugar: HTMLElement | null) {
        if (!lugar && !soltas?.isConnected)
          document.body.append((soltas = h('div', { class: 'ditado-soltas', role: 'region', 'aria-label': 'Ditado' })));
        const onde = lugar ?? soltas!;
        if (el.parentElement !== onde) onde.append(el);
      },
    };
  }

  return { criar };
})();
