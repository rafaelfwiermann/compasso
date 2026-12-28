// As contas a mais do Claude e do Codex na página da IA (config-ia.ts): a lista, os pedidos e o ligar e desligar. A linha de
// cada conta está em config-ia-contas-linha.ts; adicionar e pôr de volta, em config-ia-contas-form.ts; tirar, em
// config-ia-contas-tirar.ts. Com uma conta só, fica vazia até o dono pedir outra. Nada abre janela, e nada aqui sugere trocar de
// conta por causa do limite. Script comum (sem import), depois desses três, de config-ia-contas-projetos.js e de
// config-ia-levar.js; os estilos estão em config-ia.css.

/** O que as peças de "Contas" (a linha, o formulário e o tirar) usam da lista, que é quem as junta. */
interface ListaDeContas {
  chave: 'claude' | 'codex';
  p: PaginaIa;
  levando: ReturnType<typeof LevarDaIa.criar>;
  /** Os tetos da conta do programa são os da IA, e moram na config. */
  gravar(m: Partial<import('../comum/ipc').Config>): unknown;
  reler(): Promise<void>;
  focar(k: string): void;
  config(): import('../comum/ipc').Config | null;
  lida(id: string): import('../comum/contas').SituacaoDaConta | undefined;
  nome(id: string): string;
  varias(): boolean;
  ligada(): boolean;
  /** É a conta deste projeto. */
  daqui(id: string): boolean;
  /** Os projetos que o dono pôs nesta conta. */
  quemUsa(id: string): string[];
  /** O data-k do que espera resposta; '' se nada. */
  andando(): string;
  /** A última mudança valeu, mas deixou um aviso. */
  avisou(): boolean;
  recusa(onde: string): HTMLElement | false;
  recusaDoCampo(onde: string): string;
  /** O que a recusa diz estar aberto na conta; vazio se ela não traz a lista. */
  abertos(onde: string): import('../comum/contas').AbertoNaConta[];
  /** A tela mesma recusa, sem pedir nada. */
  recusar(onde: string, texto: string): void;
  mudar(
    mudanca: import('../comum/contas').MudancaContas,
    k: string,
    onde?: string,
  ): Promise<Extract<import('../comum/ia-claude').RespostaIaClaude, { pedido: 'contas'; ok: unknown }>['ok'] | null>;
  simples(mudanca: import('../comum/contas').MudancaContas, k: string, dizer: () => string): Promise<void>;
  acabou(texto: string, foco?: string): void;
  /** Fecha o que estava aberto e apaga os recados. */
  limpar(): void;
  desistir(k: string): () => void;
  desenhar(): void;
  entrar(conta: string, nova?: boolean): Promise<void>;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const ContasDaIa = (() => {
  type Config = import('../comum/ipc').Config;
  type Mudanca = import('../comum/contas').MudancaContas;
  /** O que a busca e o Início acham na página. */
  const CONTAS = 'Mais de uma conta';

  interface Acoes {
    pedir: PedirIaClaude;
    levar: PedirIaClaude;
    /** Os tetos da conta do programa são os da IA, e moram na config. */
    gravar(m: Partial<Config>): unknown;
    /** Lê de novo como estão as contas. */
    reler(): Promise<void>;
    /** A situação da conta deste projeto pode ser outra. */
    mudou(): void;
    /** Põe o teclado no elemento com este data-k, também fora daqui. */
    focar(k: string): void;
  }

  function criar(chave: 'claude' | 'codex', p: PaginaIa, o: Acoes) {
    const { h, botao, cartao, chave: chaveLiga } = Pecas;
    const { regra } = p.maisContas!;
    const area = h('div', { class: 'ia-contas' });
    const recado = h('p', { class: 'config-estado', role: 'status' });
    let c: Config | null = null;
    let sabe = false; // o lado principal e o servidor têm contas
    let lidas: ContasLidas | null = null;
    let andando = ''; // o data-k do que espera resposta
    let erro: { onde: string; texto: string; abertos?: import('../comum/contas').AbertoNaConta[] } | null = null;
    let entrando: { conta: string; nova: boolean } | null = null; // o terminal do login pode ainda estar aberto

    const nome = (id: string) => ContasIa.nome(c, chave, id);
    const varias = () => sabe && ContasIa.varias(c, chave);
    const ligada = () => ContasIa.ligada(c, chave);
    const doProjeto = () => ContasIa.doProjeto(c, chave, projetos.aqui()?.caminho ?? '');

    // ---------- os pedidos
    /** Um por vez. onde: junto de que fica a recusa. */
    async function mudar(mudanca: Mudanca, k: string, onde = 'geral') {
      if (andando) return null;
      [andando, erro, recado.textContent] = [k, null, ''];
      desenhar();
      const r = await o.pedir({ tipo: 'contas', mudanca });
      andando = '';
      if (r?.pedido === 'contas' && 'ok' in r) {
        if (r.ok.aviso) erro = { onde: 'geral', texto: r.ok.aviso };
        return r.ok;
      }
      erro = { onde, texto: PedidosNumerados.recusa(r), ...(r && 'erro' in r && { abertos: r.abertos }) };
      desenhar();
      return null;
    }
    const fechar = () => {
      form.fechar();
      linha.fechar();
      tirar.fechar();
    };
    /** Fecha o que estava aberto, diz o que houve e põe o teclado no lugar. */
    function acabou(texto: string, foco = '') {
      fechar();
      recado.textContent = texto;
      desenhar();
      o.mudou();
      if (foco) o.focar(foco);
    }
    async function entrar(conta: string, nova = false) {
      const k = `entrar:${conta}`;
      if (andando) return;
      [andando, erro, recado.textContent] = [k, null, ''];
      desenhar();
      const r = await o.levar({ tipo: 'entrar', conta });
      andando = '';
      if (r && 'ok' in r) entrando = { conta, nova };
      else erro = { onde: conta, texto: PedidosNumerados.recusa(r) };
      desenhar();
    }
    /** O terminal do login fechou: diz como acabou. */
    function contarLogin() {
      if (!entrando || projetos.loginAberto(entrando.conta) || !lidas?.has(entrando.conta)) return;
      const { conta, nova } = entrando;
      const s = lidas.get(conta)!;
      entrando = null;
      const iguais = ContasIa.mesmoLogin(c, chave, s);
      recado.textContent = iguais
        ? `O login de ${nome(conta)} terminou: ${iguais}.`
        : s.repetida
          ? `O login de ${nome(conta)} já é o de outra conta da lista.`
          : s.situacao === 'assinatura'
            ? `${nome(conta)} entrou.${nova && varias() ? ' Escolha abaixo os projetos que usam esta conta.' : ''}`
            : s.situacao === 'fora'
              ? `Ninguém entrou em ${nome(conta)}. A conta fica na lista: entre quando quiser, ou tire.`
              : '';
      desenhar();
    }
    async function simples(mudanca: Mudanca, k: string, dizer: () => string) {
      if ((await mudar(mudanca, k)) === null) return o.focar(k);
      acabou(dizer(), k);
    }

    const projetos = ContasDosProjetos.criar(chave, p.curto, {
      escolher: (projeto, conta, k, dizer) => void simples({ fazer: 'projeto', projeto, conta }, k, dizer),
      mudou: () => {
        desenhar();
        o.mudou();
      },
    });

    const dizer = (texto: string) => (recado.textContent = texto);
    const levando = LevarDaIa.criar({ ...o, chave, nome, dizer, desenhar: () => desenhar() });

    // ---------- as peças
    const desistir = (k: string) => () => {
      if (andando) return;
      erro = null;
      acabou('', k);
    };
    const lista: ListaDeContas = {
      ...{ chave, p, levando, nome, varias, ligada, mudar, simples, acabou, desistir, entrar },
      gravar: m => o.gravar(m),
      reler: () => o.reler(),
      focar: k => o.focar(k),
      desenhar: () => desenhar(),
      config: () => c,
      lida: id => lidas?.get(id),
      daqui: id => !!projetos.aqui() && doProjeto() === id,
      quemUsa: id =>
        Object.entries(c?.conta_do_projeto ?? {}).flatMap(([k, v]) => (v[chave] === id ? [projetos.nome(k)] : [])),
      andando: () => andando,
      avisou: () => !!erro,
      recusa: onde => erro?.onde === onde && h('p', { class: 'p-erro ia-erro', role: 'alert' }, erro.texto),
      recusaDoCampo: onde => (erro?.onde === onde ? erro.texto : ''),
      abertos: onde => (erro?.onde === onde && erro.abertos) || [],
      recusar: (onde, texto) => {
        erro = { onde, texto };
        desenhar();
      },
      limpar: () => {
        fechar();
        [erro, recado.textContent] = [null, ''];
      },
    };
    const form = FormContaIa.criar(lista);
    const tirar = TirarContaIa.criar(lista);
    const linha = LinhaContaIa.criar(lista, tirar);

    // ---------- os cartões
    function cartaoContas() {
      const el = cartao(
        'Contas',
        { frase: 'Cada uma tem a sua pasta: login, conversas e limites separados.' },
        ContasIa.lista(c, chave).map(linha.el),
        form.aberto()
          ? form.el()
          : ligada() &&
              h(
                'div',
                { class: 'conta-pe' },
                botao('Adicionar conta', abrirForm, 'liso', { 'data-k': 'conta-abrir-form' }, 'mais'),
              ),
        h(
          'p',
          { class: 'p-ajuda conta-pe' },
          `O compasso nunca troca de conta por causa do limite, nem sugere isso. ${regra}`,
        ),
      );
      return el;
    }
    function cartaoLigar() {
      const padrao = nome(ContasIa.padrao(c, chave));
      const frase = ligada()
        ? 'Desligada, tudo o que for novo abre na conta padrão. Conversas de outra conta continuam nela, e nada é apagado. Padrão: ligada.'
        : `Desligada: tudo o que é novo abre em ${padrao}. As outras contas e as escolhas ficam guardadas.`;
      const dizer = () => (ligada() ? 'Cada projeto volta à conta escolhida.' : 'O que é novo abre na conta padrão.');
      const mudou = (ligado: boolean) => void simples({ fazer: 'ligar', ligado }, 'conta-ligar', dizer);
      const el = chaveLiga('Usar mais de uma conta', ligada(), mudou, frase, { 'data-k': 'conta-ligar' });
      el.dataset.ajuste = CONTAS;
      return cartao('', {}, el);
    }

    function abrirForm() {
      lista.limpar();
      form.abrir();
      levando.fechar();
      desenhar();
      o.focar(c?.contas_do_programa?.[chave] ? 'conta-nova' : 'conta-atual');
    }
    function desenhar() {
      const usa = sabe && ContasIa.usa(c, chave);
      const soForm = () =>
        form.aberto() &&
        cartao(
          'Adicionar conta',
          { frase: 'Cada conta tem a sua pasta: login, conversas e limites separados.' },
          form.el(),
        );
      const partes = !sabe
        ? []
        : [
            recado,
            lista.recusa('geral'),
            varias() ? cartaoContas() : soForm(),
            varias() && ligada() && projetos.cartao(c, lidas),
            usa && cartaoLigar(),
          ];
      linha.pintarLimites();
      redesenhar(area, () => area.replaceChildren(...partes.filter((x): x is HTMLElement => !!x)));
    }

    return {
      area,
      varias,
      abrirForm,
      pintarLimites: () => linha.pintarLimites(),
      /** O item do "⋯", que é a entrada de quem tem uma conta só. */
      podeAdicionar: () => sabe && !varias() && ligada(),
      sabe: () => sabe,
      config(nova: Config | null, principalSabe: boolean) {
        c = nova;
        sabe = principalSabe && ContasIa.sabe(nova, chave);
        desenhar();
      },
      /** Como estão as contas; null: ainda não se sabe. */
      situacoes(conta: import('../comum/ia-claude').ContaClaude | null) {
        levando.servidor(conta?.leva === true);
        lidas =
          conta &&
          new Map([{ ...conta, conta: chave, repetida: false }, ...(conta.outras ?? [])].map(x => [x.conta, x]));
        desenhar();
      },
      uso: (u: UsoTela | null) => linha.uso(u),
      /** Há um login de que a tela ainda não disse como acabou. */
      entrando: () => !!entrando,
      /** Depois de uma leitura começada com o terminal já fechado. */
      contarLogin,
      /** A conta em que este projeto abre, para o alto da página, a pasta e o diagnóstico; null: a IA só tem uma. */
      daqui() {
        if (!varias()) return null;
        const id = doProjeto();
        const s = lidas?.get(id);
        const situacao = s && (s.repetida ? ('fora' as const) : s.situacao);
        return { id, nome: nome(id), ligada: ligada(), pasta: s?.pasta ?? '', plano: s?.plano ?? '', situacao };
      },
    };
  }

  return { criar, CONTAS };
})();
