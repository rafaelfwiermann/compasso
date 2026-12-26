// O que não deu certo ligado à tela: a recusa de um pedido e a lista do que não abriu, com o "tentar de novo". Script
// comum (sem import), antes de renderer.js.

/** O que as falhas pedem à tela (renderer.ts). */
interface TelaDasFalhas {
  ponte: PonteTela;
  barra: ReturnType<typeof Barra.criar>;
  fechar: ReturnType<typeof Fechar.criar>;
  opcoes: ReturnType<typeof Opcoes.criar>;
  lateral: ReturnType<typeof Lateral.criar>;
  pedidos: ReturnType<typeof criarPedidos>;
  estado(): EstadoSeparado | undefined;
  config(): ReturnType<typeof Configuracoes.criar>;
  missaoDe(codigo: string): MissaoTela | undefined;
  escolher(codigo: string, id: string | null): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  trazerMissao(codigo: string): void;
  focarMissao(): void;
  soltarPedidos(): void;
  /** Ir à missão com este nome quando ela aparecer. */
  verCriada(nome: string): void;
  /** O próximo avulso que chegar é o que o dono pediu. */
  esperarAvulso(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const FalhasLigadas = {
  ligar(o: TelaDasFalhas) {
    o.ponte.aoErro((mensagem, projeto) => {
      if (projeto !== undefined) {
        o.barra.soltar(); // recusa de um pedido da barra: os daqui seguem esperando
        return o.avisar(mensagem, 8000, 'erro');
      }
      o.fechar.soltarTodos();
      o.opcoes.erro(mensagem);
      o.soltarPedidos();
      if (!MissoesLista.oferecer(mensagem, o.estado()?.arquivadas ?? [], o.trazerMissao))
        o.avisar(mensagem, 8000, 'erro');
    });

    const falhas = Falhas.criar(document.getElementById('lateral')!, {
      estado: o.estado,
      tentar: f => {
        const tentar = () => o.ponte.tentarFalha?.(f.chave);
        if (f.chave.startsWith('nova:')) o.verCriada(f.chave.slice(5));
        else if (/^avulso:|^v\d/.test(f.chave)) o.esperarAvulso();
        else if (f.chave !== 'servidor') {
          // como o clique na lateral: o terminal que chegar ganha o teclado. Repetir quem segura é o lado principal
          const chave = f.chave.replace(/^missao:/, '');
          o.pedidos.soltar(chave);
          return o.pedidos.pedir(chave, tentar);
        }
        tentar();
      },
      fechar: chave => o.ponte.fecharFalha?.(chave),
      irAoOrquestrador: missao => {
        const orq = o.missaoDe(missao)?.agentes.find(orquestradorAtual);
        if (orq) o.escolher(missao, orq.id);
      },
      avisar: o.avisar,
      coberta: () => o.config().avista() || o.lateral.recolhida(),
      largarFoco: o.focarMissao,
    });

    return falhas;
  },
};
