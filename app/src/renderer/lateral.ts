// Lateral: quem precisa do dono e as missões, cada uma numa linha que abre e fecha, com quem trabalha nela dentro. Também a
// largura, que se muda pela borda. Script comum (sem import), depois de agentes.js e pecas.js; os estilos estão em
// lateral.css. Quem já acabou fica no Histórico (historico.ts).

/**
 * O que o clique num agente faz. a: null quando o clique é na missão, sem agente. painel: o processo do painel que a tela
 * tem para o agente (null: nao ha painel). 'fila': ainda não abriu, mostrar o que ele espera. 'nao-abriu': não há conversa,
 * só dizer. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function decidirClique(
  a: AgenteTela | null,
  painel: 'vivo' | 'saiu' | null,
): 'missao' | 'focar' | 'abrirMissao' | 'reabrir' | 'historico' | 'fila' | 'nao-abriu' {
  if (!a) return 'missao';
  if (a.anterior) return 'historico';
  if (a.fila && a.situacao === 'abrindo') return 'fila';
  if (a.naoAbriu) return 'nao-abriu';
  if (a.pausado) return painel ? 'focar' : 'missao'; // quem continua é o botão do painel dele
  if (painel === 'vivo' && a.situacao !== 'encerrado') return 'focar';
  // sem painel e rodando: ainda vai abrir, ou roda fora do app
  if (painel === null && (a.situacao === 'abrindo' || a.situacao === 'trabalhando')) return 'missao';
  return a.papel === 'orquestrador' ? 'abrirMissao' : 'reabrir';
}

/**
 * O clique na linha da missão retoma o orquestrador? undefined: "Sem missão", ou ela já saiu da lista. O pausado não: olhar
 * a missão não desfaz a pausa. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
const missaoFechada = (m: (Pick<MissaoTela, 'aberta'> & { agentes?: AgenteTela[] }) | undefined) =>
  !!m && !m.aberta && !m.agentes?.some(a => orquestradorAtual(a) && a.pausado);

/** Na fila por um limite. O servidor antigo não manda a frase. */
const noLimite = (a: AgenteTela) => visual(a) === 'fila' && !!a.fila!.porque;
/** A linha de baixo. Parado no meio, a palavra: confundido com "falhou" ou "entregou", o dono fecha. No limite, o motivo e a hora. */
const apoioAgente = (a: AgenteTela) =>
  visual(a) === 'interrompido'
    ? 'interrompido · retomar'
    : noLimite(a)
      ? motivoFila(a)
      : modeloEsforco(a) || MARCAS[iaDoAgente(a)].nome;

/**
 * Pedidos de abertura sem resposta: repetir o clique não manda outro. A chave é o id do ajudante, o código da missão
 * (orquestrador) ou o nome da missão nova.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function criarPedidos(prazoMs = 30000) {
  const pendentes = new Map<string, { prazo: ReturnType<typeof setTimeout>; comAba: boolean }>();
  const soltar = (chave: string) => {
    clearTimeout(pendentes.get(chave)?.prazo);
    pendentes.delete(chave);
  };
  return {
    pedir(chave: string, mandar: () => void) {
      if (pendentes.has(chave)) return;
      // shortcut: agente que cai antes de a árvore o mostrar de pé só libera o clique por tempo
      pendentes.set(chave, { prazo: setTimeout(() => pendentes.delete(chave), prazoMs), comAba: false });
      mandar();
    },
    soltar,
    soltarTudo: () => [...pendentes.keys()].forEach(soltar),
    /** A aba chegou: true só na primeira de um pedido. Não solta, a árvore ainda pode mostrar o agente fechado. */
    aba(chave: string): boolean {
      const p = pendentes.get(chave);
      if (!p || p.comAba) return false;
      return (p.comAba = true);
    },
    /** Solta o que a árvore já mostra de pé. saiu: o painel que a tela tem para o id é de um processo acabado. */
    estado(e: import('../comum/ipc').EstadoTela, saiu: (id: string) => boolean) {
      for (const m of e.missoes) {
        const orq = m.agentes.find(a => a.papel === 'orquestrador' && !a.anterior);
        if (m.aberta && !(orq && saiu(orq.id))) soltar(m.codigo);
        // reaberto: a situação pode seguir sendo a da task ('entregou', 'travou')
        for (const a of m.agentes)
          if ((a.reaberto || a.situacao === 'abrindo' || a.situacao === 'trabalhando') && !saiu(a.id)) soltar(a.id);
      }
    },
  };
}

const LARGURA = { min: 168, max: 420, passo: 16 };
/** A largura que vale: dentro dos limites e sem tomar mais que 40% da janela (o mesmo corte de lateral.css). Pura. */
const limitarLargura = (px: number, janela = Infinity) =>
  Math.round(Math.max(LARGURA.min, Math.min(px, LARGURA.max, janela * 0.4)));

/** Lista guardada de "<pasta do projeto>|M1" (missões fechadas, fixadas); guardado estragado: nenhuma. Pura. */
function lerChaves(guardado: string | null): Set<string> {
  try {
    const lista: unknown = JSON.parse(guardado ?? '[]');
    return new Set(Array.isArray(lista) ? lista.filter(x => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * A borda que se arrasta. Enquanto isso só a lateral muda, por cima dos terminais: eles recebem um tamanho só, ao soltar.
 * Pelo teclado é igual, e vale ao soltar a tecla.
 */
function bordaDaLateral(raiz: HTMLElement): HTMLElement {
  const CHAVE = 'compasso.lateral.largura';
  const pagina = document.documentElement;
  let base = 0; // a largura de antes; 0: ninguém está mudando
  let nova = 0;
  let deX = 0;
  let ponteiro = 0;

  const borda = Pecas.h('div', {
    class: 'lateral-borda',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-label': 'Largura da lateral',
    'aria-valuemin': LARGURA.min,
    'aria-valuemax': LARGURA.max,
    title: 'Arraste para mudar a largura. Dois cliques (ou Enter) voltam ao padrão.',
  });
  const dizer = () => borda.setAttribute('aria-valuenow', String(nova || raiz.offsetWidth));
  function mudar(px: number) {
    base ||= raiz.offsetWidth;
    nova = limitarLargura(px, window.innerWidth);
    raiz.classList.add('mudando');
    raiz.style.width = `${nova}px`;
    raiz.style.marginRight = `${base - nova}px`; // o lugar dela na página segue o de antes
    dizer();
  }
  function desistir() {
    base = nova = 0;
    raiz.classList.remove('mudando');
    raiz.style.width = raiz.style.marginRight = '';
    dizer();
  }
  /** px: a largura que fica; null: a padrão, de tema.css. */
  function valer(px: number | null) {
    desistir(); // e, no mesmo quadro, a largura nova: os terminais só veem esta
    if (px === null) {
      pagina.style.removeProperty('--lateral');
      window.localStorage.removeItem(CHAVE);
    } else {
      pagina.style.setProperty('--lateral', `${px}px`);
      window.localStorage.setItem(CHAVE, String(px));
    }
    dizer();
  }
  const soltar = () => {
    if (base) valer(nova);
  };

  borda.addEventListener('pointerdown', e => {
    if (e.button) return;
    deX = e.clientX - raiz.offsetWidth;
    borda.setPointerCapture((ponteiro = e.pointerId));
  });
  borda.addEventListener('pointermove', e => {
    if (borda.hasPointerCapture(e.pointerId) && (base || e.clientX - deX !== raiz.offsetWidth)) mudar(e.clientX - deX);
  });
  borda.addEventListener('pointerup', soltar);
  borda.addEventListener('pointercancel', desistir);
  borda.addEventListener('dblclick', () => valer(null));
  borda.addEventListener('blur', soltar);
  borda.addEventListener('keyup', soltar);
  borda.addEventListener('keydown', e => {
    const agora = nova || raiz.offsetWidth;
    if (e.key === 'ArrowLeft') mudar(agora - LARGURA.passo);
    else if (e.key === 'ArrowRight') mudar(agora + LARGURA.passo);
    else if (e.key === 'Home') mudar(LARGURA.min);
    else if (e.key === 'End') mudar(LARGURA.max);
    else if (e.key === 'Enter') valer(null);
    else if (e.key === 'Escape') {
      if (borda.hasPointerCapture(ponteiro)) borda.releasePointerCapture(ponteiro);
      desistir();
    } else return;
    e.preventDefault();
  });

  const guardada = Number(window.localStorage.getItem(CHAVE));
  if (guardada) pagina.style.setProperty('--lateral', `${limitarLargura(guardada)}px`);
  borda.addEventListener('focus', dizer);
  return borda;
}

type MissaoNaLateral = ReturnType<typeof montarLateral>['missoes'][number];
type EstadoLateral = Pick<EstadoSeparado, 'missoes' | 'avulsos' | 'caminho' | 'arquivadas'>;

const Lateral = {
  /**
   * aoEscolher recebe o código da missão e o id do agente clicado (null: a própria missão; 'M0': sem missão);
   * aoAmpliar, o do duplo clique; aoFechar, o × de um avulso. vivo: a tela tem o processo do agente de pé. itensMenu: o
   * "⋯" da missão (menu-missao.ts); aoTrazer, o "Trazer de volta" de uma arquivada.
   */
  criar(
    raiz: HTMLElement,
    vivo: (id: string) => boolean,
    aoEscolher: (missao: string, id: string | null) => void,
    aoAmpliar: (id: string) => void,
    aoFechar: (id: string) => void,
    itensMenu: (m: MissaoTela) => ItemMenu[],
    aoTrazer: (codigo: string) => void,
    itensArquivada?: (m: MissaoTela) => ItemMenu[],
  ) {
    const CHAVE = 'compasso.lateral.recolhida';
    const CHAVE_FECHADAS = 'compasso.lateral.fechadas';
    let recolhida = window.localStorage.getItem(CHAVE) === '1';
    let fechadas = lerChaves(window.localStorage.getItem(CHAVE_FECHADAS));
    let verArquivadas = false;
    let selecionado = '';
    let desenhado = '';
    let ultima: [EstadoLateral, string] = [{ missoes: [], caminho: '' }, ''];
    // o mesmo botão a cada desenho: redesenhar com o menu aberto não o deixa sem a âncora
    const botoesMenu = new Map<string, HTMLButtonElement>();
    // a dica diz há quanto tempo: feita na hora em que o mouse chega
    const dicas = new WeakMap<Element, () => string>();
    raiz.classList.add('lateral');
    raiz.classList.toggle('recolhida', recolhida);
    const rolo = raiz.appendChild(novo('div', 'lateral-rolo'));
    raiz.append(bordaDaLateral(raiz));
    const lugar = LateralLugar.criar(() => ((desenhado = ''), desenhar(...ultima)));

    const chave = (codigo: string) => `${ultima[0].caminho}|${codigo}`;
    // só com os ícones não há setinha: aparece quem está na missão à vista
    const aberta = (codigo: string) => (recolhida ? codigo === ultima[1] : !fechadas.has(chave(codigo)));
    function abrir(codigos: string[], abre: boolean) {
      fechadas = lerChaves(window.localStorage.getItem(CHAVE_FECHADAS)); // outra janela pode ter mudado as dela
      for (const c of codigos)
        if (abre) fechadas.delete(chave(c));
        else fechadas.add(chave(c));
      window.localStorage.setItem(CHAVE_FECHADAS, JSON.stringify([...fechadas]));
      desenhar(...ultima);
    }

    function botao(classe: string, chave: string, ...filhos: HTMLElement[]) {
      const b = novo('button', classe);
      b.type = 'button';
      b.dataset.k = chave;
      b.append(...filhos);
      return b;
    }
    const nomear = (b: HTMLElement, nome: string) => {
      b.title = nome;
      b.setAttribute('aria-label', nome);
    };
    const mudo = (classe: string, texto: string) => {
      const el = novo('span', classe, texto);
      el.setAttribute('aria-hidden', 'true');
      return el;
    };

    // ---------- quem precisa de você
    function codigoDe(a: AgenteTela) {
      const el = novo('span', 'codigo', a.codigo);
      if (orquestradorAtual(a)) el.prepend(icone('orquestrador', 14, 'agulha'));
      return el;
    }

    function cartaoAgente({ a, missao, em, perguntas }: ReturnType<typeof montarLateral>['precisam'][number]) {
      const quando = novo('span', 'tempo');
      if (a.limite?.volta) porVolta(quando, a.limite.volta);
      else porTempo(quando, a.desde);
      const b = botao(
        'agente cartao',
        `p ${a.id}`,
        icone('precisa', 14, 'sit-precisa'),
        novo('span', 'oculto', `${PALAVRA.precisa} `),
        codigoDe(a),
        quando,
        novo('span', 'nome', nomeAgente(a)),
      );
      if (em) b.append(novo('span', 'nome em', `em ${em}`));
      if (a.pergunta) b.append(novo('span', 'pergunta', a.pergunta));
      if (perguntas) juntarPerguntas(b, perguntas);
      b.dataset.id = a.id;
      b.dataset.missao = missao;
      dicas.set(b, () => dicaAgente(a)); // o cartão corta a pergunta em 5 linhas
      return b;
    }

    function linhaPerguntas(p: NonNullable<ReturnType<typeof perguntasAbertas>>, em: string) {
      const b = botao(
        'agente cartao perguntas',
        `p ${p.missao}`,
        icone('precisa', 14, 'sit-precisa'),
        novo('span', 'oculto', `${PALAVRA.precisa} `),
        p.orq ? codigoDe(p.orq) : novo('span', 'codigo', p.missao),
      );
      juntarPerguntas(b, p);
      if (em) b.append(novo('span', 'nome em', `em ${em}`));
      if (p.orq) b.dataset.id = p.orq.id;
      b.dataset.missao = p.missao;
      b.title = p.texto;
      return b;
    }

    /** A que se responde com um botão: a pergunta inteira e, embaixo, os botões. O clique nela vai ao orquestrador. */
    function cartaoDecisao(d: ReturnType<typeof montarLateral>['decisoes'][number]) {
      const b = linhaPerguntas(d, d.em);
      b.dataset.k = `p ${d.missao} ${d.p.codigo}`;
      b.append(novo('span', 'pergunta', d.p.texto));
      return [b, PerguntaOk.botoes({ codigo: d.missao, aberta: d.aberta }, d.p, 'lateral')];
    }

    function juntarPerguntas(b: HTMLElement, p: NonNullable<ReturnType<typeof perguntasAbertas>>) {
      b.append(novo('span', 'nome', p.quantas));
      if (!p.vence && !p.espera) return;
      const quando = novo('span', 'nome', p.espera);
      if (p.vence) porPrazo(quando, p.vence);
      b.append(quando);
    }

    // ---------- a árvore
    /**
     * Uma linha de quem trabalha: a IA, o nome, o sinal da situação e, embaixo, o apoio. quem: o código e o tempo, que o
     * CSS só mostra com o foco do teclado (para deixá-los sempre à vista, é a regra de .quem em lateral.css).
     */
    function linha(
      id: string,
      missao: string,
      ia: NomeIcone,
      nome: string,
      v: Visual | '',
      apoio: string,
      quem: Node[],
    ) {
      const sinal = novo('span', 'sinal');
      if (v) sinal.append(icone(v, 12, `sit-${v}`), novo('span', 'oculto', PALAVRA[v]));
      const embaixo = novo('span', 'embaixo');
      const doFoco = novo('span', 'quem');
      doFoco.append(...quem);
      embaixo.append(novo('span', 'apoio', apoio), doFoco);
      const b = botao('agente', id, Pecas.icone(ia, 14), novo('span', 'nome', nome), sinal, embaixo);
      b.dataset.id = id;
      b.dataset.missao = missao;
      return b;
    }

    function linhaAgente(a: AgenteTela, missao: string) {
      const v = visual(a);
      const quando = novo('span', 'tempo');
      if (v === 'fila') quando.textContent = lugarFila(a);
      else if (a.limite?.volta) porVolta(quando, a.limite.volta);
      else porTempo(quando, a.desde);
      const quem = [novo('span', 'codigo', a.codigo), quando];
      const b = linha(a.id, missao, iaDoAgente(a), nomeAgente(a), v, apoioAgente(a), quem);
      b.classList.toggle('no-limite', noLimite(a));
      // o aviso de quem espera demais na fila (Configurações, Ajudantes)
      if (v === 'fila' && a.fila!.demorou && !noLimite(a)) {
        const apoio = b.querySelector('.apoio')!;
        const ha = novo('span', '');
        ha.dataset.ha = '1';
        porTempo(ha, a.desde);
        apoio.replaceChildren('na fila ', ha);
      }
      dicas.set(b, () => dicaAgente(a));
      return b;
    }

    /** Terminal avulso: clicar mostra o painel; o × fecha. O app não sabe se ele trabalha: só diz quando acabou. */
    function linhaAvulso(a: AvulsoTela, missao: string) {
      const codigo = a.id.toUpperCase();
      const quando = novo('span', 'tempo');
      if (a.desde) porTempo(quando, a.desde);
      const apoio = apoioAvulso(a);
      const quem = [novo('span', 'codigo', codigo), quando];
      const b = linha(a.id, missao, a.tipo, a.titulo, a.vivo ? '' : 'encerrado', apoio, quem);
      b.classList.add('avulso');
      dicas.set(b, () => {
        const ha = a.vivo && a.desde ? tempo(a.desde) : '';
        const situacao = !a.vivo ? PALAVRA.encerrado : ha && ha !== 'agora' ? `aberto há ${ha}` : 'aberto';
        return `${codigo} ${a.titulo}\n${situacao}\n${apoio}`;
      });
      const x = botao('botao-icone avulso-fechar', `x ${a.id}`, icone('fechar', 12));
      nomear(x, `Fechar ${a.titulo}`);
      x.dataset.fechar = a.id;
      const caixa = novo('div', a.vivo ? 'avulso-linha' : 'avulso-linha saiu');
      caixa.append(b, x);
      return caixa;
    }

    function setinha(codigo: string, nome: string, abre: boolean) {
      const b = botao('botao-icone missao-seta', `s ${codigo}`, icone('seta', 12));
      b.title = abre ? 'Recolher' : 'Abrir';
      b.setAttribute('aria-label', `Quem está em ${nome}`);
      b.setAttribute('aria-expanded', String(abre));
      b.dataset.abre = codigo;
      return b;
    }

    function botaoMenu(m: MissaoNaLateral) {
      let b = botoesMenu.get(m.codigo);
      if (!b) {
        botoesMenu.set(m.codigo, (b = botao('botao-icone missao-menu', `o ${m.codigo}`, mudo('', '⋯'))));
        b.setAttribute('aria-haspopup', 'menu');
        b.dataset.menu = m.codigo;
      }
      nomear(b, `Ações de ${m.nome}`);
      return b;
    }

    function linhaMissao(m: MissaoNaLateral, naVista: boolean) {
      const ia = Pecas.icone(iaDoAgente(), 16, 'missao-ia');
      if (m.selo) ia.append(novo('span', `selo ${m.selo}`, m.selo === 'precisa' ? '?' : '×'));
      const fixa = MissoesLista.fixada(ultima[0].caminho, m.codigo);
      const quantos = mudo('quantos', String(m.abertos));
      if (fixa) quantos.prepend(icone('fixar', 12, 'fixada'));
      const b = botao(
        'missao',
        `m${m.codigo}`,
        ia,
        novo('span', 'nome', m.nome),
        novo('span', 'oculto', `${fixa ? ' fixada,' : ''} ${m.abertos} ${m.abertos === 1 ? 'aberto' : 'abertos'}, `),
        quantos,
        novo('span', 'situacao', m.situacao),
      );
      b.dataset.missao = m.codigo;
      b.title = `${m.codigo} ${m.nome}${fixa ? ' (fixada no topo)' : ''}\n${m.frase}`;
      if (naVista) b.setAttribute('aria-current', 'true');
      const caixa = novo('div', 'missao-linha');
      caixa.append(setinha(m.codigo, m.nome, !!m.dentro), b, botaoMenu(m));
      return caixa;
    }

    function linhaSemMissao(abertos: number, abre: boolean, naVista: boolean) {
      const b = botao(
        'missao',
        'mM0',
        Pecas.icone('terminal', 16, 'missao-ia'),
        novo('span', 'nome', 'Sem missão'),
        novo('span', 'oculto', ` ${abertos} ${abertos === 1 ? 'aberto' : 'abertos'}`),
        mudo('quantos', String(abertos)),
      );
      b.dataset.missao = 'M0';
      if (naVista) b.setAttribute('aria-current', 'true');
      const caixa = novo('div', 'missao-linha');
      caixa.append(setinha('M0', 'Sem missão', abre), b);
      return caixa;
    }

    /** Um nível para dentro, com a linha que liga a quem está em cima. */
    function ramo(nome: string, ...dentro: HTMLElement[]) {
      const el = novo('div', 'ramo');
      if (nome) {
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', nome);
      }
      el.append(...dentro);
      return el;
    }

    function blocoMissao(m: MissaoNaLateral, vista: string): HTMLElement[] {
      const topo = linhaMissao(m, m.codigo === vista);
      if (!m.dentro) return [topo];
      const { orq, ajudantes, avulsos } = m.dentro;
      const filhos = [...ajudantes.map(a => linhaAgente(a, m.codigo)), ...avulsos.map(a => linhaAvulso(a, m.codigo))];
      const dentro = orq ? [linhaAgente(orq, m.codigo), ...(filhos.length ? [ramo('', ...filhos)] : [])] : filhos;
      return dentro.length ? [topo, ramo(m.nome, ...dentro)] : [topo];
    }

    function titulo(quantas: number, algumaAberta: boolean) {
      const h2 = novo('h2', 'rotulo', 'Missões ');
      h2.append(novo('span', 'quantos', String(quantas)));
      const b = botao('botao-icone', 'todas', icone(algumaAberta ? 'recolherTudo' : 'abrirTudo', 14));
      nomear(b, algumaAberta ? 'Recolher todas as missões' : 'Abrir todas as missões');
      b.dataset.todas = algumaAberta ? '' : '1';
      const secao = novo('div', 'secao');
      secao.append(h2, b);
      return secao;
    }

    function marcar() {
      for (const b of rolo.querySelectorAll<HTMLElement>('.agente:not(.perguntas)'))
        if (b.dataset.id === selecionado) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
    }

    const codigos = () => [
      ...ultima[0].missoes.map(m => m.codigo),
      ...(ultima[0].avulsos?.some(a => !a.missao) ? ['M0'] : []),
    ];

    /** Redesenha se algo mudou: igual não redesenha, para não engolir um clique em andamento. */
    function desenhar(estado: EstadoLateral, vista: string) {
      ultima = [estado, vista];
      const missoes = MissoesLista.ordenar(estado.missoes, estado.caminho);
      const v = montarLateral(missoes, vista, vivo, estado.avulsos, aberta);
      const arquivadas = estado.arquivadas ?? [];
      verArquivadas &&= arquivadas.length > 0; // sem nenhuma, a seção some e volta recolhida
      const nomes = arquivadas.map(m => [m.codigo, m.nome, m.guardavel]);
      const json = JSON.stringify([v, vista, recolhida, [...MissoesLista.fixadas()], nomes, verArquivadas]);
      if (json === desenhado) return;
      desenhado = json;
      const rolagem = rolo.scrollTop;
      const comFoco = rolo.contains(document.activeElement);
      redesenhar(rolo, () => {
        rolo.replaceChildren();
        if (v.precisam.length || v.perguntas.length || v.decisoes.length) {
          const caixa = rolo.appendChild(novo('div', 'precisam'));
          caixa.append(novo('h2', 'rotulo', 'Precisa de você'));
          caixa.append(
            ...v.decisoes.flatMap(cartaoDecisao),
            ...v.perguntas.map(p => linhaPerguntas(p, p.em)),
            ...v.precisam.map(cartaoAgente),
          );
        }
        if (v.missoes.length) rolo.append(titulo(v.missoes.length, codigos().some(aberta)));
        rolo.append(...v.missoes.flatMap(m => blocoMissao(m, vista)));
        if (v.soltos) {
          const { abertos, dentro } = v.soltos;
          rolo.append(linhaSemMissao(abertos, !!dentro, vista === 'M0'));
          if (dentro) rolo.append(ramo('Sem missão', ...dentro.map(a => linhaAvulso(a, 'M0'))));
        }
        const alternar = () => {
          verArquivadas = !verArquivadas;
          desenhar(...ultima);
        };
        if (arquivadas.length)
          rolo.append(MissoesLista.secao(arquivadas, verArquivadas, alternar, aoTrazer, itensArquivada));
        marcar();
        lugar.desenhar(rolo);
      });
      rolo.scrollTop = rolagem;
      // a linha que tinha o teclado saiu (arquivada): ele fica na lista
      if (comFoco && !rolo.contains(document.activeElement)) focar();
    }

    rolo.addEventListener('mouseover', e => {
      const b = (e.target as HTMLElement).closest('button');
      const dica = b && dicas.get(b);
      if (dica) b.title = dica();
    });
    rolo.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const { id, missao, abre, todas, menu, fechar } = b.dataset;
      if (fechar !== undefined) {
        if (e.detail < 2) aoFechar(fechar); // o 2º de um duplo clique cairia no × do de baixo
      } else if (menu !== undefined) {
        const m = ultima[0].missoes.find(x => x.codigo === menu);
        if (m) Pecas.menu(b, itensMenu(m));
      } else if (todas !== undefined) abrir(codigos(), !!todas);
      else if (abre !== undefined) abrir([abre], !aberta(abre));
      // detail 2 = duplo clique; o evento dblclick se perderia se o primeiro clique redesenhasse a lista
      else if (id !== undefined && e.detail === 2) aoAmpliar(id);
      else if (missao !== undefined) aoEscolher(missao, id ?? null);
    });
    /** Para cima e para baixo, de linha em linha; para os lados, abre e fecha a missão, como numa árvore. */
    rolo.addEventListener('keydown', e => {
      if (!/^Arrow/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
      const todas = '.agente, .missao, .arquivadas button';
      const linhas = [...rolo.querySelectorAll<HTMLElement>(todas)].filter(b => b.offsetParent);
      const foco = document.activeElement;
      // a setinha, o "⋯" e o × são da linha em que estão
      const i = linhas.findIndex(b => b === foco || b.closest('.missao-linha, .avulso-linha')?.contains(foco));
      const { missao = '' } = linhas[i]?.dataset ?? {};
      const daMissao = linhas[i]?.classList.contains('missao');
      e.preventDefault();
      if (e.key === 'ArrowDown') linhas[i + 1]?.focus();
      else if (e.key === 'ArrowUp') linhas[i - 1]?.focus();
      else if (recolhida || i < 0) return;
      else if (e.key === 'ArrowRight' && daMissao)
        if (aberta(missao)) linhas[i + 1]?.focus();
        else abrir([missao], true);
      else if (e.key === 'ArrowLeft')
        if (!daMissao) linhas.find(b => b.matches('.missao') && b.dataset.missao === missao)?.focus();
        else if (aberta(missao)) abrir([missao], false);
    });

    /** Leva o teclado para a lista: a quem está em foco ou, com a missão fechada, a ela. */
    function focar() {
      const atual = (de: string) => rolo.querySelector<HTMLElement>(`${de}[aria-current]`);
      (atual('.agente') ?? atual('.missao') ?? rolo.querySelector('button'))?.focus();
    }

    return {
      desenhar,
      lugar,
      /** Destaca o agente cujo painel esta em foco. */
      selecionar(id: string) {
        selecionado = id;
        marcar();
      },
      focar,
      recolhida: () => recolhida,
      /** Recolhe ou abre a lateral. */
      alternar() {
        recolhida = !recolhida;
        window.localStorage.setItem(CHAVE, recolhida ? '1' : '0');
        raiz.classList.toggle('recolhida', recolhida);
        desenhar(...ultima);
      },
    };
  },
};
Object.assign(window, { Lateral });
