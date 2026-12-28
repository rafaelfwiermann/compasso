// A pergunta que se responde com um botão: a pausa de um workflow e a proposta de um agente, de workflow ou de time. Os botões entram onde a
// pergunta já aparece (lateral, painel Missão, Mapa e a página dos workflows), o campo do "não" abre embaixo dela e a
// pergunta de sim ou não de uma página fica na própria página. Script comum (sem import), depois de pecas.js,
// agentes.js e workflows-pedidos.js; os estilos estão em pergunta-ok.css.
type PerguntaTela = import('../comum/ipc').PerguntaTela;
type MissaoDaPergunta = Pick<MissaoTela, 'codigo' | 'aberta'>;

interface TelaPerguntaOk {
  pedir: PedirWorkflows;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** Leva aos passos do workflow, ou ao time, de que a pergunta fala. */
  verPassos(missao: string, p: PerguntaTela): void;
  /** Põe o texto na caixa da Conversa da missão, sem enviar. */
  deixar(missao: string, texto: string): void;
}
/** De que pergunta um campo é. */
type DeQuem = { missao: string; codigo: string };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const PerguntaOk = (() => {
  let tela: TelaPerguntaOk;
  const VER = { workflow: 'Ver os passos', time: 'Ver o time' };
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

  // o campo do "não" aberto, por lugar e pergunta. O mesmo nó a cada redesenho: o texto e o cursor não se perdem
  const campos = new Map<string, { el: HTMLElement; texto: HTMLTextAreaElement; de: DeQuem; enviando: boolean }>();
  let missoes: MissaoTela[] = [];
  const idDe = (onde: string, de: DeQuem) => `${onde} ${de.missao} ${de.codigo}`;

  /** A pergunta que saiu com o campo aberto: a tela diz, e o que foi escrito vai para a caixa da Conversa. */
  function conferir() {
    for (const [id, c] of campos) {
      const m = missoes.find(x => x.codigo === c.de.missao);
      // o que está indo ainda espera a resposta, que diz o que houve
      if (c.enviando || !m || perguntasDeBotao(m).some(p => p.codigo === c.de.codigo)) continue;
      campos.delete(id);
      const escrito = c.texto.value.trim();
      if (escrito) tela.deixar(m.codigo, escrito);
      const onde = escrito ? ' O que você escreveu está na caixa da Conversa, sem enviar.' : '';
      tela.avisar(`A ${c.de.codigo} não espera mais resposta.${onde}`, 8000, 'erro');
    }
  }

  const campoAberto = (onde: string, de: DeQuem) => campos.get(idDe(onde, de))?.el;

  /**
   * O campo do "não", embaixo da pergunta, com espaço para dizer o que falta. Enquanto está aberto, campoAberto devolve o
   * mesmo nó. onde: cada lugar da tela tem o seu. A recusa do servidor aparece nele, sem perder o que se escreveu.
   * fechar: a resposta valeu ou o dono desistiu; quem o pôs tira o nó e põe os botões de volta.
   */
  function campoNao(
    onde: string,
    de: DeQuem,
    { acao, ajuda }: { acao: string; ajuda: string },
    enviar: (resposta: string) => Promise<string>,
    fechar: () => void,
  ): HTMLElement {
    const { h, botao, campo } = Pecas;
    const id = idDe(onde, de);
    const k = (nome: string) => ({ 'data-k': `${nome} ${id}` });
    const texto = h('textarea', { rows: 3, maxlength: WorkflowRegras.MAX_RESPOSTA, ...k('texto') });
    const erro = h('p', { class: 'p-erro', role: 'alert' });
    const largar = () => {
      if (campos.get(id) !== c) return; // já saiu, e há outro no lugar ou nenhum
      campos.delete(id);
      fechar();
    };
    const mandar = async () => {
      if (c.enviando) return;
      c.enviando = true;
      sim.setAttribute('aria-disabled', 'true');
      sim.textContent = 'Enviando…';
      erro.textContent = '';
      const recusa = await enviar(texto.value.trim());
      c.enviando = false;
      sim.removeAttribute('aria-disabled');
      sim.textContent = acao;
      erro.textContent = recusa;
      if (recusa) conferir();
      else largar();
    };
    const sim: HTMLButtonElement = botao(acao, () => void mandar(), '', k('enviar'));
    const el: HTMLDivElement = h(
      'div',
      {
        class: 'decisao-nao',
        role: 'group',
        'aria-label': `${acao}: ${de.codigo}`,
        onkeydown: (e: KeyboardEvent) => {
          e.stopPropagation(); // as setas são do texto, e não da lista em volta
          if (e.key !== 'Escape') return;
          e.preventDefault();
          if (!c.enviando) largar();
        },
      },
      campo('O que falta', texto, { opcional: true, ajuda }),
      erro,
      h(
        'div',
        { class: 'p-acoes' },
        botao('Cancelar', () => !c.enviando && largar(), 'liso', k('cancelar')),
        sim,
      ),
    );
    const c = { el, texto, de, enviando: false };
    campos.set(id, c);
    return el;
  }

  /** Os botões da pergunta aberta. onde: o lugar da tela, para o campo do "não" abrir só nele. */
  function botoes(m: MissaoDaPergunta, p: PerguntaTela, onde: string): HTMLElement {
    const { h, botao } = Pecas;
    const chave = chaveDe(m, p);
    const de = { missao: m.codigo, codigo: p.codigo };
    // o 2º clique de um duplo cairia na pergunta de baixo, que sobe quando esta sai
    const um = (f: (e: MouseEvent) => unknown) => (e: MouseEvent) => {
      if (e.detail < 2 && !respondendo.has(chave)) f(e);
    };
    const sim = async () => {
      const recusa = await responder(m, p, true, '');
      if (recusa) tela.avisar(`Não respondi a ${p.codigo}: ${recusa}`, 8000, 'erro');
    };
    const props = (k: string) => ({ 'data-k': `${k} ${chave}`, 'aria-label': `${k}: ${p.codigo}` });
    const abrirCampo = (grupo: HTMLElement) => {
      const el: HTMLElement = campoNao(
        onde,
        de,
        {
          acao: 'Enviar',
          ajuda:
            p.tipo === 'pausa'
              ? 'O passo reabre com o que você escrever, e a pausa volta quando ele terminar.'
              : 'O orquestrador recebe o que você escrever. Se era uma proposta, ela sai, e ele pode propor de novo.',
        },
        resposta => responder(m, p, false, resposta),
        // um redesenho pode ter levado o campo para outro grupo: os botões voltam ao de agora
        () => {
          const comFoco = el.contains(document.activeElement);
          const [agora, novos] = [el.parentElement, fila()];
          el.replaceWith(...novos);
          if (agora) pintar(agora);
          if (comFoco) novos.at(-1)!.focus();
        },
      );
      grupo.replaceChildren(el);
      el.querySelector('textarea')!.focus();
    };
    const fila = (): HTMLElement[] => {
      const ver =
        p.tipo === 'workflow' || p.tipo === 'time'
          ? [botao(VER[p.tipo], () => tela.verPassos(m.codigo, p), '', props(VER[p.tipo]))]
          : [];
      const seguir = botao('Pode seguir', um(sim), '', { ...props('Pode seguir'), 'data-sim': 'Pode seguir' });
      const nao = botao(
        'Ainda não',
        um(() => abrirCampo(nao.parentElement!)),
        'liso',
        props('Ainda não'),
      );
      return [...ver, seguir, nao];
    };
    const grupo = h(
      'div',
      { class: 'decisao', role: 'group', 'aria-label': `Responder a ${p.codigo}`, 'data-decisao': chave },
      campoAberto(onde, de) ?? fila(),
    );
    if (respondendo.has(chave)) pintar(grupo);
    return grupo;
  }

  /**
   * Decidir na própria página algo que não tem volta. O primeiro botão é o que não faz nada: quem a põe leva o teclado a ele
   * (data-k "pergunta-nao"); Esc desiste, e o 2º clique de um duplo não confirma. corpo: o que se lê antes de decidir.
   */
  function decidir(
    frase: string,
    acoes: AcaoJanela[],
    desistir: () => void,
    ficar = 'Cancelar',
    corpo: FilhoPeca = null,
  ): HTMLElement {
    const { h, botao } = Pecas;
    return h(
      'div',
      {
        class: 'p-pergunta',
        role: 'group',
        'aria-label': frase,
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          desistir();
        },
      },
      h('p', null, frase),
      corpo,
      h(
        'div',
        { class: 'p-acoes' },
        botao(ficar, () => desistir(), 'liso', { 'data-k': 'pergunta-nao' }),
        acoes.map((a, i) =>
          botao(a.texto, e => e.detail < 2 && a.fazer(), a.classe ?? '', { 'data-k': `pergunta-sim${i || ''}` }),
        ),
      ),
    );
  }
  /** Sim ou não. */
  const confirmar = (frase: string, acao: string, fazer: () => unknown, desistir: () => void) =>
    decidir(frase, [{ texto: acao, classe: 'perigo', fazer }], desistir);

  function ligar(t: TelaPerguntaOk) {
    tela = t;
    ponte.aoEstado(e => {
      missoes = e.missoes;
      conferir();
    });
  }

  return { ligar, botoes, campoNao, campoAberto, decidir, confirmar };
})();
