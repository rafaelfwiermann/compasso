// O programa do Claude na página dele das Configurações: a conta, a pasta, a versão, a atualização e o diagnóstico. O login e
// a atualização abrem um terminal, que roda na pasta do usuário. Script comum (sem import), depois de config-claude-modelos.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-claude.js
const CliDoClaude = (() => {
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
  }

  /** O nome do plano como a Anthropic o escreve; desconhecido, fica de fora. */
  const PLANOS: Record<string, string> = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' };

  /** A conta em título, frase e o texto do botão de entrar. null: conferindo. Pura. */
  function daConta(c: Conta | null): { titulo: string; frase: string; entrar: string } {
    if (!c) return { titulo: 'Conferindo a sua conta…', frase: '', entrar: '' };
    const plano = Object.hasOwn(PLANOS, c.plano) ? ` Plano ${PLANOS[c.plano]}.` : '';
    return {
      assinatura: {
        titulo: 'Conectado com a sua assinatura',
        frase: `O uso sai do limite do seu plano.${plano}`,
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
    }[c.situacao];
  }

  /** A frase da versão. instalada: a que a procura achou. Pura. */
  function daVersao(instalada: string, v: Versao | null): string {
    const aqui = instalada ? `Instalada: ${instalada}.` : 'Instalado, mas não disse a versão. Rode o diagnóstico.';
    if (!v?.disponivel) return aqui;
    const nova = v.emDia ? 'É a mais nova.' : `Disponível: ${v.disponivel}.`;
    return `${aqui} ${nova}`;
  }

  function criar({ pedir, levar, mudou, entrou }: Acoes) {
    const { h, icone, botao, cartao, linha } = Pecas;
    const { espera } = CamposClaude;
    let instalada = ''; // a versão que a procura das IAs achou
    let conta: Conta | null = null;
    let antigo = false;
    let versao: Versao | null = null;
    let diagnostico: Diagnostico | null = null;
    const andando = new Set<Pedido>();
    const erros: Partial<Record<Pedido, string>> = {};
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

    const lerConta = () =>
      fazer({ tipo: 'conta' }, r => {
        if (r.pedido !== 'conta') return;
        if (conta && conta.situacao !== 'assinatura' && r.ok.situacao === 'assinatura') entrou();
        conta = r.ok;
        if (aberto === 'entrar' && conta.situacao === 'assinatura') aberto = '';
      });
    const terminal = (tipo: 'entrar' | 'atualizar') => fazer({ tipo }, () => (aberto = tipo), levar);
    const checar = () => fazer({ tipo: 'versao', checar: true }, r => r.pedido === 'versao' && (versao = r.ok));
    const diagnosticar = () => {
      diagnostico = null;
      return fazer({ tipo: 'diagnostico' }, r => r.pedido === 'diagnostico' && (diagnostico = r.ok));
    };

    const erro = (...de: Pedido[]) =>
      de.map(p => erros[p] && h('span', { class: 'p-erro claude-erro', role: 'alert' }, erros[p]));

    function daAreaConta() {
      const { titulo, frase, entrar } = daConta(conta);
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
                conectado ? 'liso' : 'forte',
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
        { class: 'claude-diagnostico' },
        h(
          'ul',
          null,
          itens.map(i =>
            h(
              'li',
              { class: i.nivel },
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
          { class: 'claude-dobra' },
          h('summary', { 'data-k': 'ver-tudo' }, icone('seta', 14), 'Ver a resposta inteira, em inglês'),
          h('pre', { tabindex: '0', 'aria-label': 'Resposta do claude doctor' }, saida),
        ),
      );
    }

    function daAreaCli() {
      const emDia = versao?.emDia === true;
      return cartao(
        'CLI',
        {},
        linha(
          'Versão',
          [
            daVersao(instalada, versao),
            !emDia && ' Atualizar abre um terminal; o que já está aberto segue na versão antiga até fechar.',
            versao?.erro && h('span', { class: 'p-erro claude-erro', role: 'alert' }, versao.erro),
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
        linha(
          'Diagnóstico (claude doctor)',
          ['Confere a instalação, a configuração e a internet. Só lê, não muda nada.', erro('diagnostico')],
          espera('diagnostico', ['Rodar', 'Rodando…'], andando.has('diagnostico'), diagnosticar),
        ),
        diagnostico && resultado(diagnostico),
      );
    }

    function pintar() {
      const trocar = (area: HTMLElement, novo: () => HTMLElement) =>
        redesenhar(area, () => area.replaceChildren(novo()));
      trocar(areaConta, daAreaConta);
      trocar(areaCli, daAreaCli);
      trocar(areaPasta, () =>
        linha(
          'Pasta da configuração',
          [conta?.pasta, erro('pasta')],
          espera('pasta', ['Abrir pasta', 'Abrindo…'], andando.has('pasta'), () => fazer({ tipo: 'pasta' }, () => {})),
        ),
      );
    }
    pintar();

    return {
      areaConta,
      areaPasta,
      areaCli,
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
