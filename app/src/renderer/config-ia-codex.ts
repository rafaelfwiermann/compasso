// O que é só do Codex na página de uma IA (config-ia.ts). Não há "Aceitar edições" (depende do isolamento do Windows, que
// falhou no teste) nem adicionar pelo ID (ele aceita qualquer nome e só erra na primeira mensagem). Script comum (sem import),
// depois de config-ia-comum.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const IA_CODEX: PaginaIa = (() => {
  const C = ComumDasIas;
  const nome = 'Codex';
  const contas = C.contas(nome, nome, 'a sua conta do ChatGPT');
  return {
    nome,
    curto: nome,
    frase: 'O programa da OpenAI, com a sua assinatura do ChatGPT. O compasso não cobra nada.',
    instalador: 'npm install -g @openai/codex',
    planos: {
      free: 'Free',
      go: 'Go',
      plus: 'Plus',
      pro: 'Pro',
      team: 'Team',
      business: 'Business',
      enterprise: 'Enterprise',
      edu: 'Edu',
    },
    contas: { ...contas, assinatura: { ...contas.assinatura, titulo: 'Conectado com a sua assinatura' } },
    tetos: {
      codex_teto_5h_pct: C.teto5h(nome, C.TETO_DO_CLAUDE, 'Nele, nenhum ajudante novo abre no Codex. '),
      codex_teto_semana_pct: C.tetoSemana(C.TETO_DO_CLAUDE, 'Como o das 5 horas'),
    },
    barra: { codex_barra_5h: C.BARRA_5H, codex_barra_semana: C.BARRA_SEMANA },
    ultimoPadrao: { codex_ultimo_padrao: C.ultimoPadrao() },
    jeito: {
      codex_permissao: C.permissao(nome, ['padrao', 'bypass', 'perguntar'], C.SO_AVULSO, {
        perguntar: 'Pede antes de rodar comando que muda alguma coisa.',
      }),
      codex_verbose: C.verbose(nome, 'Mostra a saída de cada comando, sem resumir.'),
      codex_idioma: C.idioma(nome, 'É um pedido a mais, somado às suas instruções.'),
      codex_compactar: C.compactar(nome, [
        ['200k', '200k tokens'],
        ['100k', '100k tokens'],
      ]),
      codex_rapido: {
        titulo: 'Resposta rápida (Fast)',
        palavras: 'velocidade fast',
        ajuda:
          'Responde até 2 vezes mais rápido e gasta mais do limite, segundo a OpenAI. Desligado, ele responde na ' +
          'velocidade normal, mesmo que o seu Codex esteja no modo rápido. Padrão: desligado.',
      },
    },
    busca: { modelos: 'gpt openai esforço effort padrão atualizar lista', barra: 'barra de cima 5 horas semana' },
    maisContas: {
      empresa: 'OpenAI',
      leva: 'Vão o AGENTS.md, o config.toml e as skills. O login nunca vai.',
      regra: 'Os termos da OpenAI proíbem contornar o limite, e você pode perder as contas.',
    },
    diagnostico: { comando: 'codex doctor', ajuda: `${C.DIAGNOSTICO} O Codex responde em inglês.` },
  };
})();
