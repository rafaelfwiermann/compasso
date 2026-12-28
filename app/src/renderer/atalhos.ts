// Os atalhos de teclado da tela do projeto. Script comum (sem import), antes de renderer.js.

/** O que os atalhos pedem à tela (renderer.ts). */
interface TelaDosAtalhos {
  vista: ReturnType<typeof Lado.criar>;
  paineis: ReturnType<typeof Paineis.criar>;
  lateral: ReturnType<typeof Lateral.criar>;
  emJanela: ReturnType<typeof EmJanela.criar>;
  opcoes: ReturnType<typeof Opcoes.criar>;
  config: ReturnType<typeof Configuracoes.criar>;
  navegador: ReturnType<typeof NavegadorTela.criar>;
  telaInicio: HTMLElement;
  telaMapa: HTMLElement;
  frente(): string;
  ativa(): Aba | undefined;
  ativoId(): string;
  terminalAVista(): string;
  focarFrente(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Atalhos = {
  // Ctrl+Shift+Enter amplia o painel ativo e volta; Ctrl+Shift+F busca nele; Ctrl+Shift+T troca entre a conversa e os terminais;
  // F6 leva o teclado do terminal (ou do Início e do Mapa) à lateral e de volta (nas Configurações, do menu ao conteúdo; na
  // conversa, da caixa ao painel e à lateral). Ctrl+Shift+B é do navegador (navegador.ts). O Claude Code não usa nenhum. Na captura, para o xterm não os mandar ao processo.
  ligar(o: TelaDosAtalhos) {
    // a caixa do pé (pausa.ts, pergunta-painel.ts) conta como o terminal: sem isto, o F6 não sairia dela
    const noAtivo = () =>
      !!o.ativa()?.term.element?.contains(document.activeElement) ||
      !!document.activeElement?.closest('.pausa-placa, .pergunta-placa');
    document.addEventListener(
      'keydown',
      e => {
        // o navegador primeiro: o Ctrl+Shift+B dele, e o F6 com o teclado no painel
        if (!document.querySelector('dialog[open]') && o.navegador.tecla(e)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const ampliar = e.ctrlKey && e.shiftKey && !e.altKey && e.key === 'Enter';
        const trocar = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey;
        const alternar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyT';
        const buscar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyF';
        if ((!ampliar && !trocar && !alternar && !buscar) || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (alternar) o.vista.alternar();
        else if (buscar) void (o.emJanela.mostrar(o.terminalAVista()) || o.opcoes.buscar(o.terminalAVista()));
        else if (o.config.avista()) {
          if (!ampliar) o.config.alternarFoco();
        } else if (o.frente()) {
          if (ampliar) return;
          const tela = o.frente() === 'inicio' ? o.telaInicio : o.telaMapa;
          if (tela.contains(document.activeElement)) o.lateral.focar();
          else o.focarFrente();
        } else if (o.vista.conversando()) {
          const noTerminal = noAtivo();
          if (ampliar) return noTerminal && o.paineis.ampliar(o.ativoId());
          if (!o.vista.proximoFoco()) o.lateral.focar();
        } else if (ampliar) o.paineis.ampliar(o.ativoId());
        else if (noAtivo()) o.lateral.focar();
        else o.ativa()?.term.focus();
      },
      true,
    );
  },
};
