// O terminal que está numa janela própria (main/janelas.ts), visto da grade: o lugar dele, que diz onde ele está e o traz de
// volta, e os itens do menu que levam, mostram e trazem. Script comum (sem import), depois de pecas.js.

/** O que ele usa da tela. */
interface TelaEmJanela {
  ponte: Pick<import('../comum/ipc').Ponte, 'terminalJanela' | 'aoSair'>;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'saiu'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  sincronizar(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const EmJanela = {
  criar({ ponte, abas, paineis, estado, sincronizar }: TelaEmJanela) {
    const pedir = (id: string, acao: import('../comum/janela-terminal').AcaoJanela) => ponte.terminalJanela?.(id, acao);
    const tem = (id: string) => !!abas.get(id)?.fora;
    return {
      tem,
      /** Vai à janela dele. false: ele está na grade. */
      mostrar(id: string): boolean {
        if (tem(id)) pedir(id, 'mostrar');
        return tem(id);
      },
      /** Põe em el o lugar do terminal. */
      criar(id: string, el: HTMLElement): void {
        // o teclado cai aqui, e não em "Trazer de volta": um Enter distraído leva até o terminal, sem mudar nada de lugar
        const mostrar = Pecas.botao('Mostrar a janela', () => pedir(id, 'mostrar'));
        const lugar = Pecas.h(
          'div',
          { class: 'em-janela p-tela' },
          Pecas.h('p', null, 'Este terminal está em outra janela.'),
          Pecas.h(
            'div',
            null,
            mostrar,
            Pecas.botao('Trazer de volta', () => pedir(id, 'trazer'), '', {}, 'voltar'),
          ),
        );
        el.append(lugar);
        // o que a tela faz com qualquer terminal (levar o teclado, vestir, descartar) vale para o lugar dele
        const term = { element: lugar, options: {}, focus: () => mostrar.focus(), dispose() {} };
        const aba = { term, fora: true, saiu: null, tamanho: new ResizeObserver(() => {}), ajustar() {} };
        abas.set(id, aba as Partial<Record<keyof Aba, unknown>> as Aba);
        ponte.aoSair(id, codigo => {
          abas.get(id)!.saiu = codigo;
          paineis.saiu(id);
          sincronizar();
        });
      },
      /** O menu. janela: os itens de paineis.ts. inteiro: põe os outros grupos, que são do terminal e vão com ele. */
      itens(id: string, janela: ItemMenu[], inteiro: (janela: ItemMenu[]) => ItemMenu[]): ItemMenu[] {
        const aba = abas.get(id);
        if (aba?.semTerminal && !aba.pausado) return janela; // quem espera na fila: não há conversa nem texto
        if (tem(id))
          return [
            { texto: 'Mostrar a janela', icone: 'novaJanela', fazer: () => pedir(id, 'mostrar') },
            { texto: 'Trazer de volta', icone: 'voltar', fazer: () => pedir(id, 'trazer') },
            'divisa',
            ...janela,
          ];
        if (!estado()?.janelas) return inteiro(janela); // o lado principal antigo não sabe levar
        const dica = 'Para outro monitor, por exemplo. O trabalho continua.';
        return inteiro([
          { texto: 'Abrir em nova janela', icone: 'novaJanela', dica, fazer: () => pedir(id, 'abrir') },
          ...janela,
        ]);
      },
    };
  },
};
