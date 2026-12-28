// A pergunta antes de algo sem volta num terminal (fechar, recomeçar): no pé do próprio painel, sem janela por cima, com o
// teclado em ficar. Se o que se perguntou muda, ela some com aviso. Script comum (sem import), depois de pecas.js; o
// estilo é o da caixa do pé, em pausa.css.

/** O que se pergunta agora. */
interface PerguntaPainel {
  /** Como o aviso chama o terminal. */
  quem: string;
  titulo: string;
  texto: string;
  /** O botão que não faz nada, onde o teclado começa. */
  ficar: string;
  acao: string;
  fazer(): unknown;
}
/** A pergunta de agora; null: já não há o que perguntar. */
type RegraPergunta = () => PerguntaPainel | null;

/** O que ela usa da tela. */
interface TelaPerguntas {
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro'>;
  avisar(mensagem: string): void;
  /** Põe o painel à vista, também com outro ampliado, na conversa ou com outra tela na frente. */
  mostrar(id: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js e o janela-terminal.js
const PerguntasPainel = {
  criar({ abas, paineis, avisar, mostrar }: TelaPerguntas) {
    interface Aberta {
      el: HTMLElement;
      pergunta: PerguntaPainel;
      regra: RegraPergunta;
    }
    const abertas = new Map<string, Aberta>();
    const frase = (p: PerguntaPainel) => `${p.titulo} ${p.texto}`;

    /** true: o teclado estava nela. */
    function tirar(id: string): boolean {
      const a = abertas.get(id);
      if (!a) return false;
      abertas.delete(id);
      const tinhaFoco = a.el.contains(document.activeElement);
      a.el.remove();
      return tinhaFoco;
    }
    const mudou = (quem: string) => avisar(`A situação de ${quem} mudou: nada foi feito.`);

    function perguntar(id: string, regra: RegraPergunta): void {
      const p = regra();
      if (!p) return;
      const volta = document.activeElement as HTMLElement | null; // antes de mostrar, que leva o teclado ao terminal
      tirar(id);
      mostrar(id);
      const quadro = paineis.quadro(id);
      if (!quadro) return;
      const { h, botao } = Pecas;
      /** O teclado volta para onde estava; se aquilo sumiu ou se escondeu, ao terminal. */
      const voltar = () => {
        tirar(id);
        volta?.focus();
        if (document.activeElement !== volta) abas.get(id)?.term.focus();
      };
      const texto = h('p', { id: `pergunta-${id}` }, h('b', null, p.titulo), ` ${p.texto}`);
      const ficar = botao(p.ficar, voltar, '', { 'aria-describedby': texto.id });
      const agir = botao(
        p.acao,
        () => {
          const agora = regra();
          voltar();
          if (agora && frase(agora) === frase(p)) agora.fazer();
          else mudou(p.quem);
        },
        'perigo',
        { 'aria-describedby': texto.id },
      );
      const el = h(
        'div',
        {
          class: 'pergunta-placa p-tela',
          role: 'group',
          'aria-label': p.titulo,
          // o clique no quadro leva o teclado ao terminal (paineis.ts), e tiraria o daqui
          onclick: (e: Event) => e.stopPropagation(),
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            voltar();
          },
        },
        texto,
        h('div', null, ficar, agir),
      );
      quadro.append(el);
      abertas.set(id, { el, pergunta: p, regra });
      ficar.focus();
    }

    return {
      perguntar,
      /** A cada mudança da tela: a pergunta que já não vale some, com aviso. */
      conferir(): void {
        for (const [id, { el, pergunta, regra }] of abertas) {
          const agora = el.isConnected ? regra() : null;
          if (agora && frase(agora) === frase(pergunta)) continue;
          if (tirar(id)) abas.get(id)?.term.focus();
          mudou(pergunta.quem);
        }
      },
    };
  },
};
