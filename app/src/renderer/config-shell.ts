// O cartão "Terminal de comandos" da página Terminal das Configurações (config.ts): com que programa abre o terminal sem IA.
// Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigShell = (() => {
  type Shell = import('../comum/config').TerminalComum;
  const AJUSTE = 'Terminal de comandos abre com';
  const NOMES: [Shell, string][] = [
    ['novo', 'PowerShell mais novo (Padrão)'],
    ['windows', 'Windows PowerShell'],
    ['gitbash', 'Git Bash'],
    ['cmd', 'Prompt de comando'],
  ];

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, cartao, linha, seletor } = Pecas;
    const lista = seletor([], '', () => gravar({ terminal_comum: lista.value as Shell }));
    const sumiu = h('p', { class: 'config-estado', role: 'status' });
    const ajuste = linha(AJUSTE, 'Vale no próximo terminal de comandos que você abrir; os abertos não mudam.', lista);
    ajuste.dataset.ajuste = AJUSTE;
    const opcao = cartao('Terminal de comandos', {}, ajuste, sumiu);
    let desenhados = '';

    function pintar(c: ConfigServidor | null) {
      // quem diz os instalados é o lado principal. Servidor ou lado principal antigo: a opção não faria nada
      const instalados = (c as import('../comum/config').ConfigNaTela | null)?.terminal_instalados;
      opcao.hidden = lista.disabled = !c?.terminal_comum || !instalados;
      if (opcao.hidden) return;
      const tem = NOMES.filter(([v]) => instalados!.includes(v));
      // só quando muda: refazer as opções fecharia a lista que o dono abriu
      if (String(tem) !== desenhados) {
        desenhados = String(tem);
        lista.replaceChildren(...tem.map(([value, nome]) => h('option', { value }, nome)));
      }
      const falta = !instalados!.includes(c!.terminal_comum!);
      lista.value = falta ? 'novo' : c!.terminal_comum!;
      const nome = NOMES.find(([v]) => v === c!.terminal_comum)?.[1];
      sumiu.textContent = falta ? `${nome}, a sua escolha, não está neste computador: abre com o PowerShell.` : '';
    }
    pintar(null);
    return { opcao, pintar };
  }

  const ajustes: [string, string][] = [[AJUSTE, 'shell powershell pwsh git bash cmd prompt de comando']];
  return { ajustes, criar };
})();
