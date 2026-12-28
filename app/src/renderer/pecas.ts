// Peças comuns das telas novas. Script comum (sem import), carregado depois de agentes.js, marcas.js e
// pecas-menu.js: tudo sai no global Pecas, para não colidir com os globais dos outros scripts (icone, novo, svg).

type NomeIcone = Traco | Marca;

/** O que pode ir dentro de um elemento: nós e textos; vazio (false, null, '') some. */
type FilhoPeca = Node | string | number | boolean | null | undefined | FilhoPeca[];
type PropsPeca = Record<string, unknown> | null;
type ClasseBotao = 'forte' | 'perigo' | 'liso' | '';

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

  function icone(nome: NomeIcone, lado = 16, classe = ''): HTMLSpanElement {
    const el = h('span', { class: `icone ${ehMarca(nome) ? 'marca ' : ''}${classe}`, 'aria-hidden': 'true' });
    // innerHTML só com os traços fixos. IA que esta tela ainda não conhece: o desenho comum
    el.innerHTML = ehMarca(nome) ? svgMarca(nome, lado) : desenho(nome, TRACOS[nome] ?? TRACOS.ia, lado);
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
      h('div', null, h('h1', { tabindex: '-1', 'data-k': 'titulo' }, titulo), frase ? h('p', null, frase) : null),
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

  // o teclado volta a quem abriu; redesenhado, ao de mesmo data-k; senão, ao primeiro por perto. acima: os pais de antes
  function devolverFoco(volta: HTMLElement | null, acima: HTMLElement[]) {
    if (volta?.isConnected) volta.focus({ preventScroll: true });
    // já está em algum lugar (a ação pode tê-lo levado ao terminal): não se mexe
    if (document.activeElement && document.activeElement !== document.body) return;
    const perto = [...acima.filter(e => e.isConnected), document.body];
    const achar = (seletor: string) => perto.flatMap(a => [...a.querySelectorAll<HTMLElement>(seletor)]);
    const k = volta?.dataset.k;
    const mesmos = k === undefined ? [] : achar('[data-k]').filter(e => e.dataset.k === k);
    for (const e of [...mesmos, ...achar('button, input, select, textarea, [tabindex]')]) {
      e.focus({ preventScroll: true });
      if (document.activeElement === e) return; // escondido ou desligado não recebe: tenta o próximo
    }
  }

  /**
   * Janela por cima da tela. A primeira ação é a principal e recebe o Enter; "Cancelar" entra sozinho.
   * props vai no <dialog>; class: 'larga' abre com 760 px; data-cancelar troca o texto de "Cancelar".
   */
  function janela(titulo: string, corpo: FilhoPeca, acoes: AcaoJanela[], props: Record<string, unknown> = {}) {
    const volta = document.activeElement as HTMLElement | null;
    const acima: HTMLElement[] = [];
    for (let e = volta?.parentElement; e && e !== document.body; e = e.parentElement) acima.push(e);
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
          botaoIcone('fechar', 'Fechar', () => d.close()),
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
      devolverFoco(volta, acima);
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
    menu: PecasMenu.menu,
    posicaoMenu: PecasMenu.posicaoMenu,
  };
})();
