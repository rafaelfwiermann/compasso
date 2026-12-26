// O bloco "Modelos" da página de uma IA nas Configurações: a lista do menu de abrir, com ordem, padrão e esforço; atualizar e
// adicionar pelo ID. A lista mora no servidor e chega pela config: daqui sai só a mudança. Script comum (sem import), depois
// de config-ia-campos.js.

type PedidoIaClaude = import('../comum/ia-claude').PedidoIaClaude;
type RespostaIaClaude = import('../comum/ia-claude').RespostaIaClaude;
type PedirIaClaude = (p: PedidoIaClaude) => Promise<RespostaIaClaude | null>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const ModelosDaIa = (() => {
  type Modelos = import('../comum/ia-claude').ModelosClaude;
  type Modelo = import('../comum/ia-claude').ModeloClaude;
  type Mudanca = import('../comum/ia-claude').MudancaModelos;
  const TITULO = 'Modelos';

  /**
   * Todos os ids com o modelo um lugar acima (-1) ou abaixo (1) entre os que estão no menu; null: já está na ponta. Quem
   * está fora da lista não conta como lugar. Pura.
   */
  function mover(lista: Modelo[], id: string, passo: 1 | -1): string[] | null {
    const dentro = lista.filter(m => !m.fora).map(m => m.id);
    const outro = dentro[dentro.indexOf(id) + passo];
    if (!outro) return null;
    return lista.map(m => (m.id === id ? outro : m.id === outro ? id : m.id));
  }

  /** O modelo padrão numa frase: "Opus, esforço alto". Pura. */
  function padraoPorExtenso(m: Modelos, curto: string): string {
    const p = m.lista.find(x => x.id === m.padrao);
    if (!p) return `o do seu ${curto}`;
    return p.effort ? `${p.nome}, esforço ${Abrir.ESFORCO[p.effort] ?? p.effort}` : p.nome;
  }

  /** O que dizer depois de atualizar a lista. Pura. */
  function resultado({ novos, conferida, aviso }: { novos: string[]; conferida: boolean; aviso: string }): string {
    const achou = novos.length
      ? `${novos.length > 1 ? 'Entraram' : 'Entrou'} no fim da lista: ${novos.join(', ')}.`
      : conferida
        ? 'Lista atualizada: nenhum modelo novo.'
        : '';
    return [achou, aviso].filter(Boolean).join(' ');
  }

  function criar(ia: PaginaIa, pedir: PedirIaClaude, ultimoPadrao: HTMLElement) {
    const { h, icone, botao, botaoIcone, cartao, etiqueta, linha, seletor } = Pecas;
    const { espera } = CamposIa;
    let m: Modelos | undefined;
    const andando = new Set<'atualizar' | 'adicionar'>();
    let fila: Promise<void> = Promise.resolve(); // as mudanças vão uma de cada vez, na ordem dos cliques
    let erro = { modelo: '', texto: '' }; // modelo '': do bloco

    const padrao = h('div');
    const lista = h('ol', { class: 'ia-modelos' });
    const lida = h('span', { class: 'p-ajuda' });
    const botaoAtualizar = h('span');
    const recado = h('p', { role: 'status', class: 'p-ajuda' });
    const falha = h('p', { role: 'alert', class: 'p-erro' });
    const ouvir = h('p', { role: 'status', class: 'oculto' });

    // ---------- adicionar pelo ID
    const erroId = h('p', { class: 'p-erro', role: 'alert' });
    const id = h('input', {
      type: 'text',
      placeholder: ia.porId?.exemplo,
      spellcheck: 'false',
      autocomplete: 'off',
      maxlength: 100,
      'aria-label': 'ID do modelo',
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        void adicionar();
      },
    });
    const botaoAdicionar = h('span');
    const porId =
      ia.porId &&
      h(
        'details',
        { class: 'ia-dobra' },
        h('summary', null, icone('seta', 14), 'Adicionar pelo ID'),
        linha('ID do modelo', ia.porId.ajuda, [id, botaoAdicionar]),
        erroId,
      );

    async function adicionar() {
      if (andando.has('adicionar')) return;
      andando.add('adicionar');
      erroId.textContent = '';
      id.removeAttribute('aria-invalid');
      pintar();
      const r = await pedir({ tipo: 'adicionar-modelo', id: id.value.trim() });
      andando.delete('adicionar');
      const nao = PedidosNumerados.recusa(r);
      erroId.textContent = nao;
      if (nao) id.setAttribute('aria-invalid', 'true');
      else if (r && 'ok' in r && r.pedido === 'adicionar-modelo') {
        id.value = '';
        recado.textContent = `${r.ok.nome} entrou no fim da lista.`;
      }
      pintar();
      id.focus();
    }

    async function atualizar() {
      andando.add('atualizar');
      erro = { modelo: '', texto: '' };
      recado.textContent = '';
      pintar();
      const r = await pedir({ tipo: 'atualizar-modelos' });
      andando.delete('atualizar');
      erro = { modelo: '', texto: PedidosNumerados.recusa(r) };
      if (r && 'ok' in r && r.pedido === 'atualizar-modelos') recado.textContent = resultado(r.ok);
      pintar();
    }

    /**
     * mudanca: calculada na hora de mandar, com a lista que o clique anterior deixou; null: não há o que mudar. dizer: para o
     * leitor de tela, quando dá certo. foco: o data-k que o recebe, se o de antes some.
     */
    function mudar(mudanca: () => Mudanca | null, modelo = '', dizer: () => string = () => '', foco = '') {
      fila = fila.then(async () => {
        const nova = mudanca();
        if (!nova) return;
        const r = await pedir({ tipo: 'modelos', mudanca: nova });
        erro = { modelo, texto: PedidosNumerados.recusa(r) };
        recado.textContent = '';
        if (!erro.texto) ouvir.textContent = dizer();
        pintar(erro.texto ? '' : foco);
      });
    }

    // ---------- a lista
    function acoes(x: Modelo, ehPadrao: boolean): FilhoPeca {
      const { nome } = x;
      if (x.fora)
        return botao(
          'Pôr de volta',
          () =>
            mudar(
              () => ({ modelo: x.id, fora: false }),
              x.id,
              () => `${nome} voltou.`,
              `mais:${x.id}`,
            ),
          '',
          {
            'data-k': `volta:${x.id}`,
            'aria-label': `Pôr ${nome} de volta`,
          },
        );
      const niveis = x.efforts?.length ? x.efforts : (ia.niveis ?? []);
      const effort = x.effort ?? '';
      const opcoes = ['', ...niveis, ...(effort && !niveis.includes(effort) ? [effort] : [])];
      const seta = (passo: 1 | -1) => {
        const ordem = () => {
          const nova = mover(m!.lista, x.id, passo);
          return nova && { ordem: nova };
        };
        const lugar = () => m!.lista.filter(y => !y.fora).findIndex(y => y.id === x.id) + 1;
        return botaoIcone(
          passo < 0 ? 'cima' : 'baixo',
          `${passo < 0 ? 'Subir' : 'Descer'} ${nome}`,
          // na ponta a seta desliga: o teclado passa para a outra
          () => mudar(ordem, x.id, () => `${nome} é o ${lugar()}º da lista.`, `${-passo}:${x.id}`),
          { 'data-k': `${passo}:${x.id}`, disabled: !ordem() },
        );
      };
      const mais: ItemMenu[] = ehPadrao
        ? [
            { titulo: 'Para tirar da lista, escolha outro padrão antes' },
            { texto: 'Deixar de ser o padrão', fazer: () => semPadrao(`mais:${x.id}`) },
          ]
        : [
            {
              texto: 'Tirar da lista',
              dica: 'Sai do menu de abrir terminal e continua aqui.',
              fazer: () =>
                mudar(
                  () => ({ modelo: x.id, fora: true }),
                  x.id,
                  () => `${nome} saiu da lista.`,
                  `volta:${x.id}`,
                ),
            },
          ];
      return [
        !ehPadrao &&
          botao(
            'Tornar padrão',
            () =>
              mudar(
                () => ({ padrao: x.id }),
                x.id,
                () => `${nome} é o padrão.`,
                `effort:${x.id}`,
              ),
            'liso',
            {
              'data-k': `padrao:${x.id}`,
              'aria-label': `Tornar ${nome} o padrão`,
            },
          ),
        opcoes.length > 1 &&
          seletor(
            opcoes.map(e => [e, `Esforço: ${Abrir.ESFORCO[e] ?? e}`]),
            effort,
            e => {
              const { value } = e.target as HTMLSelectElement;
              mudar(() => ({ modelo: x.id, effort: value }), x.id);
            },
            { 'data-k': `effort:${x.id}`, 'aria-label': `Esforço do ${nome}` },
          ),
        seta(-1),
        seta(1),
        h(
          'button',
          {
            type: 'button',
            class: 'p-botao-icone',
            title: `Mais opções do ${nome}`,
            'aria-label': `Mais opções do ${nome}`,
            'aria-haspopup': 'menu',
            'data-k': `mais:${x.id}`,
            onclick: (e: MouseEvent) => Pecas.menu(e.currentTarget as HTMLElement, mais),
          },
          h('span', { 'aria-hidden': 'true' }, '⋯'),
        ),
      ];
    }
    const semPadrao = (foco: string) =>
      mudar(
        () => ({ padrao: '' }),
        '',
        () => `O padrão é o do seu ${ia.curto}.`,
        foco,
      );

    function linhaDoModelo(x: Modelo, numero: number) {
      const ehPadrao = x.id === m!.padrao;
      return h(
        'li',
        { class: x.fora ? 'fora' : '' },
        h('span', { class: 'tempo' }, !x.fora && numero),
        h(
          'div',
          { class: 'ia-modelo' },
          h(
            'div',
            { class: 'p-titulo' },
            x.nome,
            (x.hoje || x.fixo) && h('span', { class: 'p-suave' }, x.fixo ? x.id : `hoje ${x.hoje}`),
            ehPadrao && etiqueta('Padrão', 'claro'),
            x.fora && etiqueta('fora da lista'),
          ),
          x.frase && h('p', { class: 'p-ajuda' }, x.frase),
          erro.modelo === x.id && erro.texto && h('p', { class: 'p-erro', role: 'alert' }, erro.texto),
        ),
        h('div', { class: 'p-acoes' }, acoes(x, ehPadrao)),
      );
    }

    function pintar(foco = '') {
      bloco.hidden = !m;
      if (!m) return;
      const { lida_em: quando, versao } = m;
      lida.textContent = quando
        ? `Atualizada ${tempoDesde(quando)}${versao && `, com o ${ia.nome} ${versao}`}.`
        : 'Ainda não atualizada.';
      falha.textContent = erro.modelo ? '' : erro.texto;
      redesenhar(bloco, () => {
        padrao.replaceChildren(
          !m!.lista.length
            ? linha(
                'A lista ainda está vazia',
                `Atualize para escolher aqui os modelos do ${ia.curto}. Até lá, o menu abre com o que está no seu ${ia.curto}.`,
                null,
              )
            : linha(
                ['Modelo padrão: ', padraoPorExtenso(m!, ia.curto)],
                m!.padrao
                  ? 'É o que abre quando você não escolhe outro no menu.'
                  : `Você não escolheu nenhum: abre com o modelo que está no seu ${ia.curto}. Para mudar, use “Tornar padrão”.`,
                m!.padrao &&
                  botao(`Usar o do meu ${ia.curto}`, () => semPadrao('atualizar-modelos'), 'liso', {
                    'data-k': 'sem-padrao',
                  }),
              ),
        );
        lista.hidden = !m!.lista.length;
        let numero = 0;
        lista.replaceChildren(...m!.lista.map(x => linhaDoModelo(x, x.fora ? 0 : ++numero)));
        botaoAtualizar.replaceChildren(
          espera(
            'atualizar-modelos',
            ['Atualizar a lista', 'Atualizando…'],
            andando.has('atualizar'),
            atualizar,
            '',
            'atualizar',
          ),
        );
        botaoAdicionar.replaceChildren(
          espera('adicionar', ['Conferir e adicionar', 'Conferindo…'], andando.has('adicionar'), adicionar),
        );
      });
      // o controle que ele usou saiu ou desligou
      const solto = !document.activeElement || document.activeElement === document.body;
      if (foco && solto) [...bloco.querySelectorAll<HTMLElement>('[data-k]')].find(b => b.dataset.k === foco)?.focus();
    }

    const bloco = cartao(
      TITULO,
      { frase: 'O que aparece no menu de abrir terminal, nesta ordem.' },
      h('div', { class: 'ia-lista-topo' }, lida, botaoAtualizar),
      recado,
      falha,
      padrao,
      lista,
      ultimoPadrao,
      porId,
      ouvir,
    );
    bloco.dataset.ajuste = TITULO;

    return {
      bloco,
      /** undefined: o servidor não tem a lista. */
      mostrar(novos: Modelos | undefined) {
        m = novos;
        pintar();
      },
    };
  }

  /** "agora", "há 5 min". */
  const tempoDesde = (iso: string) => {
    const t = tempo(iso);
    return t === 'agora' ? t : `há ${t}`;
  };

  return { criar, mover, resultado, padraoPorExtenso, TITULO };
})();
