// As Configurações e a aparência ligadas à tela: o que muda quando elas cobrem a tela e o que as páginas delas pedem.
// Script comum (sem import), antes de renderer.js.

/** O que as Configurações pedem à tela (renderer.ts). */
interface TelaDasConfiguracoes {
  ponte: PonteTela;
  abas: Map<string, Aba>;
  paineis: ReturnType<typeof Paineis.criar>;
  barra: ReturnType<typeof Barra.criar>;
  arquivos: ReturnType<typeof Arquivos.criar>;
  alternarLateral: HTMLElement;
  frente(): string;
  desenharChamada(): void;
  focarFrente(): void;
  focarMissao(): void;
  lerAvisos(): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  pedirWorkflows: ReturnType<typeof PedidosWorkflows.criar>;
  pedirTimes: ReturnType<typeof PedidosTimes.criar>;
  usarWorkflow(w: Parameters<ReturnType<typeof UsarWorkflow.criar>['abrir']>[0]): void;
  pedirIaClaude: PedirIaClaude;
  /** true: o próximo avulso que chegar é o que o dono pediu. */
  esperarAvulso(esperar: boolean): void;
  abrirTerminal(tipo: import('../comum/ipc').TipoAvulso): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const ConfiguracoesLigadas = {
  ligar(o: TelaDasConfiguracoes) {
    pintarJanela(o.ponte);
    function aplicarAparencia() {
      Terminais.vestir(o.abas);
      o.paineis.remedir(); // e com outra letra cabe outra quantidade de painéis
      pintarJanela(o.ponte);
    }
    const config = Configuracoes.criar(
      avista => {
        o.desenharChamada();
        (o.alternarLateral as HTMLButtonElement).disabled = avista; // a lateral está coberta
        o.barra.cobrir(avista);
        if (avista) return o.arquivos.sair();
        if (o.frente()) return o.focarFrente();
        o.lerAvisos();
        o.focarMissao();
      },
      aplicarAparencia,
      texto => o.avisar(texto, 8000, 'erro'),
      { pedir: o.pedirWorkflows, usar: o.usarWorkflow },
      {
        pedir: o.pedirIaClaude,
        async levar(p) {
          o.esperarAvulso(true); // o terminal chega antes da resposta
          const r = await o.pedirIaClaude(p);
          if (r && 'ok' in r) config.ocultar();
          else o.esperarAvulso(false);
          return r;
        },
        abrirTerminal: o.abrirTerminal,
      },
      o.pedirTimes,
    );

    return config;
  },
};
