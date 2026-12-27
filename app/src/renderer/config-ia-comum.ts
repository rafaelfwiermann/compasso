// O que as páginas das IAs dizem igual (config-ia.ts): os títulos, as frases e as opções que se repetem nas tabelas
// config-ia-<ia>.ts. O que é de uma IA só fica na tabela dela. Script comum (sem import), depois de config-ia-campos.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são as tabelas das IAs
const ComumDasIas = (() => {
  type Contas = PaginaIa['contas'];
  const { PORCENTOS, TETO, TETO_PADRAO } = CamposIa;

  const FRASE_PERMISSAO: Record<string, string> = {
    padrao: 'Vale o que você já configurou nele.',
    bypass: 'Não pede permissão para nada.',
    edicoes: 'Edita sozinho e pede antes de rodar comandos.',
    perguntar: 'Pede antes de editar e de rodar comandos.',
  };
  const comoEsta = (curto: string) => `Como está no seu ${curto} (Padrão)`;

  /** conta: com o que se entra, "a sua assinatura". */
  const contas = (nome: string, curto: string, conta: string): Contas => ({
    assinatura: {
      titulo: `Conectado com ${conta}`,
      frase: 'O uso sai do limite do seu plano.',
      entrar: 'Entrar de novo',
    },
    outra: {
      titulo: 'Conectado sem assinatura',
      frase: `O ${curto} está com uma chave de cobrança por uso, que o compasso não usa. Entre com ${conta}.`,
      entrar: 'Entrar',
    },
    fora: {
      titulo: 'Falta entrar na sua conta',
      frase: `Abre um terminal e o navegador para você entrar com ${conta}.`,
      entrar: 'Entrar',
    },
    duvida: {
      titulo: 'Não consegui conferir a sua conta',
      frase: `O ${nome} não respondeu. Tente de novo; se continuar, rode o diagnóstico, no fim da página.`,
      entrar: 'Entrar de novo',
    },
  });

  /** mais: o que ele faz além de avisar. */
  const teto5h = (curto: string, padrao: string, mais: string): DescricaoCampo => ({
    titulo: TETO,
    palavras: 'porcentagem limite aviso',
    ajuda: `Avisa, e não impede de abrir terminal. ${mais}Vale só para o ${curto}. Padrão: ${padrao}.`,
    opcoes: PORCENTOS,
  });
  const tetoSemana = (padrao: string, faz = 'Só avisa'): DescricaoCampo => ({
    titulo: 'Teto da semana',
    palavras: 'porcentagem limite aviso',
    ajuda: `${faz}, para o limite da semana. Padrão: ${padrao}.`,
    opcoes: PORCENTOS,
  });

  /** valores: as que ela tem, na ordem. frases: as que nela são outras. */
  const permissao = (
    curto: string,
    valores: ('padrao' | 'bypass' | 'edicoes' | 'perguntar')[],
    ajuda: string,
    frases: Record<string, string> = {},
  ): DescricaoCampo => {
    const nomes = {
      padrao: comoEsta(curto),
      bypass: 'Bypass',
      edicoes: 'Aceitar edições',
      perguntar: 'Perguntar sempre',
    };
    return {
      titulo: 'Permissões',
      palavras: 'bypass permissions perguntar edições',
      ajuda,
      porValor: { ...FRASE_PERMISSAO, ...frases },
      opcoes: valores.map(v => [v, nomes[v]]),
    };
  };

  /** mostra: o que ela passa a mostrar. */
  const verbose = (curto: string, mostra: string): DescricaoCampo => ({
    titulo: 'Saída detalhada (verbose)',
    palavras: 'comando completa',
    ajuda: `${mostra} Desligado, fica como está no seu ${curto}. Padrão: desligado.`,
  });

  const idioma = (curto: string, mais = ''): DescricaoCampo => ({
    titulo: 'Idioma das respostas',
    palavras: 'língua português inglês espanhol',
    ajuda: `Vale para as respostas; código e nomes técnicos não mudam.${mais && ` ${mais}`}`,
    opcoes: [
      ['padrao', comoEsta(curto)],
      ['pt', 'Português do Brasil'],
      ['en', 'Inglês'],
      ['es', 'Espanhol'],
    ],
  });

  /** tamanhos: do maior para o menor, além do automático. */
  const compactar = (curto: string, tamanhos: [string, string][]): DescricaoCampo => ({
    titulo: 'Auto-compact',
    palavras: 'compactar contexto tokens resumir',
    ajuda: `Quando a conversa chega a esse tamanho, o ${curto} a resume. Antes gasta menos do limite, mas perde detalhes.`,
    opcoes: [['automatico', 'Automático (perto do limite do contexto)'], ...tamanhos],
  });

  const ultimoPadrao = (menos = ''): DescricaoCampo => ({
    titulo: 'Último modelo aberto vira o padrão',
    palavras: '',
    ajuda: `Conta só o que você abre pelo menu${menos}. Padrão: desligado.`,
  });

  return {
    ...{ contas, teto5h, tetoSemana, permissao, verbose, idioma, compactar, ultimoPadrao },
    TETO_PADRAO: `${TETO_PADRAO}%`,
    /** Sem escolha, o teto das outras é o do Claude (nucleo/config.go). */
    TETO_DO_CLAUDE: 'o mesmo do Claude',
    BARRA_5H: { titulo: '5 horas', palavras: '', ajuda: 'Padrão: aparece.' },
    BARRA_SEMANA: { titulo: 'Semana', palavras: '', ajuda: 'Padrão: aparece.' },
    /** Nas outras IAs, a permissão é só a do terminal avulso. */
    SO_AVULSO: 'O orquestrador e os ajudantes são Claude e têm o ajuste deles.',
    DIAGNOSTICO: 'Confere a instalação, a configuração e a internet. Só lê, não muda nada.',
  };
})();
