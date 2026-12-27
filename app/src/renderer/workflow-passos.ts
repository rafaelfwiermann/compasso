// O desenho de um workflow, o mesmo para ver e para aprovar: as perguntas, os passos em ordem com as pausas entre eles e o
// que se recebe no fim. O texto pode ser de fora: entra sempre como texto, sem link nem formatação. Script comum (sem
// import), depois de pecas.js e workflow-regras.js; os estilos estão em config-workflows.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-workflows.js
const WorkflowPassos = (() => {
  const { h, icone, etiqueta } = Pecas;
  const R = WorkflowRegras;

  const dado = (nome: string, ...valor: FilhoPeca[]) => h('div', null, h('dt', null, nome), h('dd', null, valor));

  function passo(n: number, p: PassoTela): HTMLElement {
    return h(
      'li',
      { class: 'wf-passo', value: n },
      h('span', { class: 'wf-numero', 'aria-hidden': 'true' }, n),
      h(
        'div',
        null,
        h('h3', null, h('span', null, p.nome), p.area && etiqueta(R.AREAS[p.area] ?? p.area)),
        p.faz && h('p', { class: 'wf-texto' }, p.faz),
        h(
          'dl',
          null,
          dado('Quem faz', R.quemFaz(p)),
          p.entrega && dado('Entrega', p.entrega),
          p.pronto.length > 0 &&
            dado(
              'Pronto quando',
              h(
                'ul',
                null,
                p.pronto.map(t => h('li', null, t)),
              ),
            ),
          p.skills.length > 0 && dado('Skills', p.skills.join(', ')),
        ),
      ),
    );
  }

  /** Um passo, ou os que andam juntos, lado a lado; embaixo, a pausa, que segura tudo o que vem depois. */
  function bloco(b: ReturnType<typeof R.blocos>[number]): HTMLElement[] {
    const pausas = b.filter(({ p }) => p.pausa);
    const passos = b.map(({ n, p }) => passo(n, p));
    return [
      ...(b.length > 1
        ? [
            h(
              'li',
              { class: 'wf-juntos' },
              h(
                'p',
                { class: 'wf-marca' },
                `Ao mesmo tempo: passos ${b[0].n} ${b.length > 2 ? 'a' : 'e'} ${b[b.length - 1].n}`,
              ),
              h('ol', null, passos),
            ),
          ]
        : passos),
      ...pausas.map(({ p }) =>
        h(
          'li',
          { class: 'wf-pausa' },
          icone('pausado', 16),
          h('div', null, h('b', null, 'Para e espera o seu ok'), h('p', { class: 'wf-texto' }, p.pausa)),
        ),
      ),
    ];
  }

  function desenho(w: WorkflowTela): HTMLElement {
    return h(
      'ol',
      { class: 'wf-passos', 'aria-label': `Passos de ${w.nome}` },
      w.perguntas.length > 0 &&
        h(
          'li',
          { class: 'wf-ponta' },
          h('h3', null, 'Antes de começar, ele pergunta'),
          h(
            'ul',
            null,
            w.perguntas.map(q =>
              h(
                'li',
                null,
                q.pergunta,
                h('span', { class: 'p-ajuda' }, q.padrao ? ` Sem resposta: ${q.padrao}` : ' Precisa de resposta.'),
              ),
            ),
          ),
        ),
      R.blocos(w.passos).map(bloco),
      w.entrega &&
        h('li', { class: 'wf-ponta' }, h('h3', null, 'No fim, você recebe'), h('p', { class: 'wf-texto' }, w.entrega)),
    );
  }

  /** O que muda, com o antes e o agora (ou outros nomes para os dois lados). A pausa que sai vem primeiro. */
  const mudancas = (lista: MudancaWorkflow[], [antes, agora] = ['Antes', 'Agora']) =>
    h(
      'ul',
      { class: 'wf-mudancas' },
      lista.map(m =>
        h(
          'li',
          null,
          h(
            'b',
            { class: m.seguranca ? 'p-erro' : '' },
            m.seguranca ? `${m.onde}: você deixa de ser consultado` : m.onde,
          ),
          m.antes !== undefined && h('dl', null, dado(antes, m.antes), dado(agora, m.agora)),
        ),
      ),
    );

  return { desenho, mudancas };
})();
