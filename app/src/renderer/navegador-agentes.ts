// A faixa dos agentes no painel do navegador: uma aba por agente, com o código dele, e o "Parar agentes". O dono escolhe uma para
// assistir e pode assumi-la e devolvê-la; assumida, ela diz que é a vez dele e mostra o que a página pergunta. Script comum (sem
// import), depois de pecas.js e antes de navegador.js, que a põe no painel; os estilos estão em navegador.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a navegador.js
const NavegadorAgentesTela = (() => {
  type Estado = import('../comum/navegador-agentes').EstadoNavegadorAgentes;
  type Aba = Estado['abas'][number];
  type Pergunta = import('../comum/navegador').PerguntaNavegador;

  /** O que se lê debaixo das abas, depois do endereço. Pura. */
  function situacao(e: Estado): string {
    const a = e.abas.find(a => a.agente === e.vendo);
    if (a?.assumida)
      return `Você está no controle: ${a.codigo} espera e vai ver a página como você a deixar, com as senhas cobertas. F6 leva o teclado a ela.`;
    if (e.parados)
      return 'Agentes parados no navegador, em todos os projetos: nenhum abre, lê nem clica até você liberar.';
    if (!a) return '';
    return `${a.codigo} ${a.fazendo ? `está ${a.fazendo}` : 'não está mexendo agora'}. Você só assiste.`;
  }

  const CONEXAO = {
    segura: 'conexão segura',
    insegura: 'certificado inválido, aceito porque é deste computador',
    comum: 'conexão sem cifra',
    falhou: 'a página não abriu',
  };
  /** O endereço da página do agente e o que o Chromium diz da conexão; o cadeado, só na segura. */
  function endereco(a: Aba): HTMLElement {
    const { h, icone } = Pecas;
    const diz = a.conexao && CONEXAO[a.conexao];
    const el = h('p', { class: 'nav-onde', title: a.url }, h('b', null, a.url || 'sem página'), diz && ` · ${diz}`);
    if (a.conexao === 'segura') el.prepend(icone('cadeado', 12));
    return el;
  }

  /** O nome do botão da barra: com o painel fechado, é onde se vê que um agente usa o navegador. Pura. */
  function nomeDoBotao(e: Estado): string {
    const codigos = (abas: Aba[]) => abas.map(a => a.codigo).join(', ');
    const [quem, comigo] = [codigos(e.abas), codigos(e.abas.filter(a => a.assumida))];
    if (e.parados) return 'Navegador (Ctrl+Shift+B): agentes parados';
    const uso = quem ? `: em uso por ${quem}${comigo ? `; com você: ${comigo}` : ''}` : '';
    return `Navegador (Ctrl+Shift+B)${uso}`;
  }

  /** O que um site quer saber, também na aba do dono (navegador.ts): o botão só vale para a pergunta que ele leu. */
  function pergunta(p: Pergunta, responder: (sim: boolean) => void): HTMLElement {
    const { h } = Pecas;
    return h(
      'p',
      { class: 'nav-pergunta' },
      h('span', null, p.texto),
      Pecas.botao(p.sim, () => responder(true), '', { 'data-k': 'pergunta-sim' }),
      p.nao && Pecas.botao(p.nao, () => responder(false), 'liso', { 'data-k': 'pergunta-nao' }),
    );
  }

  /** mudou: o dono passou a ver a aba de um agente, ou voltou à dele. focarMissao: o teclado sai da página para lá. */
  function criar(ponte: PonteTela, botao: HTMLElement, mudou: () => void, focarMissao: () => void = () => {}) {
    const { h } = Pecas;
    const mandar = (p: import('../comum/navegador-agentes').PedidoNavegadorAgentes) => ponte.navegadorAgentes?.(p);
    let estado: Estado = { abas: [], vendo: 0, parados: false };
    let desenhado = '';
    const abas = h('div', { class: 'nav-abas', role: 'tablist', 'aria-label': 'Abas dos agentes' });
    const vez = h('span');
    const freio = h('span');
    const onde = h('div', { class: 'nav-dela' });
    const texto = h('p', { role: 'status' });
    const dela = h('div', { class: 'nav-dela' });
    // tabindex: com o teclado na página assumida, o da tela fica guardado aqui, longe dos terminais
    const faixa = h('div', { class: 'nav-agentes', hidden: true, tabindex: '-1' }, abas, vez, freio, onde, texto, dela);

    const atual = () => estado.abas.find(a => a.agente === estado.vendo);
    /** O teclado no botão da vez; sem ele, na aba à vista. */
    const focar = () =>
      (
        faixa.querySelector<HTMLElement>('[data-k="vez"]') ?? faixa.querySelector<HTMLElement>('[aria-selected="true"]')
      )?.focus();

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
            title: `M${a.missao} · ${a.codigo}: ${nome}\n${a.assumida ? 'Está com você.' : 'Clique para assistir.'}`,
            onclick: () => mandar({ acao: 'ver', agente: a.agente }),
          },
          h('span', { class: 'codigo' }, a.codigo),
          a.assumida ? h('b', null, ' com você') : null,
          ` ${nome}`,
        ),
      );
    };

    /** Assumir ou devolver a aba à vista. */
    function botaoDaVez(a: Aba) {
      if (a.assumida)
        return Pecas.botao('Devolver', () => mandar({ acao: 'devolver', agente: a.agente }), 'forte', {
          'data-k': 'vez',
          title: `${a.codigo} volta a mexer nesta página.`,
        });
      return Pecas.botao('Assumir', () => mandar({ acao: 'assumir', agente: a.agente }), '', {
        'data-k': 'vez',
        title: 'O agente espera, e o seu mouse e o seu teclado passam a valer na página dele.',
        disabled: !a.url,
      });
    }

    /** O que a página assumida pergunta e o que foi negado nela. */
    function daAssumida(a: Aba) {
      const p = a.pergunta;
      const responder = (sim: boolean) => {
        mandar({ acao: 'responder', agente: a.agente, id: p!.id, sim });
        mandar({ acao: 'entrar', agente: a.agente }); // o botão some, e o teclado iria junto
      };
      return [p ? pergunta(p, responder) : null, ...(a.avisos ?? []).map(t => h('p', null, t))];
    }

    function desenhar() {
      const json = JSON.stringify({ ...estado, sair: undefined });
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      const a = atual();
      faixa.hidden = !estado.abas.length && !estado.parados;
      faixa.toggleAttribute('data-assumida', !!a?.assumida);
      redesenhar(faixa, () => {
        abas.replaceChildren(...estado.abas.map(umaAba));
        // sem o campo, o lado principal é antigo e não sabe assumir
        vez.replaceChildren(...(typeof a?.assumida === 'boolean' ? [botaoDaVez(a)] : []));
        freio.replaceChildren(
          estado.parados
            ? Pecas.botao('Liberar agentes', () => mandar({ acao: 'liberar' }), '', { 'data-k': 'freio' })
            : Pecas.botao('Parar agentes', () => mandar({ acao: 'parar' }), '', {
                'data-k': 'freio',
                title: 'Corta o que eles estão fazendo no navegador e não deixa começar outra coisa, até você liberar.',
              }),
        );
        onde.replaceChildren(...(a ? [endereco(a)] : []));
        const t = situacao(estado);
        texto.hidden = !t;
        texto.replaceChildren(t);
        dela.replaceChildren(...(a?.assumida ? daAssumida(a) : []).filter(n => !!n));
      });
      botao.title = nomeDoBotao(estado);
      botao.setAttribute('aria-label', botao.title);
    }

    ponte.aoNavegadorAgentes?.(e => {
      const antes = estado;
      estado = e;
      desenhar();
      for (const a of antes.abas)
        if (a.assumida && !e.abas.some(x => x.agente === a.agente)) {
          avisar(`A aba de ${a.codigo}, que estava com você, fechou.`, 8000);
          // o teclado estava guardado na faixa, sem contorno: volta à missão
          if (document.activeElement === faixa) focarMissao();
        }
      if (antes.vendo !== e.vendo) mudou();
      if (e.sair === 'entrou') faixa.focus({ preventScroll: true });
      else if (e.sair === 'painel') focar();
      else if (e.sair === 'missao') focarMissao();
    });
    mandar({ acao: 'ler' });
    return {
      faixa,
      /** A aba à vista é a de um agente. */
      vendo: () => estado.vendo > 0,
      /** E ela está com o dono. */
      comigo: () => !!atual()?.assumida,
      /** Os códigos dos agentes que esperam o dono. */
      assumidas: () => estado.abas.filter(a => a.assumida).map(a => a.codigo),
      entrar: () => mandar({ acao: 'entrar', agente: estado.vendo }),
      focar,
    };
  }

  return { criar, situacao, endereco, nomeDoBotao, pergunta };
})();
