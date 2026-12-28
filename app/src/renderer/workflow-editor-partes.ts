// Partes da página do editor de workflow (workflow-editor.ts): uma pergunta, a seção, o aviso do rascunho e o que muda no
// arquivo que mudou por fora. Nada aqui guarda estado. Script comum (sem import), depois de workflow-passos.js e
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

  /** Na lista: o que ficou sem salvar. */
  function rascunho(titulo: string, continuar: () => void, descartar: () => void): HTMLElement {
    const { h, botao } = Pecas;
    return h(
      'div',
      { class: 'p-caixa wf-ed-rascunho' },
      h('div', null, h('b', null, `Rascunho por salvar: "${titulo}"`)),
      h(
        'div',
        { class: 'p-acoes' },
        botao('Descartar', descartar, 'liso', { 'data-k': 'descartar-rascunho' }),
        botao('Continuar', continuar, '', { 'data-k': 'continuar' }),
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

  /** O que se lê antes de gravar por cima: rola sozinho, para a barra não cobrir a página. */
  const diferencas = (meu: RascunhoWorkflow, agora: WorkflowTela): HTMLElement =>
    Pecas.h(
      'div',
      { class: 'wf-ed-diferenca', role: 'region', tabindex: '0', 'aria-label': 'O que mudou' },
      diferenca(meu, agora),
    );

  return { entrada, pergunta, secao, acrescentar, rascunho, diferencas };
})();
