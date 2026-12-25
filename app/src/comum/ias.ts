// As IAs que o compasso conhece, numa lista só: o tipo sai dela, e o que varia por IA é Record sobre ele, para o
// compilador cobrar a que faltar. No servidor, a lista é iasConhecidas (nucleo/ia.go); o teste de contrato compara o que
// cada lado aceita.
export const IAS = ['claude', 'codex', 'antigravity'] as const;
export type ChaveIa = (typeof IAS)[number];
