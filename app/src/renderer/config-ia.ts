// A página de uma IA em "Suas IAs" das Configurações: o alto (situação, abrir, ordem e desligar), a conta, os limites e o que
// há nos outros config-ia*.js. O que cada IA tem vem da tabela dela (PAGINAS_IA). Script comum (sem import), depois deles e de
// uso.js; os estilos estão em config-ia.css.

/** Tudo o que a página mostra de uma IA: a tabela dela. Seção que falta aqui não aparece na página. */
interface PaginaIa {
  nome: string;
  /** Como as frases a chamam: "o Claude". */
  curto: string;
  frase: string;
  instalador: string;
  /** O orquestrador e os ajudantes rodam nela, e a primeira tela a instala. */
  principal?: true;
  planos: Record<string, string>;
  contas: Record<
    import('../comum/ia-claude').ContaClaude['situacao'],
    /** discreto: o botão de entrar sem destaque, porque não se sabe se falta entrar. */
    { titulo: string; frase: string; entrar: string; discreto?: true }
  >;
  tetos: CamposDaIa;
  barra: CamposDaIa;
  ultimoPadrao: CamposDaIa;
  jeito: CamposDaIa;
  /** O que mais a busca acha nos modelos e nos limites na barra. */
  busca: { modelos: string; barra: string };
  /** Os esforços de um modelo que não diz os dele; ausente: ele não tem nenhum. */
  niveis?: string[];
  porId?: { exemplo: string; ajuda: string };
  diagnostico?: { comando: string; ajuda: string };
  /** Só na IA que separa as contas por pasta. regra: o que a empresa diz de trocar de conta por causa do limite. */
  /** leva: o que vai para a conta nova ao levar o que já se configurou. */
  maisContas?: { empresa: string; regra: string; leva: string };
}

/** O que a página faz fora dela. */
interface AcoesIa {
  pedir: PedirIaClaude;
  /** O pedido que abre um terminal: aberto, sai das Configurações e vai até ele. */
  levar: PedirIaClaude;
  /** Um avulso da IA, com o modelo padrão. */
  abrirTerminal(ia: IaTela['chave']): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ias.js
const ConfigIa = (() => {
  type Config = import('../comum/ipc').Config;
  type Ia = IaTela['chave'];
  const BARRA = 'Limites na barra';
  const PAGINAS_IA: Record<Ia, PaginaIa> = { claude: IA_CLAUDE, codex: IA_CODEX, antigravity: IA_ANTIGRAVITY };
  // a lista de comum/ias.ts não chega aqui (script sem import): sai das páginas, que o compilador cobra, na ordem delas
  const ORDEM = Object.keys(PAGINAS_IA) as Ia[];

  /**
   * O lado principal e o servidor atendem a página dela. A do Claude veio antes e já trata os antigos por dentro; nas outras,
   * um lado principal antigo responderia como se o pedido fosse do Claude. Pura.
   */
  const temPagina = (chave: Ia, ia: IaTela | undefined, c: Config | null) =>
    chave === 'claude' || (ia?.pagina === true && c?.[`${chave}_ligado`] !== undefined);

  /** A ordem com a IA um lugar acima (-1) ou abaixo (1); null: já está na ponta. Pura. */
  function moverIa(guardada: Ia[] | undefined, chave: Ia, passo: 1 | -1): Ia[] | null {
    const ordem = [...new Set([...(guardada ?? []), ...ORDEM])];
    const i = ordem.indexOf(chave);
    if (!ordem[i + passo]) return null;
    [ordem[i], ordem[i + passo]] = [ordem[i + passo], ordem[i]];
    return ordem;
  }

  /** A palavra do alto da página e do cartão em Suas IAs. ia: undefined enquanto se procura. Pura. */
  function situacao(
    chave: Ia,
    ia: IaTela | undefined,
    conta: import('../comum/ia-claude').ContaClaude | null,
    c: Config | null,
  ) {
    if (ia && !ia.instalada) return { palavra: 'não instalada', classe: '', abre: false };
    if (c?.[`${chave}_ligado` as const] === false) return { palavra: 'desligada', classe: '', abre: false };
    if (conta?.situacao === 'fora' || conta?.situacao === 'outra')
      return { palavra: 'falta entrar', classe: 'erro', abre: false };
    return ia ? { palavra: 'ligada', classe: 'ok', abre: true } : { palavra: 'procurando…', classe: '', abre: false };
  }

  function criar(
    chave: Ia,
    ir: (para: string) => void,
    gravar: (m: Partial<Config>) => unknown,
    acoes: AcoesIa,
    migalhas: (atual: string) => HTMLElement,
    deNovo: () => HTMLElement,
    aoMudar: () => void,
  ) {
    const { h, icone, botao, cartao, etiqueta, linha } = Pecas;
    const p = PAGINAS_IA[chave];
    const { nome, curto } = p;
    const LIGADO = `${chave}_ligado` as const;
    let c: Config | null = null;
    let aviso = ''; // por que a última mudança não valeu
    let ia: IaTela | undefined;
    let uso: UsoTela | null | undefined; // undefined: ainda não chegou
    let perguntando = false; // a confirmação de desligar
    let foco = ''; // o data-k que recebe o teclado quando a resposta chegar

    const campos = CamposIa.criar(p, gravar);
    // o do Claude vai como sempre foi: o lado principal antigo só conhece ele
    const daIa = (p: PedidoIaClaude): PedidoIaClaude => (chave === 'claude' ? p : { ...p, ia: chave });
    const contas =
      chave !== 'antigravity' && p.maisContas
        ? ContasDaIa.criar(chave, p, {
            pedir: x => acoes.pedir(daIa(x)),
            levar: x => acoes.levar(daIa(x)),
            gravar,
            reler: () => void cli.lerConta(),
            mudou: () => {
              pintar();
              cli.pintar();
              aoMudar();
            },
            focar: k => achar(k)?.focus(),
          })
        : null;
    /** A pasta e o diagnóstico são os da conta deste projeto. */
    const naConta = (p: PedidoIaClaude): PedidoIaClaude => {
      const conta = (p.tipo === 'pasta' || p.tipo === 'diagnostico') && contas?.daqui()?.id;
      return conta ? { ...p, conta } : p;
    };
    const pedir: PedirIaClaude = p => acoes.pedir(daIa(naConta(p)));
    const modelos = ModelosDaIa.criar(p, pedir, campos.ultimoPadrao);
    const cli = CliDaIa.criar(p, {
      pedir,
      levar: p => acoes.levar(daIa(p)),
      daqui: () => contas?.daqui(),
      mudou: () => {
        contas?.situacoes(cli.conta());
        if (contas?.varias()) cli.pintar(); // a pasta e o diagnóstico dizem de que conta são
        pintar();
        aoMudar();
      },
      entrou: () => ponte.atualizarUso?.(),
    });

    const topo = h('div');
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const sozinho = h('div'); // no lugar das opções: não instalado, ou desligado
    const medidas = h('div', { class: 'uso-lista' });
    const limites = cartao(
      'Limites da conta',
      { frase: 'O teto é a partir de quanto o compasso avisa.' },
      medidas,
      ...campos.tetos,
    );
    const barra = cartao(
      BARRA,
      { frase: 'O que aparece na barra de cima. Esconder não desliga o aviso do teto.' },
      ...campos.barra,
    );
    barra.dataset.ajuste = BARRA;
    const jeito = cartao(
      `Como o ${curto} trabalha`,
      { frase: `Vale para todo ${curto} que o compasso abrir depois; os abertos seguem como estão.` },
      ...campos.jeito,
    );
    const avancado = h(
      'details',
      { class: 'ia-dobra' },
      h('summary', null, icone('seta', 14), 'Avançado'),
      cartao('', {}, cli.areaPasta),
    );
    const parte = (titulo: string, frase: string) =>
      h('div', { class: 'ia-parte' }, h('h2', null, titulo), h('p', { class: 'p-ajuda' }, frase));
    const soAqui = parte('Só no compasso', `Não muda o ${curto} que você abre fora daqui.`);
    const computador = parte('No computador inteiro', `Muda também o ${curto} que você abre fora do compasso.`);
    const raiz = h(
      'div',
      { class: 'ia-pagina' },
      migalhas(nome),
      topo,
      recado,
      sozinho,
      ...[
        cli.areaConta,
        contas?.area ?? '',
        soAqui,
        limites,
        barra,
        modelos.bloco,
        jeito,
        avancado,
        computador,
        cli.areaCli,
      ],
    );

    const achar = (k: string) =>
      [...raiz.querySelectorAll<HTMLButtonElement>('[data-k]')].find(b => b.dataset.k === k && !b.disabled);
    /** A conta que o alto da página mostra: a deste projeto. */
    const contaDaqui = () => {
      const daqui = contas?.daqui();
      if (!daqui) return cli.conta();
      const { situacao, plano, pasta } = daqui;
      return situacao ? { situacao, plano, pasta } : null;
    };

    // ---------- o alto
    function menu(ancora: HTMLElement) {
      const mover = (passo: 1 | -1, texto: string): ItemMenu[] => {
        const ias_ordem = c?.ias_ordem && moverIa(c.ias_ordem, chave, passo);
        if (!ias_ordem) return [];
        const dica = 'A ordem do menu de abrir terminal e da barra de cima.';
        return [{ texto, dica, icone: passo < 0 ? 'cima' : 'baixo', fazer: () => gravar({ ias_ordem }) }];
      };
      const outra: ItemMenu[] = contas?.podeAdicionar()
        ? [{ texto: 'Adicionar outra conta…', icone: 'mais', fazer: () => contas.abrirForm() }, 'divisa']
        : [];
      const ordem = [...mover(-1, 'Subir na ordem das IAs'), ...mover(1, 'Descer na ordem das IAs')];
      const item: ItemMenu = c?.[LIGADO]
        ? { texto: `Desligar o ${nome}`, icone: 'interrompido', fazer: () => perguntar(true) }
        : { texto: `Ligar o ${nome}`, icone: 'interrompido', fazer: () => ligar(true) };
      Pecas.menu(ancora, [
        ...(c?.[LIGADO] ? outra : []),
        ...ordem,
        ...(ordem.length ? (['divisa'] as const) : []),
        item,
      ]);
    }
    function ligar(sim: boolean) {
      perguntando = false;
      foco = sim ? 'abrir' : 'ligar';
      gravar({ [LIGADO]: sim });
      pintar();
    }
    function perguntar(sim: boolean) {
      perguntando = sim;
      foco = sim ? 'cancelar' : 'mais';
      pintar();
    }
    const confirmacao = () => {
      const frase = `Desligar o ${nome}? Nada novo abre com ele${p.principal ? ', nem missão' : ''}. Os terminais abertos continuam, e a sua conta não muda.`;
      return h(
        'div',
        {
          class: 'ia-confirmar',
          role: 'group',
          'aria-label': frase,
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            perguntar(false);
          },
        },
        h('p', null, frase),
        h(
          'div',
          { class: 'p-acoes' },
          botao('Desligar', () => ligar(false), 'perigo', { 'data-k': 'desligar' }),
          botao('Cancelar', () => perguntar(false), 'liso', { 'data-k': 'cancelar' }),
        ),
      );
    };
    function doTopo() {
      const s = situacao(chave, ia, contaDaqui(), c);
      const falta = s.palavra === 'falta entrar' ? 'Entre na sua conta antes' : '';
      const daqui = contas?.daqui();
      return [
        h(
          'header',
          { class: 'ia-topo' },
          h('span', { class: 'ia-quadro' }, icone(chave, 24)),
          h('div', null, h('h1', { tabindex: '-1' }, nome), h('p', { class: 'p-suave' }, p.frase)),
          h(
            'div',
            { class: 'p-acoes' },
            etiqueta(s.palavra, s.classe),
            ia?.instalada !== false &&
              botao(
                daqui?.ligada ? `Abrir terminal em ${daqui.nome}` : 'Abrir terminal agora',
                () => acoes.abrirTerminal(chave),
                'forte',
                { 'data-k': 'abrir', disabled: !s.abre, title: falta },
                'terminal',
              ),
            ia?.instalada !== false &&
              c?.[LIGADO] !== undefined &&
              h(
                'button',
                {
                  type: 'button',
                  class: 'p-botao-icone',
                  title: `Mais opções do ${nome}`,
                  'aria-label': `Mais opções do ${nome}`,
                  'aria-haspopup': 'menu',
                  'data-k': 'mais',
                  'data-ajuste': contas?.podeAdicionar() && ContasDaIa.CONTAS,
                  onclick: (e: MouseEvent) => menu(e.currentTarget as HTMLElement),
                },
                h('span', { 'aria-hidden': 'true' }, '⋯'),
              ),
          ),
        ),
        perguntando && confirmacao(),
      ].filter(x => !!x);
    }

    /** O que toma o lugar das opções; null: nada. */
    function noLugar(): HTMLElement | null {
      if (ia && !ia.instalada)
        return cartao(
          'Instalar',
          {},
          linha(
            `Não achei o ${nome} neste computador`,
            `${p.principal ? 'Feche e abra o compasso: a primeira tela instala para você. Ou rode' : 'Rode'} o comando abaixo no PowerShell e procure de novo.`,
            deNovo(),
          ),
          h('pre', { class: 'ia-comando', tabindex: '0', 'aria-label': 'Comando de instalar' }, p.instalador),
        );
      if (c?.[LIGADO] === false)
        return cartao(
          '',
          {},
          linha(
            'Desligado no compasso',
            `Nada novo abre com o ${curto}${p.principal ? ', nem missão; quem está na fila espera' : ''}. As suas escolhas ficam guardadas.`,
            botao(`Ligar o ${nome}`, () => ligar(true), 'forte', { 'data-k': 'ligar' }),
          ),
        );
      return null;
    }

    // ---------- os limites
    function pintarLimites() {
      const agora = Date.now();
      const daIa = uso?.ias.find(i => i.ia === chave);
      const r = uso?.ligado && daIa ? resumoUso(daIa, uso, agora) : null;
      const frase = (texto: string) => [h('p', null, texto)];
      const conteudo =
        uso === undefined
          ? frase('Lendo os limites…')
          : !uso
            ? frase('Sem os limites: feche e abra o compasso.')
            : !uso.ligado
              ? [
                  h('p', null, 'A leitura dos limites está desligada.'),
                  botao('Ligar em Limite de uso', () => ir('limite'), 'liso', { 'data-k': 'ligar-uso' }),
                ]
              : r
                ? corpoUso(r, agora)
                : [];
      // o corpoUso cala o "Sem leitura", que no quadro já está ao lado do nome
      const nos = r && !conteudo.some(Boolean) ? frase('Sem leitura por enquanto.') : conteudo;
      medidas.hidden = !nos.some(Boolean);
      const quadro = h('div', { class: r && !r.vale ? 'apagada' : '' }, nos);
      redesenhar(medidas, () => medidas.replaceChildren(quadro));
    }

    function pintar() {
      const fora = noLugar();
      const antigo = cli.antigo();
      redesenhar(topo, () => topo.replaceChildren(...doTopo()));
      redesenhar(sozinho, () => sozinho.replaceChildren(...(fora ? [fora] : [])));
      const incompleto = antigo || (c && c[LIGADO] === undefined);
      recado.textContent =
        aviso || (incompleto ? 'Faltam opções nesta página: feche e abra o compasso para usar todas.' : '');
      soAqui.hidden = !!fora;
      cli.areaCli.hidden = computador.hidden = avancado.hidden = !!fora || antigo;
      const comContas = !fora && !antigo && !!contas?.varias();
      cli.areaConta.hidden = !!fora || antigo || comContas;
      if (contas) contas.area.hidden = !!fora || antigo;
      campos.pintar(c);
      // desligada, quem está aberto ainda gasta; e o teto do Claude é o das outras que não têm escolha, mesmo sem ele aqui
      const ausente = ia?.instalada === false && !p.principal;
      limites.hidden = comContas || ausente || c?.[Object.keys(p.tetos)[0] as CampoIa] === undefined;
      modelos.mostrar(fora || antigo ? undefined : c?.[`${chave}_modelos` as const]);
      barra.hidden = !!fora || c?.[`${chave}_barra_5h` as const] === undefined;
      jeito.hidden = !!fora || c?.[`${chave}_permissao` as const] === undefined;
      const solto = !document.activeElement || document.activeElement === document.body;
      const alvo = foco && achar(foco);
      if (alvo) {
        foco = '';
        if (solto || topo.contains(document.activeElement)) alvo.focus();
      }
    }

    ponte.aoUso?.(u => {
      uso = u;
      pintarLimites();
      contas?.uso(u);
    });
    pintar();
    pintarLimites();

    return {
      raiz,
      /** A página abriu, ou o dono mandou procurar de novo. */
      ler: () => void cli.lerConta(),
      config(nova: Config | null, porQueNao: string) {
        c = nova;
        aviso = porQueNao;
        contas?.config(nova, ia?.contas === true);
        pintar();
      },
      achou(nova: IaTela | undefined) {
        ia = nova;
        contas?.config(c, nova?.contas === true);
        cli.achou(nova?.versao ?? '');
        if (contas?.entrando()) void cli.lerConta().then(contas.contarLogin);
        pintar();
      },
      situacao: () => situacao(chave, ia, contaDaqui(), c),
      /** Com que modelo abre; '' se o servidor não diz. */
      abreCom() {
        const m = c?.[`${chave}_modelos` as const];
        if (!m) return '';
        return `abre com ${m.padrao ? ModelosDaIa.padraoPorExtenso(m, curto) : `o modelo do seu ${curto}`}`;
      },
      desenhar: pintar,
      sabeDeContas: () => contas?.sabe() === true,
      passarTempo() {
        pintarLimites();
        contas?.pintarLimites();
      },
    };
  }
  /** O que a busca acha, e a página em que está. */
  const ajustes = Object.entries(PAGINAS_IA).flatMap(([chave, p]) =>
    [
      ...Object.values({ ...p.tetos, ...p.ultimoPadrao, ...p.jeito }).map(d => [d.titulo, d.palavras]),
      [ModelosDaIa.TITULO, p.busca.modelos],
      [BARRA, p.busca.barra],
      ...(p.maisContas ? [[ContasDaIa.CONTAS, 'adicionar outra segunda pessoal empresa trabalho trocar projeto']] : []),
    ].map(([titulo, palavras]): [string, string, string] => [titulo, palavras, `ias/${chave}`]),
  );

  return { criar, moverIa, situacao, temPagina, ajustes, IAS: ORDEM };
})();
