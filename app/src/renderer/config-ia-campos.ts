// As escolhas simples da página de uma IA nas Configurações (config-ia.ts): cada uma é um campo da config, vale sem botão
// de salvar e some se o servidor não a tem. Quais são vem da tabela da IA. Script comum (sem import), depois de pecas.js.

type CampoIa = Exclude<
  Extract<keyof import('../comum/ipc').Config, `${IaTela['chave']}_${string}` | `uso_teto_${string}`>,
  `${IaTela['chave']}_${'modelos' | 'ligado'}`
>;

/** opcoes: sem elas, é ligar e desligar. palavras: o que mais a busca acha. porValor: a frase do escolhido, antes da ajuda. */
interface DescricaoCampo {
  titulo: string;
  palavras: string;
  ajuda: string;
  opcoes?: [string, string][];
  porValor?: Record<string, string>;
}
type CamposDaIa = Partial<Record<CampoIa, DescricaoCampo>>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os config-ia*.js e o renderer.js
const CamposIa = (() => {
  type Config = import('../comum/ipc').Config;
  const PORCENTOS = Array.from({ length: 11 }, (_, i): [string, string] => [`${50 + i * 5}`, `${50 + i * 5}%`]);
  const TETO_PADRAO = 90;
  /** O título do primeiro teto, igual nas três: é por ele que o aviso e o quadro dos limites levam até lá. */
  const TETO = 'Teto das 5 horas';

  function criar(
    ia: Pick<PaginaIa, 'tetos' | 'barra' | 'ultimoPadrao' | 'jeito'>,
    gravar: (m: Partial<Config>) => unknown,
  ) {
    const { h, chave, linha, seletor } = Pecas;
    const pintores: ((c: Config | null) => void)[] = [];

    function campo(nome: CampoIa, { titulo, ajuda, opcoes, porValor }: DescricaoCampo): HTMLElement {
      const deNumero = opcoes === PORCENTOS;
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
      const frase = porValor && el.querySelector('p')!;
      pintores.push(c => {
        const v = c?.[nome];
        if (frase) frase.textContent = `${porValor[String(v ?? '')] ?? ''} ${ajuda}`.trim();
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
    const grupo = (campos: CamposDaIa) =>
      (Object.entries(campos) as [CampoIa, DescricaoCampo][]).map(([nome, d]) => campo(nome, d));

    return {
      tetos: grupo(ia.tetos),
      barra: grupo(ia.barra),
      ultimoPadrao: grupo(ia.ultimoPadrao)[0],
      jeito: grupo(ia.jeito),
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

  /** Esc num pedaço que abriu na página: desiste dele, e a tecla não chega à tela de trás. */
  const comEsc = (fazer: () => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    fazer();
  };

  return { criar, espera, comEsc, PORCENTOS, TETO_PADRAO, TETO };
})();
