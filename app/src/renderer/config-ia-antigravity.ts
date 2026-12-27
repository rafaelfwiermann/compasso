// O que é só do Antigravity na página de uma IA (config-ia.ts). Ele não diz o plano, não tem diagnóstico, idioma nem
// auto-compact, e recusa modelo fora da lista dele. Script comum (sem import), depois de config-ia-comum.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const IA_ANTIGRAVITY: PaginaIa = (() => {
  const C = ComumDasIas;
  const nome = 'Antigravity';
  const contas = C.contas(nome, nome, 'a sua conta do Google');
  return {
    nome,
    curto: nome,
    frase: 'O programa do Google, com a sua conta. O compasso não cobra nada.',
    instalador: 'irm https://antigravity.google/cli/install.ps1 | iex',
    planos: {},
    contas: {
      ...contas,
      duvida: {
        ...contas.duvida,
        frase: 'O Antigravity só responde com internet. Confira a internet e tente de novo.',
        discreto: true,
      },
    },
    tetos: {
      antigravity_teto_5h_pct: C.teto5h(nome, C.TETO_DO_CLAUDE, ''),
      antigravity_teto_semana_pct: C.tetoSemana(C.TETO_DO_CLAUDE),
    },
    barra: { antigravity_barra_5h: C.BARRA_5H, antigravity_barra_semana: C.BARRA_SEMANA },
    ultimoPadrao: { antigravity_ultimo_padrao: C.ultimoPadrao() },
    jeito: {
      antigravity_permissao: C.permissao(nome, ['padrao', 'bypass', 'edicoes', 'perguntar'], C.SO_AVULSO),
      antigravity_verbose: C.verbose(nome, 'Mostra cada passo separado, em vez de agrupar.'),
    },
    busca: { modelos: 'gemini google esforço effort padrão atualizar lista', barra: 'barra de cima 5 horas semana' },
  };
})();
