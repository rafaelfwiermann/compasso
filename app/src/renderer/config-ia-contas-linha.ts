// A linha de cada conta, na lista (config-ia-contas.ts): o nome e as marcas, os limites ou o que falta, os tetos, o "⋯" e o
// renomear. Script comum (sem import), depois de config-ia-contas-form.js e antes de config-ia-contas.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia-contas.js
const LinhaContaIa = (() => {
  function criar(l: ListaDeContas, tirar: ReturnType<typeof TirarContaIa.criar>) {
    const { h, botao, etiqueta, seletor } = Pecas;
    const { espera, comEsc, PORCENTOS } = CamposIa;
    const { empresa } = l.p.maisContas!;
    const medidas = new Map<string, HTMLElement>(); // ficam entre um desenho e outro: o tempo anda sem refazer o resto
    let uso: UsoTela | null | undefined;
    let editando = '';
    let nomeEditado = '';
    let reentrando = '';
    /** O que se diz antes de abrir o login numa conta que já tem um, ou nunca teve. */
    const doNavegador = `Você entra na página da ${empresa}, no navegador, e o compasso não vê a senha. Se ela já estiver com a outra conta, saia dela antes.`;

    const pronta = (id: string) => {
      const s = l.lida(id);
      return !!s && s.situacao === 'assinatura' && !s.repetida;
    };

    async function renomear(ev: Event, conta: string) {
      ev.preventDefault();
      if ((await l.mudar({ fazer: 'renomear', conta, nome: nomeEditado }, 'conta-salvar', `nome:${conta}`)) === null)
        return l.focar(`conta-nome:${conta}`);
      l.acabou(`A conta agora se chama ${l.nome(conta)}. O login e as conversas são os mesmos.`, `conta-mais:${conta}`);
    }

    function menu(ancora: HTMLElement, id: string) {
      const abrir = (qual: 'editar' | 'tirar' | 'entrar', foco: string) => () => {
        l.limpar();
        if (qual === 'editar') editando = id;
        else if (qual === 'entrar') reentrando = id;
        else tirar.abrir(id);
        nomeEditado = l.nome(id);
        l.levando.fechar();
        l.desenhar();
        l.focar(foco);
      };
      const tornar = () =>
        void l.simples(
          { fazer: 'padrao', conta: id },
          `conta-mais:${id}`,
          () => `${l.nome(id)} é a conta padrão: vale nas próximas conversas dos projetos sem conta escolhida.`,
        );
      Pecas.menu(ancora, [
        { texto: 'Renomear', icone: 'editar', fazer: abrir('editar', `conta-nome:${id}`) },
        ...(ContasIa.padrao(l.config(), l.chave) !== id && !l.lida(id)?.repetida
          ? [
              {
                texto: 'Tornar padrão',
                icone: 'entregou',
                dica: 'A dos projetos sem conta escolhida',
                fazer: tornar,
              } as const,
            ]
          : []),
        {
          texto: pronta(id) ? 'Entrar de novo' : 'Entrar',
          icone: 'terminal',
          // sem login ou com o mesmo de outra, a linha já avisa
          fazer:
            pronta(id) && !ContasIa.mesmoLogin(l.config(), l.chave, l.lida(id))
              ? abrir('entrar', 'conta-cancelar')
              : () => void l.entrar(id),
        },
        ...l.levando.noMenu(id, () => l.limpar()),
        ...(id === l.chave
          ? []
          : (['divisa', { texto: 'Tirar conta…', icone: 'fechar', fazer: abrir('tirar', 'conta-cancelar') }] as const)),
      ]);
    }

    function tetos(id: string) {
      const c = l.config();
      const daIa = Object.keys(l.p.tetos) as CampoIa[];
      const geral = daIa.map(k => Number(c?.[k] ?? CamposIa.TETO_PADRAO));
      const dela = c?.contas?.[l.chave]?.find(x => x.id === id);
      const seus = [dela?.teto_5h_pct ?? 0, dela?.teto_semana_pct ?? 0];
      const um = (i: 0 | 1, texto: string) => {
        const k = `conta-teto-${i}:${id}`;
        const valor = id === l.chave ? geral[i] : seus[i];
        const opcoes =
          id === l.chave ? [...PORCENTOS] : [['0', `Padrão (${geral[i]}%)`] as [string, string], ...PORCENTOS];
        if (!opcoes.some(([v]) => v === String(valor))) opcoes.push([String(valor), `${valor}%`]);
        const escolheu = (e: Event) => {
          const v = Number((e.target as HTMLSelectElement).value);
          if (id === l.chave) return void l.gravar({ [daIa[i]]: v });
          const [teto_5h_pct, teto_semana_pct] = seus.map((x, j) => (j === i ? v : x));
          void l.simples({ fazer: 'tetos', conta: id, teto_5h_pct, teto_semana_pct }, k, () => '');
        };
        const props = { 'data-k': k, 'aria-label': `Teto ${texto} da conta ${l.nome(id)}` };
        const ajuste = id === l.chave && i === 0 && CamposIa.TETO; // é aonde o aviso e o quadro dos limites levam
        return h('label', { 'data-ajuste': ajuste }, seletor(opcoes, String(valor), escolheu, props), texto);
      };
      return h('div', { class: 'conta-tetos' }, h('span', null, 'Teto'), um(0, 'das 5 horas'), um(1, 'da semana'));
    }

    /** O meio da linha: os limites ou, sem o login, o que falta. */
    function meio(id: string) {
      const s = l.lida(id);
      const frase = (texto: string, classe = 'p-ajuda') => h('p', { class: classe }, texto);
      const botaoEntrar = (classe: ClasseBotao = 'forte', palavra = 'Entrar') =>
        espera(
          `entrar:${id}`,
          [palavra, 'Abrindo…'],
          l.andando() === `entrar:${id}`,
          () => l.entrar(id),
          classe,
          'terminal',
        );
      if (!s) return [frase('Conferindo a conta…')];
      const barras = () => {
        const el = medidas.get(id) ?? h('div', { class: 'uso-lista' });
        medidas.set(id, el);
        return el;
      };
      const iguais = ContasIa.mesmoLogin(l.config(), l.chave, s);
      if (iguais || s.repetida) {
        // quem já a usava segue nela: o servidor não sabe da repetição
        const abrem = [
          ...(l.ligada() ? l.quemUsa(id) : []),
          ...(ContasIa.padrao(l.config(), l.chave) === id ? ['os projetos sem conta escolhida'] : []),
        ];
        const efeito = abrem.length ? `Ainda abrem nele: ${ContasIa.junto(abrem)}.` : 'Por isso ela fica sem uso.';
        const oque = iguais ? `${iguais}.` : 'Este login já é o de outra conta da lista.';
        return [
          frase(s.repetida ? `${oque} ${efeito}` : oque),
          frase(
            iguais
              ? 'Entre de novo na que estiver errada. Antes, saia da outra no navegador.'
              : 'No navegador, saia dele e entre com a conta certa.',
          ),
          botaoEntrar('forte', iguais ? 'Entrar de novo' : 'Entrar'),
          !s.repetida && barras(), // a que segue em uso continua mostrando os limites
        ];
      }
      if (s.situacao === 'fora')
        return [
          frase('Nada abre nesta conta até você entrar. O compasso não usa outra no lugar.'),
          frase(doNavegador),
          botaoEntrar(),
        ];
      if (s.situacao === 'outra') return [frase(l.p.contas.outra.frase), botaoEntrar()];
      if (s.situacao === 'assinatura') return [barras()];
      return [
        frase(l.p.contas.duvida.titulo),
        botao('Conferir de novo', () => l.reler(), 'liso', { 'data-k': `reler:${id}` }),
      ];
    }

    function perguntaEntrar(id: string) {
      const desistir = l.desistir(`conta-mais:${id}`);
      const titulo = `Entrar de novo em ${l.nome(id)}?`;
      const entrar = () => {
        if (l.andando()) return;
        reentrando = '';
        void l.entrar(id);
        l.focar(`conta-mais:${id}`);
      };
      return h(
        'div',
        { class: 'conta-inteira ia-confirmar', role: 'group', 'aria-label': titulo, onkeydown: comEsc(desistir) },
        h('div', null, h('b', null, titulo), h('p', null, doNavegador)),
        h(
          'div',
          { class: 'p-acoes' },
          botao('Entrar de novo', entrar, 'forte', { 'data-k': `reentrar:${id}` }, 'terminal'),
          botao('Cancelar', desistir, 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    function editor(id: string) {
      return h(
        'form',
        {
          class: 'conta-inteira',
          onsubmit: (e: Event) => void renomear(e, id),
          onkeydown: comEsc(l.desistir(`conta-mais:${id}`)),
        },
        FormContaIa.caixaDeNome('Nome da conta', `conta-nome:${id}`, nomeEditado, v => (nomeEditado = v), {
          erro: l.recusaDoCampo(`nome:${id}`),
          ajuda: 'Só muda o nome: a pasta, o login e as conversas ficam.',
        }),
        h(
          'div',
          { class: 'p-acoes' },
          botao(l.andando() === 'conta-salvar' ? 'Salvando…' : 'Salvar', null, 'forte', {
            type: 'submit',
            'data-k': 'conta-salvar',
            'aria-disabled': l.andando() === 'conta-salvar' && 'true',
          }),
          botao('Cancelar', l.desistir(`conta-mais:${id}`), 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    function el(id: string) {
      const s = l.lida(id);
      const falta = ContasIa.problema(l.config(), l.chave, s)?.palavra;
      const plano = s && pronta(id) && Object.hasOwn(l.p.planos, s.plano) ? `Plano ${l.p.planos[s.plano]}` : '';
      const rotulo = `Mais opções da conta ${l.nome(id)}`;
      return h(
        'div',
        { class: 'conta', role: 'group', 'aria-label': `Conta ${l.nome(id)}` },
        h(
          'div',
          { class: 'conta-nome' },
          h('b', null, l.nome(id)),
          plano && h('span', { class: 'p-ajuda' }, plano),
          h(
            'div',
            { class: 'conta-marcas' },
            falta && etiqueta(falta, 'erro'),
            l.daqui(id) && etiqueta('este projeto', 'claro'),
            ContasIa.padrao(l.config(), l.chave) === id && etiqueta('padrão'),
          ),
        ),
        h('div', { class: 'conta-meio' }, meio(id), l.recusa(id)),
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
        reentrando === id && perguntaEntrar(id),
        tirar.bloco(id),
        l.levando.bloco(id),
      );
    }

    function pintarLimites() {
      const agora = Date.now();
      for (const [id, el] of medidas) {
        const dela = uso?.contas?.find(x => x.ia === l.chave && (x.conta ?? x.ia) === id);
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
      el,
      pintarLimites,
      uso(u: UsoTela | null) {
        uso = u;
        pintarLimites();
      },
      fechar: () => void ([editando, reentrando] = ['', '']),
    };
  }

  return { criar };
})();
