// As contas a mais do Claude e do Codex na página da IA (config-ia.ts): a lista com os limites e os tetos de cada uma,
// adicionar, entrar, renomear, tirar e pôr de volta. Com uma conta só, fica vazia até o dono pedir
// outra. Nada abre janela, e nada aqui sugere trocar de conta por causa do limite. Script comum (sem import), depois de
// config-ia-contas-projetos.js e config-ia-levar.js; os estilos estão em config-ia.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia.js
const ContasDaIa = (() => {
  type Config = import('../comum/ipc').Config;
  type Mudanca = import('../comum/contas').MudancaContas;
  /** O que a busca e o Início acham na página. */
  const CONTAS = 'Mais de uma conta';
  const MAX_NOME = '40'; // o do servidor (nomeDeFora)

  interface Acoes {
    pedir: PedirIaClaude;
    levar: PedirIaClaude;
    /** Os tetos da conta do programa são os da IA, e moram na config. */
    gravar(m: Partial<Config>): unknown;
    /** Lê de novo como estão as contas. */
    reler(): void;
    /** A situação da conta deste projeto pode ser outra. */
    mudou(): void;
    /** Põe o teclado no elemento com este data-k, também fora daqui. */
    focar(k: string): void;
  }
  interface Formulario {
    atual: string;
    nova: string;
    levar: boolean;
  }

  function criar(chave: 'claude' | 'codex', p: PaginaIa, o: Acoes) {
    const { h, botao, campo, cartao, chave: chaveLiga, etiqueta, seletor } = Pecas;
    const { espera, comEsc, PORCENTOS } = CamposIa;
    const { empresa, regra } = p.maisContas!;
    const area = h('div', { class: 'ia-contas' });
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const medidas = new Map<string, HTMLElement>(); // ficam entre um desenho e outro: o tempo anda sem refazer o resto
    let c: Config | null = null;
    let sabe = false; // o lado principal e o servidor têm contas
    let lidas: ContasLidas | null = null;
    let uso: UsoTela | null | undefined;
    let form: Formulario | null = null;
    let editando = '';
    let nomeEditado = '';
    let tirando = '';
    let andando = ''; // o data-k do que espera resposta
    let erro: { onde: string; texto: string } | null = null;
    let entrando: { conta: string; nova: boolean } | null = null; // o terminal do login pode ainda estar aberto

    const nome = (id: string) => ContasIa.nome(c, chave, id);
    const varias = () => sabe && ContasIa.varias(c, chave);
    const ligada = () => ContasIa.ligada(c, chave);
    const doProjeto = () => ContasIa.doProjeto(c, chave, projetos.aqui()?.caminho ?? '');
    const pronta = (id: string) => {
      const s = lidas?.get(id);
      return !!s && s.situacao === 'assinatura' && !s.repetida;
    };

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
      erro = { onde, texto: PedidosNumerados.recusa(r) };
      desenhar();
      return null;
    }
    /** Fecha o que estava aberto, diz o que houve e põe o teclado no lugar. */
    function acabou(texto: string, foco = '') {
      [form, editando, tirando] = [null, '', ''];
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
      recado.textContent = s.repetida
        ? `O login de ${nome(conta)} já é o de outra conta da lista.`
        : s.situacao === 'assinatura'
          ? `${nome(conta)} entrou.${nova && varias() ? ' Escolha abaixo os projetos que usam esta conta.' : ''}`
          : s.situacao === 'fora'
            ? `Ninguém entrou em ${nome(conta)}. A conta fica na lista: entre quando quiser, ou tire.`
            : '';
      desenhar();
    }

    async function adicionar(ev: Event) {
      ev.preventDefault();
      if (!form || andando) return;
      const primeira = !c?.contas_do_programa?.[chave];
      const { atual, nova, levar } = form;
      const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      if (primeira && atual.trim() && igual(atual, nova)) {
        erro = { onde: 'nova', texto: 'As duas precisam de nomes diferentes.' };
        desenhar();
        return o.focar('conta-nova');
      }
      // o nome da que já se usa vem antes: sem ele, a tela teria duas contas e só uma com nome
      if (
        primeira &&
        (await mudar({ fazer: 'renomear', conta: chave, nome: atual }, 'conta-adicionar', 'atual')) === null
      )
        return o.focar('conta-atual');
      const pedido = { fazer: 'adicionar' as const, nome: nova, ...(levando.sabe() && levar && { levar }) };
      const feito = await mudar(pedido, 'conta-adicionar', 'nova');
      if (!feito) return o.focar('conta-nova');
      acabou('');
      levando.chegou(feito.conta, feito.levado);
      o.reler();
      await entrar(feito.conta, true);
    }
    async function renomear(ev: Event, conta: string) {
      ev.preventDefault();
      if ((await mudar({ fazer: 'renomear', conta, nome: nomeEditado }, 'conta-salvar', `nome:${conta}`)) === null)
        return o.focar(`conta-nome:${conta}`);
      acabou(`A conta agora se chama ${nome(conta)}. O login e as conversas são os mesmos.`, `conta-mais:${conta}`);
    }
    async function tirar(conta: string) {
      const antes = nome(conta);
      if ((await mudar({ fazer: 'tirar', conta }, 'conta-tirar', `tirar:${conta}`)) === null)
        return o.focar('conta-cancelar');
      const saiu = !erro; // o aviso diz que o login ficou
      acabou(
        saiu ? `${antes} saiu do compasso e do login. As conversas ficaram na pasta dela.` : '',
        varias() ? 'conta-abrir-form' : 'mais',
      );
      o.reler();
    }
    async function voltar(conta: string) {
      if ((await mudar({ fazer: 'voltar', conta }, `conta-volta:${conta}`, 'form')) === null) return;
      acabou('');
      o.reler();
      await entrar(conta, true);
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

    // ---------- os pedaços
    const recusa = (onde: string) =>
      erro?.onde === onde && h('p', { class: 'p-erro ia-erro', role: 'alert' }, erro.texto);
    const recusaDoCampo = (onde: string) => (erro?.onde === onde ? erro.texto : '');
    const desistir = (k: string) => () => {
      if (andando) return;
      erro = null;
      acabou('', k);
    };
    function caixaDeNome(rotulo: string, k: string, valor: string, aoEscrever: (v: string) => void, mais: object) {
      const props = { type: 'text', value: valor, maxlength: MAX_NOME, autocomplete: 'off', 'data-k': k };
      const oninput = (e: Event) => aoEscrever((e.target as HTMLInputElement).value);
      return campo(rotulo, h('input', { ...props, oninput }), mais);
    }

    function menu(ancora: HTMLElement, id: string) {
      const abrir = (qual: 'editar' | 'tirar', foco: string) => () => {
        [form, erro, recado.textContent] = [null, null, ''];
        [editando, tirando] = qual === 'editar' ? [id, ''] : ['', id];
        nomeEditado = nome(id);
        levando.fechar();
        desenhar();
        o.focar(foco);
      };
      const tornar = () =>
        void simples(
          { fazer: 'padrao', conta: id },
          `conta-mais:${id}`,
          () => `${nome(id)} é a conta padrão: vale nas próximas conversas dos projetos sem conta escolhida.`,
        );
      Pecas.menu(ancora, [
        { texto: 'Renomear', icone: 'editar', fazer: abrir('editar', `conta-nome:${id}`) },
        ...(ContasIa.padrao(c, chave) !== id && !lidas?.get(id)?.repetida
          ? [
              {
                texto: 'Tornar padrão',
                icone: 'entregou',
                dica: 'A dos projetos sem conta escolhida',
                fazer: tornar,
              } as const,
            ]
          : []),
        { texto: pronta(id) ? 'Entrar de novo' : 'Entrar', icone: 'terminal', fazer: () => void entrar(id) },
        ...levando.noMenu(id, () => ([form, editando, tirando, erro, recado.textContent] = [null, '', '', null, ''])),
        ...(id === chave
          ? []
          : (['divisa', { texto: 'Tirar conta…', icone: 'fechar', fazer: abrir('tirar', 'conta-cancelar') }] as const)),
      ]);
    }

    function tetos(id: string) {
      const daIa = Object.keys(p.tetos) as CampoIa[];
      const geral = daIa.map(k => Number(c?.[k] ?? CamposIa.TETO_PADRAO));
      const dela = c?.contas?.[chave]?.find(x => x.id === id);
      const seus = [dela?.teto_5h_pct ?? 0, dela?.teto_semana_pct ?? 0];
      const um = (i: 0 | 1, texto: string) => {
        const k = `conta-teto-${i}:${id}`;
        const valor = id === chave ? geral[i] : seus[i];
        const opcoes =
          id === chave ? [...PORCENTOS] : [['0', `Padrão (${geral[i]}%)`] as [string, string], ...PORCENTOS];
        if (!opcoes.some(([v]) => v === String(valor))) opcoes.push([String(valor), `${valor}%`]);
        const escolheu = (e: Event) => {
          const v = Number((e.target as HTMLSelectElement).value);
          if (id === chave) return void o.gravar({ [daIa[i]]: v });
          const [teto_5h_pct, teto_semana_pct] = seus.map((x, j) => (j === i ? v : x));
          void simples({ fazer: 'tetos', conta: id, teto_5h_pct, teto_semana_pct }, k, () => '');
        };
        const props = { 'data-k': k, 'aria-label': `Teto ${texto} da conta ${nome(id)}` };
        const ajuste = id === chave && i === 0 && CamposIa.TETO; // é aonde o aviso e o quadro dos limites levam
        return h('label', { 'data-ajuste': ajuste }, seletor(opcoes, String(valor), escolheu, props), texto);
      };
      return h('div', { class: 'conta-tetos' }, h('span', null, 'Teto'), um(0, 'das 5 horas'), um(1, 'da semana'));
    }

    /** Os projetos que o dono pôs nesta conta. */
    const quemUsa = (id: string) =>
      Object.entries(c?.conta_do_projeto ?? {}).flatMap(([k, v]) => (v[chave] === id ? [projetos.nome(k)] : []));

    /** O meio da linha: os limites ou, sem o login, o que falta. */
    function meio(id: string) {
      const s = lidas?.get(id);
      const frase = (texto: string, classe = 'p-ajuda') => h('p', { class: classe }, texto);
      const botaoEntrar = (classe: ClasseBotao = 'forte') =>
        espera(
          `entrar:${id}`,
          ['Entrar', 'Abrindo…'],
          andando === `entrar:${id}`,
          () => entrar(id),
          classe,
          'terminal',
        );
      if (!s) return [frase('Conferindo a conta…')];
      if (s.repetida) {
        // quem já a usava segue nela: o servidor não sabe da repetição
        const abrem = [
          ...(ligada() ? quemUsa(id) : []),
          ...(ContasIa.padrao(c, chave) === id ? ['os projetos sem conta escolhida'] : []),
        ];
        const efeito = abrem.length ? `Ainda abrem nele: ${ContasIa.junto(abrem)}.` : 'Por isso ela fica sem uso.';
        return [
          frase(`Este login já é o de outra conta da lista. ${efeito}`),
          frase('No navegador, saia dele e entre com a conta certa.'),
          botaoEntrar(),
        ];
      }
      if (s.situacao === 'fora')
        return [
          frase('Nada abre nesta conta até você entrar. O compasso não usa outra no lugar.'),
          frase(
            `Você entra na página da ${empresa}, no navegador, e o compasso não vê a senha. Se ela já estiver com a outra conta, saia dela antes.`,
          ),
          botaoEntrar(),
        ];
      if (s.situacao === 'outra') return [frase(p.contas.outra.frase), botaoEntrar()];
      const barras = medidas.get(id) ?? h('div', { class: 'uso-lista' });
      medidas.set(id, barras);
      if (s.situacao === 'assinatura') return [barras];
      return [
        frase(p.contas.duvida.titulo),
        botao('Conferir de novo', () => o.reler(), 'liso', { 'data-k': `reler:${id}` }),
      ];
    }

    function editor(id: string) {
      return h(
        'form',
        {
          class: 'conta-inteira',
          onsubmit: (e: Event) => void renomear(e, id),
          onkeydown: comEsc(desistir(`conta-mais:${id}`)),
        },
        caixaDeNome('Nome da conta', `conta-nome:${id}`, nomeEditado, v => (nomeEditado = v), {
          erro: recusaDoCampo(`nome:${id}`),
          ajuda: 'Só muda o nome: a pasta, o login e as conversas ficam.',
        }),
        h(
          'div',
          { class: 'p-acoes' },
          botao(andando === 'conta-salvar' ? 'Salvando…' : 'Salvar', null, 'forte', {
            type: 'submit',
            'data-k': 'conta-salvar',
            'aria-disabled': andando === 'conta-salvar' && 'true',
          }),
          botao('Cancelar', desistir(`conta-mais:${id}`), 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    function perguntaTirar(id: string) {
      const usam = quemUsa(id);
      const padrao = ContasIa.padrao(c, chave);
      const herda = nome(padrao === id ? chave : padrao);
      const { pasta } = lidas?.get(id) ?? {};
      return h(
        'div',
        {
          class: 'conta-inteira ia-confirmar',
          role: 'group',
          'aria-label': `Tirar ${nome(id)}?`,
          onkeydown: comEsc(desistir(`conta-mais:${id}`)),
        },
        h(
          'div',
          null,
          h('b', null, `Tirar ${nome(id)}?`),
          h(
            'ul',
            null,
            h(
              'li',
              null,
              `O compasso sai do login pelo próprio ${p.curto}, neste computador. A conta na ${empresa} não muda.`,
            ),
            usam.length > 0 &&
              h(
                'li',
                null,
                `${ContasIa.junto(usam)} ${usam.length > 1 ? 'passam' : 'passa'} para a padrão, ${herda}, na próxima conversa.`,
              ),
            padrao === id && h('li', null, `A padrão volta a ser ${herda}, também nos projetos sem conta escolhida.`),
            h(
              'li',
              null,
              `As conversas ficam ${pasta ? `em ${pasta}` : 'na pasta dela'}, mas só continuam se você puser a conta de volta.`,
            ),
          ),
          andando === 'conta-tirar' &&
            h(
              'p',
              { class: 'p-ajuda', role: 'status' },
              'Vendo se há terminal aberto nela em cada projeto e saindo do login. Pode levar um minuto.',
            ),
          recusa(`tirar:${id}`),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          espera('conta-tirar', ['Tirar conta', 'Tirando…'], andando === 'conta-tirar', () => tirar(id), 'perigo'),
          botao('Cancelar', desistir(`conta-mais:${id}`), 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    function linhaConta(id: string) {
      const s = lidas?.get(id);
      const falta = ContasIa.problema(s)?.palavra;
      const plano = s && pronta(id) && Object.hasOwn(p.planos, s.plano) ? `Plano ${p.planos[s.plano]}` : '';
      const rotulo = `Mais opções da conta ${nome(id)}`;
      return h(
        'div',
        { class: 'conta', role: 'group', 'aria-label': `Conta ${nome(id)}` },
        h(
          'div',
          { class: 'conta-nome' },
          h('b', null, nome(id)),
          plano && h('span', { class: 'p-ajuda' }, plano),
          h(
            'div',
            { class: 'conta-marcas' },
            falta && etiqueta(falta, 'erro'),
            projetos.aqui() && doProjeto() === id && etiqueta('este projeto', 'claro'),
            ContasIa.padrao(c, chave) === id && etiqueta('padrão'),
          ),
        ),
        h('div', { class: 'conta-meio' }, meio(id), recusa(id)),
        tetos(id),
        h(
          'button',
          {
            type: 'button',
            class: 'p-botao-icone',
            title: rotulo,
            'aria-label': rotulo,
            'aria-haspopup': 'menu',
            'data-k': `conta-mais:${id}`,
            onclick: (e: MouseEvent) => menu(e.currentTarget as HTMLElement, id),
          },
          h('span', { 'aria-hidden': 'true' }, '⋯'),
        ),
        editando === id && editor(id),
        tirando === id && perguntaTirar(id),
        levando.bloco(id),
      );
    }

    function formulario() {
      const f = form!;
      const primeira = !c?.contas_do_programa?.[chave];
      const tiradas = ContasIa.tiradas(c, chave);
      const sair = desistir(varias() ? 'conta-abrir-form' : 'mais');
      return h(
        'form',
        { class: 'conta-form', 'aria-label': 'Adicionar conta', onsubmit: adicionar, onkeydown: comEsc(sair) },
        primeira &&
          caixaDeNome('Nome da conta que você já usa', 'conta-atual', f.atual, v => (f.atual = v), {
            erro: recusaDoCampo('atual'),
            ajuda: 'Por exemplo, Empresa.',
          }),
        caixaDeNome(primeira ? 'Nome da conta nova' : 'Nome da conta', 'conta-nova', f.nova, v => (f.nova = v), {
          erro: recusaDoCampo('nova'),
          ajuda: 'É o que aparece na tela e nos recibos. Só contas suas: as empresas proíbem emprestar conta.',
        }),
        levando.sabe() &&
          LevarDaIa.caixa(
            'conta-levar',
            'Levar o que eu já configurei',
            p.maisContas!.leva,
            f.levar,
            v => (f.levar = v),
          ),
        h(
          'p',
          { class: 'p-ajuda' },
          `Abre um terminal e a página da ${empresa}, no navegador. O compasso não vê a senha. Se a página já estiver com a outra conta, saia dela antes.`,
        ),
        h(
          'div',
          { class: 'p-acoes' },
          botao(
            andando === 'conta-adicionar' ? 'Adicionando…' : 'Adicionar e entrar',
            null,
            'forte',
            { type: 'submit', 'data-k': 'conta-adicionar', 'aria-disabled': andando === 'conta-adicionar' && 'true' },
            'terminal',
          ),
          botao('Cancelar', sair, 'liso', { 'data-k': 'conta-cancelar' }),
        ),
        tiradas.length > 0 &&
          h(
            'div',
            null,
            h('p', { class: 'p-ajuda' }, 'Contas que você tirou. A pasta e as conversas ainda estão aqui:'),
            h(
              'div',
              { class: 'p-acoes' },
              tiradas.map(({ id }) => {
                const k = `conta-volta:${id}`;
                return espera(k, [`Pôr ${nome(id)} de volta`, 'Pondo de volta…'], andando === k, () => voltar(id));
              }),
            ),
          ),
        recusa('form'),
      );
    }

    // ---------- os cartões
    function cartaoContas() {
      const el = cartao(
        'Contas',
        { frase: 'Cada uma tem a sua pasta: login, conversas e limites separados.' },
        ContasIa.lista(c, chave).map(linhaConta),
        form
          ? formulario()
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
      [form, editando, tirando, erro, recado.textContent] = [{ atual: '', nova: '', levar: true }, '', '', null, ''];
      levando.fechar();
      desenhar();
      o.focar(c?.contas_do_programa?.[chave] ? 'conta-nova' : 'conta-atual');
    }
    function desenhar() {
      const usa = sabe && ContasIa.usa(c, chave);
      const soForm = () =>
        form &&
        cartao(
          'Adicionar conta',
          { frase: 'Cada conta tem a sua pasta: login, conversas e limites separados.' },
          formulario(),
        );
      const partes = !sabe
        ? []
        : [
            recado,
            recusa('geral'),
            varias() ? cartaoContas() : soForm(),
            varias() && ligada() && projetos.cartao(c, lidas),
            usa && cartaoLigar(),
          ];
      pintarLimites();
      redesenhar(area, () => area.replaceChildren(...partes.filter((x): x is HTMLElement => !!x)));
    }
    function pintarLimites() {
      const agora = Date.now();
      for (const [id, el] of medidas) {
        const dela = uso?.contas?.find(x => x.ia === chave && (x.conta ?? x.ia) === id);
        const r = uso?.ligado && dela ? resumoUso(dela, uso, agora) : null;
        const texto = !uso
          ? 'Lendo os limites…'
          : uso.ligado
            ? 'Sem leitura por enquanto.'
            : 'A leitura dos limites está desligada.';
        const nos = r ? corpoUso(r, agora) : [];
        const conteudo = nos.some(Boolean) ? nos : [h('p', null, texto)];
        el.replaceChildren(h('div', { class: r && !r.vale ? 'apagada' : '' }, conteudo));
      }
    }

    return {
      area,
      varias,
      abrirForm,
      pintarLimites,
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
      uso(u: UsoTela | null) {
        uso = u;
        pintarLimites();
      },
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
