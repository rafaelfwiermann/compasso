// A página "Suas IAs" das Configurações (config.ts): os programas de IA que o compasso achou neste computador, e a página de
// cada um. Quem tem página própria é a do config-ia.ts (hoje só o Claude); as outras dizem a versão e onde o programa está.
// Script comum (sem import), depois de config-ia.js.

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
      comPagina().forEach(([, p]) => p.ler());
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
    const paginas: Partial<Record<IaTela['chave'], ReturnType<typeof ConfigIa.criar>>> = {
      claude: ConfigIa.criar('claude', ir, gravar, acoes, migalhas, deNovo, () => !qual() && desenharIas()),
    };
    const comPagina = () => Object.entries(paginas);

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
      const p = paginas[i.chave];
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
      const propria = paginas[chaveIa as IaTela['chave']];
      if (propria) {
        if (!areaIas.contains(propria.raiz)) areaIas.replaceChildren(propria.raiz);
        return propria.desenhar();
      }
      const ia = ias?.find(i => i.chave === chaveIa);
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
    ponte.aoIas?.(lista => {
      ias = lista;
      procurando = false;
      clearTimeout(mudo);
      comPagina().forEach(([k, p]) => p.achou(lista.find(i => i.chave === k)));
      desenharIas();
    });

    return {
      pagina: [areaIas],
      procurar,
      desenhar: desenharIas,
      pintar(c: ConfigServidor | null, aviso: string) {
        comPagina().forEach(([, p]) => p.config(c, aviso));
        if (!qual()) desenharIas();
      },
      passarTempo: () => comPagina().forEach(([, p]) => p.passarTempo()),
    };
  }

  return { categoria, criar };
})();
