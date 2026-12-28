// O que acontece no lugar, sem janela por cima, ligado à tela do projeto: a pergunta no pé do painel (pergunta-painel.ts),
// que primeiro põe o painel à vista, e as "Informações" na aba Missão. Script comum (sem import), antes de renderer.js.

/** O que ele pede à tela (renderer.ts). config, vista e arquivos nascem depois dele: por isso, funções. */
interface TelaNoLugar {
  abas: Map<string, Aba>;
  paineis: ReturnType<typeof Paineis.criar>;
  avisar(mensagem: string): void;
  avulsoDe(id: string): { missao: string } | undefined;
  estado(): EstadoSeparado | undefined;
  config(): { ocultar(): void };
  vista(): ReturnType<typeof Lado.criar>;
  arquivos(): { descobrir(id: string): void };
  ver(missao: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const NoLugarLigado = {
  ligar(o: TelaNoLugar) {
    /** Põe o painel à vista sem chamar a janela própria dele: é na grade que se pergunta. */
    function mostrar(id: string) {
      o.config().ocultar();
      const dele = o.estado()?.missoes.find(m => m.agentes.some(a => a.id === id));
      o.ver(dele?.codigo ?? (o.avulsoDe(id)?.missao || 'M0'));
      o.arquivos().descobrir(id);
      if (o.vista().conversando()) o.vista().mostrarAgentes();
      o.paineis.mostrar(id);
    }
    return {
      perguntas: PerguntasPainel.criar({ abas: o.abas, paineis: o.paineis, avisar: o.avisar, mostrar }),
      informacoes(missao: string) {
        o.config().ocultar();
        o.ver(missao);
        o.vista().verMissao();
      },
    };
  },
};
