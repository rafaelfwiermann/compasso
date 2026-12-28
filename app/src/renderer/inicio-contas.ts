// "Contas deste projeto", no Início: em que conta do Claude e do Codex o projeto abre, e o que há de errado com o login dela. Só
// existe na IA com mais de uma; quem tem uma só não a vê, e nada se pergunta ao programa. Script comum (sem import), depois de
// contas-regras.js e pecas.js, e antes de inicio.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const InicioContas = {
  /** mudar: vai à página da IA, onde se escolhe. */
  criar(mudar: (ia: 'claude' | 'codex') => void, pedir: PedirIaClaude) {
    const { botao, cartao, etiqueta, h, icone, linha } = Pecas;
    let config: import('../comum/ipc').Config | null = null;
    let onde: Pick<import('../comum/ipc').EstadoTela, 'caminho' | 'missoes' | 'avulsos'> = { caminho: '', missoes: [] };
    let entrando: string[] = []; // as contas com o terminal do login aberto
    /** Por IA, a conta conferida e como ela está. */
    const conferidas = new Map<string, { id: string; situacao?: import('../comum/contas').SituacaoDaConta }>();
    const bloco = h('div', { hidden: true });

    /** Pergunta uma vez por conta, e de novo depois de um login. A do programa também: outra pode estar com o login dela. */
    async function conferir(ia: 'claude' | 'codex') {
      const id = ContasIa.doProjeto(config, ia, onde.caminho);
      if (conferidas.get(ia)?.id === id) return;
      const esta: { id: string; situacao?: import('../comum/contas').SituacaoDaConta } = { id };
      conferidas.set(ia, esta);
      const r = await pedir({ ia, tipo: 'conta' });
      if (r?.pedido !== 'conta' || !('ok' in r) || conferidas.get(ia) !== esta) return;
      esta.situacao = id === ia ? { ...r.ok, conta: ia, repetida: false } : r.ok.outras?.find(x => x.conta === id);
      desenhar();
    }
    function daIa(ia: 'claude' | 'codex') {
      const id = ContasIa.doProjeto(config, ia, onde.caminho);
      const conferida = conferidas.get(ia);
      const problema = conferida?.id === id ? ContasIa.problema(config, ia, conferida.situacao) : null;
      return linha(
        [
          icone(ia, 16),
          `${MARCAS[ia].nome}: ${ContasIa.nome(config, ia, id)}`,
          problema && etiqueta(problema.palavra, 'erro'),
        ],
        [
          problema && `${problema.frase} O botão ${problema.botao} fica em Mudar.`,
          ContasIa.seguemNoutra(config, onde.missoes, ia, id),
        ]
          .filter(Boolean)
          .join(' '),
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
      if (onde.caminho) quais.forEach(ia => void conferir(ia));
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
      estado(e: typeof onde) {
        const agora = (e.avulsos ?? []).flatMap(a => (a.vivo && a.comando && a.conta) || []);
        if (entrando.some(conta => !agora.includes(conta))) conferidas.clear(); // um login acabou
        [onde, entrando] = [e, agora];
        desenhar();
      },
    };
  },
};
