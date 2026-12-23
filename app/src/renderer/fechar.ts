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
    let daFila = ''; // código de quem a confirmação tira da fila; '': é um fechar comum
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
    function confirmarFechar(id: string, titulo: string, texto: string, botao = 'Fechar') {
      aConfirmar = id;
      daFila = '';
      confirmacao.querySelector('h2')!.textContent = titulo;
      document.getElementById('fechar-texto')!.textContent = texto;
      confirmacao.querySelector('[value="fechar"]')!.textContent = botao;
      confirmacao.returnValue = ''; // Esc mantém o da vez anterior
      confirmacao.showModal();
    }
    const fecharAvulso = (id: string) => ponte.fecharAvulso?.(id);
    /** O × do painel e o da lateral. */
    function pedir(id: string) {
      if (ehAvulso(id)) {
        const v = avulsoDe(id);
        if (v?.vivo)
          return confirmarFechar(
            id,
            `Fechar ${v.titulo}?`,
            'Ele para onde está. Um terminal avulso não dá para reabrir.',
          );
        return v && fecharAvulso(id);
      }
      const a = agente(id);
      if (!a || fechando.has(id)) return;
      if (fechaSemPerguntar(a, vivo(id))) return mandarFechar(id);
      if (visual(a) !== 'fila') {
        const parou = vivo(id) ? 'Ele para onde está. ' : '';
        return confirmarFechar(
          id,
          `Fechar ${a.codigo}?`,
          `${semEntrega(a) ? 'Ele ainda não entregou. ' : ''}${parou}A conversa pode ser reaberta pelo Histórico.`,
        );
      }
      confirmarFechar(id, `Tirar ${a.codigo} da fila?`, 'Ele ainda não começou.', 'Tirar da fila');
      daFila = a.codigo;
    }
    confirmacao.onclose = () => {
      if (confirmacao.returnValue !== 'fechar') return;
      if (ehAvulso(aConfirmar)) return void fecharAvulso(aConfirmar);
      // o interrompido pode não ter painel: vale o que o estado ainda mostra
      if (!daFila) return void ((abas.has(aConfirmar) || agente(aConfirmar)) && mandarFechar(aConfirmar));
      const a = agente(aConfirmar);
      // abriu enquanto a pergunta estava na tela: "ainda não começou" já não vale
      if (a && visual(a) === 'fila') mandarFechar(aConfirmar);
      else avisar(`${daFila} já saiu da fila: nada foi feito.`);
    };

    // Ajudante fechado por c-close: painel e terminal somem de vez. Repetir, ou chegar antes da aba, não faz nada.
    function remover(id: string) {
      // antes de olhar o terminal: quem saiu da fila sem abrir não tem um
      soltarFechamento(id);
      if (confirmacao.open && aConfirmar === id) confirmacao.close();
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
      /** O erro do lado principal não diz de qual pedido é: todos voltam a poder ser pedidos. */
      soltarTodos: () => [...fechando.keys()].forEach(soltarFechamento),
    };
  },
};
