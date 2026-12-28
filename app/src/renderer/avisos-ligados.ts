// O sino e o uso das contas ligados à tela: aonde cada aviso leva, a cobrança e os tetos. Script comum (sem import), antes
// de renderer.js.

/** O que os avisos pedem à tela (renderer.ts). */
interface TelaDosAvisos {
  ponte: PonteTela;
  abas: Map<string, Aba>;
  barra: ReturnType<typeof Barra.criar>;
  vivo(id: string): boolean;
  escolher(codigo: string, id: string | null): void;
  ver(codigo: string): void;
  mostrarTerminal(id: string): void;
  avisar(mensagem: string): void;
  missaoDe(codigo: string): MissaoTela | undefined;
  config(): ReturnType<typeof Configuracoes.criar>;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const AvisosLigados = {
  ligar(o: TelaDosAvisos) {
    const caixaAvisos = document.getElementById('avisos')!;
    const avisos = Avisos.criar(document.getElementById('sino')!, caixaAvisos, v => {
      caixaAvisos.hidePopover();
      if (v.tipo === 'limite' && !v.id) return uso.abrir(); // o do teto é da conta, sem agente
      if (v.tipo === 'config') return o.config().abrir();
      if (v.tipo === 'cobranca') return o.config().abrir('cobranca', ConfigCobranca.LIBERAR);
      if (o.vivo(v.id) || v.pendente) return o.escolher(v.missao, v.id);
      // ler um aviso não abre processo: reabrir a conversa é o clique no Histórico
      if (!o.missaoDe(v.missao)) return;
      o.config().ocultar();
      o.ver(v.missao);
      if (o.abas.has(v.id)) o.mostrarTerminal(v.id);
      if (v.codigo) o.avisar(`${v.codigo} já está fechado. Para reabrir a conversa, clique nele no Histórico.`);
    });
    const naLateral = CofrePerguntas.naLateral(document.getElementById('lateral')!);
    CofrePerguntas.ligar(p => {
      avisos.cofre(p);
      naLateral(p);
    });
    // O que tenta trocar a assinatura: vai ao sino, e o projeto liberado, ao quadro dos limites. Espera a configuração e a leitura.
    let configLida: import('../comum/ipc').Config | null | undefined;
    let cobrancaLida: CobrancaTela | null = null;
    function verCobranca() {
      if (configLida === undefined || !cobrancaLida) return;
      const liberado = projetoLiberado(configLida, cobrancaLida);
      avisos.cobranca(cobrancaLida, liberado);
      uso.projeto(liberado);
    }
    o.ponte.aoCobranca?.(c => {
      cobrancaLida = c;
      verCobranca();
    });
    o.ponte.aoConfig(c => {
      avisos.config(c);
      uso.config(c);
      configLida = c;
      verCobranca();
      verTetos();
    });
    const uso = Uso.criar(document.getElementById('uso')!, document.getElementById('uso-quadro')!, {
      atualizar: () => o.ponte.atualizarUso?.(),
      ajustar: () => o.config().abrirTetos(),
    });
    // o teto é da conta e o arquivo de configurações é um só: só a página à vista avisa, senão sairia um por projeto aberto
    const verTetos = () => o.barra.aVista() && (avisos.arquivo(), avisos.uso(uso.naTela()));
    o.ponte.aoUso?.(u => {
      uso.mostrar(u);
      verTetos();
    });

    return { avisos, uso, verTetos };
  },
};
