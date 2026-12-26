// A barra de cima ligada à tela: recolher a lateral, as abas dos projetos, o Mapa e as Configurações. Script comum (sem
// import), antes de renderer.js.

/** O que a barra pede à tela (renderer.ts). */
interface TelaDaBarra {
  ponte: PonteTela;
  abas: Map<string, Aba>;
  paineis: ReturnType<typeof Paineis.criar>;
  lateral: ReturnType<typeof Lateral.criar>;
  botaoMapa: HTMLElement;
  estado(): EstadoSeparado | undefined;
  frente(): string;
  config(): ReturnType<typeof Configuracoes.criar>;
  irAoInicio(): void;
  ver(codigo: string): void;
  mostrar(frente: '' | 'mapa'): void;
  focarFrente(): void;
  focarMissao(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const BarraDeCima = {
  ligar(o: TelaDaBarra) {
    const alternarLateral = document.getElementById('alternar-lateral')!;
    alternarLateral.append(icone('painel', 16));
    function rotularLateral() {
      alternarLateral.setAttribute('aria-expanded', String(!o.lateral.recolhida()));
      alternarLateral.title = o.lateral.recolhida() ? 'Abrir a lateral' : 'Recolher a lateral';
      alternarLateral.setAttribute('aria-label', alternarLateral.title);
    }
    rotularLateral();
    alternarLateral.onclick = () => {
      o.lateral.alternar();
      rotularLateral();
      o.focarMissao();
    };

    const barra = Barra.criar(document.getElementById('projetos')!, o.ponte, {
      home: false,
      voltar: () => {
        const destino = destinoDaAba(o.estado()?.missoes ?? [], o.estado()?.avulsos ?? [], o.paineis.aVista(), id =>
          o.abas.has(id),
        );
        if (destino === null) return o.irAoInicio();
        o.config().ocultar();
        o.ver(destino);
      },
      chegou: () => {
        if (o.config().avista()) return;
        if (o.frente()) o.focarFrente();
        else o.focarMissao();
      },
    });
    FecharProjeto.ouvir(o.ponte, barra);
    o.botaoMapa.onclick = () => {
      const abrir = o.config().avista() || o.frente() !== 'mapa';
      o.config().ocultar();
      o.mostrar(abrir ? 'mapa' : '');
    };
    o.botaoMapa.prepend(Pecas.icone('mapa'));
    const botaoConfig = document.getElementById('ver-config')!;
    botaoConfig.append(icone('engrenagem', 16));
    botaoConfig.onclick = () => o.config().abrir();

    return { barra, alternarLateral };
  },
};
