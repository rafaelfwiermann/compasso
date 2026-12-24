// Botão "Nova missão" e o + da barra, com o menu que abre um painel avulso, e a janela "Abrir um terminal". Script
// comum (sem import), depois de agentes.js e pecas.js, antes de renderer.js.
const Abrir = (() => {
  type Tipo = import('../comum/ipc').TipoAvulso;
  type Pedido = import('../comum/ipc').PedidoAvulso;
  type Ia = import('../comum/ipc').IaTela;
  type Entrada = Extract<ItemMenu, { texto: string }>;
  type Pedir = (p: Pedido) => void;
  type Modelos = import('../comum/ia-claude').ModelosClaude;
  type Escolhido = Pick<Pedido, 'tipo' | 'modelo' | 'effort'>;

  // Os modelos e esforços que o compasso conhece; os do Claude, no menu, são os da lista do dono (doTipo). Só o que o --help confirma (claude 2.1.355, codex 0.179.0, agy 1.6.1): o do
  // Codex não lista nomes e o do Antigravity não lista modelos, então abrem no padrão deles. '' = padrão.
  const NIVEIS = ['low', 'medium', 'high', 'xhigh', 'max'];
  const CATALOGO: Record<Tipo, { nome: string; modelos: [string, string][]; efforts: string[] }> = {
    claude: {
      nome: 'Claude',
      // apelidos: apontam sempre para a versão mais nova, a lista não envelhece
      modelos: [
        ['', 'Padrão'],
        ['fable', 'Fable'],
        ['opus', 'Opus'],
        ['sonnet', 'Sonnet'],
        ['haiku', 'Haiku'],
      ],
      efforts: ['', ...NIVEIS],
    },
    codex: { nome: 'Codex', modelos: [['', 'Padrão']], efforts: [''] },
    antigravity: { nome: 'Antigravity', modelos: [['', 'Padrão']], efforts: ['', 'none', ...NIVEIS] },
    terminal: { nome: 'Terminal de comandos', modelos: [['', 'Padrão']], efforts: [''] },
  };
  const ESFORCO: Record<string, string> = {
    '': 'padrão',
    none: 'nenhum',
    low: 'baixo',
    medium: 'médio',
    high: 'alto',
    xhigh: 'muito alto',
    max: 'máximo',
  };
  const ATALHO = 'Ctrl+Shift+N'; // Ctrl+N é do Claude Code (desce em listas e na transcrição)
  const CHAVE = 'compasso.abrir';

  let ias: Ia[] | undefined; // undefined: a resposta ainda não chegou
  let modelos: Modelos | undefined; // a lista do dono; undefined: servidor sem ela
  if (typeof ponte !== 'undefined') {
    // lado principal antigo (a tela recarregou antes dele): a ponte não tem estes métodos
    ponte.aoIas?.(lista => (ias = lista));
    ponte.lerIas?.();
    (ponte as Partial<typeof ponte>).aoConfig?.(c => (modelos = c?.claude_modelos));
  }
  /** As que abrem: a que o dono desligou fica de fora. */
  const instaladas = (lista: Ia[]) => lista.filter(i => i.instalada && !i.desligada).map(i => i.chave);

  /** O que se pode escolher em cada tipo. No Claude, a lista do dono, sem os que ele tirou. Pura. */
  function doTipo(tipo: Tipo, m: Modelos | undefined): (typeof CATALOGO)[Tipo] {
    if (tipo !== 'claude' || !m) return CATALOGO[tipo];
    const dele = m.lista.filter(x => !x.fora).map((x): [string, string] => [x.id, x.nome]);
    return { ...CATALOGO.claude, modelos: [['', 'Padrão'], ...dele] };
  }
  /** Os esforços que o modelo aceita; sem saber, todos. Pura. */
  function esforcosDe(tipo: Tipo, modelo: string, m: Modelos | undefined): string[] {
    const { efforts } = CATALOGO[tipo];
    const aceita = tipo === 'claude' && m?.lista.find(x => x.id === (modelo || m.padrao))?.efforts;
    return aceita ? efforts.filter(e => !e || aceita.includes(e)) : efforts;
  }
  /** Qual modelo é o padrão, por extenso. Pura. */
  const nomePadrao = (m: Modelos) => m.lista.find(x => x.id === m.padrao)?.nome ?? 'o do seu Claude';

  /** A última escolha guardada; estragada, fora do catálogo ou de IA que sumiu volta ao padrão. Pura. */
  function ultima(guardado: string | null, lista: Ia[] | undefined, m = modelos): Escolhido {
    const tem: Tipo[] | undefined = lista && [...instaladas(lista), 'terminal'];
    let v: Partial<Record<keyof Escolhido, unknown>> = {};
    try {
      v = JSON.parse(guardado ?? '{}') ?? {};
    } catch {
      // texto estragado: fica o padrão
    }
    const tipo = v.tipo as Tipo;
    if (!Object.hasOwn(CATALOGO, String(tipo)) || (tem && !tem.includes(tipo)))
      return { tipo: tem ? tem[0] : 'claude', modelo: '', effort: '' };
    const modelo = doTipo(tipo, m).modelos.some(x => x[0] === v.modelo) ? (v.modelo as string) : '';
    const effort = esforcosDe(tipo, modelo, m).includes(v.effort as string) ? (v.effort as string) : '';
    return { tipo, modelo, effort };
  }
  const lerUltima = () => ultima(window.localStorage.getItem(CHAVE), ias);

  /** Guarda a escolha e manda o pedido. missao: '' = nenhuma. */
  function abrir(pedir: Pedir, { tipo, modelo, effort }: Escolhido, missao: string) {
    window.localStorage.setItem(CHAVE, JSON.stringify({ tipo, modelo, effort }));
    pedir({ tipo, modelo, effort, missao });
  }

  /**
   * Os itens do menu da seta e do +. lista undefined: ainda procurando. Pura: só chama o que recebeu quando um item é
   * escolhido.
   */
  function itens(
    lista: Ia[] | undefined,
    novaMissao: () => void,
    escolher: (e: Escolhido) => void,
    maisOpcoes: () => void,
    m = modelos,
  ): ItemMenu[] {
    const item = (tipo: Tipo, texto: string, modelo = '', effort = ''): Entrada => ({
      texto,
      fazer: () => escolher({ tipo, modelo, effort }),
    });
    const esforcos = (tipo: Tipo, modelo: string): ItemMenu[] => [
      { titulo: 'Esforço' },
      ...esforcosDe(tipo, modelo, m).map(e => item(tipo, ESFORCO[e], modelo, e)),
    ];
    const ia = (tipo: Tipo): Entrada => {
      const c = doTipo(tipo, m);
      // modelo com `fazer` e `filhos`: onde o menu separa os dois, o nome abre no esforço padrão e a seta leva aos
      // esforços; onde não separa, abre os esforços com "padrão" já focado
      if (c.modelos.length > 1)
        return {
          texto: c.nome,
          icone: tipo,
          filhos: c.modelos.map(([id, nome]) => ({
            ...item(tipo, nome, id),
            nota: id || !m ? undefined : nomePadrao(m),
            filhos: esforcos(tipo, id),
          })),
        };
      return c.efforts.length > 1
        ? { texto: c.nome, icone: tipo, filhos: esforcos(tipo, '') }
        : { ...item(tipo, c.nome), icone: tipo };
    };
    return [
      { texto: 'Nova missão', icone: 'mais', fazer: novaMissao },
      'divisa',
      { titulo: 'Abrir um terminal' },
      // o uso da conta só aqui, no nível de cima
      ...(lista ? [] : [{ titulo: 'Procurando as IAs…' }]),
      ...instaladas(lista ?? []).map(t => ({ ...ia(t), nota: () => usoNoMenu(t) })),
      { ...item('terminal', CATALOGO.terminal.nome), icone: 'terminal', nota: 'PowerShell' },
      { texto: 'Mais opções…', icone: 'ajustes', dica: 'IA, modelo, esforço e onde abrir', fazer: maisOpcoes },
    ];
  }

  /** A janela completa. missao: a que está à vista ('' se nenhuma). */
  function janela(pedir: Pedir, missao: string) {
    ponte.lerIas?.(); // para a próxima: a resposta é assíncrona
    let { tipo, modelo, effort } = lerUltima();
    let onde = missao;
    const tipos: Tipo[] = [...instaladas(ias ?? []), 'terminal'];
    if (!tipos.includes(tipo)) [tipo, modelo, effort] = [tipos[0], '', ''];

    const detalhes = Pecas.h('details', { class: 'abrir-detalhes' });
    function desenharDetalhes() {
      const c = doTipo(tipo, modelos);
      const esforcos = esforcosDe(tipo, modelo, modelos);
      if (!esforcos.includes(effort)) effort = '';
      const linhas: HTMLElement[] = [];
      if (c.modelos.length > 1)
        linhas.push(
          Pecas.linha(
            'Modelo',
            '',
            Pecas.seletor(
              c.modelos.map(([id, nome]) => [
                id,
                id || tipo !== 'claude' || !modelos ? nome : `Padrão: ${nomePadrao(modelos)}`,
              ]),
              modelo,
              e => {
                modelo = valor(e);
                desenharDetalhes(); // outro modelo pode aceitar outros esforços
                detalhes.querySelector('select')?.focus();
              },
            ),
          ),
        );
      if (esforcos.length > 1) {
        const opcoes = esforcos.map((e): [string, string] => [e, ESFORCO[e]]);
        linhas.push(
          Pecas.linha(
            'Esforço',
            'Quanto a IA pensa antes de responder. Mais esforço gasta mais do limite.',
            Pecas.seletor(opcoes, effort, e => (effort = valor(e))),
          ),
        );
      }
      detalhes.hidden = !linhas.length;
      const titulo = c.modelos.length > 1 ? 'Detalhes: modelo e esforço' : 'Detalhes: esforço';
      detalhes.replaceChildren(Pecas.h('summary', null, titulo), Pecas.cartao('', {}, ...linhas));
    }
    const valor = (e: Event) => (e.target as HTMLSelectElement).value;

    const cartoes = Pecas.escolha(
      tipos.map(t => ({
        valor: t,
        titulo: CATALOGO[t].nome,
        icone: t,
        frase: t === 'terminal' ? 'PowerShell, sem IA' : 'instalada',
      })),
      tipo,
      v => {
        [tipo, modelo, effort] = [v as Tipo, '', ''];
        desenharDetalhes();
      },
      'IA',
    );
    desenharDetalhes();

    const corpo = [
      Pecas.h('p', { class: 'p-ajuda' }, 'Escolha a IA. O painel abre ao lado dos que já estão na tela.'),
      cartoes,
      missao &&
        Pecas.cartao(
          '',
          {},
          Pecas.linha(
            'Onde abrir',
            'Na missão à vista, o painel entra na grade dela.',
            Pecas.seletor(
              [
                [missao, `Na missão ${missao}`],
                ['', 'Sem missão'],
              ],
              missao,
              e => (onde = valor(e)),
            ),
          ),
        ),
      detalhes,
      Pecas.h('p', { class: 'p-ajuda' }, 'Da próxima vez, ', Pecas.h('kbd', null, ATALHO), ' abre na hora.'),
    ];
    Pecas.janela(
      'Abrir um terminal',
      corpo,
      [{ texto: 'Abrir terminal', fazer: () => abrir(pedir, { tipo, modelo, effort }, onde) }],
      { class: 'larga abrir-janela' },
    );
  }

  let soltarAtalho: (() => void) | undefined;

  /**
   * O botão do alto da lateral. O corpo leva ao Início (aoNovaMissao); a seta abre o menu. missao: a que está à vista
   * no momento do clique ('' se nenhuma). mais: o + da barra, que abre o mesmo menu. Também liga o Ctrl+Shift+N, que
   * repete a última escolha.
   */
  function botaoNova(aoNovaMissao: () => void, pedir: Pedir, missao: () => string, mais: HTMLElement): HTMLElement {
    const menu = (ancora: HTMLElement) => {
      ponte.lerIas?.();
      Pecas.menu(
        ancora,
        itens(
          ias ?? (ponte.lerIas ? undefined : []), // lado principal antigo: a lista nunca chega
          aoNovaMissao,
          e => abrir(pedir, e, missao()),
          () => janela(pedir, missao()),
        ),
      );
    };
    mais.append(Pecas.icone('mais', 16));
    mais.onclick = () => menu(mais);
    const principal = Pecas.botao(
      Pecas.h('span', { class: 'abrir-texto' }, 'Nova missão'),
      aoNovaMissao,
      'forte',
      { title: 'Nova missão', 'aria-label': 'Nova missão' },
      'mais',
    );
    const seta: HTMLButtonElement = Pecas.botao(Pecas.icone('abaixo'), () => menu(seta), 'forte', {
      class: 'abrir-seta',
      title: 'Abrir um terminal',
      'aria-label': 'Abrir um terminal',
      'aria-haspopup': 'menu',
    });

    // na captura e parando ali, para o xterm não mandar a tecla ao processo
    const tecla = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || e.code !== 'KeyN') return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) abrir(pedir, lerUltima(), missao());
    };
    soltarAtalho?.();
    document.addEventListener('keydown', tecla, true);
    soltarAtalho = () => document.removeEventListener('keydown', tecla, true);

    return Pecas.h('div', { class: 'abrir-nova' }, principal, seta);
  }

  return {
    botaoNova,
    janela,
    itens,
    ultima,
    ESFORCO,
    CLAUDE: CATALOGO.claude,
    instaladas: () => instaladas(ias ?? []),
  };
})();
Object.assign(window, { Abrir });
