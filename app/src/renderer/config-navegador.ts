// A página "Navegador" das Configurações (config.ts): ligar o navegador embutido e voltar às abas ao reabrir. Script comum
// (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigNavegador = (() => {
  const LIGADO = 'Navegador dentro do compasso';
  const ABAS = 'Voltar às abas ao reabrir o projeto';

  const categoria: CategoriaConfig = {
    id: 'navegador',
    grupo: 'Aplicativo',
    nome: 'Navegador',
    curta: 'o painel de sites e as abas',
    icone: 'navegador',
    frase: 'Um site à direita, enquanto você acompanha os terminais ou a conversa.',
    ajustes: [
      [LIGADO, 'site web internet browser localhost painel'],
      [ABAS, 'guardar restaurar sites'],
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
    ligado.dataset.ajuste = LIGADO;
    abas.dataset.ajuste = ABAS;
    const semConfig = h('p', { class: 'config-estado', role: 'status' }, indisponivel);
    const opcoes = cartao('', {}, ligado, abas);
    const pagina = [semConfig, opcoes];

    function pintar(c: ConfigServidor | null) {
      // servidor antigo: as opções não fariam nada
      const tem = c?.navegador_ligado !== undefined;
      semConfig.hidden = tem;
      opcoes.hidden = !tem;
      for (const [linha, valor] of [
        [ligado, c?.navegador_ligado],
        [abas, c?.navegador_abas],
      ] as const) {
        const liga = linha.querySelector('input')!;
        liga.disabled = !tem;
        liga.checked = !!valor;
      }
    }
    pintar(null);
    return { pagina, pintar };
  }

  return { categoria, criar };
})();
