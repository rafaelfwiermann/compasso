// O "Usar" de um workflow: a janela com o pedido e as perguntas dele, e a entrega ao orquestrador da missão à vista pelo
// mesmo caminho da caixa da conversa (main/conversa.ts). Com ele fechado, abre a missão, e o pedido espera. Script comum
// (sem import), depois de pecas.js, workflow-regras.js e conversa-caixa.js.

interface TelaUsar {
  /** A missão à vista; undefined: nenhuma. */
  missao(): MissaoTela | undefined;
  missaoDe(codigo: string): MissaoTela | undefined;
  abrirMissao(codigo: string): void;
  /** Mostra a missão, saindo das Configurações. */
  ver(codigo: string): void;
  conversa: {
    mandar(codigo: string, id: string, texto: string, fim: (situacao: string, motivo: string) => void): void;
    deixar(codigo: string, texto: string, motivo: string): void;
  };
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const UsarWorkflow = {
  criar(tela: TelaUsar) {
    const CHAVE = 'compasso.workflow.espera'; // o pedido que espera o orquestrador abrir: volta depois da recarga
    const ABRIR_MS = 180000;
    let espera: { missao: string; texto: string; ate: number } | null = JSON.parse(
      window.sessionStorage.getItem(CHAVE) ?? 'null',
    );
    let prazo: ReturnType<typeof setTimeout> | undefined;

    function guardar(e: typeof espera) {
      espera = e;
      clearTimeout(prazo);
      if (!e) return window.sessionStorage.removeItem(CHAVE);
      window.sessionStorage.setItem(CHAVE, JSON.stringify(e));
      prazo = setTimeout(desistir, Math.max(0, e.ate - Date.now()));
    }
    function desistir() {
      if (!espera) return;
      const { missao, texto } = espera;
      guardar(null);
      tela.conversa.deixar(missao, texto, 'fechado');
      tela.avisar('O orquestrador não abriu. O pedido está na caixa da Conversa, sem enviar.', 8000, 'erro');
    }

    /** Pronto para receber: o processo está de pé e o Claude já carregou. */
    const pronto = (m: MissaoTela) => {
      const orq = m.agentes.find(orquestradorAtual);
      return m.aberta && orq && !orq.fechado && orq.situacao === 'trabalhando' ? orq : undefined;
    };

    function fim(situacao: string, motivo: string) {
      if (situacao === 'enviada') return tela.avisar('O orquestrador recebeu o pedido.', 4000);
      if (situacao === 'na-fila') return tela.avisar('O orquestrador está ocupado. O pedido vai em seguida.', 5000);
      const onde = situacao === 'recusada' ? ' O pedido está na caixa da Conversa.' : '';
      tela.avisar(CaixaDaConversa.frase(situacao, motivo).replace(' Ela continua aqui.', '') + onde, 10000, 'erro');
    }

    /** A cada estado: se o orquestrador já abriu, o pedido vai. */
    function tentar() {
      const m = espera && tela.missaoDe(espera.missao);
      const orq = m && pronto(m);
      if (!espera || !orq) return;
      const { missao, texto } = espera;
      guardar(null);
      tela.conversa.mandar(missao, orq.id, texto, fim);
    }

    function comecar(m: MissaoTela, texto: string) {
      guardar({ missao: m.codigo, texto, ate: Date.now() + ABRIR_MS });
      tela.ver(m.codigo);
      if (!m.aberta) {
        tela.avisar('Abrindo o orquestrador. O pedido vai assim que ele estiver pronto.', 8000);
        tela.abrirMissao(m.codigo);
      }
      tentar();
    }

    function abrir(w: WorkflowTela) {
      const { h, campo } = Pecas;
      const m = tela.missao();
      if (!m)
        return tela.avisar('Abra ou crie uma missão antes: é o orquestrador dela que usa o workflow.', 8000, 'erro');
      const quer = h('textarea', { rows: 3, maxlength: WorkflowRegras.MAX_PEDIDO });
      const respostas = w.perguntas.map(() => h('input', { type: 'text', maxlength: WorkflowRegras.MAX_RESPOSTA }));
      const erro = h('p', { class: 'p-erro', role: 'alert' });
      const fazer = () => {
        const agora = tela.missaoDe(m.codigo);
        const precisa = agora?.agentes.find(orquestradorAtual)?.precisa;
        erro.textContent = !agora
          ? 'A missão não está mais aqui.'
          : espera
            ? 'O pedido anterior ainda espera o orquestrador abrir.'
            : precisa
              ? 'O orquestrador espera uma resposta sua no terminal. Responda a ela antes.'
              : '';
        if (erro.textContent) return false;
        // depois que a janela fechar: ela devolve o foco para onde estava
        const texto = WorkflowRegras.pedido(
          w,
          quer.value,
          respostas.map(r => r.value),
        );
        setTimeout(() => comecar(agora!, texto));
      };
      Pecas.janela(
        `Usar "${w.nome}"`,
        [
          campo('O que você quer?', quer, { opcional: true, ajuda: `Vai para o orquestrador de "${m.nome}".` }),
          w.perguntas.map((q, i) =>
            campo(q.pergunta, respostas[i], {
              ajuda: q.padrao ? `Em branco, vale: ${q.padrao}` : 'Em branco, o orquestrador pergunta a você.',
            }),
          ),
          w.novo &&
            h(
              'p',
              { class: 'p-suave' },
              'Ele veio com a pasta do projeto: antes de começar, o compasso pede o seu ok.',
            ),
          erro,
        ],
        [{ texto: 'Começar', fazer }],
      );
    }

    if (espera) guardar(espera);
    return { abrir, tentar };
  },
};
