// O que é só do Claude na página de uma IA (config-ia.ts): nomes, frases, campos da config e as seções que só ele tem. Outra
// IA ganha uma tabela como esta e entra em PAGINAS_IA; o que falta nela não aparece. Script comum (sem import), depois de
// config-ia-campos.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const IA_CLAUDE: PaginaIa = (() => {
  const { PORCENTOS, TETO, TETO_PADRAO } = CamposIa;
  return {
    nome: 'Claude Code',
    curto: 'Claude',
    frase: 'O programa da Anthropic, com a sua assinatura. O compasso não cobra nada.',
    instalador: 'irm https://claude.ai/install.ps1 | iex',
    planos: { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' },
    contas: {
      assinatura: {
        titulo: 'Conectado com a sua assinatura',
        frase: 'O uso sai do limite do seu plano.',
        entrar: 'Entrar de novo',
      },
      outra: {
        titulo: 'Conectado sem assinatura',
        frase: 'O Claude está com uma chave de cobrança por uso, que o compasso não usa. Entre com a sua assinatura.',
        entrar: 'Entrar',
      },
      fora: {
        titulo: 'Falta entrar na sua conta',
        frase: 'Abre um terminal e o navegador para você entrar com a sua assinatura.',
        entrar: 'Entrar',
      },
      duvida: {
        titulo: 'Não consegui conferir a sua conta',
        frase: 'O Claude Code não respondeu. Tente de novo; se continuar, rode o diagnóstico, no fim da página.',
        entrar: 'Entrar de novo',
      },
    },
    tetos: {
      uso_teto_5h_pct: {
        titulo: TETO,
        palavras: 'porcentagem limite aviso',
        ajuda: `Só avisa: não impede de abrir terminal. Vale também para o Codex e o Antigravity. Padrão: ${TETO_PADRAO}%.`,
        opcoes: PORCENTOS,
      },
      uso_teto_semana_pct: {
        titulo: 'Teto da semana',
        palavras: 'porcentagem limite aviso',
        ajuda: `O mesmo, para o limite da semana. Padrão: ${TETO_PADRAO}%.`,
        opcoes: PORCENTOS,
      },
    },
    barra: {
      claude_barra_5h: { titulo: '5 horas', palavras: '', ajuda: 'Padrão: aparece.' },
      claude_barra_semana: { titulo: 'Semana', palavras: '', ajuda: 'Padrão: aparece.' },
      claude_barra_fable: {
        titulo: 'Só do Fable',
        palavras: '',
        ajuda: 'Aparece se a sua conta tem esse limite. Padrão: não aparece.',
      },
    },
    ultimoPadrao: {
      claude_ultimo_padrao: {
        titulo: 'Último modelo aberto vira o padrão',
        palavras: '',
        ajuda: 'Conta só o que você abre pelo menu, não os ajudantes. Padrão: desligado.',
      },
    },
    jeito: {
      claude_permissao: {
        titulo: 'Permissões',
        palavras: 'bypass permissions perguntar edições',
        ajuda:
          'Só nos terminais que você abre, a partir do próximo. Orquestrador e ajudantes têm o ajuste deles, em ' +
          'Missões. Padrão: a mesma do orquestrador.',
        porValor: {
          bypass: 'Não pede permissão para nada.',
          edicoes: 'Edita sozinho e pede antes de rodar comandos.',
          perguntar: 'Pede antes de editar e de rodar comandos.',
        },
        opcoes: [
          ['bypass', 'Bypass'],
          ['edicoes', 'Aceitar edições'],
          ['perguntar', 'Perguntar sempre'],
        ],
      },
      claude_verbose: {
        titulo: 'Saída detalhada (verbose)',
        palavras: 'comando completa',
        ajuda:
          'Mostra cada comando e a saída dele, sem resumir. Desligado, fica como está no seu Claude. Padrão: desligado.',
      },
      claude_idioma: {
        titulo: 'Idioma das respostas',
        palavras: 'língua português inglês espanhol',
        ajuda: 'Vale para as respostas; código e nomes técnicos não mudam.',
        opcoes: [
          ['padrao', 'Como está no seu Claude (Padrão)'],
          ['pt', 'Português do Brasil'],
          ['en', 'Inglês'],
          ['es', 'Espanhol'],
        ],
      },
      claude_compactar: {
        titulo: 'Auto-compact',
        palavras: 'compactar contexto tokens resumir',
        ajuda:
          'Quando a conversa chega a esse tamanho, o Claude a resume. Antes gasta menos do limite, mas perde detalhes.',
        opcoes: [
          ['automatico', 'Automático (perto do limite do contexto)'],
          ['400k', '400k tokens'],
          ['200k', '200k tokens'],
          ['100k', '100k tokens (mínimo)'],
        ],
      },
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
    diagnostico: 'claude doctor',
  };
})();
