// A página "O que é automático" das Configurações (config.ts): tudo o que o compasso faz sozinho, por assunto, com a chave
// ali mesmo quando há e o motivo quando não se desliga. A lista e as regras estão em config-automatico-regras.ts. Script
// comum (sem import), depois de pecas.js e config-automatico-regras.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigAutomatico = (() => {
  const R = ConfigAutomaticoRegras;
  /** O que a busca das Configurações acha; com o servidor calado, tudo. */
  const ajustes = (c: ConfigServidor | null): [string, string][] =>
    R.FUNCOES.filter(f => !c || R.existe(f, c)).map(f => [f.nome, typeof f.frase === 'string' ? f.frase : '']);
  const categoria: CategoriaConfig = {
    id: 'automatico',
    grupo: 'Automático',
    nome: 'O que é automático',
    curta: 'o que age sozinho, e as chaves',
    icone: 'automatico',
    frase:
      'O que o compasso faz sem você pedir. A chave é a mesma da página de cada ajuste, e a mudança vale nos dois ' +
      'lugares.',
    ajustes: ajustes(null),
  };

  /** paginas: as das Configurações em que se ajusta. ha: está no menu (na Home, a que é de cada projeto não está). */
  function criar(
    gravar: (m: Partial<ConfigServidor>) => unknown,
    indisponivel: string,
    paginas: { ha(para: string): boolean; ir(para: string, ajuste?: string): void },
  ) {
    const { h, icone, botao, etiqueta, seletor } = Pecas;
    let config: ConfigServidor | null = null;
    const fechados = new Set(['outras']);

    const linhas = R.FUNCOES.map((f, i) => {
      const id = `auto-${i}`;
      const frase = h('span', { class: 'p-ajuda' });
      const abre = h(
        'button',
        {
          type: 'button',
          class: 'auto-abre',
          'aria-expanded': 'false',
          'aria-controls': id,
          'data-ajuste': f.nome,
          onclick: () => {
            detalhe.hidden = !detalhe.hidden;
            abre.setAttribute('aria-expanded', String(!detalhe.hidden));
            desenhar(); // a página dela pode ter aparecido depois
          },
        },
        icone('seta', 14),
        h('span', null, h('span', { class: 'auto-nome' }, h('b', null, f.nome), f.uso && etiqueta('gasta uso')), frase),
      );
      const chave =
        f.campo && !f.leva
          ? h('input', {
              type: 'checkbox',
              role: 'switch',
              'aria-label': f.nome,
              onchange: () => gravar(R.mudanca(f, chave!.checked)),
            })
          : null;
      const fato = (nome: string, texto?: string) => (texto ? [h('dt', null, nome), h('dd', null, texto)] : []);
      const nomeDaPagina = f.pagina && R.PAGINAS[f.pagina[0]];
      const abrirPagina = f.pagina && botao(`Abrir ${nomeDaPagina}`, () => paginas.ir(...f.pagina!));
      const semPagina =
        f.pagina && h('p', { class: 'p-ajuda' }, `A página ${nomeDaPagina} aparece com um projeto aberto.`);
      const detalhe = h(
        'div',
        { class: 'auto-detalhe', id, hidden: true },
        h(
          'dl',
          null,
          fato('Quando', f.quando),
          fato('Desligada', f.desligada),
          fato('Por que não desliga', f.porque),
          fato('Gasta uso', f.uso ?? 'Não.'),
          fato('Padrão', chave ? (f.vemDesligada ? 'desligada' : 'ligada') : undefined),
        ),
        abrirPagina,
        semPagina,
      );
      const el = h(
        'li',
        null,
        h(
          'div',
          { class: 'auto-linha' },
          abre,
          chave ? h('span', { class: 'p-chave' }, chave) : h('span', { class: 'p-suave' }, f.leva ?? 'sempre'),
        ),
        detalhe,
      );
      return { f, el, frase, chave, abrirPagina, semPagina };
    });

    const grupos = R.GRUPOS.map(([id, nome]) => {
      const dele = linhas.filter(l => l.f.grupo === id);
      const quantas = h('span', { class: 'p-suave' });
      const abre = h(
        'button',
        {
          type: 'button',
          class: 'auto-grupo',
          onclick: () => {
            if (!fechados.delete(id)) fechados.add(id);
            desenhar();
          },
        },
        icone('seta', 14),
        nome,
        quantas,
      );
      const lista = h(
        'ul',
        { class: 'p-caixa auto-itens' },
        dele.map(l => l.el),
      );
      const el = h('section', { class: 'auto-secao' }, h('h2', null, abre), lista);
      return { id, dele, el, abre, quantas, lista };
    });

    const texto = h('input', {
      type: 'search',
      placeholder: 'Buscar uma função',
      'aria-label': 'Buscar uma função',
      oninput: () => desenhar(),
    });
    const filtro = seletor(
      [
        ['', 'Tudo'],
        ['com', 'Com chave'],
        ['sem', 'Sem chave'],
        ['fora', 'Fora do Padrão'],
      ],
      '',
      () => desenhar(),
      { 'aria-label': 'Mostrar' },
    );
    const filtros = h(
      'div',
      { class: 'auto-filtros' },
      h('div', { class: 'config-busca' }, icone('busca', 14), texto),
      filtro,
    );
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const nada = h('p', { class: 'config-estado', role: 'status' });

    function desenhar() {
      const c = config;
      const procurando = !!(texto.value.trim() || filtro.value);
      let total = 0;
      for (const g of grupos) {
        let quantas = 0;
        for (const { f, el, frase, chave, abrirPagina, semPagina } of g.dele) {
          el.hidden = !c || !R.existe(f, c) || !R.passa(f, c, texto.value, filtro.value as '');
          if (chave) chave.disabled = el.hidden;
          if (el.hidden) continue;
          if (f.pagina) {
            const ha = paginas.ha(f.pagina[0]);
            abrirPagina!.hidden = !ha || (!!f.ajusta && c![f.ajusta] === undefined);
            semPagina!.hidden = ha;
          }
          quantas++;
          const falta = R.falta(f, c!);
          frase.textContent = R.frase(f, c!) + (falta && ` Precisa de “${falta}” ligada.`);
          el.className = f.campo && !f.leva && !R.ligada(f, c!) ? 'desligada' : '';
          if (chave) {
            chave.checked = R.ligada(f, c!);
            chave.disabled = !!falta;
          }
        }
        total += quantas;
        g.el.hidden = !quantas;
        // procurando, o que se acha aparece mesmo no grupo fechado
        g.lista.hidden = !procurando && fechados.has(g.id);
        g.abre.setAttribute('aria-expanded', String(!g.lista.hidden));
        g.quantas.textContent = String(quantas);
      }
      filtros.hidden = !c;
      nada.textContent = c && !total ? 'Nada com essa busca.' : '';
    }

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      config = c;
      categoria.ajustes = ajustes(c);
      recado.textContent = aviso || (c ? '' : indisponivel);
      desenhar();
    }
    /** Antes de a busca das Configurações levar o teclado a uma linha: o grupo dela abre e a busca daqui limpa. */
    function revelar(nome: string) {
      texto.value = '';
      filtro.value = '';
      const g = grupos.find(x => x.dele.some(l => l.f.nome === nome));
      if (g) fechados.delete(g.id);
      desenhar();
    }
    pintar(null, '');
    return { pagina: [recado, filtros, nada, ...grupos.map(g => g.el)], pintar, revelar };
  }

  return { categoria, criar };
})();
