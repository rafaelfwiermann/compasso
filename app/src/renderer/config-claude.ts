// A página do Claude em "Suas IAs" das Configurações: o alto (situação, abrir, ordem e desligar), a conta, os limites e o que
// há nos arquivos config-claude-*.js. Script comum (sem import), depois deles e de uso.js; os estilos estão em
// config-claude.css.

/** O que a página faz fora dela. */
interface AcoesClaude {
  pedir: PedirIaClaude;
  /** O pedido que abre um terminal: aberto, sai das Configurações e vai até ele. */
  levar: PedirIaClaude;
  /** Um Claude avulso, com o modelo padrão. */
  abrirTerminal(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ias.js
const ConfigClaude = (() => {
  type Config = import('../comum/ipc').Config;
  type Ia = IaTela['chave'];
  const NOME = 'Claude Code';
  const BARRA = 'Limites na barra';
  const ORDEM: Ia[] = ['claude', 'codex', 'antigravity'];
  const INSTALADOR = 'irm https://claude.ai/install.ps1 | iex';

  /** A ordem com o Claude um lugar acima (-1) ou abaixo (1); null: já está na ponta. Pura. */
  function moverIa(guardada: Ia[] | undefined, passo: 1 | -1): Ia[] | null {
    const ordem = [...new Set([...(guardada ?? []), ...ORDEM])];
    const i = ordem.indexOf('claude');
    if (!ordem[i + passo]) return null;
    [ordem[i], ordem[i + passo]] = [ordem[i + passo], ordem[i]];
    return ordem;
  }

  /** A palavra do alto da página e do cartão em Suas IAs. ia: undefined enquanto se procura. Pura. */
  function situacao(ia: IaTela | undefined, conta: import('../comum/ia-claude').ContaClaude | null, c: Config | null) {
    if (ia && !ia.instalada) return { palavra: 'não instalada', classe: '', abre: false };
    if (c?.claude_ligado === false) return { palavra: 'desligada', classe: '', abre: false };
    if (conta?.situacao === 'fora' || conta?.situacao === 'outra')
      return { palavra: 'falta entrar', classe: 'erro', abre: false };
    return ia ? { palavra: 'ligada', classe: 'ok', abre: true } : { palavra: 'procurando…', classe: '', abre: false };
  }

  function criar(
    ir: (para: string) => void,
    gravar: (m: Partial<Config>) => unknown,
    acoes: AcoesClaude,
    migalhas: (atual: string) => HTMLElement,
    deNovo: () => HTMLElement,
    aoMudar: () => void,
  ) {
    const { h, icone, botao, cartao, etiqueta, linha } = Pecas;
    let c: Config | null = null;
    let aviso = ''; // por que a última mudança não valeu
    let ia: IaTela | undefined;
    let uso: UsoTela | null | undefined; // undefined: ainda não chegou
    let perguntando = false; // a confirmação de desligar
    let foco = ''; // o data-k que recebe o teclado quando a resposta chegar

    const campos = CamposClaude.criar(gravar);
    const modelos = ModelosDoClaude.criar(acoes.pedir, campos.ultimoPadrao);
    const cli = CliDoClaude.criar({
      pedir: acoes.pedir,
      levar: acoes.levar,
      mudou: () => {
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
      'Como o Claude trabalha',
      { frase: 'Vale para todo Claude que o compasso abrir depois; os abertos seguem como estão.' },
      ...campos.jeito,
    );
    const avancado = h(
      'details',
      { class: 'claude-dobra' },
      h('summary', null, icone('seta', 14), 'Avançado'),
      cartao('', {}, cli.areaPasta),
    );
    const parte = (titulo: string, frase: string) =>
      h('div', { class: 'claude-parte' }, h('h2', null, titulo), h('p', { class: 'p-ajuda' }, frase));
    const soAqui = parte('Só no compasso', 'Não muda o Claude que você abre fora daqui.');
    const computador = parte('No computador inteiro', 'Muda também o Claude que você abre fora do compasso.');
    const raiz = h(
      'div',
      { class: 'claude-pagina' },
      migalhas(NOME),
      topo,
      recado,
      sozinho,
      ...[cli.areaConta, soAqui, limites, barra, modelos.bloco, jeito, avancado, computador, cli.areaCli],
    );

    // ---------- o alto
    function menu(ancora: HTMLElement) {
      const mover = (passo: 1 | -1, texto: string): ItemMenu[] => {
        const ias_ordem = c?.ias_ordem && moverIa(c.ias_ordem, passo);
        if (!ias_ordem) return [];
        const dica = 'A ordem do menu de abrir terminal e da barra de cima.';
        return [{ texto, dica, icone: passo < 0 ? 'cima' : 'baixo', fazer: () => gravar({ ias_ordem }) }];
      };
      const ordem = [...mover(-1, 'Subir na ordem das IAs'), ...mover(1, 'Descer na ordem das IAs')];
      const ligar: ItemMenu = c?.claude_ligado
        ? { texto: `Desligar o ${NOME}`, icone: 'interrompido', fazer: () => perguntar(true) }
        : { texto: `Ligar o ${NOME}`, icone: 'interrompido', fazer: () => ligarClaude(true) };
      Pecas.menu(ancora, [...ordem, ...(ordem.length ? (['divisa'] as const) : []), ligar]);
    }
    function ligarClaude(claude_ligado: boolean) {
      perguntando = false;
      foco = claude_ligado ? 'abrir' : 'ligar';
      gravar({ claude_ligado });
      pintar();
    }
    function perguntar(sim: boolean) {
      perguntando = sim;
      foco = sim ? 'cancelar' : 'mais';
      pintar();
    }
    const confirmacao = () => {
      const frase = `Desligar o ${NOME}? Nada novo abre com ele, nem missão. Os terminais abertos continuam, e a sua conta não muda.`;
      return h(
        'div',
        {
          class: 'claude-confirmar',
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
          botao('Desligar', () => ligarClaude(false), 'perigo', { 'data-k': 'desligar' }),
          botao('Cancelar', () => perguntar(false), 'liso', { 'data-k': 'cancelar' }),
        ),
      );
    };
    function doTopo() {
      const s = situacao(ia, cli.conta(), c);
      const falta = s.palavra === 'falta entrar' ? 'Entre na sua conta antes' : '';
      return [
        h(
          'header',
          { class: 'claude-topo' },
          h('span', { class: 'ia-quadro' }, icone('claude', 24)),
          h(
            'div',
            null,
            h('h1', { tabindex: '-1' }, NOME),
            h('p', { class: 'p-suave' }, 'O programa da Anthropic, com a sua assinatura. O compasso não cobra nada.'),
          ),
          h(
            'div',
            { class: 'p-acoes' },
            etiqueta(s.palavra, s.classe),
            ia?.instalada !== false &&
              botao(
                'Abrir terminal agora',
                acoes.abrirTerminal,
                'forte',
                { 'data-k': 'abrir', disabled: !s.abre, title: falta },
                'terminal',
              ),
            ia?.instalada !== false &&
              c?.claude_ligado !== undefined &&
              h(
                'button',
                {
                  type: 'button',
                  class: 'p-botao-icone',
                  title: `Mais opções do ${NOME}`,
                  'aria-label': `Mais opções do ${NOME}`,
                  'aria-haspopup': 'menu',
                  'data-k': 'mais',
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
            'Não achei o Claude Code neste computador',
            'Feche e abra o compasso: a primeira tela instala para você. Ou rode o comando abaixo no PowerShell e procure de novo.',
            deNovo(),
          ),
          h('pre', { class: 'claude-comando', tabindex: '0', 'aria-label': 'Comando de instalar' }, INSTALADOR),
        );
      if (c?.claude_ligado === false)
        return cartao(
          '',
          {},
          linha(
            'Desligado no compasso',
            'Nada novo abre com o Claude, nem missão; quem está na fila espera. As suas escolhas ficam guardadas.',
            botao(`Ligar o ${NOME}`, () => ligarClaude(true), 'forte', { 'data-k': 'ligar' }),
          ),
        );
      return null;
    }

    // ---------- os limites
    function pintarLimites() {
      const agora = Date.now();
      const doClaude = uso?.ias.find(i => i.ia === 'claude');
      const r = uso?.ligado && doClaude ? resumoUso(doClaude, uso, agora) : null;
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
                ? corpoUso(r, uso, agora)
                : [];
      // o corpoUso cala o "Sem leitura", que no quadro já está ao lado do nome
      const nos = r && !conteudo.some(Boolean) ? frase('Sem leitura por enquanto.') : conteudo;
      medidas.hidden = !nos.some(Boolean);
      const parte = h('div', { class: r && !r.vale ? 'apagada' : '' }, nos);
      redesenhar(medidas, () => medidas.replaceChildren(parte));
    }

    function pintar() {
      const fora = noLugar();
      const antigo = cli.antigo();
      redesenhar(topo, () => topo.replaceChildren(...doTopo()));
      redesenhar(sozinho, () => sozinho.replaceChildren(...(fora ? [fora] : [])));
      const incompleto = antigo || (c && c.claude_ligado === undefined);
      recado.textContent =
        aviso || (incompleto ? 'Faltam opções nesta página: feche e abra o compasso para usar todas.' : '');
      soAqui.hidden = !!fora;
      cli.areaConta.hidden = cli.areaCli.hidden = computador.hidden = avancado.hidden = !!fora || antigo;
      campos.pintar(c);
      // os tetos valem também para as outras IAs: ficam mesmo sem o Claude
      limites.hidden = c?.uso_teto_5h_pct === undefined;
      modelos.mostrar(fora || antigo ? undefined : c?.claude_modelos);
      barra.hidden = !!fora || c?.claude_barra_5h === undefined;
      jeito.hidden = !!fora || c?.claude_permissao === undefined;
      const solto = !document.activeElement || document.activeElement === document.body;
      const alvo = foco && [...raiz.querySelectorAll<HTMLButtonElement>('[data-k]')].find(b => b.dataset.k === foco);
      if (alvo && !alvo.disabled) {
        foco = '';
        if (solto || topo.contains(document.activeElement)) alvo.focus();
      }
    }

    ponte.aoUso?.(u => {
      uso = u;
      pintarLimites();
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
        pintar();
      },
      achou(nova: IaTela | undefined) {
        ia = nova;
        cli.achou(nova?.versao ?? '');
        pintar();
      },
      situacao: () => situacao(ia, cli.conta(), c),
      /** Com que modelo abre; '' se o servidor não diz. */
      abreCom: () => (c?.claude_modelos ? `abre com ${padraoNoCartao(c.claude_modelos)}` : ''),
      desenhar: pintar,
      passarTempo: pintarLimites,
    };
  }
  const padraoNoCartao = (m: import('../comum/ia-claude').ModelosClaude) =>
    m.padrao ? ModelosDoClaude.padraoPorExtenso(m) : 'o modelo do seu Claude';

  /** O que a busca acha, e a página em que está. */
  const ajustes = [
    ...CamposClaude.ajustes,
    [ModelosDoClaude.TITULO, 'opus sonnet haiku fable esforço effort padrão id atualizar lista'],
    [BARRA, 'barra de cima 5 horas semana fable'],
  ].map(([titulo, palavras]): [string, string, string] => [titulo, palavras, 'ias/claude']);

  return { criar, moverIa, situacao, ajustes };
})();
