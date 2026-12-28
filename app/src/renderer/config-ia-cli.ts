// O programa de uma IA na página dela das Configurações: a conta, a pasta, a versão, a atualização e o diagnóstico. O login e
// a atualização abrem um terminal, que roda na pasta do usuário. Script comum (sem import), depois de config-ia-modelos.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const CliDaIa = (() => {
  type Conta = import('../comum/ia-claude').ContaClaude;
  type Versao = import('../comum/ia-claude').VersaoClaude;
  type Diagnostico = { itens: import('../comum/ia-claude').ItemDiagnostico[]; saida: string };
  type Pedido = PedidoIaClaude['tipo'];

  interface Acoes {
    pedir: PedirIaClaude;
    /** O pedido que abre um terminal: aberto, leva até ele. */
    levar: PedirIaClaude;
    /** A situação da conta mudou, ou se descobriu que o lado principal é antigo. */
    mudou(): void;
    /** Entrou na conta agora: já dá para ler os limites. */
    entrou(): void;
    /** Com mais de uma conta, a deste projeto: é dela a pasta e o diagnóstico. */
    daqui?(): { nome: string; pasta: string } | null | undefined;
  }

  /** A conta em título, frase e o texto do botão de entrar. null: conferindo. Pura. */
  function daConta(
    c: Conta | null,
    { planos, contas }: Pick<PaginaIa, 'planos' | 'contas'>,
  ): PaginaIa['contas']['fora'] {
    if (!c) return { titulo: 'Conferindo a sua conta…', frase: '', entrar: '' };
    const dela = contas[c.situacao];
    // o nome do plano como a empresa o escreve; desconhecido, fica de fora
    const comPlano = c.situacao === 'assinatura' && Object.hasOwn(planos, c.plano);
    return comPlano ? { ...dela, frase: `${dela.frase} Plano ${planos[c.plano]}.` } : dela;
  }

  /** A frase da versão. instalada: a que a procura achou. Pura. */
  function daVersao(instalada: string, v: Versao | null, { diagnostico }: Pick<PaginaIa, 'diagnostico'>): string {
    const aqui = instalada
      ? `Instalada: ${instalada}.`
      : `Instalado, mas não disse a versão.${diagnostico ? ' Rode o diagnóstico.' : ''}`;
    if (!v?.disponivel) return aqui;
    const nova = v.emDia ? 'É a mais nova.' : `Disponível: ${v.disponivel}.`;
    return `${aqui} ${nova}`;
  }

  function criar(ia: PaginaIa, { pedir, levar, mudou, entrou, daqui }: Acoes) {
    const { h, icone, botao, cartao, linha } = Pecas;
    const { espera } = CamposIa;
    let instalada = ''; // a versão que a procura das IAs achou
    let conta: Conta | null = null;
    let antigo = false;
    let versao: Versao | null = null;
    let diagnostico: Diagnostico | null = null;
    const andando = new Set<Pedido>();
    const erros: Partial<Record<Pedido, string>> = {};
    let lendoConta: Promise<void> | null = null;
    let aberto: '' | 'entrar' | 'atualizar' = ''; // o terminal dele pode ainda estar rodando

    const areaConta = h('div');
    const areaPasta = h('div');
    const areaCli = h('div');

    /** Um pedido por vez de cada tipo; o erro fica junto do botão dele. */
    async function fazer(
      p: PedidoIaClaude,
      comOk: (r: Extract<RespostaIaClaude, { ok: unknown }>) => void,
      por = pedir,
    ) {
      if (andando.has(p.tipo)) return;
      andando.add(p.tipo);
      delete erros[p.tipo];
      pintar();
      const r = await por(p);
      andando.delete(p.tipo);
      if (!r) antigo = true;
      else if ('erro' in r) erros[p.tipo] = r.erro;
      else comOk(r);
      pintar();
      mudou();
    }

    /** Com uma leitura no meio, lê outra vez depois dela: a que anda não sabe do que acabou de mudar. */
    function lerConta(): Promise<void> {
      const ler = () =>
        fazer({ tipo: 'conta' }, r => {
          if (r.pedido !== 'conta') return;
          if (conta && conta.situacao !== 'assinatura' && r.ok.situacao === 'assinatura') entrou();
          conta = r.ok;
          if (aberto === 'entrar' && conta.situacao === 'assinatura') aberto = '';
        });
      const esta = lendoConta ? lendoConta.then(() => ler()) : ler();
      lendoConta = esta.finally(() => {
        if (lendoConta === fila) lendoConta = null;
      });
      const fila = lendoConta;
      return esta;
    }
    const terminal = (tipo: 'entrar' | 'atualizar') => fazer({ tipo }, () => (aberto = tipo), levar);
    const checar = () => fazer({ tipo: 'versao', checar: true }, r => r.pedido === 'versao' && (versao = r.ok));
    const diagnosticar = () => {
      diagnostico = null;
      return fazer({ tipo: 'diagnostico' }, r => r.pedido === 'diagnostico' && (diagnostico = r.ok));
    };

    const erro = (...de: Pedido[]) =>
      de.map(p => erros[p] && h('span', { class: 'p-erro ia-erro', role: 'alert' }, erros[p]));

    function daAreaConta() {
      const { titulo, frase, entrar, discreto } = daConta(conta, ia);
      const conectado = conta?.situacao === 'assinatura';
      return cartao(
        'Assinatura',
        {},
        linha(
          titulo,
          [frase, erro('conta', 'entrar')],
          [
            (conta?.situacao === 'duvida' || (!conta && erros.conta)) &&
              espera('conta', ['Conferir de novo', 'Conferindo…'], andando.has('conta'), lerConta),
            entrar &&
              espera(
                'entrar',
                [entrar, 'Abrindo…'],
                andando.has('entrar'),
                () => terminal('entrar'),
                conectado || discreto ? 'liso' : 'forte',
                'terminal',
              ),
          ],
        ),
      );
    }

    function resultado({ itens, saida }: Diagnostico) {
      const ICONE = { ok: 'entregou', aviso: 'info', erro: 'falhou' } as const;
      const PALAVRA_DO_NIVEL = { ok: 'certo', aviso: 'aviso', erro: 'erro' };
      return h(
        'div',
        { class: 'ia-diagnostico' },
        h(
          'ul',
          null,
          itens.map(i =>
            h(
              'li',
              { class: i.nivel !== 'aviso' && i.nivel }, // .aviso é o cartão do sino (avisos.css)
              icone(ICONE[i.nivel], 14),
              h(
                'div',
                null,
                h('span', { class: 'oculto' }, `${PALAVRA_DO_NIVEL[i.nivel]}: `),
                i.texto,
                i.detalhe && h('p', { class: 'p-ajuda' }, i.detalhe),
              ),
            ),
          ),
        ),
        h(
          'details',
          { class: 'ia-dobra' },
          h('summary', { 'data-k': 'ver-tudo' }, icone('seta', 14), 'Ver a resposta inteira, em inglês'),
          h('pre', { tabindex: '0', 'aria-label': `Resposta do ${ia.diagnostico!.comando}` }, saida),
        ),
      );
    }

    function daAreaCli() {
      const emDia = versao?.emDia === true;
      const dela = daqui?.();
      return cartao(
        'CLI',
        {},
        linha(
          'Versão',
          [
            daVersao(instalada, versao, ia),
            !emDia && ' Atualizar abre um terminal; o que já está aberto segue na versão antiga até fechar.',
            versao?.erro && h('span', { class: 'p-erro ia-erro', role: 'alert' }, versao.erro),
            erro('versao', 'atualizar'),
          ],
          [
            espera('versao', ['Checar', 'Checando…'], andando.has('versao'), checar, 'liso', 'atualizar'),
            emDia
              ? botao('Atualizar', null, '', { 'data-k': 'atualizar', disabled: true, title: 'Já é a mais nova' })
              : espera(
                  'atualizar',
                  ['Atualizar', 'Abrindo…'],
                  andando.has('atualizar'),
                  () => terminal('atualizar'),
                  '',
                  'terminal',
                ),
          ],
        ),
        ia.diagnostico &&
          linha(
            `Diagnóstico (${ia.diagnostico.comando})`,
            [ia.diagnostico.ajuda, dela && ` Confere a conta ${dela.nome}.`, erro('diagnostico')],
            espera('diagnostico', ['Rodar', 'Rodando…'], andando.has('diagnostico'), diagnosticar),
          ),
        diagnostico && resultado(diagnostico),
      );
    }

    function daPasta() {
      const dela = daqui?.();
      return dela?.pasta ? `Da conta ${dela.nome}: ${dela.pasta}` : conta?.pasta;
    }
    function pintar() {
      const trocar = (area: HTMLElement, novo: () => HTMLElement) =>
        redesenhar(area, () => area.replaceChildren(novo()));
      trocar(areaConta, daAreaConta);
      trocar(areaCli, daAreaCli);
      trocar(areaPasta, () =>
        linha(
          'Pasta da configuração',
          [daPasta(), erro('pasta')],
          espera('pasta', ['Abrir pasta', 'Abrindo…'], andando.has('pasta'), () => fazer({ tipo: 'pasta' }, () => {})),
        ),
      );
    }
    pintar();

    return {
      areaConta,
      areaPasta,
      areaCli,
      pintar,
      lerConta,
      conta: () => conta,
      /** O lado principal não conhece os pedidos desta página. */
      antigo: () => antigo,
      /** A procura das IAs respondeu. Com um terminal nosso aberto, é ele que pode ter acabado. */
      achou(nova: string) {
        if (nova !== instalada) {
          if (versao) versao = null; // a comparação era com a de antes
          if (aberto === 'atualizar') aberto = '';
          instalada = nova;
          pintar();
        }
        if (aberto === 'entrar') void lerConta();
      },
    };
  }

  return { criar, daConta, daVersao };
})();
