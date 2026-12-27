// Configurações: uma aba ao lado da do projeto, que cobre a lateral e os painéis sem mexer no tamanho deles. Script comum (sem
// import), depois de tema.js, pecas.js e config-*.js; a tela inteira é montada aqui, os estilos estão em config.css.

type ConfigServidor = import('../comum/ipc').Config;

/** Categoria nova: uma entrada em `categorias` e a página dela, com o mesmo id, em `paginas` (dentro de criar). */
interface CategoriaConfig {
  id: string;
  grupo: string;
  nome: string;
  curta: string; // a frase do menu
  icone: NomeIcone;
  frase: string; // a do alto da página
  oculta?: boolean; // o servidor não tem o que ela mostra
  // o que a busca acha dentro dela; a página marca data-ajuste=titulo. pagina: a de dentro em que está, se não é a primeira
  ajustes: [titulo: string, outrasPalavras: string, pagina?: string][];
}

const Configuracoes = {
  categorias: [
    ConfigIas.categoria,
    ConfigCobranca.categoria,
    ConfigExtras.categoria,
    ConfigAutomatico.categoria,
    ConfigMensagens.categoria,
    {
      id: 'orquestrador',
      grupo: 'Missões',
      nome: 'Orquestrador',
      curta: 'permissões, perguntas e como a missão abre',
      icone: 'orquestrador',
      frase: 'Como o orquestrador de cada missão trabalha.',
      ajustes: [
        ['Trabalhar sem pedir permissão', 'bypass permissions'],
        ['Pedir a situação ao abrir uma missão', 'primeiro pedido gastar uso abrir parado'],
        ['Retomar o orquestrador ao abrir o projeto', 'home aba continuar voltar sozinho'],
        ['Abrir a missão em', 'conversa terminais vista tela'],
        ['Orquestrador pausado volta sozinho quando chega um aviso', 'pausar continuar memória'],
        ...PrazoPergunta.ajustes,
      ],
    },
    ConfigWorkflows.categoria,
    ConfigAjudantes.categoria,
    ConfigTabela.categoria,
    ConfigLimite.categoria,
    ConfigMemoria.categoria,
    ConfigAudio.categoria,
    ConfigDitado.categoria,
    ConfigCofre.categoria,
    {
      id: 'terminal',
      grupo: 'Aplicativo',
      nome: 'Terminal',
      curta: 'letra, terminal comum, imagens coladas e F5',
      icone: 'terminal',
      frase: 'A letra dos terminais, o programa do terminal comum, o que acontece ao colar uma imagem e o F5.',
      ajustes: [['Tamanho da letra', 'fonte zoom'], ...ConfigShell.ajustes, ...ConfigImagem.ajustes],
    },
    ConfigNavegador.categoria,
    {
      id: 'aparencia',
      grupo: 'Aplicativo',
      nome: 'Aparência',
      curta: 'as cores',
      icone: 'aparencia',
      frase: 'As cores do compasso. Muda na hora.',
      ajustes: [['Paleta de cores', 'tema preto grafite claro escuro']],
    },
  ] as CategoriaConfig[],

  /** Sem acento nem maiúscula. Categoria que combina pelo nome vem sem ajuste; pelo conteúdo, com o ajuste achado. */
  buscar(texto: string) {
    const { simples } = ConfigAutomaticoRegras;
    const b = simples(texto.trim());
    return Configuracoes.categorias.flatMap(c => {
      if (c.oculta) return [];
      if (simples(`${c.nome} ${c.curta}`).includes(b)) return [{ c, ajuste: '', para: c.id }];
      // o título inteiro vence: "Avisar no sino" também começa outro mais comprido
      const a =
        c.ajustes.find(([t]) => simples(t) === b) ?? c.ajustes.find(([t, mais]) => simples(`${t} ${mais}`).includes(b));
      return a ? [{ c, ajuste: a[0], para: a[2] ?? c.id }] : [];
    });
  },

  /** aoMostrar: a aba passou à frente (true) ou os terminais voltaram; o coberto já está ou deixou de estar inerte. aoAparencia: a paleta ou a letra mudaram. */
  criar(
    aoMostrar: (avista: boolean) => void,
    aoAparencia: () => void,
    avisar: (texto: string) => void,
    dosWorkflows: AcoesWorkflows,
    dasIas: AcoesIa,
  ) {
    const { h, icone, botaoIcone, cabecalho, cartao, chave, linha, seletor } = Pecas;
    const CHAVE = 'compasso.config'; // 'avista', 'aberta' (atrás dos terminais) ou '': volta depois da recarga
    const CHAVE_CATEGORIA = 'compasso.config.categoria'; // 'orquestrador' ou 'ias/codex'
    const INDISPONIVEL = 'Indisponível agora: feche e abra o compasso para usar.';
    const el = (id: string) => document.getElementById(id)!;
    const secao = el('config');
    const aba = el('aba-config');
    const [titulo, fechar] = aba.querySelectorAll('button');
    fechar.append(icone('fechar', 12));

    // ---------- Orquestrador
    /** A busca acha a linha pelo nome do ajuste. */
    const ajuste = (nome: string, linhaDele: HTMLElement) => {
      linhaDele.dataset.ajuste = nome;
      return linhaDele;
    };
    const interruptor = (nome: string, frase: string, mudou: (ligado: boolean) => unknown) =>
      ajuste(nome, chave(nome, false, mudou, frase, { disabled: true }));
    const linhaBypass = interruptor(
      'Trabalhar sem pedir permissão',
      'Ligado, o orquestrador roda comandos e altera arquivos sem pedir a sua permissão (bypass permissions). ' +
        'Desligado, o Claude Code pergunta antes. Vale na próxima abertura do orquestrador. Os ajudantes continuam ' +
        'sempre em bypass. Se o seu Claude Code já usa bypass como padrão, desligar aqui não muda nada.',
      v => gravar({ bypass_orquestrador: v }),
    );
    const bypass = linhaBypass.querySelector('input')!;
    const abrirEm = Pecas.escolha<NonNullable<ConfigServidor['abrir_missao_em']>>(
      [
        { valor: 'terminais', titulo: 'Terminais (Padrão)', frase: 'O orquestrador e os ajudantes, em grade.' },
        { valor: 'conversa', titulo: 'Conversa', frase: 'As mensagens do orquestrador, com um painel ao lado.' },
        { valor: 'ultima', titulo: 'Como eu deixei', frase: 'Do jeito em que cada missão estava.' },
      ],
      'terminais',
      v => gravar({ abrir_missao_em: v }),
      'Abrir a missão em',
    );
    const cartaoAbrir = cartao(
      'Abrir a missão em',
      { frase: 'Vale na primeira vez que a missão aparece depois de abrir o compasso. Depois, Ctrl+Shift+T troca.' },
      ajuste('Abrir a missão em', abrirEm),
    );
    const linhaRetomar = interruptor(
      'Retomar o orquestrador ao abrir o projeto',
      'Ligado, abrir um projeto retoma o orquestrador da missão mais recente, e só o dela. Desligado, a missão aparece e ' +
        'ele espera o seu clique. Os das outras missões sempre esperam. Vale na próxima vez que você abrir um projeto. ' +
        'Padrão: ligado.',
      v => gravar({ projeto_retomar: v }),
    );
    const retomar = linhaRetomar.querySelector('input')!;
    const cartaoRetomar = cartao('Ao abrir um projeto', {}, linhaRetomar);
    const linhaPedir = interruptor(
      'Pedir a situação ao abrir uma missão',
      'Ligado, o orquestrador abre já contando onde a missão está, e isso gasta uso. Desligado, ele abre parado, mesmo ' +
        'com objetivo escrito: escreva para começar. Avisos e entregas continuam chegando. Vale na próxima abertura. ' +
        'Padrão: ligado.',
      v => gravar({ pedir_situacao: v }),
    );
    const pedir = linhaPedir.querySelector('input')!;
    const cartaoPedir = cartao('Ao abrir uma missão', {}, linhaPedir);
    const linhaVolta = interruptor(
      'Orquestrador pausado volta sozinho quando chega um aviso',
      'Ligado, quando um ajudante entrega ou falha, o orquestrador pausado abre de novo na mesma conversa e recebe o ' +
        'aviso. Desligado, ele continua pausado, o aviso espera por ele e o sino conta. Vale na hora. Padrão: ligado.',
      v => gravar({ orquestrador_pausado_volta: v }),
    );
    const voltaSozinho = linhaVolta.querySelector('input')!;
    const cartaoPausa = cartao('Pausa para poupar memória', {}, linhaVolta);
    const semConfig = h('p', { class: 'config-estado', role: 'status' }, INDISPONIVEL);
    let real: ConfigServidor | null = null; // o último valor que o servidor disse; null: não disse
    let pedido = false; // mudança ainda sem resposta

    const cobranca = ConfigCobranca.criar(gravar, INDISPONIVEL);
    const ajudantes = ConfigAjudantes.criar(gravar, INDISPONIVEL);
    const limite = ConfigLimite.criar(gravar, INDISPONIVEL, () => ir(...ias.tetos()));
    const memoria = ConfigMemoria.criar(gravar, INDISPONIVEL);
    const imagem = ConfigImagem.criar(gravar);
    const shell = ConfigShell.criar(gravar);
    const navegador = ConfigNavegador.criar(gravar, INDISPONIVEL);
    const perguntas = PrazoPergunta.criar(gravar);
    const automatico = ConfigAutomatico.criar(gravar, INDISPONIVEL, {
      ha: para => Configuracoes.buscar('').some(a => a.c.id === para.split('/')[0]),
      ir: (para, ajuste) => ir(para, ajuste),
    });
    const mensagens = ConfigMensagens.criar(gravar);
    const aoAparecer = (id: string) => (some: boolean) =>
      some && atual() === id ? mostrarPagina('') : redesenhar(lista, desenharMenu);
    const naFrente = (id: string) => () => !secao.hidden && atual() === id;
    const jev = ConfigDecisor.criar(gravar);
    const extras = ConfigExtras.criar(aoAparecer('extras'), {
      ajudantes: () => ir('ajudantes', ConfigAjudantes.MCPS),
      tabela: () => ir('tabela'),
    });
    const audio = ConfigAudio.criar();
    const cofre = ConfigCofre.criar();
    const ditado = ConfigDitado.criar(gravar, aoAparecer('ditado'));
    const tabela = ConfigTabela.criar(
      aoAparecer('tabela'),
      texto => !naFrente('tabela')() && avisar(texto),
      jev.linhas,
    );
    jev.ordem(tabela.ordem);
    const workflows = ConfigWorkflows.criar(dosWorkflows, aoAparecer('workflows'), avisar, naFrente('workflows'));
    /** aviso: por que a última mudança não valeu. */
    function pintarConfig(aviso = '') {
      bypass.disabled = !real;
      bypass.checked = !!real?.bypass_orquestrador;
      // servidor antigo: a opção não faria nada, então não aparece
      cartaoRetomar.hidden = retomar.disabled = real?.projeto_retomar === undefined;
      retomar.checked = !!real?.projeto_retomar;
      cartaoPedir.hidden = pedir.disabled = real?.pedir_situacao === undefined;
      pedir.checked = !!real?.pedir_situacao;
      cartaoPausa.hidden = voltaSozinho.disabled = real?.orquestrador_pausado_volta === undefined;
      voltaSozinho.checked = !!real?.orquestrador_pausado_volta;
      cartaoAbrir.hidden = !real?.abrir_missao_em;
      for (const r of abrirEm.querySelectorAll('input')) {
        r.disabled = cartaoAbrir.hidden;
        r.checked = r.value === real?.abrir_missao_em;
      }
      semConfig.textContent = aviso || (real ? '' : INDISPONIVEL);
      cobranca.pintar(real, aviso);
      ajudantes.pintar(real, aviso);
      limite.pintar(real, aviso);
      memoria.pintar(real, aviso);
      imagem.pintar(real, aviso);
      shell.pintar(real);
      navegador.pintar(real);
      perguntas.pintar(real);
      jev.pintar(real, aviso);
      tabela.pintar(real);
      extras.pintar(real);
      ditado.pintar(real, aviso);
      ias.pintar(real, aviso);
      automatico.pintar(real, aviso);
      mensagens.pintar(real, aviso);
    }
    let semResposta: ReturnType<typeof setTimeout>;
    function gravar(m: Partial<ConfigServidor>) {
      pedido = true;
      ponte.mudarConfig(m);
      clearTimeout(semResposta);
      // lado principal antigo descarta o campo que não conhece, sem responder: o controle volta ao que vale
      semResposta = setTimeout(() => {
        if (!pedido) return;
        pedido = false;
        pintarConfig(INDISPONIVEL);
      }, 16000); // o pedido ao servidor desiste em 15 s (main/config.ts)
    }
    // ---------- Terminal
    const letra = seletor(
      Array.from({ length: LETRA_MAX - LETRA_MIN + 1 }, (_, i) => String(LETRA_MIN + i)),
      String(aparencia.letra),
      () => mudar({ letra: Number(letra.value) }),
    );
    const amostra = h(
      'pre',
      { class: 'config-terminal', 'data-cores': TERMINAL_DE[aparencia.paleta], 'aria-hidden': 'true' },
      '> corrija o teste que falhou\n  Li 12 arquivos, alterei 3. Os testes passam.',
    );
    amostra.style.fontSize = `${aparencia.letra}px`;

    function mudar(m: Partial<Aparencia>) {
      Object.assign(aparencia, m);
      window.localStorage.setItem(CHAVE_PALETA, aparencia.paleta);
      window.localStorage.setItem(CHAVE_LETRA, String(aparencia.letra));
      document.documentElement.dataset.cores = aparencia.paleta;
      amostra.dataset.cores = TERMINAL_DE[aparencia.paleta];
      amostra.style.fontSize = `${aparencia.letra}px`;
      aoAparencia();
    }
    // cada projeto e a Home são páginas à parte: a mudança feita numa chega às outras
    window.addEventListener('storage', e => {
      if (e.key !== CHAVE_PALETA && e.key !== CHAVE_LETRA) return;
      const guardado = (k: string) => window.localStorage.getItem(k);
      mudar(lerAparencia(guardado(CHAVE_PALETA), guardado(CHAVE_LETRA)));
      letra.value = String(aparencia.letra);
      for (const r of secao.querySelectorAll<HTMLInputElement>('[name="paleta"]'))
        r.checked = r.value === aparencia.paleta;
    });

    // ---------- Aparência
    const paleta = (valor: Paleta, nome: string) => {
      const radio = h('input', { type: 'radio', name: 'paleta', value: valor });
      radio.checked = valor === aparencia.paleta;
      radio.onchange = () => mudar({ paleta: valor });
      const cores = [valor, TERMINAL_DE[valor], TERMINAL_DE[valor]]; // a lateral e dois terminais
      const riscos = cores.map(c => h('span', { 'data-cores': c }, h('i'), h('i'), h('i')));
      return h(
        'label',
        { class: 'config-paleta' },
        h('span', { class: 'config-mini', 'data-cores': valor, 'aria-hidden': 'true' }, riscos),
        h('span', null, radio, ` ${nome}`),
      );
    };

    const ias = ConfigIas.criar(ir, () => rota.split('/')[1], gravar, dasIas);

    // ---------- páginas
    const paginas: Record<string, () => Node[]> = {
      ias: () => ias.pagina,
      cobranca: () => cobranca.pagina,
      extras: () => extras.pagina,
      automatico: () => automatico.pagina,
      mensagens: () => mensagens.pagina,
      orquestrador: () => [
        semConfig,
        cartao('Permissões', {}, linhaBypass),
        perguntas.opcao,
        cartaoRetomar,
        cartaoPedir,
        cartaoAbrir,
        cartaoPausa,
      ],
      ajudantes: () => ajudantes.pagina,
      navegador: () => navegador.pagina,
      workflows: () => workflows.pagina,
      tabela: () => [...jev.pagina, ...tabela.pagina],
      limite: () => limite.pagina,
      memoria: () => memoria.pagina,
      audio: () => audio.pagina,
      ditado: () => ditado.pagina,
      cofre: () => cofre.pagina,
      terminal: () => [
        imagem.recado,
        cartao(
          'Letra',
          {},
          ajuste('Tamanho da letra', linha('Tamanho da letra', 'Vale para todos os terminais.', letra)),
          amostra,
        ),
        shell.opcao,
        imagem.opcao,
        imagem.teclado,
      ],
      aparencia: () => [
        cartao(
          'Cores',
          {},
          h(
            'fieldset',
            { class: 'config-paletas', 'data-ajuste': 'Paleta de cores' },
            h('legend', { class: 'oculto' }, 'Paleta de cores'),
            paleta('preto', 'Preto (padrão)'),
            paleta('grafite', 'Grafite'),
            paleta('claro', 'Claro'),
          ),
        ),
      ],
    };

    // ---------- menu
    const lista = h('div', { class: 'config-lista' });
    const quantos = h('p', { class: 'oculto', role: 'status' });
    const busca = h('input', {
      type: 'search',
      placeholder: 'Buscar nas Configurações',
      'aria-label': 'Buscar nas Configurações',
      oninput: () => desenharMenu(),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          busca.value = '';
          desenharMenu();
        } else if (e.key === 'Enter') {
          e.preventDefault(); // o foco vai ao ajuste achado, e este Enter o apertaria
          lista.querySelector('button')?.click();
        }
      },
    });
    const voltar = h(
      'button',
      { type: 'button', class: 'config-voltar', onclick: () => sair() },
      icone('volta', 14),
      'Voltar',
    );
    const menu = h(
      'nav',
      {
        class: 'config-menu',
        'aria-label': 'Categorias',
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          const b = [...lista.querySelectorAll('button')];
          const i = b.indexOf(document.activeElement as HTMLButtonElement);
          e.preventDefault();
          b[Math.max(0, Math.min(b.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        },
      },
      voltar,
      h('div', { class: 'config-busca' }, icone('busca', 14), busca, h('kbd', { 'aria-hidden': 'true' }, 'Ctrl F')),
      lista,
      quantos,
    );
    const areas = Configuracoes.categorias.map(c =>
      h(
        'section',
        { class: 'config-pagina', 'aria-label': c.nome },
        c.id !== 'ias' && c.id !== 'workflows' && cabecalho(c.nome, c.frase), // os dois têm páginas dentro
        ...paginas[c.id](),
      ),
    );
    const conteudo = h('div', { class: 'config-conteudo' }, areas);
    secao.replaceChildren(
      menu,
      conteudo,
      botaoIcone('fechar', 'Fechar Configurações', () => sair(), { class: 'config-fechar' }),
    );

    let rota = window.sessionStorage.getItem(CHAVE_CATEGORIA) ?? '';
    const atual = () => rota.split('/')[0];
    const naTabela = () => atual() === 'tabela';
    const nosWorkflows = () => atual() === 'workflows';
    /** A página à vista tem algo por salvar: ela pergunta e, resolvido, faz `seguir`. */
    const segurar = (seguir: () => void) =>
      naTabela() ? tabela.segurar(seguir) : nosWorkflows() && workflows.segurar(seguir);
    const item = () => lista.querySelector<HTMLElement>('[aria-current]') ?? busca;
    function desenharMenu() {
      const achados = Configuracoes.buscar(busca.value);
      const grupos = [...new Set(achados.map(a => a.c.grupo))];
      lista.replaceChildren(
        ...grupos.map(g =>
          h(
            'div',
            { role: 'group', 'aria-label': g },
            h('h2', { 'aria-hidden': 'true' }, g),
            achados
              .filter(a => a.c.grupo === g)
              .map(({ c, ajuste, para }) =>
                h(
                  'button',
                  {
                    type: 'button',
                    'data-k': c.id,
                    'aria-current': c.id === atual() && 'true',
                    onclick: () => ir(para, ajuste),
                  },
                  h('span', { class: 'config-quadro' }, icone(c.icone, 16)),
                  h('span', null, h('b', null, c.nome), h('span', null, ajuste || c.curta)),
                ),
              ),
          ),
        ),
        ...(achados.length ? [] : [h('p', { class: 'config-estado' }, `Nada com "${busca.value.trim()}".`)]),
      );
      quantos.textContent = busca.value ? `${achados.length} ${achados.length === 1 ? 'resultado' : 'resultados'}` : '';
    }
    /** ajuste: o que a busca achou, para onde vai o foco. */
    function ir(para: string, ajuste = '') {
      // o clique no item dos workflows volta à lista deles
      const fica = para === rota && !nosWorkflows();
      if (!fica && segurar(() => ir(para, ajuste))) return;
      if (para === 'workflows') workflows.inicio();
      mostrarPagina(para, ajuste);
    }
    function mostrarPagina(para: string, ajuste = '') {
      const teveFoco = conteudo.contains(document.activeElement);
      rota = Configuracoes.buscar('').some(a => a.c.id === para.split('/')[0]) ? para : Configuracoes.categorias[0].id;
      window.sessionStorage.setItem(CHAVE_CATEGORIA, rota);
      areas.forEach((a, i) => (a.hidden = Configuracoes.categorias[i].id !== atual()));
      if (atual() !== 'audio') audio.parar(); // o microfone não fica aberto numa página que saiu da frente
      ias.desenhar();
      // os textos acompanham o que se mudou nas outras páginas
      if (atual() === 'mensagens') mensagens.ler();
      conteudo.scrollTop = 0;
      // o menu é redesenhado: quem estava nele volta ao item
      const noMenu = menu.contains(document.activeElement) || document.activeElement === document.body;
      desenharMenu();
      const titulos = areas.find(a => !a.hidden)!;
      if (ajuste) {
        if (atual() === 'automatico') automatico.revelar(ajuste);
        if (atual() === 'mensagens') mensagens.revelar(ajuste);
        const alvo = titulos.querySelector<HTMLElement>(`[data-ajuste="${ajuste}"]`);
        const controle = alvo?.matches('button')
          ? alvo
          : (alvo?.querySelector<HTMLElement>('input:checked') ??
            alvo?.querySelector<HTMLElement>('input, select, textarea, button'));
        alvo?.scrollIntoView({ block: 'nearest' });
        controle?.focus();
        // desligado ou escondido (IA não instalada) não recebe o foco, e ele não pode se perder
        if (!controle || document.activeElement !== controle) item().focus();
      } else if (teveFoco) titulos.querySelector('h1')?.focus();
      else if (noMenu && !secao.hidden) item().focus();
    }
    mostrarPagina(rota); // depois da recarga, a página fica onde estava

    function mostrar(avista: boolean) {
      secao.hidden = !avista;
      if (!avista) audio.parar();
      // cobertos, sem foco nem leitor de tela, e com o mesmo tamanho: o pty não encolhe
      for (const outra of el('corpo').children) if (outra !== secao) (outra as HTMLElement).inert = avista;
      if (avista) titulo.setAttribute('aria-current', 'page');
      else titulo.removeAttribute('aria-current');
      window.sessionStorage.setItem(CHAVE, aba.hidden ? '' : avista ? 'avista' : 'aberta');
      aoMostrar(avista);
    }
    function ler() {
      ponte.lerConfig();
      mensagens.ler();
      tabela.ler();
      jev.ler();
      extras.ler();
      audio.ler();
      ditado.ler();
      cofre.ler();
      workflows.ler();
      ias.procurar();
      cobranca.ler();
    }
    // o controle marcado ou o primeiro da página; sem nenhum ligado, o item dela no menu
    function focar() {
      const pagina = areas.find(a => !a.hidden)!;
      (
        pagina.querySelector<HTMLElement>('input:checked:enabled') ??
        pagina.querySelector<HTMLElement>(':is(input, select, button):enabled') ??
        item()
      ).focus();
    }
    /** para: a página, e o ajuste dela que recebe o foco. */
    function abrir(para = '', ajuste = '') {
      aba.hidden = false;
      if (secao.hidden) {
        mostrar(true);
        ler();
      }
      if (para) ir(para, ajuste);
      else focar();
    }
    function sair() {
      if (segurar(sair)) return;
      aba.hidden = true;
      mostrar(false);
    }
    titulo.onclick = () => abrir();
    fechar.onclick = sair;

    document.addEventListener(
      'keydown',
      e => {
        if (secao.hidden || !e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return;
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        busca.focus();
        busca.select();
      },
      true,
    );

    ponte.aoConfig(c => {
      real = c;
      pedido = false;
      pintarConfig();
    });
    // O erro não diz de qual pedido é: só com mudança no ar o controle volta. Ler de novo sem isso entraria em laço.
    ponte.aoErro(motivo => {
      if (!pedido) return;
      pedido = false;
      mensagens.recusa(motivo);
      pintarConfig();
      ponte.lerConfig();
    });
    // Na recarga, a resposta a um pedido feito antes do primeiro estado se perde no main (recarga.ts): pede de novo.
    let primeiro = true;
    ponte.aoEstado(e => {
      tabela.projeto(e.caminho);
      extras.projeto(e.caminho);
      if (primeiro && !secao.hidden) ler();
      primeiro = false;
    });

    const antes = window.sessionStorage.getItem(CHAVE);
    if (antes) aba.hidden = false;
    if (antes === 'avista') {
      // depois que quem chamou tiver o retorno: aoMostrar usa o que ele ainda está montando
      queueMicrotask(() => {
        mostrar(true);
        ler();
        focar();
      });
    }

    return {
      abrir,
      /** Onde se ajusta o teto de cada IA. */
      abrirTetos: () => abrir(...ias.tetos()),
      /** A Home não é de projeto nem recebe o estado: os rascunhos dela têm lugar próprio. */
      semProjeto() {
        tabela.projeto('');
        extras.projeto('');
        workflows.projeto('');
      },
      /** Os passos do workflow de que a pergunta fala, com o que falta decidir. */
      verPergunta(missao: string, p: PerguntaTela) {
        ConfigWorkflows.categoria.oculta = false; // só um servidor que os tem faz esta pergunta
        abrir();
        const ver = () => (mostrarPagina('workflows'), workflows.verPergunta(missao, p));
        if (!segurar(ver)) ver();
      },
      /** F6: do menu para o conteúdo e de volta. */
      alternarFoco() {
        if (menu.contains(document.activeElement)) focar();
        else item().focus();
      },
      /** Volta aos terminais; a aba segue aberta. */
      ocultar() {
        if (!secao.hidden) mostrar(false);
      },
      avista: () => !secao.hidden,
      passarTempo: () => !secao.hidden && ias.passarTempo(),
    };
  },
};
Object.assign(window, { Configuracoes });
