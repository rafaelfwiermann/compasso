// O que é só do Claude na página de uma IA (config-ia.ts): nomes, frases, campos da config e as seções que só ele tem. O que
// falta na tabela não aparece; o que as três dizem igual vem de config-ia-comum.js. Script comum (sem import), depois dele.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const IA_CLAUDE: PaginaIa = (() => {
  const C = ComumDasIas;
  const nome = 'Claude Code';
  const curto = 'Claude';
  return {
    nome,
    curto,
    frase: 'O programa da Anthropic, com a sua assinatura. O compasso não cobra nada.',
    instalador: 'irm https://claude.ai/install.ps1 | iex',
    principal: true,
    planos: { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' },
    contas: C.contas(nome, curto, 'a sua assinatura'),
    tetos: {
      uso_teto_5h_pct: C.teto5h(
        curto,
        C.TETO_PADRAO,
        'O ajudante novo espera ou vai para o Codex, como você escolheu em Limite de uso e em Ajudantes. ',
      ),
      uso_teto_semana_pct: C.tetoSemana(C.TETO_PADRAO, 'Avisa e, se você deixar, leva as linhas marcadas para o Codex'),
    },
    barra: {
      claude_barra_5h: C.BARRA_5H,
      claude_barra_semana: C.BARRA_SEMANA,
      claude_barra_fable: {
        titulo: 'Só do Fable',
        palavras: '',
        ajuda: 'Aparece se a sua conta tem esse limite. Padrão: não aparece.',
      },
    },
    ultimoPadrao: { claude_ultimo_padrao: C.ultimoPadrao(', não os ajudantes') },
    jeito: {
      claude_permissao: C.permissao(
        curto,
        ['bypass', 'edicoes', 'perguntar'],
        'Só nos terminais que você abre, a partir do próximo. Orquestrador e ajudantes têm o ajuste deles, em ' +
          'Missões. Padrão: a mesma do orquestrador.',
      ),
      claude_verbose: C.verbose(curto, 'Mostra cada comando e a saída dele, sem resumir.'),
      claude_idioma: C.idioma(curto),
      claude_compactar: C.compactar(curto, [
        ['400k', '400k tokens'],
        ['200k', '200k tokens'],
        ['100k', '100k tokens (mínimo)'],
      ]),
      claude_assinar: {
        titulo: 'Assinar commits (Co-Authored-By)',
        palavras: 'pull request git',
        ajuda: 'O Claude aparece como coautor nos commits e nos pull requests. Padrão: ligado.',
      },
    },
    busca: {
      modelos: 'opus sonnet haiku fable esforço effort padrão id atualizar lista',
      barra: 'barra de cima 5 horas semana fable',
    },
    niveis: ['low', 'medium', 'high', 'xhigh', 'max'],
    porId: {
      exemplo: 'claude-opus-4-6',
      ajuda:
        'Para usar um mais antigo, que não está na lista. Conferir faz um pedido mínimo à Anthropic, com a sua conta.',
    },
    diagnostico: { comando: 'claude doctor', ajuda: C.DIAGNOSTICO },
    maisContas: {
      empresa: 'Anthropic',
      leva: 'Vão o CLAUDE.md, as regras, skills, agentes, comandos, configurações e MCPs. O login nunca vai.',
      regra: 'A Anthropic trata trocar de conta para fugir do limite como abuso, e você pode perder as contas.',
    },
  };
})();
