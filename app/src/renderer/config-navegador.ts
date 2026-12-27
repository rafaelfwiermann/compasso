// A página "Navegador" das Configurações (config.ts): ligar o navegador embutido, voltar às abas ao reabrir e aonde os agentes
// vão. Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigNavegador = (() => {
  const LIGADO = 'Navegador dentro do compasso';
  const ABAS = 'Voltar às abas ao reabrir o projeto';
  const AGENTES = 'Agentes usam o navegador';
  // estes três nomes estão no que o agente diz ao dono quando é recusado (main/navegador-sites.ts)
  const AONDE = 'Aonde os agentes vão';
  const LISTA = 'Sites da lista';
  const REDE = 'Agentes na rede interna';
  const MAX_SITES = 200;

  type Sites = NonNullable<ConfigServidor['navegador_sites']>;

  const categoria: CategoriaConfig = {
    id: 'navegador',
    grupo: 'Aplicativo',
    nome: 'Navegador',
    curta: 'o painel de sites, as abas e os agentes',
    icone: 'navegador',
    frase: 'Um site à direita, enquanto você acompanha os terminais ou a conversa.',
    ajustes: [
      [LIGADO, 'site web internet browser localhost painel'],
      [ABAS, 'guardar restaurar sites'],
      [AGENTES, 'orquestrador ajudante localhost testar tela'],
      [AONDE, 'sites internet lista permitidos bloquear liberar'],
      [REDE, 'intranet roteador ip local servidor'],
    ],
  };

  /** O nome do site no que se escreveu ou colou, como o navegador o escreve; '' se não há um. Pura. */
  function siteDe(texto: string): string {
    const t = texto.trim();
    const nome = (URL.parse(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`)?.hostname ?? '')
      .replace(/\.$/, '')
      .replace(/^(\*\.|www\.)/, '');
    return nome.length <= 253 && /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(nome) ? nome : '';
  }

  /** Uma por linha, ou separados por vírgula ou espaço. Pura. */
  function lerSites(texto: string): { sites: string[]; ruins: string[] } {
    const partes = texto.split(/[\s,;]+/).filter(Boolean);
    return { sites: [...new Set(partes.map(siteDe).filter(Boolean))], ruins: partes.filter(p => !siteDe(p)) };
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
    const { h, cartao, chave } = Pecas;
    const ligado = chave(
      LIGADO,
      false,
      v => gravar({ navegador_ligado: v }),
      'Vem ligado (Padrão): o botão na barra e o Ctrl+Shift+B abrem o painel. Desligado, o botão some, o painel fecha e ' +
        'nenhuma página é carregada; os logins e as abas continuam guardados. Vale na hora.',
      { disabled: true },
    );
    const abas = chave(
      ABAS,
      false,
      v => gravar({ navegador_abas: v }),
      'Vem ligado (Padrão): cada projeto volta com as abas dele, sem carregar até você olhar. Desligado, começa com uma ' +
        'aba vazia. Vale na próxima vez que o projeto abrir.',
      { disabled: true },
    );
    const agentes = chave(
      AGENTES,
      false,
      v => gravar({ navegador_agentes: v }),
      'Vem ligado (Padrão): o orquestrador e os ajudantes abrem, leem e usam páginas, cada um numa aba própria, sem os seus ' +
        'logins. Você vê as abas deles no painel, e "Parar agentes" corta tudo. Desligado, as abas deles fecham na hora, e ' +
        'quem abrir depois nem recebe as ferramentas. Precisa do navegador ligado.',
      { disabled: true },
    );
    const rede = chave(
      REDE,
      false,
      v => gravar({ navegador_rede: v }),
      'Vem desligado (Padrão). Ligado, os agentes abrem também endereços da sua rede, como o roteador, a impressora ou um ' +
        'servidor da empresa. Nos dois casos, um site da internet nunca leva o agente a eles nem a este computador. Vale na hora.',
      { disabled: true },
    );

    const aonde = Pecas.escolha<Sites>(
      [
        { valor: 'todos', titulo: 'Qualquer site', frase: 'Padrão. Eles abrem e usam qualquer site da internet.' },
        { valor: 'lista', titulo: 'Só os da lista', frase: 'Os sites que você escrever abaixo, e nenhum outro.' },
        { valor: 'nenhum', titulo: 'Nenhum', frase: 'Só páginas deste computador (localhost).' },
      ],
      'todos',
      v => gravar({ navegador_sites: v }),
      AONDE,
    );
    let escrito = false; // há no campo algo que o servidor ainda não confirmou
    const caixa = h('textarea', {
      rows: '4',
      spellcheck: 'false',
      placeholder: 'exemplo.com.br',
      id: 'nav-lista',
      'aria-describedby': 'nav-lista-ajuda',
      oninput: () => (escrito = true),
      onchange: () => guardarLista(), // ao sair do campo
    });
    const erro = h('p', { class: 'p-erro', role: 'alert' });
    const lista = h(
      'div',
      { class: 'p-campo' },
      h('label', { for: 'nav-lista' }, LISTA),
      caixa,
      erro,
      h(
        'p',
        { class: 'p-ajuda', id: 'nav-lista-ajuda' },
        'Um por linha. Vale também para o que vem antes do nome: exemplo.com.br libera conta.exemplo.com.br. Login por outro ' +
          'site, como o do Google, precisa dele na lista. Uma página da lista ainda carrega imagens e códigos de outros sites. ' +
          'Grava quando você sai do campo.',
      ),
    );
    /** O que não é nome de site fica escrito, com o motivo, e nada é gravado. */
    function guardarLista() {
      const { sites, ruins } = lerSites(caixa.value);
      const passou = sites.length > MAX_SITES ? `São ${sites.length} sites, e cabem ${MAX_SITES}.` : '';
      const ruim = ruins.length
        ? `Não gravei: "${ruins[0].slice(0, 60)}" não é nome de site. Escreva como exemplo.com.br (endereço com números não entra aqui).`
        : passou;
      erro.replaceChildren(ruim);
      if (!ruim) gravar({ navegador_sites_lista: sites });
    }

    for (const [el, nome] of [
      [ligado, LIGADO],
      [abas, ABAS],
      [agentes, AGENTES],
      [rede, REDE],
    ] as const)
      el.dataset.ajuste = nome;
    const semConfig = h('p', { class: 'config-estado', role: 'status' }, indisponivel);
    const opcoes = cartao('', {}, ligado, abas, agentes);
    const cartaoAonde = cartao(
      AONDE,
      { frase: 'Páginas deste computador, eles abrem sempre. Mudou aqui, a aba que ficar de fora fecha na hora.' },
      aonde,
      lista,
    );
    cartaoAonde.dataset.ajuste = AONDE;
    const cartaoRede = cartao('', {}, rede);
    const pagina = [semConfig, opcoes, cartaoAonde, cartaoRede];

    function pintar(c: ConfigServidor | null) {
      // servidor antigo: as opções não fariam nada
      const tem = c?.navegador_ligado !== undefined;
      semConfig.hidden = tem;
      opcoes.hidden = !tem;
      agentes.hidden = c?.navegador_agentes === undefined; // o servidor pode ter o navegador e ainda não os agentes
      cartaoAonde.hidden = cartaoRede.hidden = c?.navegador_sites === undefined; // nem os sites de fora
      const usam = !!c?.navegador_ligado && !!c.navegador_agentes;
      for (const [linha, valor, serve] of [
        [ligado, c?.navegador_ligado, tem],
        [abas, c?.navegador_abas, tem],
        [agentes, c?.navegador_agentes, !!c?.navegador_ligado],
        [rede, c?.navegador_rede, usam],
      ] as const) {
        const liga = linha.querySelector('input')!;
        liga.disabled = !serve;
        liga.checked = !!valor;
      }
      for (const r of aonde.querySelectorAll('input')) {
        r.disabled = !usam;
        r.checked = r.value === c?.navegador_sites;
      }
      lista.hidden = c?.navegador_sites !== 'lista';
      const doServidor = c?.navegador_sites_lista ?? [];
      // o que se digita agora fica; o gravado volta como o servidor o guardou
      const { sites, ruins } = lerSites(caixa.value);
      const igual = !ruins.length && sites.join() === doServidor.join();
      if (escrito && !igual) return;
      escrito = false;
      erro.replaceChildren();
      caixa.value = doServidor.join('\n');
    }
    pintar(null);
    return { pagina, pintar };
  }

  return { categoria, criar, siteDe, lerSites };
})();
