// As escolhas simples da página do Claude nas Configurações (config-claude.ts): cada uma é um campo da config, vale sem botão
// de salvar e some se o servidor não a tem. Script comum (sem import), depois de pecas.js.

type CampoClaude = Exclude<
  Extract<keyof import('../comum/ipc').Config, `claude_${string}` | `uso_teto_${string}`>,
  'claude_modelos' | 'claude_ligado'
>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ias.js, o config-claude.js e o renderer.js
const CamposClaude = (() => {
  type Config = import('../comum/ipc').Config;
  /** opcoes: sem elas, é ligar e desligar. palavras: o que mais a busca acha. */
  interface Descricao {
    titulo: string;
    palavras: string;
    ajuda: string;
    opcoes?: [string, string][];
  }

  const PERMISSOES: Record<string, string> = {
    bypass: 'Não pede permissão para nada.',
    edicoes: 'Edita sozinho e pede antes de rodar comandos.',
    perguntar: 'Pede antes de editar e de rodar comandos.',
  };
  const DAS_PERMISSOES =
    'Só nos terminais que você abre, a partir do próximo. Orquestrador e ajudantes têm o ajuste deles, em Missões. ' +
    'Padrão: a mesma do orquestrador.';
  const PORCENTOS = Array.from({ length: 11 }, (_, i): [string, string] => [`${50 + i * 5}`, `${50 + i * 5}%`]);
  const TETO_PADRAO = 90;

  const CAMPOS: Record<CampoClaude, Descricao> = {
    uso_teto_5h_pct: {
      titulo: 'Teto das 5 horas',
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
    claude_barra_5h: { titulo: '5 horas', palavras: '', ajuda: 'Padrão: aparece.' },
    claude_barra_semana: { titulo: 'Semana', palavras: '', ajuda: 'Padrão: aparece.' },
    claude_barra_fable: {
      titulo: 'Só do Fable',
      palavras: '',
      ajuda: 'Aparece se a sua conta tem esse limite. Padrão: não aparece.',
    },
    claude_ultimo_padrao: {
      titulo: 'Último modelo aberto vira o padrão',
      palavras: '',
      ajuda: 'Conta só o que você abre pelo menu, não os ajudantes. Padrão: desligado.',
    },
    claude_permissao: {
      titulo: 'Permissões',
      palavras: 'bypass permissions perguntar edições',
      ajuda: DAS_PERMISSOES,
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
  };

  function criar(gravar: (m: Partial<Config>) => unknown) {
    const { h, chave, linha, seletor } = Pecas;
    const pintores: ((c: Config | null) => void)[] = [];

    function campo(nome: CampoClaude): HTMLElement {
      const { titulo, ajuda, opcoes } = CAMPOS[nome];
      const deNumero = nome.startsWith('uso_teto_');
      const escolheu = (e: Event) => {
        const { value } = e.target as HTMLSelectElement;
        gravar({ [nome]: deNumero ? Number(value) : value });
      };
      const s = opcoes && seletor(opcoes, '', escolheu, { 'data-k': nome });
      const el = s
        ? linha(titulo, ajuda, s)
        : chave(titulo, false, v => gravar({ [nome]: v }), ajuda, { 'data-k': nome });
      el.dataset.ajuste = titulo;
      const controle = s ?? el.querySelector('input')!;
      pintores.push(c => {
        const v = c?.[nome];
        el.hidden = controle.disabled = v === undefined;
        if (v === undefined) return;
        if (!s) return void ((controle as HTMLInputElement).checked = v === true);
        // gravado por fora da lista: entra nela, em vez de aparecer outro valor
        if (![...s.children].some(o => (o as HTMLOptionElement).value === String(v)))
          s.append(h('option', { value: String(v) }, deNumero ? `${v}%` : String(v)));
        s.value = String(v);
      });
      return el;
    }

    const permissao = campo('claude_permissao');
    const frase = permissao.querySelector('p')!;
    pintores.push(c => (frase.textContent = `${PERMISSOES[c?.claude_permissao ?? ''] ?? ''} ${DAS_PERMISSOES}`.trim()));

    return {
      tetos: [campo('uso_teto_5h_pct'), campo('uso_teto_semana_pct')],
      barra: [campo('claude_barra_5h'), campo('claude_barra_semana'), campo('claude_barra_fable')],
      ultimoPadrao: campo('claude_ultimo_padrao'),
      jeito: [
        permissao,
        campo('claude_verbose'),
        campo('claude_idioma'),
        campo('claude_compactar'),
        campo('claude_assinar'),
      ],
      /** O que o servidor disse por último; null: nada. */
      pintar: (c: Config | null) => pintores.forEach(p => p(c)),
    };
  }

  /** O botão que espera resposta: diz o gerúndio, segue com o foco e não repete o pedido. */
  const espera = (
    k: string,
    [texto, gerundio]: [string, string],
    andando: boolean,
    fazer: () => unknown,
    classe: ClasseBotao = '',
    ic?: NomeIcone,
  ) =>
    Pecas.botao(
      andando ? gerundio : texto,
      () => !andando && fazer(),
      classe,
      { 'data-k': k, 'aria-disabled': andando && 'true' },
      ic,
    );

  /** O que a busca das Configurações acha aqui, menos os da barra, que ela acha pelo título do cartão. */
  const ajustes = Object.entries(CAMPOS)
    .filter(([nome]) => !nome.startsWith('claude_barra_'))
    .map(([, { titulo, palavras }]): [string, string] => [titulo, palavras]);

  return { criar, espera, ajustes, TETO: CAMPOS.uso_teto_5h_pct.titulo };
})();
