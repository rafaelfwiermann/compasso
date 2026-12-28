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
    ConfigOrquestrador.categoria,
    ConfigWorkflows.categoria,
    ConfigTimes.categoria,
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
      curta: 'letra, terminal de comandos, imagens coladas e F5',
      icone: 'terminal',
      frase: 'A letra dos terminais, o programa do terminal de comandos, o que acontece ao colar uma imagem e o F5.',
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
    dosTimes: AcoesTimes,
  ) {
    const { h, icone, botaoIcone, cabecalho, cartao, linha, seletor } = Pecas;
    const CHAVE = 'compasso.config'; // 'avista', 'aberta' (atrás dos terminais) ou '': volta depois da recarga
    const CHAVE_CATEGORIA = 'compasso.config.categoria'; // 'orquestrador' ou 'ias/codex'
    const INDISPONIVEL = 'Indisponível agora: feche e abra o compasso para usar.';
    const el = (id: string) => document.getElementById(id)!;
    const secao = el('config');
    const aba = el('aba-config');
    const [titulo, fechar] = aba.querySelectorAll('button');
    fechar.append(icone('fechar', 12));

    let real: ConfigServidor | null = null; // o último valor que o servidor disse; null: não disse
    let pedido = false; // mudança ainda sem resposta

    const cobranca = ConfigCobranca.criar(gravar, INDISPONIVEL);
    const ajudantes = ConfigAjudantes.criar(gravar, INDISPONIVEL);
    const limite = ConfigLimite.criar(gravar, INDISPONIVEL, () => ir(...ias.tetos()));
    const memoria = ConfigMemoria.criar(gravar, INDISPONIVEL);
    const imagem = ConfigImagem.criar(gravar);
    const shell = ConfigShell.criar(gravar);
    const navegador = ConfigNavegador.criar(gravar, INDISPONIVEL);
    const orquestrador = ConfigOrquestrador.criar(gravar, INDISPONIVEL);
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
    const times = ConfigTimes.criar(dosTimes, aoAparecer('times'), avisar, naFrente('times'));
    /** aviso: por que a última mudança não valeu. */
    function pintarConfig(aviso = '') {
      orquestrador.pintar(real, aviso);
      cobranca.pintar(real, aviso);
      ajudantes.pintar(real, aviso);
      limite.pintar(real, aviso);
      memoria.pintar(real, aviso);
      imagem.pintar(real, aviso);
      shell.pintar(real);
      navegador.pintar(real);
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
    const linhaLetra = linha('Tamanho da letra', 'Vale para todos os terminais.', letra);
    linhaLetra.dataset.ajuste = 'Tamanho da letra';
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
      orquestrador: () => orquestrador.pagina,
      ajudantes: () => ajudantes.pagina,
      navegador: () => navegador.pagina,
      workflows: () => workflows.pagina,
      times: () => times.pagina,
      tabela: () => [...jev.pagina, ...tabela.pagina],
      limite: () => limite.pagina,
      memoria: () => memoria.pagina,
      audio: () => audio.pagina,
      ditado: () => ditado.pagina,
      cofre: () => cofre.pagina,
      terminal: () => [
        imagem.recado,
        cartao('Letra', {}, linhaLetra, amostra),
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
        !['ias', 'workflows', 'times'].includes(c.id) && cabecalho(c.nome, c.frase), // estas têm páginas dentro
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
      if (para === 'times') times.inicio();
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
      times.ler();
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
        times.projeto('');
      },
      /** Os passos do workflow ou o time de que a pergunta fala, com o que falta decidir. */
      verPergunta(missao: string, p: PerguntaTela) {
        const [id, categoria, pagina] =
          p.tipo === 'time'
            ? (['times', ConfigTimes.categoria, times] as const)
            : (['workflows', ConfigWorkflows.categoria, workflows] as const);
        categoria.oculta = false; // só um servidor que os tem faz esta pergunta
        abrir();
        const ver = () => (mostrarPagina(id), pagina.verPergunta(missao, p));
        if (!segurar(ver)) ver();
      },
      /** O editor de um time ("Editar o time", no Início). */
      editarTime(chave: string) {
        ConfigTimes.categoria.oculta = false;
        abrir();
        const ver = () => (mostrarPagina('times'), times.editar(chave));
        if (!segurar(ver)) ver();
      },
      /** "Guardar como time", no "⋯" de uma missão: o editor preenchido. */
      guardarTime(missao: string) {
        ConfigTimes.categoria.oculta = false; // só um servidor que os tem oferece o item
        abrir();
        const ver = () => (mostrarPagina('times'), times.guardar(missao));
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
