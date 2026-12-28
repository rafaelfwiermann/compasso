// A missão à vista, como conversa ou como terminais: o controle da barra, o painel ao lado da conversa (Missão, Agentes,
// Arquivos e Código) e a memória de como cada missão ficou. Nenhum terminal muda de lugar na página: a aba Agentes é a
// própria #paineis, mais estreita. As abas Arquivos e Código se desenham nos arquivos delas (lado-*.ts). Script comum (sem import), depois de menu-missao.js, frentes-estado.js e conversa.js; os estilos estão em lado.css.

/** salto: nos terminais, vindo da conversa para responder ou olhar; o botão da barra leva de volta. */
type VistaMissao = 'terminais' | 'conversa' | 'salto';
/** '': o painel ao lado está fechado. */
type AbaLado = '' | 'missao' | 'agentes' | 'arquivos' | 'codigo';
/** Uma aba que se desenha no arquivo dela. */
interface PaginaLado {
  /** A cada estado e troca. aVista: a aba está na frente; aoLado: o painel está aberto ao lado da conversa, em qualquer aba. */
  ver(m: MissaoTela | undefined, aVista: boolean, aoLado: boolean): void;
  /** O número da aba; sem saber, nada. */
  quantos(): number | undefined;
}
interface JeitoMissao {
  vista?: VistaMissao;
  aba?: AbaLado;
  /** Grupos e frentes que ele abriu ou fechou na aba Missão (frentes-estado.ts). */
  abertos?: Record<string, boolean>;
}
type ConfigTela = import('../comum/ipc').Config;
type PonteLado = Pick<import('../comum/ipc').Ponte, 'lerConfig' | 'aoConfig'> & PonteTime;

/** O que só o renderer sabe fazer. */
interface AcoesLado {
  /** A tela tem o processo do agente de pé. */
  vivo(id: string): boolean;
  /** A vista ou a aba mudou: arrumar a tela. foco: levar o teclado para o que apareceu. */
  mudou(foco: boolean): void;
  /** O clique num agente, como na lateral. */
  escolher(missao: string, id: string): void;
  /** O terminal do orquestrador, ampliado. */
  terminal(id: string): void;
  /** O menu "⋯" da missão (menu-missao.ts). */
  itensMenu(m: MissaoTela): ItemMenu[];
  paginas?: Record<'arquivos' | 'codigo', PaginaLado>;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Lado = (() => {
  const CHAVE = 'compasso.vistas';
  const LARGA = 1000; // px da janela em que o painel cabe sem espremer a conversa; o mesmo corte da barra (tema.css)
  /** Pedido que o lado principal antigo não conhece. */
  const REABRIR = 'Nada aconteceu: feche e abra o compasso para usar este botão.';

  /** Como a missão aparece na primeira vez. abrir: a configuração; sem ela (servidor antigo), terminais. Pura. */
  const comoAbre = (abrir: ConfigTela['abrir_missao_em'], deixei: VistaMissao | undefined): VistaMissao =>
    abrir === 'conversa' || (abrir === 'ultima' && deixei === 'conversa') ? 'conversa' : 'terminais';

  const ORDEM = ['missao', 'agentes', 'arquivos', 'codigo'] as const;

  /** A aba guardada; sem nenhuma, Missão se a janela é larga. Aba que esta tela não conhece vira Missão. Pura. */
  const abaInicial = (guardada: string | undefined, larguraJanela: number): AbaLado =>
    guardada === undefined
      ? larguraJanela >= LARGA
        ? 'missao'
        : ''
      : guardada === '' || (ORDEM as readonly string[]).includes(guardada)
        ? (guardada as AbaLado)
        : 'missao';

  function lerGuardado(onde: Storage): Record<string, JeitoMissao | undefined> {
    try {
      return JSON.parse(onde.getItem(CHAVE) ?? '{}') ?? {};
    } catch {
      return {}; // estragado: cada missão volta ao padrão
    }
  }

  function criar(
    ponte: PonteLado,
    conversa: Pick<ReturnType<typeof Conversa.criar>, 'mostrar' | 'ocultar' | 'focar'>,
    grade: Pick<ReturnType<typeof Paineis.criar>, 'ver' | 'ampliar' | 'ampliados'>,
    acoes: AcoesLado,
  ) {
    const { h, icone, botao } = Pecas;
    const el = (id: string) => document.getElementById(id)!;
    const [barra, telaConversa, lado, topo, corpo, paineis, vazio, corpoArquivos, corpoCodigo] = [
      'vista-missao',
      'conversa',
      'lado',
      'lado-topo',
      'lado-missao',
      'paineis',
      'vazio',
      'lado-arquivos',
      'lado-codigo',
    ].map(el);

    // desta janela, volta na recarga: as missões já vistas. O localStorage lembra depois de fechar, por projeto
    const vistas = lerGuardado(window.sessionStorage);
    const deixadas = lerGuardado(window.localStorage);
    let config: ConfigTela | null | undefined; // undefined: ainda não chegou; null: não há
    let estado: import('../comum/ipc').EstadoTela | undefined;
    let codigo = '';
    let naFrente = false;
    let desenhado = '';
    const time = LadoTime.criar(ponte, {
      escolher: acoes.escolher,
      mudou: () => {
        desenhado = ''; // o que mudou é da tela (chamando, recusa), e não do estado
        pintarLado();
      },
    });

    const missao = () => estado?.missoes.find(m => m.codigo === codigo);
    const lugar = () => `${estado?.caminho ?? ''}|${codigo}`;
    const vista = () => vistas[codigo]?.vista;
    const aba = () => abaInicial(vistas[codigo]?.aba ?? deixadas[lugar()]?.aba, window.innerWidth);

    /** O dono escolheu: vale agora e fica guardado. */
    function guardar(jeito: JeitoMissao) {
      vistas[codigo] = { ...vistas[codigo], ...jeito };
      window.sessionStorage.setItem(CHAVE, JSON.stringify(vistas));
      if (!estado) return;
      const v = jeito.vista && { vista: jeito.vista === 'salto' ? ('conversa' as const) : jeito.vista };
      // relido agora: o que outro projeto guardou depois de esta página abrir não se perde
      const todas = lerGuardado(window.localStorage);
      deixadas[lugar()] = todas[lugar()] = { ...todas[lugar()], ...jeito, ...v };
      window.localStorage.setItem(CHAVE, JSON.stringify(todas));
    }
    function ir(para: VistaMissao) {
      if (!naFrente || !missao() || lado.inert) return; // inerte: as Configurações estão na frente
      // de volta da resposta, a grade não fica com o orquestrador ampliado
      const orq = missao()!.agentes.find(orquestradorAtual)?.id ?? '';
      if (vista() === 'salto' && para !== 'salto' && grade.ampliados().includes(orq)) grade.ampliar(orq);
      guardar({ vista: para });
      acoes.mudou(true);
    }
    function abrirAba(nova: AbaLado) {
      if (nova === aba()) return;
      guardar({ aba: nova });
      acoes.mudou(false);
    }

    // ---------- barra
    const daVista = (texto: Node[] | string, para: VistaMissao) =>
      h('button', { type: 'button', onclick: () => ir(para) }, texto);
    // o CSS mostra o nome que cabe: "Voltar à conversa" só depois do salto e com a janela larga
    const bConversa = daVista(
      [
        icone('volta', 14, 'lado-volta'),
        h('span', { class: 'lado-voltar' }, 'Voltar à conversa'),
        h('span', { class: 'lado-nome' }, 'Conversa'),
      ],
      'conversa',
    );
    const bTerminais = daVista('Terminais', 'terminais');
    const mais = h(
      'button',
      {
        type: 'button',
        class: 'barra-botao',
        title: 'Ações da missão',
        'aria-label': 'Ações da missão',
        'aria-haspopup': 'menu',
        onclick: () => Pecas.menu(mais, acoes.itensMenu(missao()!)),
      },
      h('span', { 'aria-hidden': 'true' }, '⋯'),
    );
    barra.append(
      h('div', { class: 'lado-vistas', role: 'group', 'aria-label': 'Ver a missão como' }, bConversa, bTerminais),
      mais,
    );

    function pintarBarra() {
      const conversando = vista() === 'conversa';
      const salto = vista() === 'salto';
      barra.hidden = !naFrente || !missao();
      bConversa.setAttribute('aria-pressed', String(conversando));
      bTerminais.setAttribute('aria-pressed', String(!conversando));
      bConversa.classList.toggle('salto', salto);
      bConversa.title = `${salto ? 'Voltar à conversa' : 'Ver como conversa'} (Ctrl+Shift+T)`;
      bConversa.setAttribute('aria-label', salto ? 'Voltar à conversa' : 'Conversa');
      bTerminais.title = 'Ver os terminais (Ctrl+Shift+T)';
    }

    // ---------- painel ao lado
    const numero = () => h('span', { class: 'quantos' });
    const contas = { agentes: numero(), arquivos: numero(), codigo: numero() };
    const daAba = (qual: AbaLado, ...texto: (Node | string)[]) =>
      h('button', { type: 'button', role: 'tab', id: `aba-${qual}`, onclick: () => abrirAba(qual) }, texto);
    const abas = {
      missao: daAba('missao', 'Missão'),
      agentes: daAba('agentes', 'Agentes', contas.agentes),
      arquivos: daAba('arquivos', 'Arquivos', contas.arquivos),
      codigo: daAba('codigo', 'Código', contas.codigo),
    };
    const lista = h(
      'div',
      {
        class: 'lado-abas',
        role: 'tablist',
        'aria-label': 'Ao lado da conversa',
        onkeydown: (e: KeyboardEvent) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const i = ORDEM.indexOf(aba() as (typeof ORDEM)[number]);
          const passo = e.key === 'ArrowRight' ? 1 : -1;
          const n =
            e.key === 'Home' ? 0 : e.key === 'End' ? ORDEM.length - 1 : (i + passo + ORDEM.length) % ORDEM.length;
          const para = ORDEM[n];
          abrirAba(para);
          abas[para].focus();
        },
      },
      Object.values(abas),
    );
    // aberto ou fechado, o mesmo botão no mesmo lugar: o teclado não se perde
    const alternar = Pecas.botaoIcone('painel', '', () => abrirAba(aba() ? '' : 'missao'), { class: 'lado-alternar' });
    alternar.setAttribute('aria-controls', 'lado');
    topo.append(lista, alternar);
    corpo.setAttribute('aria-labelledby', 'aba-missao');

    /** Só onde cada coisa aparece. conversando: a conversa e o painel; senão, os terminais na largura toda. */
    function dispor(conversando: boolean) {
      const a = aba();
      telaConversa.hidden = !conversando || !naFrente;
      lado.hidden = !naFrente;
      lado.classList.toggle('ao-lado', conversando);
      lado.classList.toggle('fechado', conversando && !a);
      topo.hidden = !conversando;
      corpo.hidden = !conversando || a !== 'missao';
      corpoArquivos.hidden = !conversando || a !== 'arquivos';
      corpoCodigo.hidden = !conversando || a !== 'codigo';
      paineis.hidden = conversando && a !== 'agentes';
    }

    function pintarLado() {
      const a = aba();
      for (const [qual, b] of Object.entries(abas)) {
        b.setAttribute('aria-selected', String(qual === a));
        b.tabIndex = qual === a ? 0 : -1;
      }
      lista.hidden = !a;
      alternar.title = a ? 'Fechar o painel ao lado' : 'Abrir o painel ao lado';
      alternar.setAttribute('aria-label', alternar.title);
      alternar.setAttribute('aria-expanded', String(!!a));
      const m = missao();
      // o pausado tem o painel dele na grade
      const vivos = (m?.agentes ?? []).filter(x => !orquestradorAtual(x) && (x.pausado || acoes.vivo(x.id))).length;
      const avulsos = (estado?.avulsos ?? []).filter(v => v.missao === codigo && v.vivo).length;
      contas.agentes.textContent = String(vivos + avulsos);
      const aoLado = naFrente && vista() === 'conversa' && !!a;
      for (const [qual, p] of Object.entries(acoes.paginas ?? {})) p.ver(m, aoLado && qual === a, aoLado);
      contar();
      if (vista() !== 'conversa' || a !== 'missao') return;
      const info = m && MenuMissao.informacoes(m, acoes.vivo); // o processo de pé muda a conta sem mudar o estado
      const json = JSON.stringify([m ?? null, info]);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      redesenhar(corpo, () => corpo.replaceChildren(...(m ? conteudoMissao(m) : [])));
    }

    /** Os números das abas que se desenham sozinhas: mudam fora do compasso do estado. */
    function contar() {
      for (const [qual, p] of Object.entries(acoes.paginas ?? {}))
        contas[qual as 'arquivos' | 'codigo'].textContent = String(p.quantos() ?? '');
    }

    function conteudoMissao(m: MissaoTela): HTMLElement[] {
      const orq = m.agentes.find(orquestradorAtual);
      const { abertas, guardadas } = montarFrentes(m.frentes ?? []);
      const perguntas = (m.perguntas ?? []).filter(p => !p.por);
      const nada = (t: string) => h('p', { class: 'lado-nada' }, t);
      const bloco = (titulo: string, ...dentro: HTMLElement[]) => h('section', null, h('h2', null, titulo), dentro);
      return [
        orq ? blocoOrquestrador(comPergunta(m, orq)) : nada('Esta missão ainda não tem orquestrador.'),
        ...(m.time ? [time.montar(m, estado?.caminho ?? '')] : []),
        bloco(
          'Frentes',
          ...(FrentesEstado.vale(m.frentes ?? [])
            ? porEstado(m)
            : m.frentes?.length
              ? [
                  ...abertas.map(f => MenuMissao.frente(f, m, acoes.escolher)),
                  ...guardadas.map(f => MenuMissao.frente(f, m)),
                ]
              : [nada('Sem frentes ainda. Um assunto grande, dividido em etapas, aparece aqui.')]),
        ),
        bloco(
          'Perguntas abertas',
          ...(perguntas.length ? perguntas.map(p => linhaPergunta(p, m)) : [nada('Nenhuma pergunta esperando você.')]),
        ),
        blocoInformacoes(m),
      ];
    }
    function blocoInformacoes(m: MissaoTela) {
      const linhas = MenuMissao.informacoes(m, acoes.vivo).map(([n, v]) => Pecas.linha(n, '', v));
      return h(
        'section',
        { class: 'lado-informacoes', tabindex: '-1', 'data-k': 'informacoes' },
        h('h2', null, 'Informações'),
        Pecas.cartao('', {}, linhas),
      );
    }
    function porEstado(m: MissaoTela) {
      const abertos = () => deixadas[lugar()]?.abertos ?? {};
      const lembrar = (chave: string, aberto: boolean) => guardar({ abertos: { ...abertos(), [chave]: aberto } });
      return FrentesEstado.montar(m, abertos(), lembrar, acoes.escolher);
    }
    const tempoDe = (desde: string) => {
      const t = h('span', { class: 'tempo', 'data-ha': '1' });
      porTempo(t, desde);
      return t;
    };
    function blocoOrquestrador(a: AgenteTela) {
      const v = visual(a);
      return h(
        'section',
        { class: 'lado-orquestrador' },
        h('h2', null, icone('orquestrador', 16, 'agulha'), `${a.codigo} Orquestrador`),
        h(
          'p',
          null,
          icone(v, 12, `sit-${v}`),
          PALAVRA[v],
          a.limite ? h('span', { class: 'tempo' }, textoVolta(a.limite.volta)) : tempoDe(a.desde),
        ),
        modeloEsforco(a) && h('p', { class: 'p-suave' }, modeloEsforco(a)),
        botao('Ver no terminal', () => acoes.terminal(a.id), '', { 'data-k': 'orq' }),
      );
    }
    function linhaPergunta(p: import('../comum/ipc').PerguntaTela, m: MissaoTela) {
      const vence = h('span', { class: 'tempo' });
      porSituacao(vence, p);
      return h(
        'div',
        { class: 'lado-pergunta' },
        h('p', null, h('b', null, p.frente ? `${p.codigo} · ${p.frente}` : p.codigo), ` ${p.texto} `, vence),
        p.tipo && PerguntaOk.botoes(m, p, 'missao'),
      );
    }

    ponte.aoConfig(c => {
      config = c;
      // a missão já estava na tela à espera desta resposta
      if (naFrente && missao() && !vista()) acoes.mudou(true);
    });

    return {
      estado(e: import('../comum/ipc').EstadoTela) {
        if (!estado) ponte.lerConfig(); // antes do primeiro estado a resposta se perderia na recarga (main/recarga.ts)
        estado = e;
      },
      /** Põe a missão na tela do jeito em que ficou. frente: false com o Início ou o Mapa no lugar dela. */
      aplicar(missaoNova: string, frente: boolean) {
        codigo = missaoNova;
        naFrente = frente;
        // a primeira vez dela nesta janela; daqui em diante, mudar a configuração não troca o que está à vista
        if (frente && missao() && !vista() && config !== undefined) {
          vistas[codigo] = {
            aba: aba(),
            ...vistas[codigo],
            vista: comoAbre(config?.abrir_missao_em, deixadas[lugar()]?.vista),
          };
          window.sessionStorage.setItem(CHAVE, JSON.stringify(vistas));
        }
        const conversando = vista() === 'conversa';
        dispor(conversando); // antes da grade: a conta de quantos cabem usa o lugar que ela tem agora
        grade.ver(codigo, conversando);
        pintarBarra();
        pintarLado();
        vazio.textContent = conversando
          ? 'Nenhum ajudante aberto. O terminal de cada um aparece aqui quando o orquestrador delegar uma task.'
          : 'Missão fechada. Clique no orquestrador dela, na lateral, para continuar.';
        vazio.hidden = !conversando && missao()?.aberta !== false;
        if (conversando && frente) conversa.mostrar(missao());
        else conversa.ocultar();
      },
      /** A missão está como conversa, mesmo que o Início ou o Mapa esteja na frente. */
      conversando: () => vista() === 'conversa',
      saltou: () => vista() === 'salto',
      contar,
      /** Os terminais aparecem: na largura toda ou na aba Agentes. */
      comTerminais: () => vista() !== 'conversa' || aba() === 'agentes',
      /** Ctrl+Shift+T. */
      alternar: () => ir(vista() === 'conversa' ? 'terminais' : 'conversa'),
      saltar: () => ir('salto'),
      mostrarAgentes: () => abrirAba('agentes'),
      /** "Arquivos", no menu do "+": a conversa com a aba deles, e o teclado no primeiro ou na aba. */
      verArquivos() {
        ir('conversa');
        abrirAba('arquivos');
        (corpoArquivos.querySelector<HTMLElement>('.lado-arquivo') ?? abas.arquivos).focus();
      },
      /** "Informações", no menu da missão: a conversa com a aba Missão, e o teclado no bloco delas. */
      verMissao() {
        ir('conversa');
        abrirAba('missao');
        corpo.querySelector<HTMLElement>('.lado-informacoes')?.focus();
      },
      /** Com a conversa na frente: faz a conta com os terminais na largura toda e a devolve, antes de a tela pintar. */
      medirSemConversa(medir: () => void) {
        dispor(false);
        grade.ver(codigo);
        medir();
        dispor(true);
        grade.ver(codigo, true);
      },
      /** F6 na conversa: caixa, painel, lateral. false: a vez é da lateral. */
      proximoFoco(): boolean {
        const foco = document.activeElement;
        const a = aba();
        if (lado.contains(foco) || (telaConversa.contains(foco) && !a)) return false;
        if (a && telaConversa.contains(foco)) abas[a].focus();
        else conversa.focar();
        return true;
      },
    };
  }

  return { criar, REABRIR };
})();
