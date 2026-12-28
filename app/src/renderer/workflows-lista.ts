// A lista da página "Workflows" (config-workflows.ts): as propostas, os de cada lugar, os com erro e os apagados. Só desenha:
// o que cada botão faz vem de quem chama. Script comum (sem import), depois de workflow-regras.js e tabela-regras.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-workflows.js
const WorkflowsLista = (() => {
  type Lista = import('../comum/workflows').ListaWorkflows;
  interface Acoes {
    usar(w: WorkflowTela): void;
    /** O formulário do "Usar" dele, se está aberto. */
    formulario(w: WorkflowTela): HTMLElement | undefined;
    abrir(w: WorkflowTela, tela: 'item' | 'proposta'): void;
    novo(): void;
    /** Traz de volta um apagado, pela cópia do histórico. */
    trazer(alvo: { origem: 'dono' | 'projeto'; nome: string }, id: string): void;
  }

  /** Cada problema numa frase. */
  const problemas = (ps: ProblemaTela[], classe: string) =>
    ps.map(p => Pecas.h('p', { class: `${classe} wf-texto` }, WorkflowRegras.problema(p)));

  function linha(w: WorkflowTela, tela: 'item' | 'proposta', a: Acoes): HTMLElement {
    const { h, botao, etiqueta } = Pecas;
    const R = WorkflowRegras;
    const k = `${tela}:${w.origem}:${w.nome}`;
    const ruim = w.erros.length > 0;
    const mudaUm = tela === 'proposta' && !!(w as PropostaTela).versaoAtual;
    const formulario = tela === 'item' ? a.formulario(w) : undefined;
    return h(
      'li',
      { class: 'wf-linha' },
      h(
        'div',
        null,
        h(
          'h3',
          null,
          h('span', null, w.nome),
          ruim && tela === 'item' && etiqueta(R.ONDE[w.origem]),
          tela === 'proposta' && etiqueta(mudaUm ? 'mudança' : 'novo'),
          w.encoberto && etiqueta('não vale'),
        ),
        ruim
          ? problemas(w.erros.slice(0, 3), 'p-erro')
          : [h('p', { class: 'wf-texto' }, w.entrega), h('p', { class: 'p-ajuda' }, R.resumo(w))],
        w.encoberto &&
          h('p', { class: 'p-ajuda' }, `Há outro com este nome em "${R.ONDE[w.encoberto]}", e é ele que vale.`),
      ),
      h(
        'div',
        { class: 'p-acoes' },
        tela === 'item' &&
          !ruim &&
          !w.encoberto &&
          botao(
            'Usar',
            () => a.usar(w),
            '',
            { 'data-k': `usar ${k}`, 'aria-label': `Usar ${w.nome}`, 'aria-expanded': String(!!formulario) },
            'usar',
          ),
        botao(
          tela === 'proposta' ? 'Ver a proposta' : ruim ? 'Ver o arquivo' : 'Ver os passos',
          () => a.abrir(w, tela),
          tela === 'proposta' ? '' : 'liso',
          { 'data-k': k, 'aria-label': `Ver ${w.nome}` },
        ),
      ),
      formulario,
    );
  }

  const apagados = (as: NonNullable<Lista['apagados']>, a: Acoes) =>
    as.length > 0 &&
    Pecas.cartao(
      'Apagados',
      { frase: 'Os últimos que saíram, e os que trocaram de nome.' },
      as.map(({ nome, origem, id, quando }) =>
        Pecas.linha(
          nome,
          `${WorkflowRegras.ONDE[origem]} · saiu ${TabelaRegras.quando(quando)}`,
          Pecas.botao('Trazer de volta', () => a.trazer({ origem, nome }, id), '', {
            'data-k': `apagado ${origem}:${nome}`,
            'aria-label': `Trazer ${nome} de volta`,
          }),
        ),
      ),
    );

  /** O corpo da página. recados: o que acabou de acontecer, e o rascunho por salvar. */
  function desenho(l: Lista, [nome, frase]: [string, string], recados: FilhoPeca, a: Acoes): FilhoPeca {
    const { h, botao, cabecalho, cartao } = Pecas;
    const grupo = (titulo: string, frase: string, ws: WorkflowTela[], tela: 'item' | 'proposta' = 'item') =>
      ws.length > 0 &&
      cartao(
        titulo,
        { frase },
        h(
          'ul',
          { class: 'wf-lista' },
          ws.map(w => linha(w, tela, a)),
        ),
      );
    const g = WorkflowRegras.grupos(l.itens);
    const vazia = !l.propostas.length && l.itens.every(w => w.origem === 'compasso');
    return [
      cabecalho(nome, frase, l.editor && botao('Novo workflow', a.novo, 'forte', { 'data-k': 'novo' }, 'mais')),
      recados,
      grupo('Esperando o seu ok', 'Um agente propôs. Só passa a valer se você aprovar.', l.propostas, 'proposta'),
      vazia &&
        h(
          'div',
          { class: 'p-caixa wf-vazia' },
          h('h2', null, 'Você ainda não tem workflows'),
          h(
            'p',
            { class: 'p-ajuda' },
            `Tem um trabalho que se repete? ${l.editor ? 'Crie um em "Novo workflow". Ou peça' : 'Peça'} ao orquestrador para ` +
              'criar um workflow dele: a proposta aparece aqui para você aprovar. Para ver como funciona, use o "Teste rápido".',
          ),
        ),
      grupo('Seus', 'Os que você criou ou aprovou. Valem em todos os projetos.', g.dono),
      grupo('Do projeto', 'Vieram com a pasta do projeto.', g.projeto),
      grupo(
        'Do compasso',
        l.editor ? 'Já vêm prontos. Para mudar um, duplique.' : 'Já vêm prontos e não mudam.',
        g.compasso,
      ),
      grupo('Com erro', 'Não dá para usar enquanto o arquivo não for corrigido.', g.comErro),
      apagados(l.apagados ?? [], a),
    ];
  }

  return { problemas, desenho };
})();
