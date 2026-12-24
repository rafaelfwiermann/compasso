// Quem espera para abrir: o clique nele mostra o que ele espera e o que o dono pode fazer, no lugar de um terminal vazio.
// Script comum (sem import), depois de agentes.js, pecas.js e lado.js.

/** O que a janela usa da tela. */
interface TelaFila {
  ponte: Pick<import('../comum/ipc').Ponte, 'abrirAgora'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  /** O mesmo do ×: pergunta antes de tirar. */
  tirar(id: string): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Fila = {
  criar({ ponte, estado, tirar, avisar }: TelaFila) {
    let aberta:
      { id: string; codigo: string; janela: HTMLDialogElement; frase: HTMLElement; explica: HTMLElement } | undefined;
    const esperando = (id: string) =>
      estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(a => a.id === id && visual(a) === 'fila');

    const desligado = (a: AgenteTela) => a.fila?.motivo === 'desligado';

    function escrever({ frase, explica }: { frase: HTMLElement; explica: HTMLElement }, a: AgenteTela) {
      explica.textContent = desligado(a)
        ? 'Ele ainda não começou e abre sozinho quando você ligar o Claude de novo: Configurações, Suas IAs, Claude Code.'
        : 'Ele ainda não começou e abre sozinho quando chegar a vez. "Abrir agora" não espera, mesmo com o ' +
          'computador apertado.';
      const ha = Pecas.h('span', { 'data-ha': '1' });
      porTempo(ha, a.desde);
      frase.replaceChildren(`${lugarFila(a)} · `, ha);
    }

    function mostrar(id: string) {
      const a = esperando(id);
      if (!a) return;
      const { h } = Pecas;
      const frase = h('p', { id: 'fila-espera' });
      const explica = h('p', { class: 'p-suave' });
      escrever({ frase, explica }, a);
      const janela = Pecas.janela(
        `${a.codigo} na fila`,
        [h('p', null, nomeAgente(a)), frase, explica],
        [
          // com o Claude desligado, o servidor recusa abrir
          !desligado(a) && {
            texto: 'Abrir agora',
            fazer: () => {
              if (!ponte.abrirAgora) return avisar(Lado.REABRIR, 8000, 'erro');
              ponte.abrirAgora(id);
              avisar(`Abrindo ${a.codigo}…`, 3000); // a lateral só muda quando a árvore voltar
            },
          },
          {
            texto: 'Tirar da fila',
            classe: '' as const, // nunca a principal, nem sozinha
            fazer: () => {
              janela.close(); // antes: a confirmação guarda para onde o teclado volta
              tirar(id);
            },
          },
        ].filter(x => !!x),
        { 'data-cancelar': 'Fechar', 'aria-describedby': 'fila-espera' },
      );
      aberta = { id, codigo: a.codigo, janela, frase, explica };
      janela.addEventListener('close', () => {
        aberta = undefined;
        // a lateral pode ter sido redesenhada por trás: o botão antigo não recebe o foco de volta
        if (document.activeElement === document.body)
          document.querySelector<HTMLElement>(`#lateral [data-k="${id}"]`)?.focus();
      });
    }

    return {
      mostrar,
      /** Chegou estado novo: o lugar e o motivo acompanham; quem saiu da fila leva a janela junto. */
      atualizar() {
        if (!aberta?.janela.open) return;
        const a = esperando(aberta.id);
        if (a) return escrever(aberta, a);
        aberta.janela.close();
        avisar(`${aberta.codigo} saiu da fila.`, 3000);
      },
    };
  },
};
