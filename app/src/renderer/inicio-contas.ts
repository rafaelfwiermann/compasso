// "Contas deste projeto", no Início: em que conta do Claude e do Codex o projeto abre. Só existe na IA com mais de uma; quem tem
// uma só não a vê. Script comum (sem import), depois de contas-regras.js e pecas.js, e antes de inicio.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const InicioContas = {
  /** mudar: vai à página da IA, onde se escolhe. */
  criar(mudar: (ia: 'claude' | 'codex') => void) {
    const { botao, cartao, h, icone, linha } = Pecas;
    let config: import('../comum/ipc').Config | null = null;
    let onde: { caminho: string; missoes: MissaoTela[] } = { caminho: '', missoes: [] };
    const bloco = h('div', { hidden: true });

    function daIa(ia: 'claude' | 'codex') {
      const id = ContasIa.doProjeto(config, ia, onde.caminho);
      return linha(
        [icone(ia, 16), `${MARCAS[ia].nome}: ${ContasIa.nome(config, ia, id)}`],
        ContasIa.seguemNoutra(config, onde.missoes, ia, id),
        botao('Mudar', () => mudar(ia), 'liso', {
          'data-k': `conta:${ia}`,
          'aria-label': `Mudar a conta do ${MARCAS[ia].nome} neste projeto`,
        }),
      );
    }
    function desenhar() {
      const quais = (['claude', 'codex'] as const).filter(
        ia => ContasIa.varias(config, ia) && ContasIa.ligada(config, ia),
      );
      bloco.hidden = !quais.length;
      redesenhar(bloco, () =>
        bloco.replaceChildren(...(quais.length ? [cartao('Contas deste projeto', {}, ...quais.map(daIa))] : [])),
      );
    }

    return {
      bloco,
      config(c: typeof config) {
        config = c;
        desenhar();
      },
      estado(e: { caminho: string; missoes: MissaoTela[] }) {
        onde = e;
        desenhar();
      },
    };
  },
};
