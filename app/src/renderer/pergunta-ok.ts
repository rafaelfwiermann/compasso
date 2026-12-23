// A pergunta que se responde com um botão: a pausa de um workflow, a proposta de um agente e o primeiro uso de um workflow
// que veio com o projeto. Os botões entram onde a pergunta já aparece (lateral, painel Missão, Mapa e a página dos
// workflows). Script comum (sem import), depois de pecas.js e workflows-pedidos.js; os estilos estão em pergunta-ok.css.
type PerguntaTela = import('../comum/ipc').PerguntaTela;
type MissaoDaPergunta = Pick<MissaoTela, 'codigo' | 'aberta'>;

interface TelaPerguntaOk {
  pedir: PedirWorkflows;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** Leva aos passos do workflow de que a pergunta fala. */
  verPassos(missao: string, p: PerguntaTela): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const PerguntaOk = (() => {
  let tela: TelaPerguntaOk;
  // respondidas por aqui; fica até a pergunta sair da tela, e o código dela não se repete na missão
  const respondendo = new Set<string>();
  const chaveDe = (m: MissaoDaPergunta, p: PerguntaTela) => `${m.codigo} ${p.codigo}`;

  function pintar(grupo: HTMLElement) {
    const espera = respondendo.has(grupo.dataset.decisao!);
    for (const b of grupo.querySelectorAll<HTMLElement>('button')) {
      if (espera) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
      if (b.dataset.sim) b.textContent = espera ? 'Enviando…' : b.dataset.sim;
    }
  }
  function marcar(chave: string, espera: boolean) {
    if (espera) respondendo.add(chave);
    else respondendo.delete(chave);
    // a mesma pergunta pode estar em mais de um lugar, e a lista pode ter sido redesenhada na espera
    for (const g of document.querySelectorAll<HTMLElement>('.decisao')) if (g.dataset.decisao === chave) pintar(g);
  }

  /** Manda a resposta. Devolve por que não valeu; '' se valeu. */
  async function responder(m: MissaoDaPergunta, p: PerguntaTela, ok: boolean, resposta: string): Promise<string> {
    const chave = chaveDe(m, p);
    marcar(chave, true);
    const r = await tela.pedir({ tipo: 'pergunta', missao: m.codigo, codigo: p.codigo, ok, resposta });
    const recusa = PedidosWorkflows.recusa(r);
    if (recusa) marcar(chave, false);
    else
      tela.avisar(
        m.aberta
          ? `${p.codigo} respondida. O orquestrador vai ser avisado.`
          : `${p.codigo} respondida. O orquestrador está fechado: ele segue quando você abrir a missão.`,
        5000,
      );
    return recusa;
  }

  /**
   * A janela do "não", com espaço para dizer o que falta. Só fecha quando a resposta vale: a recusa aparece nela, sem perder
   * o que se escreveu.
   */
  function dizerNao(
    titulo: string,
    corpo: FilhoPeca,
    { acao, ajuda }: { acao: string; ajuda: string },
    enviar: (resposta: string) => Promise<string>,
  ) {
    const { h } = Pecas;
    const texto = h('textarea', { rows: 3, maxlength: WorkflowRegras.MAX_RESPOSTA });
    const erro = h('p', { class: 'p-erro', role: 'alert' });
    let enviando = false;
    const mandar = async () => {
      if (enviando) return;
      enviando = true;
      const b = janela.querySelector<HTMLElement>('[type="submit"]')!;
      b.setAttribute('aria-disabled', 'true');
      b.textContent = 'Enviando…';
      erro.textContent = '';
      const recusa = await enviar(texto.value.trim());
      enviando = false;
      b.removeAttribute('aria-disabled');
      b.textContent = acao;
      erro.textContent = recusa;
      if (!recusa) janela.close();
    };
    const fazer = () => {
      void mandar();
      return false;
    };
    const janela = Pecas.janela(
      titulo,
      [corpo, Pecas.campo('O que falta', texto, { opcional: true, ajuda }), erro],
      [{ texto: acao, fazer }],
    );
  }

  /** Os botões da pergunta aberta. passos: false onde os passos já estão à vista. */
  function botoes(m: MissaoDaPergunta, p: PerguntaTela, { passos = true } = {}): HTMLElement {
    const { h, botao } = Pecas;
    const chave = chaveDe(m, p);
    // o 2º clique de um duplo cairia na pergunta de baixo, que sobe quando esta sai
    const um = (f: () => unknown) => (e: MouseEvent) => {
      if (e.detail < 2 && !respondendo.has(chave)) f();
    };
    const sim = async () => {
      const recusa = await responder(m, p, true, '');
      if (recusa) tela.avisar(`Não respondi a ${p.codigo}: ${recusa}`, 8000, 'erro');
    };
    const nao = () =>
      dizerNao(
        'Ainda não',
        h('p', { class: 'decisao-texto' }, p.texto),
        {
          acao: 'Enviar',
          ajuda:
            p.tipo === 'pausa'
              ? 'O passo reabre com o que você escrever, e a pausa volta quando ele terminar.'
              : 'O orquestrador recebe o que você escrever. Se era uma proposta, ela sai, e ele pode propor de novo.',
        },
        resposta => responder(m, p, false, resposta),
      );
    const props = (k: string) => ({ 'data-k': `${k} ${chave}`, 'aria-label': `${k}: ${p.codigo}` });
    const grupo = h(
      'div',
      { class: 'decisao', role: 'group', 'aria-label': `Responder a ${p.codigo}`, 'data-decisao': chave },
      p.tipo === 'workflow' &&
        passos &&
        botao('Ver os passos', () => tela.verPassos(m.codigo, p), '', props('Ver os passos')),
      botao('Pode seguir', um(sim), '', { ...props('Pode seguir'), 'data-sim': 'Pode seguir' }),
      botao('Ainda não', um(nao), 'liso', props('Ainda não')),
    );
    if (respondendo.has(chave)) pintar(grupo);
    return grupo;
  }

  return { ligar: (t: TelaPerguntaOk) => void (tela = t), botoes, dizerNao };
})();
