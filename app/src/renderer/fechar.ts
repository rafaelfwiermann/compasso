// Fechar pela tela: o × de um ajudante ou avulso (com a pergunta no próprio painel e o prazo) e tirar de vez o terminal
// que fechou. Script comum (sem import), depois de agentes.js, lado.js e pergunta-painel.js.

/** O que o fechar usa da tela. */
interface TelaFechar {
  ponte: import('../comum/ipc').Ponte;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'remover'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  ehAvulso(id: string): boolean;
  avulsoDe(id: string): NonNullable<import('../comum/ipc').EstadoTela['avulsos']>[number] | undefined;
  vivo(id: string): boolean;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** O × de quem espera na fila: quem pergunta é o lugar dele (fila.ts), sem janela. */
  naFila(id: string): void;
  perguntas: Pick<ReturnType<typeof PerguntasPainel.criar>, 'perguntar'>;
  /** O terminal vai ser descartado: a tela solta o que ainda aponta para ele. */
  largar(aba: Aba): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Fechar = {
  criar({ ponte, abas, paineis, estado, ehAvulso, avulsoDe, vivo, avisar, naFila, perguntas, largar }: TelaFechar) {
    // O × de um ajudante. Um pedido por vez para cada um: solta com o erro, com o painel saindo ou pelo prazo.
    const fechando = new Map<string, ReturnType<typeof setTimeout>>();
    const agente = (id: string) =>
      estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(x => x.id === id);
    function soltarFechamento(id: string) {
      clearTimeout(fechando.get(id));
      fechando.delete(id);
    }
    function mandarFechar(id: string) {
      if (fechando.has(id)) return;
      // lado principal antigo não conhece a mensagem: nada responde
      fechando.set(
        id,
        setTimeout(() => {
          fechando.delete(id);
          avisar(Lado.REABRIR, 8000, 'erro');
        }, 8000),
      );
      ponte.fechar(id);
    }
    const fecharAvulso = (id: string) => ponte.fecharAvulso?.(id);
    /** O que o × pergunta agora; null: não há o que perguntar (fecha direto, ou já não há quem fechar). */
    function regra(id: string): PerguntaPainel | null {
      const comum = { ficar: 'Manter aberto', acao: 'Fechar' };
      if (ehAvulso(id)) {
        const v = avulsoDe(id);
        if (!v?.vivo) return null;
        const texto = 'Ele para onde está. Um terminal avulso não dá para reabrir.';
        return { ...comum, quem: v.titulo, titulo: `Fechar ${v.titulo}?`, texto, fazer: () => fecharAvulso(id) };
      }
      const a = agente(id);
      if (!a || fechando.has(id) || visual(a) === 'fila' || fechaSemPerguntar(a, vivo(id))) return null;
      const parou = vivo(id) ? 'Ele para onde está. ' : '';
      return {
        ...comum,
        quem: a.codigo,
        titulo: `Fechar ${a.codigo}?`,
        texto: `${semEntrega(a) ? 'Ele ainda não entregou. ' : ''}${parou}A conversa pode ser reaberta pelo Histórico.`,
        fazer: () => mandarFechar(id),
      };
    }
    /** O × do painel e o da lateral. */
    function pedir(id: string) {
      if (ehAvulso(id)) {
        const v = avulsoDe(id);
        if (v?.vivo) return perguntas.perguntar(id, () => regra(id));
        return v && fecharAvulso(id);
      }
      const a = agente(id);
      if (!a || fechando.has(id)) return;
      if (visual(a) === 'fila') return naFila(id);
      if (fechaSemPerguntar(a, vivo(id))) return mandarFechar(id);
      perguntas.perguntar(id, () => regra(id));
    }

    // Ajudante fechado por c-close: painel e terminal somem de vez. Repetir, ou chegar antes da aba, não faz nada.
    function remover(id: string) {
      // antes de olhar o terminal: quem saiu da fila sem abrir não tem um
      soltarFechamento(id);
      const aba = abas.get(id);
      if (!aba) return;
      abas.delete(id);
      largar(aba);
      ponte.soltar(id);
      aba.tamanho.disconnect();
      aba.term.dispose();
      paineis.remover(id);
    }

    return {
      pedir,
      remover,
      mandarFechar,
      /** O erro do lado principal não diz de qual pedido é: todos voltam a poder ser pedidos. */
      soltarTodos: () => [...fechando.keys()].forEach(soltarFechamento),
    };
  },
};
