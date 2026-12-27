// Onde o ditado põe o texto: um terminal (da grade ou de uma janela própria) ou a caixa da conversa de uma missão; e o que
// liga o ditado à página do projeto. Script comum (sem import), depois de ditado.js.

interface TelaDoTerminal {
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  /** Há uma tela por cima dos terminais. */
  coberta(): boolean;
}
interface TelaDoProjeto extends TelaDoTerminal, Omit<TelaDitado, 'onde' | 'mudou'> {
  ponte: TelaDitado['ponte'] & Pick<import('../comum/ipc').Ponte, 'aoAjustesVoz'>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro' | 'aVista' | 'mostrar'>;
  vista: Pick<ReturnType<typeof Lado.criar>, 'conversando'>;
  conversa: Pick<ReturnType<typeof Conversa.criar>, 'focar' | 'ditado' | 'faixa' | 'microfone'>;
  /** O terminal ativo. */
  ativo(): string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js e o janela-terminal.js
const DestinosDitado = (() => {
  /** O que o leitor de arquivos cobre fica inerte: o dono não vê o texto entrar ali. */
  const coberto = (el: Element) => !!el.closest?.('[inert]');

  /** null: ele não recebe texto (saiu, ou está numa janela própria, que tem o ditado dela). */
  function terminal(id: string, { abas, paineis, estado, coberta }: TelaDoTerminal): DestinoDitado | null {
    const aba = abas.get(id);
    if (!aba || aba.fora || aba.saiu !== null) return null;
    const agente = () =>
      estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(a => a.id === id);
    return {
      chave: `terminal ${id}`,
      nome: agente()?.codigo ?? estado()?.avulsos?.find(a => a.id === id)?.titulo ?? 'O terminal',
      lugar() {
        const quadro = paineis.quadro(id);
        return !coberta() && quadro?.offsetParent && !coberto(quadro) ? quadro : null;
      },
      // o id pode voltar com outro terminal
      vivo: () => abas.get(id) === aba && aba.saiu === null,
      // travou: não há diálogo, e ditar a resposta é o uso normal
      // shortcut: o terminal avulso não diz se tem pergunta aberta, ler a tela dele se isso perder texto
      pergunta: () => !!agente()?.precisa && agente()!.situacao !== 'travou',
      colar: texto => aba.term.paste(DitadoRegras.emendar('', texto)),
      focar: () => aba.term.focus(),
    };
  }

  /** O ditado da página do projeto, com o microfone da conversa e o do menu dos terminais. */
  function projeto(o: TelaDoProjeto) {
    const { paineis, vista, conversa, estado, coberta } = o;
    const { microfone } = conversa;
    function daConversa(): DestinoDitado | null {
      const codigo = paineis.aVista();
      const missao = () => estado()?.missoes.find(m => m.codigo === codigo);
      if (!missao()?.agentes.some(orquestradorAtual)) return null; // a caixa está desligada
      return {
        chave: `conversa ${codigo}`,
        nome: `a conversa de ${missao()!.nome}`,
        lugar: () =>
          !coberta() && vista.conversando() && paineis.aVista() === codigo && !coberto(conversa.faixa)
            ? conversa.faixa
            : null,
        vivo: () => !!missao(),
        pergunta: () => false, // a caixa é do app: o texto fica nela, e quem envia é o dono
        colar: texto => conversa.ditado(codigo, texto),
        focar: () => conversa.focar(),
      };
    }
    function onde() {
      if (coberta()) return null;
      const id = o.ativo();
      const noTerminal = o.abas.get(id)?.term.element?.contains(document.activeElement);
      const destino = vista.conversando() && !noTerminal ? daConversa() : terminal(id, o);
      return destino?.lugar() ? destino : null; // fora da vista, a tecla não grava
    }
    function mudou() {
      microfone.hidden = !ditado.ligado();
      const gravando = ditado.gravandoEm(daConversa());
      microfone.title = gravando ? 'Terminar de gravar' : `Ditar (${ditado.tecla()})`;
      microfone.setAttribute('aria-label', microfone.title);
      microfone.setAttribute('aria-pressed', String(gravando));
    }
    const ditado = Ditado.criar({ ...o, onde, mudou });
    o.ponte.aoAjustesVoz?.(o.irAosAjustes); // pedido da janela própria de um terminal
    microfone.onclick = () => ditado.alternar(daConversa());
    return {
      mudou,
      /** Há um ditado sendo gravado para este terminal. */
      gravando: (id: string) => ditado.gravandoEm(terminal(id, o)),
      /** Os itens do menu "⋯" do terminal: nenhum, com o ditado desligado. */
      itens: (id: string) => itens(ditado, terminal(id, o), () => paineis.mostrar(id)),
    };
  }

  /** aoEscolher: o que a tela faz antes de gravar. */
  function itens(ditado: ReturnType<typeof Ditado.criar>, destino: DestinoDitado | null, aoEscolher: () => void) {
    if (!destino || !ditado.ligado()) return [];
    const item: ItemMenu = {
      texto: ditado.gravandoEm(destino) ? 'Terminar de gravar' : 'Ditar',
      icone: 'microfone',
      nota: ditado.tecla(),
      dica: 'Fale, e o texto entra aqui, sem ser enviado.',
      fazer() {
        aoEscolher();
        ditado.alternar(destino);
      },
    };
    return [item];
  }

  return { terminal, projeto, itens };
})();
