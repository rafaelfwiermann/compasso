// As frentes da aba Missão em grupos, pelo estado que o servidor calcula. Grupo e frente abrem e fecham; quem guarda o que a
// pessoa deixou é o lado.ts. Script comum (sem import), depois de menu-missao.js e antes de lado.js; estilos em lado.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o lado.js
const FrentesEstado = (() => {
  type Estado = NonNullable<FrenteTela['estado']>;
  /** Na ordem da tela: estado, título, desenho, cor dele e se o grupo nasce aberto. */
  const GRUPOS: [Estado, string, Traco, string, boolean][] = [
    ['esperando você', 'Esperando você', 'precisa', 'sit-precisa', true],
    ['andamento', 'Andamento', 'trabalhando', 'sit-trabalhando', true],
    ['decidido', 'Decidido', 'abrindo', 'sit-abrindo', true],
    ['pensado', 'Pensado', 'ideia', 'sit-parado', false],
    ['adiado', 'Adiado', 'pausado', 'sit-parado', false],
    ['concluído', 'Concluído', 'entregou', 'sit-entregou', false],
  ];

  /** false: o servidor antigo não diz o estado, e a aba fica como era. Pura. */
  const vale = (frentes: FrenteTela[]) => frentes.length > 0 && frentes.every(f => f.estado);

  function montar(
    m: MissaoTela,
    abertos: Record<string, boolean>,
    guardar: (chave: string, aberto: boolean) => void,
    escolher: AcoesMenu['escolher'],
  ) {
    const { h, icone } = Pecas;

    // <details>: teclado e leitor de tela já vêm prontos. O clique vem antes da troca, daí o !open
    function dobra(chave: string, nasce: boolean, classe: string, resumo: FilhoPeca, dentro: FilhoPeca) {
      const d: HTMLDetailsElement = h(
        'details',
        { class: classe },
        h('summary', { 'data-k': chave, onclick: () => guardar(chave, !d.open) }, icone('seta', 12, 'seta'), resumo),
        dentro,
      );
      d.open = abertos[chave] ?? nasce;
      return d;
    }

    function linha(f: FrenteContada) {
      const resumo = [
        h(
          'span',
          { class: 'frente-nome' },
          `${f.codigo} ${f.nome}`,
          f.espera && h('span', { class: 'frente-falta' }, `Falta: ${f.espera}`),
        ),
        // as etapas ficam fechadas: a que travou não pode sumir junto
        f.selo === 'falhou' && [
          icone('falhou', 12, 'sit-falhou'),
          h('span', { class: 'oculto' }, 'tem etapa que travou'),
        ],
        f.total > 0 && h('span', { class: 'quantos', title: 'etapas feitas' }, `${f.feitas}/${f.total}`),
      ];
      const etapas = MenuMissao.etapas(f, m, escolher);
      return etapas
        ? dobra(f.codigo, false, 'lado-frente', resumo, etapas)
        : h('div', { class: 'lado-frente sem-etapas' }, resumo);
    }

    const { abertas, guardadas } = montarFrentes(m.frentes);
    const todas = [...abertas, ...guardadas];
    return GRUPOS.flatMap(([estado, titulo, traco, cor, nasce]) => {
      const dele = todas.filter(f => f.estado === estado);
      if (!dele.length) return [];
      const resumo = [
        icone(traco, 12, cor),
        h('h3', null, titulo),
        h('span', { class: 'quantos' }, String(dele.length)),
      ];
      return [dobra(`g ${estado}`, nasce, 'frentes-grupo', resumo, dele.map(linha))];
    });
  }

  return { vale, montar };
})();
