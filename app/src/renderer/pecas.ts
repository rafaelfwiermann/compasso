// Peças comuns das telas novas. Script comum (sem import), carregado depois de agentes.js: tudo sai no global Pecas,
// para não colidir com os globais dos outros scripts (icone, novo, svg).

type NomeIcone =
  | Traco
  | 'casa'
  | 'mapa'
  | 'pasta'
  | 'arquivo'
  | 'terminal'
  | 'busca'
  | 'volta'
  | 'chave'
  | 'ia'
  | 'microfone'
  | 'clipe'
  | 'maisZoom'
  | 'menosZoom'
  | 'abaixo'
  | 'cima'
  | 'baixo'
  | 'usar'
  | 'pausa'
  | 'espera'
  | 'apagar'
  | 'duplicar'
  | 'editar'
  | 'workflows'
  | 'navegador'
  | 'voz'
  | 'cofre'
  | 'limite'
  | 'aparencia';

/** O que pode ir dentro de um elemento: nós e textos; vazio (false, null, '') some. */
type FilhoPeca = Node | string | number | boolean | null | undefined | FilhoPeca[];
type PropsPeca = Record<string, unknown> | null;
type ClasseBotao = 'forte' | 'perigo' | 'liso' | '';

type ItemMenu =
  | { titulo: string }
  | 'divisa'
  | {
      texto: string;
      icone?: NomeIcone;
      /** texto curto à direita */
      nota?: string;
      /** explicação ao passar o mouse */
      dica?: string;
      marcado?: boolean;
      fazer?: () => void;
      /** abre outro nível no mesmo painel, com "voltar" no alto */
      filhos?: ItemMenu[] | (() => ItemMenu[]);
    };

interface AcaoJanela {
  texto: string;
  classe?: ClasseBotao;
  /** devolver false mantém a janela aberta */
  fazer: () => unknown;
}

interface OpcaoEscolha<T extends string = string> {
  valor: T;
  titulo: string;
  frase: string;
  icone?: NomeIcone;
  desligada?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const Pecas = (() => {
  /** Cria um elemento. Texto entra sempre como texto, nunca como HTML. */
  function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props?: PropsPeca,
    ...filhos: FilhoPeca[]
  ): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    let valor: unknown;
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'value') valor = v;
      else if (k.startsWith('on')) Object.assign(el, { [k]: v });
      else if (v === true) el.toggleAttribute(k, true);
      else el.setAttribute(k, String(v));
    }
    const nos = (filhos as unknown[])
      .flat(Infinity)
      .filter(f => f !== null && f !== undefined && typeof f !== 'boolean' && f !== '');
    el.append(...(nos as (Node | string)[]));
    // depois dos filhos: o <select> só aceita o valor com as opções dentro
    if (valor !== undefined) Object.assign(el, { value: valor });
    return el;
  }

  // Os do app (agentes.ts) e mais estes, também do Lucide (THIRD_PARTY_LICENSES); os últimos são do protótipo 060.
  const DESENHOS: Record<Exclude<NomeIcone, Traco>, string> = {
    casa: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    mapa: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
    pasta:
      '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    arquivo:
      '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    busca: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    volta: '<path d="m15 18-6-6 6-6"/>',
    chave:
      '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
    ia: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    microfone:
      '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    clipe:
      '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    maisZoom: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
    menosZoom: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
    abaixo: '<path d="m6 9 6 6 6-6"/>',
    cima: '<path d="M12 20V4M5 11l7-7 7 7"/>',
    baixo: '<path d="M12 4v16M5 13l7 7 7-7"/>',
    usar: '<path d="M7 4v16l13-8z"/>',
    pausa: '<path d="M8 5v14M16 5v14"/>',
    espera: '<circle cx="12" cy="12" r="5"/>',
    apagar: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
    duplicar: '<path d="M8 8h13v13H8z"/><path d="M16 4V3H3v13h1"/>',
    editar: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>',
    workflows:
      '<circle cx="5" cy="5" r="2.5"/><circle cx="12" cy="12" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7.5 5H12v4.5M14.5 12H19v4.5"/>',
    navegador: '<path d="M2 4h20v16H2zM2 9h20M5.5 6.5h.01M9 6.5h.01"/>',
    voz: '<path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4"/>',
    cofre: '<path d="M3 3h18v16H3zM6 19v2M18 19v2"/><circle cx="12" cy="11" r="3.5"/><path d="M12 7.5V6M15.5 11H17"/>',
    limite: '<path d="M3 18a9.5 9.5 0 1 1 18 0"/><path d="m12 15 4-6"/>',
    aparencia: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  };

  function icone(nome: NomeIcone, lado = 16, classe = ''): HTMLSpanElement {
    const el = h('span', { class: `icone ${classe}`, 'aria-hidden': 'true' });
    const traco = (DESENHOS as Record<string, string>)[nome] ?? TRACOS[nome as Traco];
    // innerHTML só com os traços fixos
    el.innerHTML = desenho(nome, traco, lado);
    return el;
  }

  const juntar = (base: string, props: Record<string, unknown>) => [base, props.class].filter(Boolean).join(' ');

  /** classe: 'forte' (a ação principal), 'perigo', 'liso' (sem contorno) ou '' */
  const botao = (
    texto: FilhoPeca,
    onclick: ((ev: MouseEvent) => unknown) | null,
    classe: ClasseBotao = '',
    props: Record<string, unknown> = {},
    ic?: NomeIcone,
  ) =>
    h(
      'button',
      { type: 'button', onclick, ...props, class: juntar(`p-botao ${classe}`.trim(), props) },
      ic && icone(ic, 16),
      texto,
    );

  const botaoIcone = (
    ic: NomeIcone,
    rotulo: string,
    onclick: ((ev: MouseEvent) => unknown) | null,
    props: Record<string, unknown> = {},
  ) =>
    h(
      'button',
      {
        type: 'button',
        title: rotulo,
        'aria-label': rotulo,
        onclick,
        ...props,
        class: juntar('p-botao-icone', props),
      },
      icone(ic, 16),
    );

  /** classe: 'ok', 'erro', 'claro' ou '' */
  const etiqueta = (texto: FilhoPeca, classe = '') => h('span', { class: `p-etiqueta ${classe}`.trim() }, texto);

  let contador = 0;

  /** Campo com nome em cima, controle, erro e ajuda. */
  function campo(
    rotulo: string,
    controle: HTMLElement,
    { ajuda = '', erro = '', opcional = false }: { ajuda?: string; erro?: string; opcional?: boolean } = {},
  ) {
    const id = (controle.id ||= `p-campo-${++contador}`);
    const desc: string[] = [];
    if (ajuda) desc.push(`${id}-ajuda`);
    if (erro) {
      desc.push(`${id}-erro`);
      controle.setAttribute('aria-invalid', 'true');
    }
    if (desc.length) controle.setAttribute('aria-describedby', desc.join(' '));
    return h(
      'div',
      { class: 'p-campo' },
      h('label', { for: id }, rotulo, opcional && h('span', { class: 'p-suave' }, ' (opcional)')),
      controle,
      erro && h('p', { class: 'p-erro', id: `${id}-erro` }, erro),
      ajuda && h('p', { class: 'p-ajuda', id: `${id}-ajuda` }, ajuda),
    );
  }

  /** opcoes: 'valor' ou ['valor', 'texto']. */
  const seletor = (
    opcoes: (string | [string, string])[],
    valor: string,
    onchange: ((ev: Event) => unknown) | null,
    props: Record<string, unknown> = {},
  ) =>
    h(
      'select',
      { ...props, value: valor, onchange, class: juntar('p-seletor', props) },
      opcoes.map(o => (Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o }, o))),
    );

  /** Linha de ajuste: texto à esquerda, controle à direita. */
  function linha(titulo: FilhoPeca, frase: FilhoPeca, controle: FilhoPeca) {
    const id = `p-linha-${++contador}`;
    // controle de formulário sem nome próprio passa a ser nomeado pela linha
    if (
      (controle instanceof HTMLInputElement ||
        controle instanceof HTMLSelectElement ||
        controle instanceof HTMLTextAreaElement) &&
      !controle.getAttribute('aria-label')
    ) {
      controle.setAttribute('aria-labelledby', id);
      if (frase) controle.setAttribute('aria-describedby', `${id}-frase`);
    }
    return h(
      'div',
      { class: 'p-linha' },
      h(
        'div',
        { class: 'p-texto' },
        h('div', { class: 'p-titulo', id }, titulo),
        frase ? h('p', { class: 'p-ajuda', id: `${id}-frase` }, frase) : null,
      ),
      h('div', { class: 'p-controle' }, controle),
    );
  }

  /** Chave liga e desliga: um checkbox de verdade, numa linha com o texto à esquerda. */
  function chave(
    rotulo: string,
    ligado: boolean,
    aoMudar: (ligado: boolean) => unknown,
    ajuda = '',
    props: Record<string, unknown> = {},
  ) {
    const id = String(props.id ?? `p-chave-${++contador}`);
    return h(
      'div',
      { class: 'p-linha p-chave' },
      h(
        'div',
        { class: 'p-texto' },
        h('label', { class: 'p-titulo', for: id }, rotulo),
        ajuda && h('p', { class: 'p-ajuda', id: `${id}-ajuda` }, ajuda),
      ),
      h('input', {
        type: 'checkbox',
        role: 'switch',
        checked: ligado,
        'aria-describedby': ajuda && `${id}-ajuda`,
        onchange: (ev: Event) => aoMudar((ev.target as HTMLInputElement).checked),
        ...props,
        id,
      }),
    );
  }

  /** Título e frase fora, conteúdo numa caixa. Linhas seguidas dentro dela ganham divisa. */
  function cartao(titulo: string, { frase = '', id = '' } = {}, ...filhos: FilhoPeca[]) {
    const corpo = h('div', { class: 'p-caixa' }, ...filhos);
    return h(
      'section',
      { class: 'p-cartao', id: id || null, tabindex: id ? '-1' : null },
      (titulo || frase) &&
        h(
          'div',
          { class: 'p-cartao-topo' },
          titulo && h('h2', null, titulo),
          frase && h('p', { class: 'p-ajuda' }, frase),
        ),
      corpo.hasChildNodes() && corpo,
    );
  }

  const cabecalho = (titulo: string, frase: FilhoPeca, ...acoes: FilhoPeca[]) =>
    h(
      'header',
      { class: 'p-cabecalho' },
      h('div', null, h('h1', { tabindex: '-1' }, titulo), frase ? h('p', null, frase) : null),
      acoes.length > 0 && h('div', { class: 'p-acoes' }, acoes),
    );

  /** Tab não sai da janela: do último volta ao primeiro. */
  function prenderFoco(d: HTMLElement, ev: KeyboardEvent) {
    const todos = [
      ...d.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]'),
    ].filter(el => !el.matches(':disabled, [tabindex="-1"]') && el.getClientRects().length > 0);
    // um grupo de rádios é uma parada só: o marcado, ou o primeiro
    const paradas = todos.filter(el => {
      if (!(el instanceof HTMLInputElement) || el.type !== 'radio') return true;
      const grupo = todos.filter((o): o is HTMLInputElement => o instanceof HTMLInputElement && o.name === el.name);
      return el === (grupo.find(o => o.checked) ?? grupo[0]);
    });
    if (!paradas.length) return;
    const atual = document.activeElement;
    const nome = atual instanceof HTMLInputElement && atual.type === 'radio' ? atual.name : '';
    const i = paradas.findIndex(el => el === atual || (nome && (el as HTMLInputElement).name === nome));
    if (i !== (ev.shiftKey ? 0 : paradas.length - 1) && i !== -1) return;
    ev.preventDefault();
    paradas[ev.shiftKey ? paradas.length - 1 : 0].focus();
  }

  /**
   * Janela por cima da tela. A primeira ação é a principal e recebe o Enter; "Cancelar" entra sozinho.
   * props vai no <dialog>; class: 'larga' abre com 760 px; data-cancelar troca o texto de "Cancelar".
   */
  function janela(titulo: string, corpo: FilhoPeca, acoes: AcaoJanela[], props: Record<string, unknown> = {}) {
    const volta = document.activeElement as HTMLElement | null;
    const id = `p-janela-${++contador}`;
    const fazer = (a: AcaoJanela) => {
      if (a.fazer() !== false) d.close();
    };
    const [principal, ...outras] = acoes;
    const enviar =
      principal && h('button', { type: 'submit', class: `p-botao ${principal.classe ?? 'forte'}` }, principal.texto);
    const miolo = h('div', { class: 'p-janela-corpo' }, corpo);
    const d: HTMLDialogElement = h(
      'dialog',
      { 'aria-labelledby': id, ...props, class: juntar('p-janela', props) },
      h(
        'form',
        {
          method: 'dialog',
          novalidate: true,
          onsubmit: (ev: Event) => {
            ev.preventDefault();
            if (principal) fazer(principal);
          },
        },
        h(
          'div',
          { class: 'p-janela-topo' },
          h('h2', { id }, titulo),
          botaoIcone('falhou', 'Fechar', () => d.close()),
        ),
        miolo,
        h(
          'div',
          { class: 'p-janela-rodape' },
          botao(String(props['data-cancelar'] ?? 'Cancelar'), () => d.close(), 'liso', { 'data-cancela': '' }),
          outras.map(a => botao(a.texto, () => fazer(a), a.classe ?? '')),
          enviar,
        ),
      ),
    );
    d.addEventListener('keydown', ev => {
      if (ev.key === 'Tab') prenderFoco(d, ev);
    });
    d.addEventListener('close', () => {
      d.remove();
      if (volta?.isConnected) volta.focus({ preventScroll: true });
    });
    document.body.append(d);
    d.showModal();
    // o foco começa no primeiro controle do corpo; sem nenhum, na ação principal
    const primeiro = miolo.querySelector<HTMLElement>(
      ':is([autofocus], input:checked, input:not([type="radio"]), select, textarea, button):not(:disabled)',
    );
    (primeiro ?? enviar)?.focus();
    return d;
  }

  /** Pergunta antes de algo que não tem volta: o foco começa no botão que não faz nada. */
  function confirmar(titulo: string, texto: string, acao: string, fazer: () => unknown, cancelar?: string) {
    const d = janela(titulo, h('p', null, texto), [{ texto: acao, classe: 'perigo', fazer }], {
      'data-cancelar': cancelar,
    });
    d.querySelector<HTMLElement>('[data-cancela]')!.focus();
    return d;
  }

  /** Cartões de rádio: setas e espaço são os do navegador. */
  function escolha<T extends string>(
    opcoes: OpcaoEscolha<T>[],
    valor: T,
    aoMudar: (valor: T) => unknown,
    rotulo: string,
  ) {
    const nome = `p-escolha-${++contador}`;
    return h(
      'fieldset',
      { class: 'p-escolha' },
      h('legend', { class: 'oculto' }, rotulo),
      opcoes.map(o =>
        h(
          'label',
          { class: 'p-opcao' },
          h('input', {
            type: 'radio',
            name: nome,
            value: o.valor,
            checked: o.valor === valor,
            disabled: o.desligada,
            onchange: () => aoMudar(o.valor),
          }),
          o.icone && icone(o.icone, 20),
          h('span', null, h('b', null, o.titulo), h('span', { class: 'p-ajuda' }, o.frase)),
        ),
      ),
    );
  }

  /** Onde o menu cabe: embaixo da âncora; em cima se só lá houver mais espaço. Nunca sai da janela. */
  function posicaoMenu(
    ancora: { left: number; top: number; bottom: number },
    largura: number,
    altura: number,
    tela: { largura: number; altura: number },
  ) {
    const folga = 8;
    const vao = 4;
    const abaixo = tela.altura - ancora.bottom - vao - folga;
    const acima = ancora.top - vao - folga;
    const praCima = altura > abaixo && acima > abaixo;
    const alturaMax = Math.max(praCima ? acima : abaixo, 0);
    return {
      left: Math.max(folga, Math.min(ancora.left, tela.largura - folga - largura)),
      top: praCima ? ancora.top - vao - Math.min(altura, alturaMax) : ancora.bottom + vao,
      alturaMax,
    };
  }

  let menuAberto: { ancora: HTMLElement; fechar: (devolverFoco?: boolean) => void } | null = null;

  /**
   * Menu em cascata preso à âncora. Setas, Home, End, Enter, Esc (volta um nível; no primeiro, fecha) e clique fora.
   * Chamar de novo na mesma âncora fecha. Devolve a função que fecha.
   */
  function menu(ancora: HTMLElement, itens: ItemMenu[]): () => void {
    const jaEstava = menuAberto?.ancora === ancora;
    menuAberto?.fechar();
    if (jaEstava) return () => {};

    const painel = h('div', { class: 'p-menu', role: 'menu', popover: 'manual', tabindex: '-1' });
    // um nível por submenu aberto; de: o item do nível de cima que o abriu
    const niveis: { itens: ItemMenu[]; nome: string; de: number }[] = [{ itens, nome: '', de: 0 }];
    // no botão partido ("Nova missão" e a seta), o menu alinha com o começo dos dois
    const medir = () => {
      const { top, bottom } = ancora.getBoundingClientRect();
      return { top, bottom, left: (ancora.closest('[data-menu-comeco]') ?? ancora).getBoundingClientRect().left };
    };
    let caixa = medir();
    let aberto = true;

    const botoes = () => [...painel.querySelectorAll<HTMLButtonElement>('button')];
    const doNivel = () => botoes().filter(b => !b.dataset.volta);

    function posicionar() {
      if (ancora.isConnected) caixa = medir();
      painel.style.maxHeight = 'none';
      const p = posicaoMenu(caixa, painel.offsetWidth, painel.offsetHeight, {
        largura: innerWidth,
        altura: innerHeight,
      });
      painel.style.left = `${p.left}px`;
      painel.style.top = `${p.top}px`;
      painel.style.maxHeight = `${p.alturaMax}px`;
    }

    function desenhar(foco: number) {
      const nivel = niveis[niveis.length - 1];
      const caminho = niveis
        .slice(1)
        .map(n => n.nome)
        .join(' · ');
      const coluna = nivel.itens.some(i => typeof i === 'object' && 'texto' in i && i.icone);
      let indice = 0;
      painel.replaceChildren();
      if (caminho)
        painel.append(
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              tabindex: '-1',
              class: 'p-menu-item p-menu-volta',
              'data-volta': '1',
              'aria-label': `Voltar de ${caminho}`,
              onclick: voltar,
            },
            icone('volta', 14),
            h('span', { class: 'p-menu-texto' }, caminho),
          ),
          h('div', { class: 'p-divisa', role: 'separator' }),
        );
      for (const item of nivel.itens) {
        if (item === 'divisa') painel.append(h('div', { class: 'p-divisa', role: 'separator' }));
        else if (!('texto' in item))
          painel.append(h('div', { class: 'p-menu-titulo', role: 'presentation' }, item.titulo));
        else {
          const i = indice++;
          const marca = item.marcado !== undefined;
          painel.append(
            h(
              'button',
              {
                type: 'button',
                class: 'p-menu-item',
                role: marca ? 'menuitemradio' : 'menuitem',
                tabindex: '-1',
                title: item.dica,
                'aria-checked': marca ? String(item.marcado) : null,
                'aria-haspopup': item.filhos ? 'menu' : null,
                onclick: () => ativar(item, i),
              },
              coluna && h('span', { class: 'p-menu-icone' }, item.icone && icone(item.icone, 16)),
              h('span', { class: 'p-menu-texto' }, item.texto),
              item.nota && h('span', { class: 'p-menu-nota' }, item.nota),
              item.marcado && icone('entregou', 14),
              item.filhos && icone('seta', 14, 'p-menu-seta'),
            ),
          );
        }
      }
      painel.setAttribute('aria-label', caminho || ancora.getAttribute('aria-label') || ancora.textContent || 'Menu');
      posicionar();
      painel.scrollTop = 0;
      (doNivel()[foco] ?? botoes()[0] ?? painel).focus();
    }

    function ativar(item: Exclude<ItemMenu, 'divisa' | { titulo: string }>, de: number) {
      if (item.filhos) {
        const filhos = typeof item.filhos === 'function' ? item.filhos() : item.filhos;
        niveis.push({ itens: filhos, nome: item.texto, de });
        desenhar(0);
      } else {
        // fecha antes: o foco já está na âncora quando a ação abre uma janela
        fechar();
        item.fazer?.();
      }
    }

    function voltar() {
      if (niveis.length > 1) desenhar(niveis.pop()!.de);
    }

    function fechar(devolverFoco = true) {
      if (!aberto) return;
      aberto = false;
      menuAberto = null;
      removeEventListener('pointerdown', fora, true);
      removeEventListener('resize', redimensionou);
      painel.remove();
      ancora.setAttribute('aria-expanded', 'false');
      if (devolverFoco && ancora.isConnected) ancora.focus({ preventScroll: true });
    }

    const redimensionou = () => fechar();

    function fora(ev: PointerEvent) {
      const alvo = ev.target as Node;
      if (painel.contains(alvo) || ancora.contains(alvo)) return;
      const casa = painel.parentElement;
      fechar(false);
      // clique em lugar sem foco: ele volta à âncora; em outro controle, fica no controle
      addEventListener(
        'pointerup',
        () => {
          const f = document.activeElement;
          if ((!f || f === document.body || f === casa) && ancora.isConnected) ancora.focus({ preventScroll: true });
        },
        { once: true },
      );
    }

    painel.addEventListener('keydown', ev => {
      if (ev.key === 'Tab') return fechar(); // o Tab segue da âncora
      const todos = botoes();
      const i = todos.indexOf(document.activeElement as HTMLButtonElement);
      const ir = (n: number) => todos[(n + todos.length) % todos.length]?.focus();
      if (ev.key === 'ArrowDown') ir(i + 1);
      else if (ev.key === 'ArrowUp') ir(i < 0 ? -1 : i - 1);
      else if (ev.key === 'Home') ir(0);
      else if (ev.key === 'End') ir(-1);
      else if (ev.key === 'ArrowRight') {
        if (todos[i]?.getAttribute('aria-haspopup')) todos[i].click();
      } else if (ev.key === 'ArrowLeft') voltar();
      else if (ev.key === 'Escape') {
        if (niveis.length > 1) voltar();
        else fechar();
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.stopPropagation();
        return; // o clique é o do próprio botão
      } else return;
      // preventDefault também segura o Esc da janela em volta
      ev.preventDefault();
      ev.stopPropagation();
    });
    painel.addEventListener('pointermove', ev => {
      const b = (ev.target as HTMLElement).closest('button');
      if (b && b !== document.activeElement) b.focus({ preventScroll: true });
    });
    painel.addEventListener('focusout', ev => {
      const para = ev.relatedTarget;
      // o clique na âncora passa o foco para ela antes de chamar menu() de novo: quem fecha é a chamada
      if (para instanceof Node && !painel.contains(para) && !ancora.contains(para)) fechar(false);
    });

    // dentro de uma janela modal, só o que é filho dela responde
    (ancora.closest('dialog') ?? document.body).append(painel);
    painel.showPopover();
    ancora.setAttribute('aria-haspopup', 'menu');
    ancora.setAttribute('aria-expanded', 'true');
    addEventListener('pointerdown', fora, true);
    addEventListener('resize', redimensionou);
    menuAberto = { ancora, fechar };
    desenhar(0);
    return () => fechar();
  }

  return {
    h,
    icone,
    botao,
    botaoIcone,
    etiqueta,
    campo,
    seletor,
    linha,
    chave,
    cartao,
    cabecalho,
    janela,
    confirmar,
    escolha,
    menu,
    posicaoMenu,
  };
})();
