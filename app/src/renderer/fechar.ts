// Fechar pela tela: o × de um ajudante ou avulso (com a confirmação e o prazo) e tirar de vez o terminal que fechou.
// Script comum (sem import), depois de agentes.js e lado.js.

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
  /** O terminal vai ser descartado: a tela solta o que ainda aponta para ele. */
  largar(aba: Aba): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Fechar = {
  criar({ ponte, abas, paineis, estado, ehAvulso, avulsoDe, vivo, avisar, largar }: TelaFechar) {
    // O × de um ajudante. Um pedido por vez para cada um: solta com o erro, com o painel saindo ou pelo prazo.
    const fechando = new Map<string, ReturnType<typeof setTimeout>>();
    const confirmacao = document.getElementById('fechar-ajudante') as HTMLDialogElement;
    let aConfirmar = '';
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
    function confirmarFechar(id: string, nome: string, depois: string) {
      aConfirmar = id;
      confirmacao.querySelector('h2')!.textContent = `Fechar ${nome}?`;
      document.getElementById('fechar-texto')!.textContent = `Ele para onde está. ${depois}`;
      confirmacao.returnValue = ''; // Esc mantém o da vez anterior
      confirmacao.showModal();
    }
    const fecharAvulso = (id: string) => ponte.fecharAvulso?.(id);
    /** O × do painel e o da lateral. */
    function pedir(id: string) {
      if (ehAvulso(id)) {
        const v = avulsoDe(id);
        if (v?.vivo) return confirmarFechar(id, v.titulo, 'Um terminal avulso não dá para reabrir.');
        return v && fecharAvulso(id);
      }
      const a = estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(x => x.id === id);
      if (!a || fechando.has(id)) return;
      if (fechaSemPerguntar(a, vivo(id))) return mandarFechar(id);
      confirmarFechar(id, a.codigo, 'A conversa pode ser reaberta pela lateral.');
    }
    confirmacao.onclose = () => {
      if (confirmacao.returnValue !== 'fechar') return;
      if (ehAvulso(aConfirmar)) fecharAvulso(aConfirmar);
      else if (abas.has(aConfirmar)) mandarFechar(aConfirmar);
    };

    // Ajudante fechado por c-close: painel e terminal somem de vez. Repetir, ou chegar antes da aba, não faz nada.
    function remover(id: string) {
      const aba = abas.get(id);
      if (!aba) return;
      abas.delete(id);
      soltarFechamento(id);
      if (confirmacao.open && aConfirmar === id) confirmacao.close();
      largar(aba);
      ponte.soltar(id);
      aba.tamanho.disconnect();
      aba.term.dispose();
      paineis.remover(id);
    }

    return {
      pedir,
      remover,
      /** O erro do lado principal não diz de qual pedido é: todos voltam a poder ser pedidos. */
      soltarTodos: () => [...fechando.keys()].forEach(soltarFechamento),
    };
  },
};
