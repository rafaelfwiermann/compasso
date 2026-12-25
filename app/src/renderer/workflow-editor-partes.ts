// Partes da página do editor de workflow (workflow-editor.ts): uma pergunta, a seção, o aviso do rascunho e a janela de quando
// o arquivo mudou por fora. Nada aqui guarda estado. Script comum (sem import), depois de workflow-passos.js e
// workflow-editor-regras.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a workflow-editor.js
const EditorPartes = (() => {
  interface AcoesPergunta {
    erro(campo: string): string | undefined;
    escrever(campo: 'pergunta' | 'padrao', valor: string): void;
    tirar(): void;
  }

  const entrada = (k: string, value: string, escrever: (v: string) => void) =>
    Pecas.h('input', {
      type: 'text',
      'data-k': k,
      value,
      oninput: (e: Event) => escrever((e.target as HTMLInputElement).value),
    });

  function pergunta(q: PerguntaForm, i: number, a: AcoesPergunta): HTMLElement {
    const { h, campo, botao } = Pecas;
    const caixa = (nome: string, k: 'pergunta' | 'padrao', opcional: boolean, ajuda: string) =>
      campo(
        nome,
        entrada(`${k}:${q.id}`, q[k], v => a.escrever(k, v)),
        { erro: a.erro(k), opcional, ajuda },
      );
    return h(
      'li',
      { class: 'p-caixa wf-ed-pergunta' },
      caixa(`Pergunta ${i + 1}`, 'pergunta', false, ''),
      caixa('Se você não responder', 'padrao', true, 'O que vale. Em branco, ele espera a sua resposta.'),
      botao(
        'Tirar',
        a.tirar,
        'liso',
        { 'data-k': `tirar:${q.id}`, 'aria-label': `Tirar a pergunta ${i + 1}` },
        'apagar',
      ),
    );
  }

  const secao = (titulo: string, frase: string, ...resto: FilhoPeca[]) => {
    const { h } = Pecas;
    return h(
      'section',
      { class: 'wf-ed-secao' },
      h('div', null, h('h2', null, titulo), h('p', { class: 'p-ajuda' }, frase)),
      resto,
    );
  };

  /** max: o que dizer quando não cabe mais; '' enquanto cabe. */
  const acrescentar = (texto: string, k: string, fazer: () => void, max: string) => {
    const { h, botao } = Pecas;
    return h(
      'div',
      { class: 'wf-acoes' },
      botao(texto, fazer, '', { 'data-k': k, disabled: !!max }, 'mais'),
      max && h('p', { class: 'p-ajuda' }, max),
    );
  };

  /** Na lista: o que ficou sem salvar quando o app fechou. de: a pasta do projeto dele, se não é a aberta. */
  function rascunho(titulo: string, de: string, continuar: () => void, descartar: () => void): HTMLElement {
    const { h, botao } = Pecas;
    const perguntar = () =>
      Pecas.confirmar(
        'Descartar o rascunho?',
        `O que você escreveu em "${titulo}" se perde.`,
        'Descartar',
        () => void setTimeout(descartar),
      );
    return h(
      'div',
      { class: 'p-caixa wf-ed-rascunho' },
      h(
        'div',
        null,
        h('b', null, `Rascunho por salvar: "${titulo}"`),
        de && h('p', { class: 'p-ajuda' }, `É do projeto em ${de}. Abra aquela pasta para continuar.`),
      ),
      h(
        'div',
        { class: 'p-acoes' },
        botao('Descartar', perguntar, 'liso', { 'data-k': 'descartar-rascunho' }),
        !de && botao('Continuar', continuar, '', { 'data-k': 'continuar' }),
      ),
    );
  }

  function diferenca(meu: RascunhoWorkflow, agora: WorkflowTela): FilhoPeca {
    const { h } = Pecas;
    if (!meu.form || agora.erros.length)
      return [
        h('b', null, 'O que está no arquivo agora'),
        h('pre', { class: 'wf-arquivo', tabindex: '0', 'aria-label': 'Arquivo' }, agora.texto),
      ];
    const m = WorkflowRegras.mudancas(agora, EditorRegras.campos(meu.form));
    if (!m.length) return h('p', null, 'Os passos são os mesmos. Só o texto do arquivo mudou.');
    return h(
      'div',
      { class: 'wf' },
      h('b', null, 'O que muda se você gravar por cima'),
      WorkflowPassos.mudancas(m, ['Lá agora', 'O seu']),
    );
  }

  /** agora: o que está gravado; undefined: não está mais. gravar aplica a mudança no rascunho e salva. */
  function mudouPorFora(
    meu: RascunhoWorkflow,
    agora: WorkflowTela | undefined,
    nomeLivre: string,
    gravar: (mudanca: Partial<RascunhoWorkflow>) => void,
  ) {
    const { h, janela } = Pecas;
    const depois = (m: Partial<RascunhoWorkflow>) => () => void setTimeout(() => gravar(m));
    if (!agora)
      return janela(
        'Este workflow não está mais aqui',
        h('p', null, `"${meu.nome}" foi apagado ou trocou de nome enquanto você editava. Nada foi salvo ainda.`),
        [{ texto: 'Salvar como novo', fazer: depois({ modo: 'novo', nome: '', versao: '' }) }],
        { 'data-cancelar': 'Continuar editando' },
      );
    return janela(
      'Este workflow mudou por fora',
      [
        h('p', null, 'O arquivo foi mudado depois que você abriu. Nada foi salvo ainda.'),
        diferenca(meu, agora),
        h('p', { class: 'p-ajuda' }, 'Se você gravar por cima, o que está lá agora vai para o histórico.'),
      ],
      [
        { texto: 'Salvar como cópia', fazer: depois(EditorRegras.comoCopia(meu, nomeLivre)) },
        { texto: 'Gravar por cima', fazer: depois({ nome: agora.nome, versao: agora.versao }) },
      ],
      { class: 'larga', 'data-cancelar': 'Continuar editando' },
    );
  }

  return { entrada, pergunta, secao, acrescentar, rascunho, mudouPorFora };
})();
