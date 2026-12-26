// A lista de balões da conversa e a rolagem dela: o pedaço que está na página, o "voltar ao fim", as mensagens antigas e
// o recado de lista vazia. Quem guarda os itens é conversa.ts. Script comum (sem import), antes de conversa.js.

/** O que a lista lê e pede a quem a criou. */
interface FonteDaLista {
  itens(): ItemConversa[];
  envios(): CaixaConversa['envios'];
  /** O orquestrador acompanhado; '': nenhum. */
  vendo(): string;
  orq(): AgenteTela | undefined;
  recebeu(): boolean;
  /** A posição das mensagens antigas; '': não há. */
  antes(): string;
  aviso(): PaginaConversa['aviso'];
  pedirAntigas(): void;
  desenharLinha(l: LinhaConversa): HTMLElement;
  terminal(): HTMLElement;
  /** A linha de erro do pé, para quando a lista já tem mensagens. */
  linhaAviso: HTMLElement;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o conversa.js
const ListaDaConversa = (() => {
  const JANELA = 300; // linhas na página
  const PASSO = 100; // quantas entram de cada vez ao rolar
  const PERTO = 300; // px da borda em que já se busca mais
  const FOLGA = 40; // px do fim que ainda contam como fim

  function criar(o: FonteDaLista) {
    const { h, botao } = Pecas;
    const { AVISOS } = CaixaDaConversa;
    const { montarLinhas } = LinhasDaConversa;
    const { linhaAviso } = o;

    let pedindo = false;
    let falhouAntigas = false;

    let linhas: LinhaConversa[] = [];
    let ini = 0; // o pedaço das linhas que está na página
    let fim = 0;
    let feitas = new Map<string, { sinal: string; el: HTMLElement }>();
    let noFim = true; // acompanha o que chega
    let temNova = false;

    const topo = h('div', { class: 'conversa-topo' });
    const lista = h('div', { class: 'conversa-lista' });
    const estado = h('div', { class: 'conversa-estado' });
    // sem aria-live: as antigas também seriam lidas. O que chega é dito por "anuncio"
    const rolagem = h(
      'div',
      { class: 'conversa-rolagem', role: 'log', 'aria-live': 'off', 'aria-label': 'Conversa', tabindex: '0' },
      h('div', { class: 'conversa-coluna' }, topo, lista, estado),
    );
    const aoFim = botao('', () => irAoFim(true), '', { class: 'conversa-ao-fim', hidden: true });

    /** A linha pronta; a que não mudou é a mesma de antes. */
    function elemento(l: LinhaConversa): HTMLElement {
      const sinal =
        l.tipo === 'envio'
          ? `${l.envio.situacao} ${l.envio.motivo}`
          : l.tipo === 'acoes'
            ? `${l.cabeca} ${l.acoes.map(a => `${a.id} ${a.erro} ${a.espera}`).join()}`
            : String(l.tipo === 'fala' && l.cabeca);
      const feita = feitas.get(l.k);
      if (feita?.sinal === sinal) return feita.el;
      const el = o.desenharLinha(l);
      feitas.set(l.k, { sinal, el });
      return el;
    }

    /** Refaz a lista. antigas: entraram linhas no começo. Quem lê acima do fim não vê nada sair do lugar. */
    function desenhar(antigas = false) {
      const novas = montarLinhas(o.itens(), o.envios());
      const entraram = novas.length - linhas.length;
      linhas = novas;
      if (noFim) [ini, fim] = [Math.max(0, linhas.length - JANELA), linhas.length];
      else if (antigas) {
        ini = Math.max(0, ini + entraram - PASSO);
        fim = Math.min(fim + entraram, ini + JANELA);
      } else {
        ini = Math.min(ini, Math.max(0, linhas.length - 1));
        fim = Math.min(linhas.length, Math.max(fim, ini + JANELA));
      }
      pintar();
    }

    function pintar() {
      const topoVisto = rolagem.scrollTop;
      // todas as visíveis, e não só a primeira: ela pode ser refeita ou sair
      const ancoras = noFim
        ? []
        : ([...lista.children] as HTMLElement[])
            .map(el => ({ el, y: el.offsetTop, altura: el.offsetHeight }))
            .filter(a => a.y + a.altura > topoVisto);
      redesenhar(lista, () => {
        const querem = linhas.slice(ini, fim).map(elemento);
        const ficam = new Set(querem);
        feitas = new Map([...feitas].filter(([, f]) => ficam.has(f.el)));
        for (const el of [...lista.children] as HTMLElement[]) if (!ficam.has(el)) el.remove();
        // só o que é novo entra: mexer no que já está ali perderia a seleção de texto
        let lugar = lista.firstElementChild;
        for (const el of querem)
          if (el === lugar) lugar = lugar.nextElementSibling;
          else lista.insertBefore(el, lugar);
      });
      pintarTopo();
      pintarEstado();
      const a = ancoras.find(x => x.el.parentElement === lista);
      if (a) rolagem.scrollTop = topoVisto + a.el.offsetTop - a.y;
      else rolagem.scrollTop = rolagem.scrollHeight;
      pintarFim();
      buscarMais();
    }

    function pintarTopo() {
      if (falhouAntigas)
        topo.replaceChildren(
          h('span', { class: 'p-erro' }, 'Não consegui ler as mensagens antigas.'),
          botao('Tentar de novo', () => {
            falhouAntigas = false;
            rolagem.focus({ preventScroll: true });
            buscarMais();
          }),
        );
      else topo.replaceChildren(pedindo ? 'Carregando as mensagens antigas…' : '');
    }

    function pintarFim() {
      aoFim.hidden = noFim || !linhas.length;
      const rotulo = temNova ? 'Ver mensagem nova' : 'Voltar ao fim';
      if (aoFim.textContent !== rotulo) aoFim.replaceChildren(Pecas.icone('baixo', 16), rotulo);
    }

    function irAoFim(focar = false) {
      noFim = true;
      temNova = false;
      desenhar();
      if (focar) rolagem.focus({ preventScroll: true }); // o botão some e levaria o foco junto
    }

    /** Perto de uma das bordas: mostra mais do que já se tem, ou pede as antigas. */
    function buscarMais() {
      if (!o.vendo() || !rolagem.clientHeight) return;
      if (rolagem.scrollTop < PERTO) {
        if (ini > 0 && !noFim) {
          ini = Math.max(0, ini - PASSO);
          fim = Math.min(fim, ini + JANELA);
          pintar();
        } else if (ini === 0 && o.recebeu() && o.antes() && !pedindo && !falhouAntigas) {
          pedindo = true;
          pintarTopo();
          o.pedirAntigas();
        }
      } else if (fim < linhas.length && distancia() < PERTO) {
        fim = Math.min(linhas.length, fim + PASSO);
        ini = Math.max(ini, fim - JANELA);
        pintar();
      }
    }
    const distancia = () => rolagem.scrollHeight - rolagem.scrollTop - rolagem.clientHeight;
    rolagem.onscroll = () => {
      if (!rolagem.clientHeight) return; // escondida
      noFim = fim === linhas.length && distancia() < FOLGA;
      if (noFim) temNova = false;
      pintarFim();
      buscarMais();
    };
    // abrir uma linha no fim: quem a abriu está lendo, e o que chegar não pode levá-lo dali
    lista.addEventListener('toggle', () => rolagem.dispatchEvent(new Event('scroll')), true);
    // a caixa cresceu, a janela mudou ou a tela voltou a aparecer
    new ResizeObserver(() => {
      if (noFim) rolagem.scrollTop = rolagem.scrollHeight;
      buscarMais();
    }).observe(rolagem);

    /** Sem nenhuma linha, a lista diz por quê. */
    function pintarEstado() {
      const orq = o.orq();
      const aviso = o.aviso();
      const t = !orq
        ? 'Abra uma missão para conversar com o orquestrador dela.'
        : AVISOS[aviso] ||
          (!o.recebeu()
            ? 'Carregando a conversa…'
            : aviso === 'sem-arquivo'
              ? 'Ainda não há conversa para mostrar: ela aparece aqui quando começar. Se já começou, veja no terminal.'
              : 'Nenhuma mensagem ainda. Escreva abaixo o que você quer que o orquestrador faça.');
      const erro = !!orq && !!AVISOS[aviso];
      const vazio = !linhas.length;
      const ver = !!orq && (aviso === 'formato' || aviso === 'sem-arquivo');
      if (estado.dataset.t !== `${vazio}${t}`) {
        estado.dataset.t = `${vazio}${t}`;
        estado.replaceChildren(
          ...(vazio ? [h('p', { class: erro ? 'p-erro' : '' }, t), ...(ver ? [o.terminal()] : [])] : []),
        );
      }
      estado.hidden = !vazio;
      linhaAviso.hidden = vazio || !erro;
      if (linhaAviso.textContent !== (erro ? t : '')) linhaAviso.textContent = erro ? t : '';
    }

    return {
      rolagem,
      aoFim,
      desenhar,
      irAoFim,
      pintarEstado,
      /** Chegou a resposta do pedido de antigas. */
      antigasChegaram(falhou: boolean) {
        pedindo = false;
        falhouAntigas = falhou;
      },
      /** Esquece o pedido de antigas e a falha dele. */
      soltarAntigas() {
        pedindo = falhouAntigas = false;
      },
      /** Chegou mensagem com quem lê acima do fim. */
      chegouNova() {
        if (!noFim) temNova = true;
      },
      /** Outra conversa: volta ao fim. */
      recomecar() {
        temNova = false;
        noFim = true;
      },
    };
  }

  return { criar };
})();
