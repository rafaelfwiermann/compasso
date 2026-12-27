// A faixa dos agentes no painel do navegador: uma aba por agente, com o código dele, e o "Parar agentes". O dono escolhe uma para
// assistir; quem mexe nela é o agente. Script comum (sem import), depois de pecas.js e antes de navegador.js, que a põe no
// painel; os estilos estão em navegador.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a navegador.js
const NavegadorAgentesTela = (() => {
  type Estado = import('../comum/navegador-agentes').EstadoNavegadorAgentes;
  type Aba = Estado['abas'][number];

  /** O que se lê debaixo das abas. Pura. */
  function situacao(e: Estado): string {
    if (e.parados)
      return 'Agentes parados no navegador, em todos os projetos: nenhum abre, lê nem clica até você liberar.';
    const a = e.abas.find(a => a.agente === e.vendo);
    if (!a) return '';
    const onde = a.url || 'sem página';
    return `${onde} · ${a.codigo} ${a.fazendo ? `está ${a.fazendo}` : 'não está mexendo agora'}. Você só assiste.`;
  }

  /** O nome do botão da barra: com o painel fechado, é onde se vê que um agente usa o navegador. Pura. */
  function nomeDoBotao(e: Estado): string {
    const quem = e.abas.map(a => a.codigo).join(', ');
    if (e.parados) return 'Navegador (Ctrl+Shift+B): agentes parados';
    return `Navegador (Ctrl+Shift+B)${quem ? `: em uso por ${quem}` : ''}`;
  }

  /** mudou: o dono passou a ver a aba de um agente, ou voltou à dele. */
  function criar(ponte: PonteTela, botao: HTMLElement, mudou: () => void) {
    const { h } = Pecas;
    const mandar = (p: import('../comum/navegador-agentes').PedidoNavegadorAgentes) => ponte.navegadorAgentes?.(p);
    let estado: Estado = { abas: [], vendo: 0, parados: false };
    let desenhado = '';
    const abas = h('div', { class: 'nav-abas', role: 'tablist', 'aria-label': 'Abas dos agentes' });
    const freio = h('span');
    const texto = h('p', { role: 'status' });
    const faixa = h('div', { class: 'nav-agentes', hidden: true }, abas, freio, texto);

    const umaAba = (a: Aba) => {
      const escolhida = a.agente === estado.vendo;
      const nome = a.titulo || a.url.replace(/^https?:\/\//, '') || 'sem página';
      return h(
        'span',
        { class: 'nav-aba' },
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'data-k': `agente ${a.agente}`,
            'aria-selected': String(escolhida),
            title: `M${a.missao} · ${a.codigo}: ${nome}\nClique para assistir.`,
            onclick: () => mandar({ acao: 'ver', agente: a.agente }),
          },
          h('span', { class: 'codigo' }, a.codigo),
          ` ${nome}`,
        ),
      );
    };

    function desenhar() {
      const json = JSON.stringify(estado);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      faixa.hidden = !estado.abas.length && !estado.parados;
      redesenhar(faixa, () => {
        abas.replaceChildren(...estado.abas.map(umaAba));
        freio.replaceChildren(
          estado.parados
            ? Pecas.botao('Liberar agentes', () => mandar({ acao: 'liberar' }), '', { 'data-k': 'freio' })
            : Pecas.botao('Parar agentes', () => mandar({ acao: 'parar' }), '', {
                'data-k': 'freio',
                title: 'Corta o que eles estão fazendo no navegador e não deixa começar outra coisa, até você liberar.',
              }),
        );
        const t = situacao(estado);
        texto.hidden = !t;
        texto.replaceChildren(t);
      });
      botao.title = nomeDoBotao(estado);
      botao.setAttribute('aria-label', botao.title);
    }

    ponte.aoNavegadorAgentes?.(e => {
      const antes = estado.vendo;
      estado = e;
      desenhar();
      if (antes !== e.vendo) mudou();
    });
    mandar({ acao: 'ler' });
    return { faixa, vendo: () => estado.vendo > 0 };
  }

  return { criar, situacao, nomeDoBotao };
})();
