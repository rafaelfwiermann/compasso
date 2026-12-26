// A página "Skills e MCPs" das Configurações (config.ts): o que o Claude tem, a chave que desliga cada um só nas sessões do
// compasso e os MCPs que vão em todo ajudante. Quem lê, confere e guarda é o servidor; aqui só se mostra e se pede. Script
// comum (sem import), depois de pecas.js e extras-regras.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigExtras = (() => {
  type Item = import('../comum/extras').ItemExtra;
  type Lista = import('../comum/extras').Extras;
  type Aba = ReturnType<typeof ExtrasRegras.aba>;
  type Pedido = import('../comum/extras').PedidoExtras;
  type Resposta = import('../comum/ipc').ParaRenderer['extras'][0];
  type Tipo = Item['tipo'];
  type Campo = 'ligado' | 'todo_ajudante';

  const AJUSTE = 'Skills, agents, plugins e MCPs do Claude';
  const categoria: CategoriaConfig = {
    id: 'extras',
    grupo: 'IAs e contas',
    nome: 'Skills e MCPs',
    curta: 'skills, agents, plugins e MCPs',
    icone: 'extras',
    frase: 'Desligar aqui vale só nas sessões do compasso, nos próximos terminais: os arquivos do Claude não mudam.',
    ajustes: [[AJUSTE, 'habilidades agentes pacotes servidores ligar desligar todo ajudante claude']],
  };

  const R = ExtrasRegras;
  const LIMITE = 20; // por grupo, antes do "Mostrar mais"
  const { ABAS, PARTE, antesDoArroba, nomeDe, tamanho, simples } = R;

  /** abrir: as páginas de Ajudantes (na chave dos MCPs) e de Quem faz cada tarefa. */
  function criar(aoAparecer: (sumiu: boolean) => void, abrir: { ajudantes(): void; tabela(): void }) {
    const { h, icone, botao, etiqueta } = Pecas;
    let lista: Lista | null = null;
    let lendo = false;
    let falhaLer = '';
    let pasta: string | null = null; // '': a Home; null: a página ainda não disse
    let aba: Tipo = 'skill';
    let daConfig = ''; // o que das Configurações muda a lista
    // a chave clicada mostra o valor pedido até a última resposta dela; n: quantos pedidos ainda sem resposta
    const pendentes = new Map<string, { valor: boolean; n: number }>();
    const falhas = new Map<string, string>(); // por chave: por que não mudou
    let religando: Set<string> | null = null; // "Ligar todos" em curso: o que já foi pedido
    let linhas = new Map<string, string[]>(); // skill -> as linhas de Quem faz cada tarefa que a pedem
    const abertos = new Set<string>();
    const fechados = new Set(ABAS.map(a => `${a.tipo}:claude`));
    const inteiros = new Set<string>(); // grupos sem o corte
    let semResposta: ReturnType<typeof setTimeout>;
    let contador = 0;

    const doItem = (i: Item) => `${i.tipo}:${i.nome}`;
    const valor = (i: Item, campo: Campo) => pendentes.get(`${campo}:${doItem(i)}`)?.valor ?? !!i[campo];
    const desligados = () =>
      (lista?.itens ?? []).filter(i => !i.preso && !i.desligado_no_claude && !valor(i, 'ligado'));

    // ---------- pedidos
    function armar() {
      clearTimeout(semResposta);
      if (!lendo && !pendentes.size) return;
      // lado principal antigo descarta o pedido sem responder. A fila é de um por vez, com 25 s cada
      semResposta = setTimeout(() => {
        lendo = false;
        pendentes.clear();
        religando = null;
        falhaLer = 'Sem resposta: feche e abra o compasso.';
        desenhar();
      }, 60000);
    }
    function pedir(p: Pedido) {
      ponte.extras?.(p);
      armar();
    }
    function ler(atualizar = false) {
      if (!ponte.extras || lendo) return;
      lendo = true;
      falhaLer = '';
      falhas.clear();
      pedir({ tipo: 'ler', atualizar });
      desenhar();
    }
    function mudar(i: Item, campo: Campo, v: boolean) {
      const chave = `${campo}:${doItem(i)}`;
      const p = pendentes.get(chave) ?? { valor: v, n: 0 };
      p.valor = v;
      p.n++;
      pendentes.set(chave, p);
      falhas.delete(chave);
      pedir({ tipo: 'mudar', item: i.tipo, nome: i.nome, campo, valor: v });
    }
    /** Religar um plugin destrava o que veio dele, que pode ter a própria chave desligada: vai em rodadas. */
    function religar() {
      if (!religando) return;
      const falta = desligados().filter(i => !religando!.has(doItem(i)));
      for (const i of falta) {
        religando.add(doItem(i));
        mudar(i, 'ligado', true);
      }
      if (falta.length) return;
      religando = null;
      avisarLeitor(falhas.size ? 'Nem tudo ligou: veja o motivo em cada um.' : 'Tudo ligado de novo.');
    }
    function receber(r: Resposta) {
      if (!r) {
        lista = null;
        lendo = false;
        pendentes.clear();
      } else {
        const p = r.pedido;
        if (p.tipo === 'ler') lendo = false;
        const chave = p.tipo === 'mudar' ? `${p.campo}:${p.item}:${p.nome}` : '';
        const pendente = pendentes.get(chave);
        if (pendente && --pendente.n <= 0) pendentes.delete(chave);
        if ('ok' in r) {
          lista = r.ok;
          falhaLer = '';
        } else if (chave) falhas.set(chave, r.erro);
        else falhaLer = r.erro;
        if (!pendentes.size) religar();
      }
      armar();
      const some = !r;
      const mudou = categoria.oculta !== some;
      categoria.oculta = some;
      desenhar();
      if (mudou) aoAparecer(some);
    }

    // ---------- a página
    const busca = h('input', {
      type: 'search',
      placeholder: 'Buscar por nome ou assunto',
      'aria-label': 'Buscar skills, agents, plugins e MCPs',
      oninput: () => desenhar(),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !busca.value) return;
        e.preventDefault();
        busca.value = '';
        desenhar();
      },
    });
    const quando = h('span', { 'data-ha': 'sim' });
    const lido = h('span', { class: 'extras-quando' }, 'lido ', quando);
    const textoAtualizar = h('span', null, 'Atualizar');
    const atualizar = botao(
      textoAtualizar,
      () => {
        falhas.clear();
        ler(true);
      },
      '',
      {},
      'atualizar',
    );
    const escopo = h('p', { class: 'p-ajuda extras-escopo' });
    const recusa = h('p', { class: 'p-erro', role: 'alert' });
    const leitor = h('p', { class: 'oculto', role: 'status' });
    const avisarLeitor = (texto: string) => (leitor.textContent = texto);

    const trocar = (tipo: Tipo, focar = false) => {
      aba = tipo;
      desenhar();
      if (focar) daAba.get(tipo)!.botao.focus();
    };
    const daAba = new Map(
      ABAS.map(a => {
        const quantos = h('span', { class: 'quantos' });
        const falha = h(
          'span',
          { class: 'extras-falha' },
          icone('falhou', 12),
          h('span', { class: 'oculto' }, 'com falha'),
        );
        const b = h(
          'button',
          {
            type: 'button',
            role: 'tab',
            id: `extras-aba-${a.tipo}`,
            'aria-controls': 'extras-painel',
            onclick: () => trocar(a.tipo),
          },
          a.nome,
          quantos,
          falha,
        );
        return [a.tipo, { botao: b, quantos, falha }];
      }),
    );
    const abas = h(
      'div',
      {
        class: 'lado-abas',
        role: 'tablist',
        'aria-label': 'O que ver',
        onkeydown: (e: KeyboardEvent) => {
          const i = ABAS.findIndex(a => a.tipo === aba);
          const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ABAS.length - 1 }[e.key];
          if (n === undefined) return;
          e.preventDefault();
          trocar(ABAS[(n + ABAS.length) % ABAS.length].tipo, true);
        },
      },
      [...daAba.values()].map(a => a.botao),
    );
    const contaDesligados = h('span');
    const ligarTodos = botao(
      'Ligar todos',
      () => {
        if (religando) return;
        religando = new Set();
        religar();
        desenhar();
      },
      'liso',
    );
    const foraDaqui = h('div', { class: 'extras-desligados' }, contaDesligados, ligarTodos);
    const barra = h('div', { class: 'extras-abas' }, abas, foraDaqui);
    const painel = h('div', { id: 'extras-painel', role: 'tabpanel' });
    const pagina = h(
      'div',
      { class: 'extras' },
      h(
        'div',
        { class: 'extras-topo' },
        h('div', { class: 'config-busca', 'data-ajuste': AJUSTE }, icone('busca', 14), busca),
        lido,
        atualizar,
      ),
      escopo,
      recusa,
      barra,
      painel,
      leitor,
    );

    const chaveDe = (i: Item, campo: Campo, preso: string | undefined, props: Record<string, unknown>) =>
      h('input', {
        type: 'checkbox',
        role: 'switch',
        'data-k': `${campo}:${doItem(i)}`,
        checked: valor(i, campo),
        disabled: !!preso,
        onchange: (e: Event) => {
          mudar(i, campo, (e.target as HTMLInputElement).checked);
          desenhar();
        },
        ...props,
      });

    function linhaItem(i: Item) {
      const k = doItem(i);
      const nome = nomeDe(i);
      const ligado = valor(i, 'ligado');
      const id = `extras-item-${++contador}`;
      const dentro = i.tipo === 'plugin' ? lista!.itens.filter(o => o.plugin === i.nome).map(nomeDe) : [];
      const naTabela = i.tipo === 'skill' ? (linhas.get(i.nome) ?? []) : [];
      const doPlugin = i.plugin ? antesDoArroba(i.plugin) : '';
      const soAqui = lista!.itens.some(o => o.tipo === 'plugin' && o.nome === i.plugin && o.origem === 'projeto');
      const abre = !!(i.descricao || doPlugin || dentro.length || naTabela.length);
      const aberto = abre && abertos.has(k);
      const nota = (texto: FilhoPeca, classe = 'p-ajuda') => h('p', { class: classe }, texto);
      const notas = [
        i.preso && h('p', { class: 'p-ajuda', id: `${id}-preso` }, i.preso),
        i.desligado_no_claude && nota('Desligado no seu Claude. Ligado aqui, vale só nas sessões do compasso.'),
        i.fora_do_ajudante && nota('Nos ajudantes o compasso já desliga esta.'),
        !ligado &&
          naTabela.length > 0 &&
          nota(`Está em Quem faz cada tarefa (${naTabela.join(', ')}): ali ela abre assim mesmo.`),
        i.erro && nota(i.erro, 'p-erro'),
        (['ligado', 'todo_ajudante'] as const).map(campo => {
          const porque = falhas.get(`${campo}:${k}`);
          return porque && h('p', { class: 'p-erro', role: 'alert' }, `Não mudou: ${porque}`);
        }),
        i.tipo === 'mcp' &&
          h(
            'label',
            { class: 'extras-ajudante p-chave' },
            chaveDe(i, 'todo_ajudante', i.todo_ajudante_preso, { 'aria-label': `Abrir ${nome} em todo ajudante` }),
            h('span', null, 'Abrir em todo ajudante'),
            i.todo_ajudante_preso && h('span', { class: 'p-suave' }, i.todo_ajudante_preso),
          ),
        aberto && dentro.length > 0 && nota(`Traz ${dentro.join(', ')}.`),
        aberto &&
          (doPlugin || naTabela.length > 0) &&
          h(
            'div',
            { class: 'extras-acoes' },
            doPlugin && botao(`Ver o plugin ${doPlugin}`, () => verPlugin(i.plugin!), '', { 'data-k': `ver:${k}` }),
            naTabela.length > 0 && botao('Abrir Quem faz cada tarefa', abrir.tabela, '', { 'data-k': `tab:${k}` }),
          ),
      ];
      const texto = h(
        'span',
        { class: 'extras-texto' },
        h(
          'span',
          { class: 'extras-nome' },
          h('b', null, nome),
          doPlugin && h('span', { class: 'p-suave' }, `do plugin ${doPlugin}${soAqui ? ', só neste projeto' : ''}`),
          i.erro && etiqueta('não carregou', 'erro'),
        ),
        i.descricao && h('span', { class: 'extras-frase', title: !aberto && i.descricao }, i.descricao),
      );
      return h(
        'li',
        { class: ligado ? '' : 'extras-fora' },
        h(
          'div',
          { class: 'extras-linha' },
          abre
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'extras-abre',
                  'data-k': `abre:${k}`,
                  'aria-expanded': String(aberto),
                  onclick: () => {
                    if (!abertos.delete(k)) abertos.add(k);
                    desenhar();
                  },
                },
                icone('seta', 12),
                texto,
              )
            : h('div', { class: 'extras-abre' }, h('span', { class: 'extras-vao' }), texto),
          h('span', { class: 'extras-tamanho' }, tamanho(i.tokens)),
          h(
            'span',
            { class: 'p-chave' },
            chaveDe(i, 'ligado', i.preso, {
              'aria-label': `Usar ${nome} no compasso`,
              'aria-describedby': i.preso && `${id}-preso`,
            }),
          ),
        ),
        h('div', { class: 'extras-notas' }, notas),
      );
    }

    function verPlugin(nome: string) {
      const alvo = lista?.itens.find(i => i.tipo === 'plugin' && i.nome === nome);
      busca.value = '';
      if (alvo) {
        abertos.add(doItem(alvo));
        fechados.delete(`plugin:${alvo.erro ? 'erro' : alvo.origem}`);
        inteiros.add(`plugin:${alvo.erro ? 'erro' : alvo.origem}`);
      }
      trocar('plugin', true);
    }

    function grupo(g: ReturnType<typeof R.grupos>[number], buscando: boolean) {
      const k = `${aba}:${g.id}`;
      const aberto = buscando || !fechados.has(k);
      const corta = !buscando && !inteiros.has(k) && g.itens.length > LIMITE + 3;
      return h(
        'section',
        { class: 'extras-grupo', 'aria-label': g.titulo },
        h(
          'h2',
          null,
          h(
            'button',
            {
              type: 'button',
              class: 'extras-grupo-abre',
              'data-k': `grupo:${k}`,
              'aria-expanded': String(aberto),
              onclick: () => {
                if (!fechados.delete(k)) fechados.add(k);
                desenhar();
              },
            },
            icone('seta', 12),
            g.titulo,
            h('span', { class: 'quantos' }, g.itens.length),
          ),
          g.id === 'projeto' && h('span', { class: 'p-ajuda' }, 'vale só nele'),
        ),
        aberto &&
          h(
            'ul',
            { class: 'p-caixa extras-itens' },
            (corta ? g.itens.slice(0, LIMITE) : g.itens).map(linhaItem),
            corta &&
              h(
                'li',
                { class: 'extras-mais' },
                botao(
                  `Mostrar mais ${g.itens.length - LIMITE}`,
                  () => {
                    inteiros.add(k);
                    desenhar();
                    painel
                      .querySelector<HTMLElement>(`[data-k="${CSS.escape(`abre:${doItem(g.itens[LIMITE])}`)}"]`)
                      ?.focus();
                  },
                  'liso',
                  { 'data-k': `mais:${k}` },
                ),
              ),
          ),
      );
    }

    /** O que vai dentro da aba. achados: os itens de todas as abas que a busca acha. */
    function conteudo(a: Aba, achados: Item[]): FilhoPeca[] {
      const itens = achados.filter(i => i.tipo === a.tipo);
      const erro = lista!.erros[a.parte];
      const texto = busca.value.trim();
      const soma = lista!.itens.reduce(
        (n, i) => n + (i.tipo === 'skill' && valor(i, 'ligado') ? (i.tokens ?? 0) : 0),
        0,
      );
      const nenhum = a.feminino ? 'Nenhuma' : 'Nenhum';
      const outras = ABAS.filter(o => o !== a && achados.some(i => i.tipo === o.tipo));
      const soProntos = itens.every(i => i.origem === 'compasso' || i.origem === 'claude');
      return [
        h(
          'p',
          { class: 'p-ajuda extras-explica' },
          a.frase,
          a.tipo === 'skill' && soma > 0 && ` As ligadas ocupam ${tamanho(soma)} em cada terminal do Claude.`,
        ),
        a.tipo === 'mcp' &&
          h(
            'p',
            { class: 'p-ajuda extras-explica' },
            `“Abrir em todo ajudante” vale com “${ConfigAjudantes.MCPS}” ligada, em Ajudantes. `,
            botao('Abrir Ajudantes', abrir.ajudantes, 'liso', { 'data-k': 'ajudantes' }),
          ),
        erro &&
          h(
            'p',
            { class: 'p-erro extras-explica' },
            `Não deu para ler ${PARTE[a.parte]}: ${erro}. O resto está certo.`,
          ),
        texto &&
          !itens.length &&
          h(
            'div',
            { class: 'extras-vazio' },
            h('p', null, `${nenhum} ${a.um} com “${texto}”.`),
            h(
              'div',
              { class: 'extras-acoes' },
              outras.map(o =>
                botao(
                  `Ver em ${o.nome} (${achados.filter(i => i.tipo === o.tipo).length})`,
                  () => trocar(o.tipo, true),
                  '',
                  { 'data-k': `ver:${o.tipo}` },
                ),
              ),
              botao(
                'Limpar a busca',
                () => {
                  busca.value = '';
                  desenhar();
                  busca.focus();
                },
                'liso',
                { 'data-k': 'limpar' },
              ),
            ),
          ),
        !texto &&
          !erro &&
          soProntos &&
          h(
            'p',
            { class: 'extras-vazio' },
            `${nenhum} ${a.um} ${a.feminino ? 'sua' : 'seu'}. ${a.feminino ? 'As' : 'Os'} que você instalar no Claude ` +
              'aparecem aqui.',
          ),
        R.grupos(itens, a, pasta ?? '').map(g => grupo(g, !!texto)),
      ];
    }

    function desenhar() {
      const teveFoco = painel.contains(document.activeElement) || foraDaqui.contains(document.activeElement);
      textoAtualizar.textContent = lendo ? 'Atualizando…' : 'Atualizar';
      if (lendo) atualizar.setAttribute('aria-disabled', 'true');
      else atualizar.removeAttribute('aria-disabled');
      lido.hidden = !lista?.lido_em;
      if (lista?.lido_em) porTempo(quando, lista.lido_em);
      escopo.textContent =
        pasta === ''
          ? 'Sem projeto aberto, aparece só o que é seu. O de um projeto está nas Configurações dele.'
          : 'O que é seu vale em todos os projetos; o do projeto, só nele.';
      recusa.textContent = falhaLer && `${falhaLer.replace(/ Tente de novo\.$/, '')} Atualizar tenta de novo.`;
      barra.hidden = !lista;
      const a = R.aba(aba);
      painel.setAttribute('aria-labelledby', `extras-aba-${aba}`);
      const b = simples(busca.value.trim());
      const achados = (lista?.itens ?? []).filter(i => simples(`${i.nome} ${i.descricao ?? ''}`).includes(b));
      for (const x of ABAS) {
        const { botao: dela, quantos, falha } = daAba.get(x.tipo)!;
        const itens = achados.filter(i => i.tipo === x.tipo);
        dela.setAttribute('aria-selected', String(x === a));
        dela.setAttribute('tabindex', x === a ? '0' : '-1');
        quantos.textContent = String(itens.length);
        falha.hidden = !lista?.erros[x.parte] && !itens.some(i => i.erro);
      }
      const fora = desligados().length;
      foraDaqui.hidden = !fora && !religando;
      contaDesligados.textContent = `${fora} ${fora === 1 ? 'desligado' : 'desligados'} no compasso`;
      if (religando) ligarTodos.setAttribute('aria-disabled', 'true');
      else ligarTodos.removeAttribute('aria-disabled');
      redesenhar(painel, () =>
        painel.replaceChildren(
          ...(lista
            ? (conteudo(a, achados).flat().filter(Boolean) as Node[])
            : [h('p', { class: 'extras-vazio', role: 'status' }, lendo ? 'Lendo o que o Claude tem…' : '')]),
        ),
      );
      // quem tinha o teclado sumiu (o último "Ligar todos", um grupo): ele volta à aba
      const foco = document.activeElement;
      if (teveFoco && (!foco || foco === document.body || (foraDaqui.hidden && foraDaqui.contains(foco))))
        daAba.get(aba)!.botao.focus({ preventScroll: true });
    }

    ponte.aoExtras?.(receber);
    if (!ponte.aoExtras) categoria.oculta = true; // preload antigo
    ponte.aoTabela?.(r => {
      if (!r || !('ok' in r)) return;
      const { padrao, linhas: daTabela } = r.ok.tabela;
      const todas = [...daTabela.map(l => [l.titulo, l.skills] as const), ['padrão', padrao.skills] as const];
      linhas = new Map();
      for (const [titulo, skills] of todas)
        for (const s of Array.isArray(skills) ? (skills as string[]) : [])
          linhas.set(s, [...(linhas.get(s) ?? []), titulo]);
      desenhar();
    });
    desenhar();

    return {
      pagina: [pagina],
      /** Ao abrir as Configurações. O servidor guarda a leitura por 1 min. */
      ler: () => ler(),
      /** As travas dos MCPs saem das Configurações: mudou uma delas, a lista é pedida de novo. */
      pintar(c: ConfigServidor | null) {
        const agora = c ? `${c.ajudante_mcps_enxutos} ${c.memoria_ligada} ${c.claude_ligado}` : '';
        const mudou = !!daConfig && !!agora && agora !== daConfig;
        daConfig = agora || daConfig;
        if (mudou && lista) ler();
      },
      projeto(caminho: string) {
        if (pasta === caminho) return;
        pasta = caminho;
        desenhar();
      },
    };
  }

  return { categoria, criar };
})();
