// A página "Navegador" das Configurações (config.ts): ligar o navegador embutido e voltar às abas ao reabrir. Script comum
// (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigNavegador = (() => {
  const LIGADO = 'Navegador dentro do compasso';
  const ABAS = 'Voltar às abas ao reabrir o projeto';
  const AGENTES = 'Agentes usam o navegador';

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
    ],
  };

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
      'Vem ligado (Padrão): o orquestrador e os ajudantes abrem, leem e usam páginas deste computador (localhost), cada um ' +
        'numa aba própria, sem os seus logins. Você vê as abas deles no painel, e "Parar agentes" corta tudo. Sites de fora, ' +
        'ainda não. Desligado, as abas deles fecham na hora, e quem abrir depois nem recebe as ferramentas. Precisa do ' +
        'navegador ligado.',
      { disabled: true },
    );
    ligado.dataset.ajuste = LIGADO;
    abas.dataset.ajuste = ABAS;
    agentes.dataset.ajuste = AGENTES;
    const semConfig = h('p', { class: 'config-estado', role: 'status' }, indisponivel);
    const opcoes = cartao('', {}, ligado, abas, agentes);
    const pagina = [semConfig, opcoes];

    function pintar(c: ConfigServidor | null) {
      // servidor antigo: as opções não fariam nada
      const tem = c?.navegador_ligado !== undefined;
      semConfig.hidden = tem;
      opcoes.hidden = !tem;
      agentes.hidden = c?.navegador_agentes === undefined; // o servidor pode ter o navegador e ainda não os agentes
      for (const [linha, valor, serve] of [
        [ligado, c?.navegador_ligado, tem],
        [abas, c?.navegador_abas, tem],
        [agentes, c?.navegador_agentes, !!c?.navegador_ligado],
      ] as const) {
        const liga = linha.querySelector('input')!;
        liga.disabled = !serve;
        liga.checked = !!valor;
      }
    }
    pintar(null);
    return { pagina, pintar };
  }

  return { categoria, criar };
})();
