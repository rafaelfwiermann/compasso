// Um passo no formulário de workflow (workflow-editor.ts): a linha dele, que abre e fecha, e os campos. Não guarda nada: cada
// tecla vai para quem chamou. Script comum (sem import), depois de config-tabela-linha.js e workflow-editor-regras.js;
// abrir.js só é usado ao desenhar.

interface AcoesPasso {
  aberto: boolean;
  mais: boolean; // "Mais opções" aberto
  total: number; // quantos passos há
  erro(campo: string): string;
  /** redesenhar: a mudança mostra ou esconde outros campos. */
  escrever(campo: keyof PassoForm, valor: unknown, redesenhar?: boolean): void;
  abrir(): void;
  abrirMais(): void;
  mover(para: 1 | -1): void;
  duplicar(): void;
  tirar(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a workflow-editor.js
const EditorPasso = (() => {
  const valor = (e: Event) => (e.target as HTMLInputElement).value;
  const umaLinha = (s: string) => s.replace(/\s*\n\s*/g, ' '); // o servidor pede uma linha só: a quebra colada vira espaço
  const nomeDe = (p: PassoForm, i: number) => p.nome.trim() || `passo ${i + 1}`;

  /** O que se vê com o passo fechado. */
  function resumo(p: PassoForm, i: number): HTMLElement[] {
    const { h, icone, etiqueta } = Pecas;
    return [
      icone('seta', 12),
      h('span', { class: 'wf-numero' }, i + 1),
      h(
        'span',
        { class: 'wf-ed-nome' },
        h('b', null, p.nome.trim() || 'sem nome'),
        i > 0 && p.junto && etiqueta('junto com o anterior'),
        p.parar && etiqueta('para e pergunta'),
      ),
    ];
  }

  function linha(p: PassoForm, i: number, a: AcoesPasso): HTMLElement {
    const { h, botaoIcone } = Pecas;
    const nome = nomeDe(p, i);
    const mais: HTMLButtonElement = h(
      'button',
      {
        type: 'button',
        class: 'p-botao-icone',
        'data-k': `acoes:${p.id}`,
        title: 'Mais ações',
        'aria-label': `Mais ações de ${nome}`,
        'aria-haspopup': 'menu',
        onclick: () =>
          Pecas.menu(mais, [
            ...(a.total < EditorRegras.MAX.passos
              ? [{ texto: 'Duplicar o passo', icone: 'duplicar' as const, fazer: a.duplicar }]
              : []),
            { texto: 'Tirar o passo', icone: 'apagar', fazer: a.tirar },
          ]),
      },
      h('span', { 'aria-hidden': 'true' }, '⋯'),
    );
    const seta = (para: 1 | -1, pode: boolean) =>
      botaoIcone(para < 0 ? 'cima' : 'baixo', `${para < 0 ? 'Subir' : 'Descer'} ${nome}`, () => a.mover(para), {
        'data-k': `${para < 0 ? 'cima' : 'baixo'}:${p.id}`,
        disabled: !pode,
      });
    return h(
      'li',
      { class: 'p-caixa wf-ed-passo', 'data-passo': p.id },
      h(
        'div',
        { class: 'wf-ed-topo' },
        h(
          'button',
          {
            type: 'button',
            class: 'wf-ed-abre',
            'data-k': `abre:${p.id}`,
            'aria-expanded': String(a.aberto),
            onclick: a.abrir,
          },
          resumo(p, i),
        ),
        seta(-1, i > 0),
        seta(1, i < a.total - 1),
        mais,
      ),
      a.aberto && formulario(p, i, a),
    );
  }

  function formulario(p: PassoForm, i: number, a: AcoesPasso): HTMLElement {
    const { h, campo, seletor } = Pecas;
    const k = (c: string) => ({ 'data-k': `${c}:${p.id}` });
    const texto = (c: 'faz' | 'pronto', rows: number) =>
      h('textarea', {
        ...k(c),
        rows,
        value: p[c],
        oninput: (e: Event) => a.escrever(c, valor(e)),
        // pelo Tab, o navegador só garante a linha do cursor, e o resto da caixa ficaria atrás da barra do pé
        onfocus: (e: Event) => (e.target as HTMLElement).scrollIntoView({ block: 'nearest' }),
      });
    return h(
      'div',
      { class: 'wf-ed-form' },
      campo('Nome do passo', entrada(p, 'nome', a), {
        erro: a.erro('nome'),
        ajuda: 'O resultado, como você quer ver na lateral. Exemplo: Vendas somadas.',
      }),
      campo('O que fazer', texto('faz', 4), {
        erro: a.erro('faz'),
        opcional: true,
        ajuda: 'O ajudante lê isto. Em branco, ele recebe só o nome do passo.',
      }),
      campo('Pronto quando', texto('pronto', 3), {
        erro: a.erro('pronto'),
        ajuda: 'O que se olha para saber que acabou, um por linha. Exemplo: o total bate com a planilha.',
      }),
      campo(
        'Quem faz',
        seletor(
          [
            ['', 'Um ajudante'],
            ['orquestrador', 'O orquestrador'],
          ],
          p.quem,
          e => a.escrever('quem', valor(e), true),
          k('quem'),
        ),
        { erro: a.erro('quem') },
      ),
      pausa(p, a),
      maisOpcoes(p, i, a),
    );
  }

  const entrada = (p: PassoForm, c: 'nome' | 'pausa' | 'para_cada' | 'entrega', a: AcoesPasso) =>
    Pecas.h('input', {
      type: 'text',
      'data-k': `${c}:${p.id}`,
      value: p[c],
      oninput: (e: Event) => a.escrever(c, umaLinha(valor(e))),
    });

  const pausa = (p: PassoForm, a: AcoesPasso) =>
    Pecas.h(
      'div',
      { class: 'wf-ed-grupo' },
      Pecas.chave(
        'Parar e me perguntar',
        p.parar,
        ligado => {
          if (ligado && !p.pausa.trim()) a.escrever('pausa', EditorRegras.PAUSA);
          a.escrever('parar', ligado, true);
        },
        'Quando o passo acaba, nada segue sem o seu ok.',
        { 'data-k': `parar:${p.id}` },
      ),
      p.parar &&
        Pecas.campo('A pergunta que você vai ler', entrada(p, 'pausa', a), {
          erro: a.erro('pausa'),
          ajuda: 'Termina com "?".',
        }),
    );

  function maisOpcoes(p: PassoForm, i: number, a: AcoesPasso): HTMLElement {
    const { h, icone } = Pecas;
    return h(
      'div',
      { class: 'wf-ed-grupo' },
      h(
        'button',
        {
          type: 'button',
          class: 'wf-ed-abre',
          'data-k': `mais:${p.id}`,
          'aria-expanded': String(a.mais),
          onclick: a.abrirMais,
        },
        icone('seta', 12),
        h(
          'span',
          { class: 'wf-ed-nome' },
          h('b', null, 'Mais opções'),
          !a.mais && h('span', { class: 'p-ajuda' }, EditorRegras.resumoMais(p, i)),
        ),
      ),
      a.mais && opcoes(p, i, a),
    );
  }

  /** O valor que veio do arquivo e não está na lista também entra, para não se perder. */
  const comAtual = (lista: [string, string][], atual: string): [string, string][] =>
    lista.some(([v]) => v === atual) ? lista : [...lista, [atual, atual]];

  function opcoes(p: PassoForm, i: number, a: AcoesPasso): HTMLElement {
    const { h, campo, seletor } = Pecas;
    const ESCOLHE: [string, string] = ['', 'O orquestrador escolhe'];
    const lista = (nome: string, c: 'area' | 'modelo' | 'effort', opcoes: [string, string][], ajuda = '') =>
      campo(
        nome,
        seletor(comAtual(opcoes, p[c]), p[c], e => a.escrever(c, valor(e)), { 'data-k': `${c}:${p.id}` }),
        { erro: a.erro(c), ajuda },
      );
    const modelos = Abrir.CLAUDE.modelos.filter(([v]) => v);
    const esforcos = Abrir.CLAUDE.efforts.filter(Boolean).map((e): [string, string] => [e, TabelaLinha.nomeEsforco(e)]);
    const doAjudante = p.quem !== 'orquestrador';
    return h(
      'div',
      { class: 'wf-ed-form' },
      lista(
        'Área',
        'area',
        Object.entries(WorkflowRegras.AREAS),
        'Em Banco e Registro, o compasso avisa se nada parar antes de gravar.',
      ),
      i > 0 && [
        Pecas.chave(
          'Junto com o passo anterior',
          p.junto,
          ligado => a.escrever('junto', ligado, true),
          'Os dois andam ao mesmo tempo, cada um com o seu ajudante.',
          { 'data-k': `junto:${p.id}`, 'aria-invalid': a.erro('junto') && 'true' },
        ),
        a.erro('junto') && h('p', { class: 'p-erro' }, a.erro('junto')),
      ],
      doAjudante
        ? [
            campo('Um ajudante para cada', entrada(p, 'para_cada', a), {
              erro: a.erro('para_cada'),
              opcional: true,
              ajuda: 'Exemplo: cada arquivo da pasta. Em branco, é um ajudante só.',
            }),
            h(
              'div',
              { class: 'tabela-par' },
              lista('Modelo', 'modelo', [ESCOLHE, ...modelos]),
              lista('Esforço', 'effort', [ESCOLHE, ...esforcos]),
            ),
          ]
        : h(
            'p',
            { class: 'p-ajuda' },
            'Modelo, esforço e "um ajudante para cada" só valem quando quem faz é um ajudante.',
          ),
      TabelaLinha.skills(p.id, p.skills, {
        erro: a.erro('skills'),
        ajuda: 'Digite o nome e tecle Enter. De plugin, use plugin:nome.',
        mudar: v => a.escrever('skills', v),
      }),
      campo('Entrega', entrada(p, 'entrega', a), {
        erro: a.erro('entrega'),
        opcional: true,
        ajuda: 'O que o passo deixa pronto. Exemplo: a planilha do mês.',
      }),
    );
  }

  return { linha, resumo, nomeDe };
})();
