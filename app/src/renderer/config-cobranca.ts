// A página "Cobrança" das Configurações (config.ts): o que os arquivos do projeto aberto e da pessoa tentam pôr no lugar da
// assinatura, e os projetos que o dono liberou para isso. Script comum (sem import), depois de pecas.js e avisos-cobranca.js
// e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigCobranca = (() => {
  const LIBERAR = 'Liberar este projeto';
  const VOLTAR = 'Voltar à assinatura';
  const categoria: CategoriaConfig = {
    id: 'cobranca',
    grupo: 'IAs e contas',
    nome: 'Cobrança',
    curta: 'assinatura e projetos liberados',
    icone: 'chave',
    frase:
      'O Claude, o Codex e o Antigravity abrem pela sua assinatura. Só um projeto que você liberar usa outra chave ou outro endereço.',
    ajustes: [
      [
        LIBERAR,
        'api key ANTHROPIC_API_KEY OPENAI_API_KEY model_provider modelProvider token certificado gateway pagar por uso desfazer',
      ],
    ],
  };
  const nomeDaPasta = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;

  /** O que a tela mostra. cobranca: undefined, ainda não veio; null, o servidor não tem. */
  function estado(c: ConfigServidor | null, cobranca: CobrancaTela | null | undefined) {
    const liberado = projetoLiberado(c, cobranca ?? null);
    const de = (quem: ArquivoCobranca['de']) =>
      (cobranca?.arquivos ?? [])
        .filter(a => a.de === quem)
        .map(a => ({
          arquivo: a.arquivo,
          caminho: a.caminho,
          frase: [
            a.tipos.length && `${quem === 'projeto' && !liberado ? 'Tenta' : 'Manda'} ${oQueTenta(a)}.`,
            a.campos.length && `No arquivo: ${a.campos.join(', ')}.`,
            !liberado && ressalvas([a]),
            a.semLer && `Não conferi este arquivo: ${a.semLer}.`,
          ]
            .filter(Boolean)
            .join(' '),
        }));
    const projeto = de('projeto');
    const tenta = !!cobranca?.arquivos.some(a => a.de === 'projeto' && a.tipos.length);
    return {
      disponivel: !!c && !!cobranca,
      liberado,
      nome: nomeDaPasta(cobranca?.pasta ?? ''),
      frase: liberado
        ? 'Os terminais novos usam o que os arquivos de configuração mandam, os deste projeto e os seus.'
        : tenta
          ? 'O compasso ignora o que está abaixo e usa a sua assinatura.'
          : projeto.length || cobranca?.erro
            ? 'Os terminais usam a sua assinatura.'
            : 'Nada neste projeto tenta trocar a cobrança. Os terminais usam a sua assinatura.',
      projeto,
      pessoa: de('pessoa'),
      outros: Object.entries(c?.arquivo_manda ?? {})
        .filter(([pasta, liga]) => liga && pasta !== cobranca?.chave)
        .map(([pasta]) => pasta)
        .sort(),
    };
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
    const { h, botao, cartao, etiqueta, linha } = Pecas;
    let config: ConfigServidor | null = null;
    let cobranca: CobrancaTela | null | undefined = ponte.aoCobranca ? undefined : null; // null: preload antigo
    let perguntando = false;
    let mudando: { pasta: string; liga: boolean } | null = null; // pedido ainda sem resposta
    let semResposta: ReturnType<typeof setTimeout> | undefined;
    let desenhado = '';
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const area = h('div');

    function mudar(pasta: string, liga: boolean) {
      if (mudando) return;
      mudando = { pasta, liga };
      perguntando = false;
      gravar({ arquivo_manda: { [pasta]: liga } });
      desenhar();
    }
    const botaoMudar = (texto: string, k: string, pasta: string, fazer: () => void, props = {}) => {
      const espera = mudando?.pasta === pasta;
      return botao(espera ? (mudando!.liga ? 'Liberando…' : 'Voltando…') : texto, () => !mudando && fazer(), '', {
        'data-k': k,
        'aria-disabled': espera && 'true',
        ...props,
      });
    };
    const perguntar = (sim: boolean) => {
      perguntando = sim;
      desenhar();
      area.querySelector<HTMLElement>(`[data-k="${sim ? 'cancelar' : 'mudar'}"]`)?.focus();
    };

    function esteProjeto(e: ReturnType<typeof estado>) {
      const { chave } = cobranca!;
      const situacao = linha(
        [e.nome, etiqueta(e.liberado ? 'liberado' : 'usando a assinatura', e.liberado ? 'claro' : 'ok')],
        e.frase,
        !perguntando &&
          botaoMudar(
            e.liberado ? VOLTAR : LIBERAR,
            'mudar',
            chave,
            () => (e.liberado ? mudar(chave, false) : perguntar(true)),
            { 'data-ajuste': LIBERAR },
          ),
      );
      const aviso = h(
        'p',
        { id: 'cobranca-aviso' },
        'Liberar faz valer a chave, o endereço e o certificado que os arquivos mandarem, hoje e quando mudarem. Isso pode ' +
          'cobrar por uso, fora da assinatura, ou mandar as conversas deste projeto para outro endereço. O ' +
          'login da sua conta também pode ir para esse endereço. Libere só se você confia em quem escreveu os arquivos.',
      );
      const acoes = h(
        'div',
        {
          class: 'p-acoes',
          onkeydown: (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') perguntar(false); // sem devolver false, que cancelaria o Tab
          },
        },
        botao(LIBERAR, () => mudar(chave, true), 'forte', {
          'data-k': 'liberar',
          'aria-describedby': 'cobranca-aviso',
        }),
        botao('Cancelar', () => perguntar(false), 'liso', {
          'data-k': 'cancelar',
          'aria-describedby': 'cobranca-aviso',
        }),
      );
      return cartao(
        'Este projeto',
        {
          frase:
            'Mudar vale nos terminais novos. Os abertos continuam como estão até você fechar ou recomeçar cada um. ' +
            'Padrão: usar a assinatura.',
        },
        situacao,
        e.projeto.map(arquivo),
        perguntando && [aviso, acoes],
      );
    }
    const arquivo = (a: { arquivo: string; caminho: string; frase: string }) =>
      linha(h('span', { title: a.caminho }, a.arquivo), a.frase, null);
    const outros = (e: ReturnType<typeof estado>) =>
      cartao(
        'Outros projetos liberados',
        {},
        e.outros.map(pasta =>
          linha(
            nomeDaPasta(pasta),
            pasta,
            botaoMudar(VOLTAR, `volta ${pasta}`, pasta, () => mudar(pasta, false), {
              'aria-label': `${VOLTAR}: ${nomeDaPasta(pasta)}`,
            }),
          ),
        ),
        !e.outros.length && h('p', { class: 'p-ajuda' }, 'Nenhum.'),
      );

    function desenhar() {
      const e = estado(config, cobranca);
      const json = JSON.stringify([e, perguntando, mudando]);
      if (json === desenhado) return; // redesenhar faria o leitor de tela repetir
      desenhado = json;
      const tinhaFoco = area.contains(document.activeElement);
      redesenhar(area, () =>
        area.replaceChildren(
          ...(e.disponivel ? [esteProjeto(e)] : []),
          ...(e.disponivel && e.pessoa.length
            ? [
                cartao(
                  'Nos seus arquivos',
                  {
                    frase:
                      'Foi você quem escreveu. No compasso isso só vale num projeto liberado; fora dele, nada muda.',
                  },
                  e.pessoa.map(arquivo),
                ),
              ]
            : []),
          ...(e.disponivel ? [outros(e)] : []),
        ),
      );
      // o botão que tinha o foco saiu: ele fica na página
      if (tinhaFoco && !area.contains(document.activeElement))
        area.querySelector<HTMLElement>('[data-k="mudar"]')?.focus();
    }
    function dizer(texto = '') {
      const semSaber =
        cobranca === undefined
          ? 'Conferindo os arquivos de configuração…'
          : !config || !cobranca
            ? indisponivel
            : cobranca.erro && `Não consegui conferir os arquivos: ${cobranca.erro}`;
      recado.textContent = texto || semSaber;
    }

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      config = c;
      const pedido = mudando;
      mudando = null;
      desenhar();
      const valeu = pedido && !aviso && (c?.arquivo_manda?.[pedido.pasta] === true) === pedido.liga;
      if (valeu)
        dizer(
          pedido.liga
            ? 'Projeto liberado. Vale nos terminais que você abrir ou recomeçar.'
            : 'De volta à assinatura. Feche ou recomece os terminais que já estavam abertos.',
        );
      else dizer(aviso);
    }
    function receber(c: CobrancaTela | null) {
      clearTimeout(semResposta);
      const primeira = !cobranca || !!cobranca.erro || !!c?.erro;
      cobranca = c;
      desenhar();
      if (primeira) dizer(); // senão, o recado da última mudança continua
    }
    /** A página abriu. */
    function ler() {
      perguntando = false;
      // lado principal antigo não conhece o pedido: nada responde
      if (cobranca === undefined) semResposta ??= setTimeout(() => receber(null), 20000);
      ponte.lerCobranca?.();
      desenhar();
      dizer();
    }
    pintar(null, '');
    ponte.aoCobranca?.(receber);
    return { pagina: [recado, area], pintar, ler };
  }

  return { categoria, estado, criar, LIBERAR };
})();
