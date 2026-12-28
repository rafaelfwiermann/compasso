// A chegada de um terminal: o painel dele na grade, o lugar que já tinha e quem ganha o teclado; e o "ir até ele" pedido
// por uma janela própria. Script comum (sem import), antes de renderer.js.

/** O que a chegada pede à tela (renderer.ts). */
interface TelaDaChegada {
  ponte: PonteTela;
  abas: Map<string, Aba>;
  paineis: ReturnType<typeof Paineis.criar>;
  emJanela: ReturnType<typeof EmJanela.criar>;
  opcoes: ReturnType<typeof Opcoes.criar>;
  fechar: ReturnType<typeof Fechar.criar>;
  pedidos: ReturnType<typeof criarPedidos>;
  vista: ReturnType<typeof Lado.criar>;
  imagens: ReturnType<typeof Imagens.criar>;
  arquivos: ReturnType<typeof Arquivos.criar>;
  estado(): EstadoSeparado | undefined;
  config(): ReturnType<typeof Configuracoes.criar>;
  frente(): string;
  vivo(id: string): boolean;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  sincronizar(): void;
  aplicarEstado(): void;
  mostrarTerminal(id: string): void;
  verAvulso(id: string, missao?: string): void;
  conferirPedidos(): void;
  /** Chamado depois de o painel entrar, antes de a tela se sincronizar. */
  depois(id: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Chegada = {
  ligar(o: TelaDaChegada) {
    /** Chegou um terminal; fora: só o lugar dele, porque ele está numa janela própria. */
    function chegou(fora: boolean, ID: string, titulo: string, numero: number) {
      o.ponte.lerCobranca?.(); // os arquivos do projeto podem ter mudado desde o último terminal
      const conhecida = o.estado()?.missoes.find(m => m.agentes.some(a => a.id === ID));
      const missao = conhecida?.codigo ?? `M${numero}`;
      const pedida = [o.pedidos.aba(ID), o.pedidos.aba(missao)].includes(true);
      // ao ir para uma janela e ao voltar, o lugar na grade é o mesmo
      // o pausado que volta e quem saiu da fila entram no lugar em que estavam
      const antes = o.abas.get(ID);
      const mudou = !!(antes?.pausado || antes?.semTerminal) || (o.vivo(ID) && (fora || o.emJanela.tem(ID)));
      const comTeclado = !!o.paineis.quadro(ID)?.contains(document.activeElement);
      const repor = o.opcoes.trocando(ID) ?? (mudou ? o.paineis.guardarLugar(ID) : undefined);
      o.fechar.remover(ID); // reaberto: o terminal antigo sai antes do novo entrar
      const el = o.paineis.adicionar(ID, titulo, missao);
      const abrir = fora
        ? o.emJanela.criar(ID, el)
        : Terminais.criar(ID, el, {
            ponte: o.ponte,
            abas: o.abas,
            paineis: o.paineis,
            avisar: o.avisar,
            sincronizar: o.sincronizar,
            imagens: o.imagens,
            arquivos: o.arquivos,
          });
      o.aplicarEstado();
      repor?.();
      if (fora && o.paineis.ampliados().includes(ID)) o.paineis.ampliar(ID); // ampliado, o lugar vazio taparia os outros
      // o que o dono pediu para reabrir ganha o foco, se ele ainda está naquela missão; fora da vista nada muda
      if ((pedida || comTeclado) && o.paineis.aVista() === missao) o.mostrarTerminal(ID);
      o.depois(ID);
      o.conferirPedidos();
      o.sincronizar();
      abrir?.(ajustar => {
        // atrás da conversa, abre no tamanho que terá na grade: mudar a largura depois repetiria linhas no Claude Code
        if (missao === o.paineis.aVista() && !o.vista.comTerminais() && !o.frente()) o.vista.medirSemConversa(ajustar);
        else ajustar();
      });
    }
    o.ponte.aoAbrirAba((...a) => chegou(false, ...a));
    o.ponte.aoFora?.((...a) => chegou(true, ...a));
    o.ponte.aoIr?.(id => {
      o.config().ocultar();
      // só mostra: o clique da lateral (escolher) reabriria quem já encerrou
      o.verAvulso(id, o.estado()?.missoes.find(m => m.agentes.some(a => a.id === id))?.codigo);
    });
  },
};
