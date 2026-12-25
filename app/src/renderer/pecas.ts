// Peças comuns das telas novas. Script comum (sem import), carregado depois de agentes.js e marcas.js: tudo sai no global
// Pecas, para não colidir com os globais dos outros scripts (icone, novo, svg).

type NomeIcone = Traco | Marca;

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
      /** texto curto à direita; função quando é um nó, montado a cada desenho do nível */
      nota?: string | (() => Node);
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
              item.nota &&
                h('span', { class: 'p-menu-nota' }, typeof item.nota === 'function' ? item.nota() : item.nota),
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
