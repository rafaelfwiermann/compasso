// A página "Suas IAs" das Configurações (config.ts): os programas de IA que o compasso achou neste computador, e a página de
// cada um, que é a do config-ia.ts. Com um lado principal ou um servidor que ainda não a atende, a do Codex e a do Antigravity
// só dizem a versão e onde o programa está. Script comum (sem import), depois de config-ia.js.

type IaTela = import('../comum/ipc').IaTela;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigIas = (() => {
  const categoria: CategoriaConfig = {
    id: 'ias',
    grupo: 'IAs e contas',
    nome: 'Suas IAs',
    curta: 'as que este computador tem',
    icone: 'ia',
    frase: 'Os programas de IA que o compasso procura neste computador.',
    ajustes: [
      ['Claude Code', 'anthropic versão caminho'],
      ['Codex', 'openai gpt versão caminho'],
      ['Antigravity', 'google gemini versão caminho'],
      ...ConfigIa.ajustes,
    ],
  };

  const { ajustes } = categoria;

  /** ir: abre uma página das Configurações. qual: a IA aberta dentro desta, se há uma. */
  function criar(
    ir: (para: string) => void,
    qual: () => string | undefined,
    gravar: (m: Partial<ConfigServidor>) => unknown,
    acoes: AcoesIa,
  ) {
    const { h, icone, botao, cabecalho, cartao, etiqueta, linha } = Pecas;
    const areaIas = h('div');
    let ias: IaTela[] | null = null; // null: ainda não respondeu
    let procurando = false;
    let config: ConfigServidor | null = null;
    const semLer = new Set<IaTela['chave']>(); // a conta espera saber se a IA está aqui e se tem página
    let mudo: ReturnType<typeof setTimeout>;
    function procurar() {
      procurando = true;
      clearTimeout(mudo);
      // lado principal antigo não conhece o pedido: nada responde
      mudo = setTimeout(() => {
        procurando = false;
        desenharIas();
      }, 15000);
      desenharIas();
      ponte.lerIas?.();
      ConfigIa.IAS.forEach(k => semLer.add(k));
      lerContas();
    }
    function lerContas() {
      for (const k of semLer) {
        if (!temPagina(k) || (k !== 'claude' && !daLista(k)?.instalada)) continue;
        semLer.delete(k);
        paginas[k].ler();
      }
    }
    const deNovo = () =>
      botao(procurando ? 'Procurando…' : 'Procurar de novo', procurar, '', {
        'data-k': 'procurar',
        'aria-disabled': procurando && 'true',
      });
    const migalha = (texto: string, para: string) =>
      h('button', { type: 'button', 'data-k': `ir:${texto}`, onclick: () => ir(para) }, texto);
    const migalhas = (atual: string) =>
      h(
        'nav',
        { class: 'config-caminho', 'aria-label': 'Caminho' },
        migalha('Configurações', categoria.id),
        ' › ',
        migalha(categoria.nome, categoria.id),
        ' › ',
        h('span', { 'aria-current': 'page' }, atual),
      );
    const pagina = (k: IaTela['chave']) =>
      ConfigIa.criar(k, ir, gravar, acoes, migalhas, deNovo, () => !qual() && desenharIas());
    const paginas = { claude: pagina('claude'), codex: pagina('codex'), antigravity: pagina('antigravity') };
    const daLista = (k: string | undefined) => ias?.find(i => i.chave === k);
    const temPagina = (k: IaTela['chave']) => ConfigIa.temPagina(k, daLista(k), config);

    /** O que o cartão de quem tem página diz a mais: a situação, com que modelo abre e o limite mais perto do teto. */
    function daPagina(p: ReturnType<typeof ConfigIa.criar>, i: IaTela) {
      const { palavra, classe } = p.situacao();
      return [
        etiqueta(palavra, classe),
        h('span', { class: 'p-ajuda' }, i.versao),
        h('span', { class: 'p-ajuda' }, palavra === 'ligada' && p.abreCom()),
        palavra === 'ligada' && usoNoMenu(i.chave),
      ];
    }
    const cartaoIa = (i: IaTela) => {
      const p = temPagina(i.chave) && paginas[i.chave];
      return h(
        'button',
        {
          type: 'button',
          class: `config-ia ${i.instalada ? '' : 'fora'}`,
          'data-k': i.chave,
          'data-ajuste': i.nome,
          onclick: () => ir(`ias/${i.chave}`),
        },
        icone(i.chave, 24),
        h('b', null, i.nome),
        p && i.instalada
          ? daPagina(p, i)
          : [
              i.instalada ? etiqueta('instalada', 'ok') : etiqueta('não instalada'),
              h('span', { class: 'p-ajuda' }, i.instalada ? i.versao : 'não encontrada neste computador'),
            ],
      );
    };
    const grupoIas = (nome: string, frase: string, lista: IaTela[]) =>
      lista.length > 0 && [
        h('div', { class: 'config-grupo' }, h('h2', null, nome), h('p', { class: 'p-ajuda' }, frase)),
        h('div', { class: 'config-ias' }, lista.map(cartaoIa)),
      ];

    function desenharIas() {
      const foco = areaIas.contains(document.activeElement)
        ? (document.activeElement as HTMLElement).dataset.k
        : undefined;
      const chaveIa = qual();
      const comPagina = ConfigIa.IAS.find(k => k === chaveIa && temPagina(k));
      if (comPagina) {
        const propria = paginas[comPagina];
        if (!areaIas.contains(propria.raiz)) areaIas.replaceChildren(propria.raiz);
        return propria.desenhar();
      }
      const ia = daLista(chaveIa);
      const semResposta = !ias && !procurando;
      const estado = h(
        'p',
        { class: 'config-estado', role: 'status' },
        !ias && procurando && 'Procurando as IAs neste computador…',
        semResposta && 'Nada respondeu: feche e abra o compasso para usar.',
      );
      if (ia) {
        areaIas.replaceChildren(
          migalhas(ia.nome),
          cabecalho(
            ia.nome,
            ia.instalada ? 'Instalada neste computador.' : 'Não encontrada neste computador.',
            deNovo(),
          ),
          ...(ia.instalada
            ? [
                cartao(
                  'Neste computador',
                  {},
                  [
                    ['Versão', ia.versao],
                    ['Onde está instalada', ia.caminho],
                  ]
                    .filter(([, v]) => v)
                    .map(([n, v]) => linha(n, '', v)),
                ),
              ]
            : []),
        );
      } else {
        const todas = ias ?? [];
        const ligadas = todas.filter(i => i.instalada);
        areaIas.replaceChildren(
          cabecalho(categoria.nome, categoria.frase, deNovo()),
          estado,
          ...[
            ias && !ligadas.length && h('p', { class: 'config-estado' }, 'Nenhuma IA instalada neste computador.'),
            grupoIas('Instaladas', 'Clique numa para ver e ajustar.', ligadas),
            grupoIas(
              'Não instaladas',
              'O compasso não as achou.',
              todas.filter(i => !i.instalada),
            ),
          ]
            .flat()
            .filter(x => !!x),
        );
      }
      if (foco) (areaIas.querySelector<HTMLElement>(`[data-k="${foco}"]`) ?? areaIas.querySelector('h1'))?.focus();
    }
    /** Com um lado principal ou um servidor que não tem contas a mais, a busca não as oferece. */
    function acertarBusca() {
      const tem = (onde?: string) => ConfigIa.IAS.some(k => onde === `ias/${k}` && paginas[k].sabeDeContas());
      categoria.ajustes = ajustes.filter(([titulo, , onde]) => titulo !== ContasDaIa.CONTAS || tem(onde));
    }
    ponte.aoIas?.(lista => {
      ias = lista;
      procurando = false;
      clearTimeout(mudo);
      ConfigIa.IAS.forEach(k => paginas[k].achou(daLista(k)));
      acertarBusca();
      lerContas();
      desenharIas();
    });

    return {
      pagina: [areaIas],
      procurar,
      desenhar: desenharIas,
      pintar(c: ConfigServidor | null, aviso: string) {
        config = c;
        ConfigIa.IAS.forEach(k => paginas[k].config(c, aviso));
        acertarBusca();
        lerContas();
        desenharIas();
      },
      passarTempo: () => ConfigIa.IAS.forEach(k => paginas[k].passarTempo()),
      /** Onde os tetos se ajustam, para o ir(): cada IA tem os seus. Com uma só, direto neles; com mais, a lista. */
      tetos(): [para: string, ajuste?: string] {
        const delas = (ias ?? []).filter(i => i.instalada && temPagina(i.chave));
        return delas.length === 1 ? [`ias/${delas[0].chave}`, CamposIa.TETO] : [categoria.id];
      },
    };
  }

  return { categoria, criar };
})();
