// A missão à vista, como conversa ou como terminais: o controle da barra, o painel ao lado da conversa (Missão e Agentes),
// o menu "…" e a memória de como cada missão ficou. Nenhum terminal muda de lugar na página: a aba Agentes é a própria
// #paineis, mais estreita. Script comum (sem import), depois de abrir.js e conversa.js; os estilos estão em lado.css.

/** salto: nos terminais, vindo da conversa para responder ou olhar; o botão da barra leva de volta. */
type VistaMissao = 'terminais' | 'conversa' | 'salto';
/** '': o painel ao lado está fechado. */
type AbaLado = '' | 'missao' | 'agentes';
interface JeitoMissao {
  vista?: VistaMissao;
  aba?: AbaLado;
}
type ConfigTela = import('../comum/ipc').Config;
type PonteLado = Pick<import('../comum/ipc').Ponte, 'lerConfig' | 'aoConfig' | 'aoErro' | 'renomearMissao'> &
  Partial<Pick<import('../comum/ipc').Ponte, 'reorganizarTela' | 'aoF5'>>; // o lado principal antigo não os tem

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
  mapa(missao: string): void;
  abrirTerminal(): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Lado = (() => {
  const CHAVE = 'compasso.vistas';
  const LARGA = 1000; // px da janela em que o painel cabe sem espremer a conversa; o mesmo corte da barra (tema.css)
  const RENOMEAR_MS = 8000;
  /** Pedido que o lado principal antigo não conhece. */
  const REABRIR = 'Nada aconteceu: feche e abra o compasso para usar este botão.';

  /** Como a missão aparece na primeira vez. abrir: a configuração; sem ela (servidor antigo), terminais. Pura. */
  const comoAbre = (abrir: ConfigTela['abrir_missao_em'], deixei: VistaMissao | undefined): VistaMissao =>
    abrir === 'conversa' || (abrir === 'ultima' && deixei === 'conversa') ? 'conversa' : 'terminais';

  /** A aba guardada; sem nenhuma, Missão se a janela é larga. Aba que esta tela não conhece vira Missão. Pura. */
  const abaInicial = (guardada: string | undefined, larguraJanela: number): AbaLado =>
    guardada === undefined
      ? larguraJanela >= LARGA
        ? 'missao'
        : ''
      : guardada === '' || guardada === 'agentes'
        ? guardada
        : 'missao';

  const modelo = (a: AgenteTela) =>
    [
      a.modelo && a.modelo[0].toUpperCase() + a.modelo.slice(1),
      a.effort && `esforço ${Abrir.ESFORCO[a.effort] ?? a.effort}`,
    ]
      .filter(Boolean)
      .join(', ');

  function lerGuardado(onde: Storage): Record<string, JeitoMissao | undefined> {
    try {
      return JSON.parse(onde.getItem(CHAVE) ?? '{}') ?? {};
    } catch {
      return {}; // estragado: cada missão volta ao padrão
    }
  }

  function criar(
    ponte: PonteLado,
    conversa: ReturnType<typeof Conversa.criar>,
    grade: Pick<ReturnType<typeof Paineis.criar>, 'ver' | 'ampliar' | 'ampliados'>,
    acoes: AcoesLado,
  ) {
    const { h, icone, botao } = Pecas;
    const el = (id: string) => document.getElementById(id)!;
    const [barra, telaConversa, lado, topo, corpo, paineis, vazio] = [
      'vista-missao',
      'conversa',
      'lado',
      'lado-topo',
      'lado-missao',
      'paineis',
      'vazio',
    ].map(el);

    // desta janela, volta na recarga: as missões já vistas. O localStorage lembra depois de fechar, por projeto
    const vistas = lerGuardado(window.sessionStorage);
    const deixadas = lerGuardado(window.localStorage);
    let config: ConfigTela | null | undefined; // undefined: ainda não chegou; null: não há
    let estado: import('../comum/ipc').EstadoTela | undefined;
    let codigo = '';
    let naFrente = false;
    let desenhado = '';
    let renomeando: { missao: string; nome: string; prazo: ReturnType<typeof setTimeout> } | undefined;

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
      deixadas[lugar()] = { ...deixadas[lugar()], ...jeito, ...v };
      window.localStorage.setItem(CHAVE, JSON.stringify(deixadas));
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
        onclick: () => Pecas.menu(mais, itensMenu()),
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

    function itensMenu(): ItemMenu[] {
      const m = missao()!;
      return [
        { texto: 'Informações', fazer: () => informar(m) },
        { texto: 'Ver no Mapa', icone: 'mapa', fazer: () => acoes.mapa(m.codigo) },
        { texto: 'Abrir terminal nesta missão', icone: 'terminal', fazer: acoes.abrirTerminal },
        { texto: 'Renomear', icone: 'editar', fazer: () => renomear(m) },
        { texto: 'Copiar código', icone: 'duplicar', nota: m.codigo, fazer: () => copiar(m.codigo) },
        {
          texto: 'Reorganizar a tela',
          icone: 'atualizar',
          nota: config?.f5_reorganiza === false ? undefined : 'F5',
          fazer: reorganizar,
        },
      ];
    }
    /** O F5 e o item do menu. A recarga guarda o que se vê, menos o digitado numa janela aberta. */
    function reorganizar() {
      if (!ponte.reorganizarTela) return acoes.avisar(REABRIR, 8000, 'erro');
      if (document.querySelector('dialog[open]'))
        return acoes.avisar(
          'Não reorganizei, para não perder o que está na janela aberta. Feche-a e aperte de novo.',
          8000,
          'erro',
        );
      ponte.reorganizarTela();
    }
    ponte.aoF5?.(reorganizar);
    const copiar = (texto: string) =>
      navigator.clipboard.writeText(texto).then(
        () => acoes.avisar(`${texto} copiado`, 1500),
        () => acoes.avisar(`Não consegui copiar. O código da missão é ${texto}.`, 8000, 'erro'),
      );

    function informar(m: MissaoTela) {
      const orq = m.agentes.find(orquestradorAtual);
      const ajudantes = m.agentes.filter(a => a.papel === 'ajudante');
      const conta = (v: Visual) => String(ajudantes.filter(a => visual(a) === v).length);
      const { abertas, guardadas } = montarFrentes(m.frentes ?? []);
      const resumo = resumoMissao(m, acoes.vivo);
      const linhas: [string, string][] = [
        ['Código', m.codigo],
        ['Situação', m.aberta ? 'aberta' : 'fechada'],
        ['Orquestrador', orq ? [orq.codigo, modelo(orq), situacaoAgente(orq)].filter(Boolean).join(', ') : 'nenhum'],
        ['Agentes abertos', String(resumo.abertos)],
        ...(resumo.naFila ? [['Na fila', String(resumo.naFila)] as [string, string]] : []),
        ['Ajudantes que entregaram', conta('entregou')],
        ['Ajudantes que falharam', conta('falhou')],
        ['Frentes', `${abertas.length} em andamento, ${guardadas.length} paradas ou concluídas`],
        ['Perguntas abertas', String(perguntasAbertas(m)?.n ?? 0)],
      ];
      Pecas.janela(
        m.nome,
        Pecas.cartao(
          '',
          {},
          linhas.map(([n, v]) => Pecas.linha(n, '', v)),
        ),
        [],
        { 'data-cancelar': 'Fechar' },
      );
    }

    function renomear(m: MissaoTela) {
      const campo = h('input', { type: 'text', value: m.nome, maxlength: 200 });
      const erro = h('p', { class: 'p-erro', role: 'alert' });
      const fazer = () => {
        const novo = campo.value.trim();
        erro.textContent = novo ? '' : 'Escreva um nome para a missão.';
        if (!novo) campo.focus();
        if (!novo) return false;
        if (novo === m.nome) return;
        if (!ponte.renomearMissao) return acoes.avisar(REABRIR, 8000, 'erro');
        clearTimeout(renomeando?.prazo);
        // lado principal antigo não conhece a mensagem: nada responde
        const prazo = setTimeout(() => {
          renomeando = undefined;
          acoes.avisar(REABRIR, 8000, 'erro');
        }, RENOMEAR_MS);
        renomeando = { missao: m.codigo, nome: novo, prazo };
        ponte.renomearMissao(m.codigo, novo);
      };
      Pecas.janela('Renomear a missão', [Pecas.campo('Nome', campo), erro], [{ texto: 'Renomear', fazer }]);
      campo.select();
    }
    function soltarRenomeio() {
      clearTimeout(renomeando?.prazo);
      renomeando = undefined;
    }
    ponte.aoErro(soltarRenomeio); // o renderer já mostra a mensagem

    // ---------- painel ao lado
    const conta = h('span', { class: 'quantos' });
    const daAba = (qual: AbaLado, ...texto: (Node | string)[]) =>
      h('button', { type: 'button', role: 'tab', id: `aba-${qual}`, onclick: () => abrirAba(qual) }, texto);
    const abas = { missao: daAba('missao', 'Missão'), agentes: daAba('agentes', 'Agentes', conta) };
    const lista = h(
      'div',
      {
        class: 'lado-abas',
        role: 'tablist',
        'aria-label': 'Ao lado da conversa',
        onkeydown: (e: KeyboardEvent) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const para = e.key === 'Home' ? 'missao' : e.key === 'End' || aba() === 'missao' ? 'agentes' : 'missao';
          abrirAba(para);
          abas[para].focus();
        },
      },
      abas.missao,
      abas.agentes,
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
      const vivos = (m?.agentes ?? []).filter(x => !orquestradorAtual(x) && acoes.vivo(x.id)).length;
      const avulsos = (estado?.avulsos ?? []).filter(v => v.missao === codigo && v.vivo).length;
      conta.textContent = String(vivos + avulsos);
      if (vista() !== 'conversa' || a !== 'missao') return;
      const json = JSON.stringify(m ?? null);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      redesenhar(corpo, () => corpo.replaceChildren(...(m ? conteudoMissao(m) : [])));
    }

    function conteudoMissao(m: MissaoTela): HTMLElement[] {
      const orq = m.agentes.find(orquestradorAtual);
      const { abertas, guardadas } = montarFrentes(m.frentes ?? []);
      const perguntas = (m.perguntas ?? []).filter(p => !p.por);
      const nada = (t: string) => h('p', { class: 'lado-nada' }, t);
      const bloco = (titulo: string, ...dentro: HTMLElement[]) => h('section', null, h('h2', null, titulo), dentro);
      return [
        orq ? blocoOrquestrador(orq) : nada('Esta missão ainda não tem orquestrador.'),
        bloco(
          'Frentes',
          ...(m.frentes?.length
            ? [...abertas.map(f => linhaFrente(f, m, true)), ...guardadas.map(f => linhaFrente(f, m, false))]
            : [nada('Sem frentes ainda. Um assunto grande, dividido em etapas, aparece aqui.')]),
        ),
        bloco(
          'Perguntas abertas',
          ...(perguntas.length ? perguntas.map(linhaPergunta) : [nada('Nenhuma pergunta esperando você.')]),
        ),
      ];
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
        modelo(a) && h('p', { class: 'p-suave' }, modelo(a)),
        botao('Ver no terminal', () => acoes.terminal(a.id), '', { 'data-k': 'orq' }),
      );
    }
    /** etapas: guardada (parada ou concluída) é uma linha só. */
    function linhaFrente(f: ReturnType<typeof montarFrentes>['abertas'][number], m: MissaoTela, etapas: boolean) {
      const conta = h('span', { class: 'quantos', title: 'etapas feitas' }, `${f.feitas}/${f.total}`);
      const situacao = f.parada ? 'parada' : f.concluida ? 'concluída' : '';
      return h(
        'div',
        { class: `lado-frente ${etapas ? '' : 'guardada'}` },
        h('h3', null, h('span', null, `${f.codigo} ${f.nome}`), situacao && Pecas.etiqueta(situacao), conta),
        etapas &&
          f.etapas.length > 0 &&
          h(
            'ol',
            null,
            f.etapas.map(e => h('li', null, linhaEtapa(e, m))),
          ),
      );
    }
    /** O clique vai a quem está nela, como na lateral. */
    function linhaEtapa(e: EtapaTela, m: MissaoTela) {
      const [traco, cor] = ETAPAS[e.situacao];
      const quem = VAI.includes(e.situacao) ? m.agentes.find(a => a.id === e.agente) : undefined;
      const dentro = [
        icone(traco, 12, cor),
        h('span', { class: 'oculto' }, `${e.situacao}: `),
        h('span', { class: e.situacao === 'cancelada' ? 'lado-etapa cancelada' : 'lado-etapa' }, e.nome),
        quem && h('span', { class: 'codigo' }, quem.codigo),
      ];
      const titulo = `${e.codigo} ${e.nome}: ${e.situacao}`;
      return quem
        ? h(
            'button',
            {
              type: 'button',
              title: titulo,
              'data-k': `e ${e.codigo}`,
              onclick: () => acoes.escolher(m.codigo, quem.id),
            },
            dentro,
          )
        : h('div', { title: titulo }, dentro);
    }
    function linhaPergunta(p: import('../comum/ipc').PerguntaTela) {
      const vence = h('span', { class: 'tempo' });
      if (p.vence) porPrazo(vence, p.vence);
      return h('p', { class: 'lado-pergunta' }, h('b', null, p.codigo), ` ${p.texto} `, vence);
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
        if (renomeando && e.missoes.some(m => m.codigo === renomeando!.missao && m.nome === renomeando!.nome))
          soltarRenomeio();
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
      /** Os terminais aparecem: na largura toda ou na aba Agentes. */
      comTerminais: () => vista() !== 'conversa' || aba() === 'agentes',
      /** Ctrl+Shift+T. */
      alternar: () => ir(vista() === 'conversa' ? 'terminais' : 'conversa'),
      saltar: () => ir('salto'),
      mostrarAgentes: () => abrirAba('agentes'),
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
