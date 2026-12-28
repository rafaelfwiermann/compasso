// O menu "⋯" da missão, o mesmo na barra e na lateral, e o que ele pede: Informações (na aba Missão), renomear (na própria
// linha), arquivar (missoes-lista.ts), copiar o código e reorganizar a tela. Também diz as linhas de Informações e desenha a
// frente com as etapas, para o painel Missão (lado.ts) e o Histórico. Script comum (sem import), depois de abrir.js e
// antes de lado.js; os estilos da frente estão em lado.css.

type FrenteContada = ReturnType<typeof montarFrentes>['abertas'][number];
type PonteMenu = Pick<import('../comum/ipc').Ponte, 'aoConfig' | 'aoErro' | 'renomearMissao' | 'arquivarMissao'> &
  Partial<Pick<import('../comum/ipc').Ponte, 'reorganizarTela' | 'aoF5'>>; // o lado principal antigo não os tem

/** O que só o renderer sabe fazer. */
interface AcoesMenu {
  /** A tela tem o processo do agente de pé. */
  vivo(id: string): boolean;
  /** Vai à aba Missão da conversa, nas informações. */
  informacoes(missao: string): void;
  /** O campo e a nota na lateral (lateral-lugar.ts). */
  lugar: ReturnType<typeof LateralLugar.criar>;
  ver(missao: string): void;
  /** A missão à vista. */
  aVista(): string;
  mapa(missao: string): void;
  /** Os itens que abrem um terminal nela (abrir.ts). */
  abrirTerminal(missao: string): ItemMenu[];
  guardarTime(missao: string): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** A ordem das missões mudou (fixar). */
  redesenhar(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const MenuMissao = (() => {
  const RENOMEAR_MS = 8000;

  /** Ícone e cor de cada situação de etapa; os traços são os dos agentes. 'conferir' é a vez do orquestrador. */
  const ETAPAS: Record<EtapaTela['situacao'], [Traco, string]> = {
    'a fazer': ['abrindo', 'sit-abrindo'],
    andando: ['trabalhando', 'sit-trabalhando'],
    travou: ['falhou', 'sit-falhou'],
    'esperando você': ['precisa', 'sit-precisa'],
    conferir: ['orquestrador', 'sit-trabalhando'],
    feita: ['entregou', 'sit-entregou'],
    cancelada: ['encerrado', 'sit-encerrado'],
  };
  /** Etapas em que o clique vai ao painel de quem está nela. */
  const VAI: EtapaTela['situacao'][] = ['andando', 'travou', 'esperando você'];

  function linhaEtapa(e: EtapaTela, m: MissaoTela, escolher?: AcoesLado['escolher']) {
    const { h, icone } = Pecas;
    const [traco, cor] = ETAPAS[e.situacao];
    const quem = escolher && VAI.includes(e.situacao) ? m.agentes.find(a => a.id === e.agente) : undefined;
    const dentro = [
      icone(traco, 12, cor),
      h('span', { class: 'oculto' }, `${e.situacao}: `),
      h('span', { class: e.situacao === 'cancelada' ? 'lado-etapa cancelada' : 'lado-etapa' }, e.nome),
      quem && h('span', { class: 'codigo' }, quem.codigo),
    ];
    const titulo = `${e.codigo} ${e.nome}: ${e.situacao}`;
    if (!quem) return h('div', { title: titulo }, dentro);
    const ir = () => escolher!(m.codigo, quem.id);
    return h('button', { type: 'button', title: titulo, 'data-k': `e ${e.codigo}`, onclick: ir }, dentro);
  }
  const etapas = (f: FrenteTela, m: MissaoTela, escolher?: AcoesLado['escolher']) =>
    f.etapas.length > 0 &&
    Pecas.h(
      'ol',
      null,
      f.etapas.map(e => Pecas.h('li', null, linhaEtapa(e, m, escolher))),
    );

  /** escolher: o clique numa etapa vai a quem está nela. Sem ele, só a linha da frente, sem as etapas. */
  function frente(f: FrenteContada, m: MissaoTela, escolher?: AcoesLado['escolher']) {
    const { h } = Pecas;
    const situacao = situacaoFrente(f);
    return h(
      'div',
      { class: `lado-frente ${escolher ? '' : 'guardada'}` },
      h(
        'h3',
        null,
        h('span', null, `${f.codigo} ${f.nome}`),
        situacao && Pecas.etiqueta(situacao),
        h('span', { class: 'quantos', title: 'etapas feitas' }, `${f.feitas}/${f.total}`),
      ),
      escolher && etapas(f, m, escolher),
    );
  }

  /** O que se consulta de uma missão e a aba Missão ainda não mostra: o orquestrador, as frentes e as perguntas estão nela. */
  function informacoes(m: MissaoTela, vivo: (id: string) => boolean): [string, string][] {
    const ajudantes = m.agentes.filter(a => a.papel === 'ajudante');
    const conta = (v: Visual) => String(ajudantes.filter(a => visual(a) === v).length);
    const resumo = resumoMissao(m, vivo);
    return [
      ['Código', m.codigo],
      ['Situação', m.aberta ? 'aberta' : 'fechada'],
      ['Agentes abertos', String(resumo.abertos)],
      ...(resumo.naFila ? [['Na fila', String(resumo.naFila)] as [string, string]] : []),
      ['Ajudantes que entregaram', conta('entregou')],
      ['Ajudantes que falharam', conta('falhou')],
    ];
  }

  function criar(ponte: PonteMenu, acoes: AcoesMenu) {
    const { h } = Pecas;
    let f5Reorganiza = true;
    let renomeando: { missao: string; nome: string; prazo: ReturnType<typeof setTimeout> } | undefined;
    let editando: { codigo: string; nome: string } | undefined; // o campo aberto na lateral, e o nome de quando abriu
    let estado: EstadoSeparado | undefined;

    /** O F5 e o item do menu. A recarga guarda o que se vê, menos o digitado numa janela aberta ou no nome da missão. */
    function reorganizar() {
      if (!ponte.reorganizarTela) return acoes.avisar(Lado.REABRIR, 8000, 'erro');
      if (editando || document.querySelector('dialog[open]'))
        return acoes.avisar(
          'Não reorganizei, para não perder o que você está escrevendo. Termine ou desista, e aperte de novo.',
          8000,
          'erro',
        );
      ponte.reorganizarTela();
    }
    ponte.aoF5?.(reorganizar);
    ponte.aoConfig(c => (f5Reorganiza = c?.f5_reorganiza !== false));

    const copiar = async (texto: string) =>
      (await copiarConferido(texto))
        ? acoes.avisar(`${texto} copiado`, 1500)
        : acoes.avisar(`Não consegui copiar. O código da missão é ${texto}.`, 8000, 'erro');

    /** Para onde o teclado volta ao sair do campo: de onde veio; se aquilo sumiu, à linha da missão. */
    function voltarDoCampo(volta: HTMLElement | null, codigo: string) {
      volta?.focus();
      if (document.activeElement !== volta) acoes.lugar.focar(codigo);
    }
    function largarCampo() {
      if (!editando) return;
      const { codigo } = editando;
      editando = undefined;
      acoes.lugar.campo(codigo, null);
    }

    /** O nome vira campo na linha da lateral: Enter renomeia, Esc ou o × desistem. */
    function renomear(m: MissaoTela) {
      largarCampo();
      const volta = document.activeElement as HTMLElement | null;
      const campo = h('input', {
        type: 'text',
        value: m.nome,
        maxlength: 200,
        'aria-label': `Novo nome da ${m.codigo}. Enter renomeia, Esc desiste.`,
        'data-k': `nome ${m.codigo}`,
      });
      const erro = h('p', { class: 'p-erro', role: 'alert' });
      const sair = () => {
        largarCampo();
        voltarDoCampo(volta, m.codigo);
      };
      const x = Pecas.botaoIcone('fechar', 'Desistir de renomear', sair, { 'data-k': `desistir ${m.codigo}` });
      const caixa = h(
        'div',
        {
          class: 'lateral-campo p-tela',
          onkeydown: (e: KeyboardEvent) => {
            e.stopPropagation(); // as setas são do texto, e não da lista
            if (e.key === 'Escape') {
              e.preventDefault();
              return sair();
            }
            if (e.key !== 'Enter' || e.target !== campo || e.isComposing) return;
            e.preventDefault();
            const novo = campo.value.trim();
            erro.textContent = novo ? '' : 'Escreva um nome para a missão.';
            campo.toggleAttribute('aria-invalid', !novo);
            if (!novo) return;
            sair();
            if (novo !== m.nome) mandarNome(m.codigo, novo);
          },
        },
        campo,
        x,
        erro,
      );
      editando = { codigo: m.codigo, nome: m.nome };
      acoes.lugar.campo(m.codigo, caixa);
      campo.focus();
      campo.select();
    }
    function mandarNome(codigo: string, novo: string) {
      if (!ponte.renomearMissao) return acoes.avisar(Lado.REABRIR, 8000, 'erro');
      clearTimeout(renomeando?.prazo);
      // lado principal antigo não conhece a mensagem: nada responde
      const prazo = setTimeout(() => {
        renomeando = undefined;
        acoes.avisar(Lado.REABRIR, 8000, 'erro');
      }, RENOMEAR_MS);
      renomeando = { missao: codigo, nome: novo, prazo };
      ponte.renomearMissao(codigo, novo);
    }
    function soltarRenomeio() {
      clearTimeout(renomeando?.prazo);
      renomeando = undefined;
    }
    const arquivamento = MissoesLista.arquivamento({
      ponte,
      lugar: acoes.lugar,
      vivo: acoes.vivo,
      estado: () => estado,
      ver: acoes.ver,
      aVista: acoes.aVista,
      avisar: acoes.avisar,
    });
    ponte.aoErro(() => {
      soltarRenomeio(); // o renderer já mostra a mensagem
      arquivamento.erro();
    });

    /** Fixar no topo (aparência, vale com qualquer servidor) e arquivar (só com servidor que sabe). */
    function itensLugar(m: MissaoTela): ItemMenu[] {
      const caminho = estado?.caminho ?? '';
      const fixar = () => {
        MissoesLista.fixar(caminho, m.codigo);
        acoes.redesenhar();
      };
      const arquivar = () => arquivamento.pedir(m, estado!.avulsos);
      const itens: ItemMenu[] = [
        { texto: MissoesLista.fixada(caminho, m.codigo) ? 'Soltar' : 'Fixar no topo', icone: 'fixar', fazer: fixar },
      ];
      if (estado?.arquiva && ponte.arquivarMissao)
        itens.push({ texto: 'Arquivar', icone: 'arquivar', fazer: arquivar });
      return itens;
    }

    /** Só com entrega pronta, que o servidor antigo não diz. */
    const itensTime = (m: MissaoTela): ItemMenu[] =>
      m.guardavel ? [{ texto: 'Guardar como time', icone: 'times', fazer: () => acoes.guardarTime(m.codigo) }] : [];

    return {
      /** O "⋯" de uma arquivada, que só tem isto. */
      itensTime,
      itens: (m: MissaoTela): ItemMenu[] => [
        { texto: 'Informações', icone: 'info', fazer: () => acoes.informacoes(m.codigo) },
        { texto: 'Ver no Mapa', icone: 'mapa', fazer: () => acoes.mapa(m.codigo) },
        { texto: 'Abrir terminal nesta missão', icone: 'terminal', filhos: () => acoes.abrirTerminal(m.codigo) },
        { texto: 'Renomear', icone: 'editar', fazer: () => renomear(m) },
        { texto: 'Copiar código', icone: 'duplicar', nota: m.codigo, fazer: () => copiar(m.codigo) },
        ...itensTime(m),
        ...itensLugar(m),
        {
          texto: 'Reorganizar a tela',
          icone: 'atualizar',
          nota: f5Reorganiza ? 'F5' : undefined,
          fazer: reorganizar,
        },
      ],
      estado(e: EstadoSeparado) {
        estado = e;
        arquivamento.estado(e);
        const dele = editando && e.missoes.find(m => m.codigo === editando!.codigo);
        if (editando && dele?.nome !== editando.nome) {
          acoes.avisar(
            dele
              ? `O nome da ${editando.codigo} mudou: nada foi feito.`
              : `A ${editando.codigo} saiu da lista: o nome não mudou.`,
          );
          largarCampo();
        }
        if (renomeando && e.missoes.some(m => m.codigo === renomeando!.missao && m.nome === renomeando!.nome))
          soltarRenomeio();
      },
    };
  }

  return { criar, frente, etapas, informacoes };
})();
