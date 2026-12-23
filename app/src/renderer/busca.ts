// "Buscar neste terminal": a caixa no canto do painel, por cima do texto, com quantos achou, anterior, próximo e fechar.
// Quem procura no texto do xterm é o complemento oficial dele. Script comum (sem import), depois de pecas.js.
declare const SearchAddon: typeof import('@xterm/addon-search');

/** "3 de 12". indice: -1 quando a achada passa das que são destacadas. Pura. */
function contaBusca(indice: number, total: number, max: number): string {
  if (!total) return 'nada achado';
  if (total >= max) return indice < 0 ? `${max} ou mais` : `${indice + 1} de ${max} ou mais`;
  return `${Math.max(indice, 0) + 1} de ${total}`;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o opcoes.js
const Busca = (() => {
  const MAX = 1000; // destacadas de uma vez; "anterior" e "próximo" vão além
  const campos = new WeakMap<HTMLElement, HTMLInputElement>();

  /** Abre a busca do terminal no quadro dele e leva o teclado até ela; já aberta, só leva o teclado. */
  function abrir(term: import('@xterm/xterm').Terminal, quadro: HTMLElement): void {
    const ja = campos.get(quadro);
    if (ja) {
      ja.focus();
      return ja.select();
    }
    const addon = new SearchAddon.SearchAddon({ highlightLimit: MAX });
    term.loadAddon(addon);
    const opcoes = { decorations: BUSCA_CORES };
    const anterior = () => addon.findPrevious(campo.value, opcoes);
    const proximo = () => addon.findNext(campo.value, opcoes);
    const fechar = () => {
      addon.dispose(); // apaga os destaques
      term.clearSelection(); // a achada fica selecionada, e o Ctrl+C seguinte copiaria em vez de interromper
      campos.delete(quadro);
      caixa.remove();
      term.focus();
    };
    const conta = Pecas.h('span', { class: 'busca-conta', role: 'status' });
    const campo = Pecas.h('input', {
      type: 'text',
      'aria-label': 'Buscar neste terminal',
      placeholder: 'Buscar neste terminal',
      spellcheck: 'false',
      oninput: () => {
        term.clearSelection(); // cada texto novo começa da achada mais recente, no fim
        anterior(); // vazio: apaga os destaques
        if (!campo.value) conta.textContent = '';
      },
    });
    addon.onDidChangeResults(r => {
      conta.textContent = campo.value ? contaBusca(r.resultIndex, r.resultCount, MAX) : '';
    });
    const caixa = Pecas.h(
      'div',
      {
        class: 'busca p-tela',
        role: 'search',
        onclick: (e: Event) => e.stopPropagation(), // o clique no quadro leva o teclado ao terminal
        onkeydown: (e: KeyboardEvent) => {
          const noCampo = e.target === campo;
          if (e.key === 'Escape') fechar();
          else if (noCampo && (e.key === 'ArrowUp' || (e.key === 'Enter' && !e.shiftKey))) anterior();
          else if (noCampo && (e.key === 'ArrowDown' || e.key === 'Enter')) proximo();
          else return;
          e.preventDefault();
          e.stopPropagation();
        },
      },
      campo,
      conta,
      Pecas.botaoIcone('cima', 'Anterior (Enter)', anterior),
      Pecas.botaoIcone('baixo', 'Próximo (Shift+Enter)', proximo),
      Pecas.botaoIcone('fechar', 'Fechar a busca (Esc)', fechar),
    );
    campos.set(quadro, campo);
    quadro.append(caixa);
    campo.focus();
  }

  return { abrir };
})();
