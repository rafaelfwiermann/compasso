// A conversa com o orquestrador em balões: a lista, a faixa da pergunta e a caixa de escrever. O que aparece vem do lado
// principal (main/conversa.ts), pela ponte. Script comum (sem import), depois de agentes.js, pecas.js e marcacao.js; os
// estilos estão em conversa.css.
type PaginaConversa = import('../comum/ipc').PaginaConversa;
type PonteConversa = Pick<
  import('../comum/ipc').Ponte,
  | 'verConversa'
  | 'conversaAntes'
  | 'fecharConversa'
  | 'enviarConversa'
  | 'interromper'
  | 'rascunho'
  | 'aoConversa'
  | 'aoEnvio'
>;

/** O que só o renderer sabe fazer. */
interface AcoesConversa {
  /** Leva ao terminal do orquestrador (o id é o do painel); encerrado, reabre. */
  terminal(id: string): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Conversa = (() => {
  const JANELA = 300; // linhas na página
  const PASSO = 100; // quantas entram de cada vez ao rolar
  const PERTO = 300; // px da borda em que já se busca mais
  const FOLGA = 40; // px do fim que ainda contam como fim
  const RESPOSTA_MS = 15000; // o lado principal novo diz algo em 10 s; o antigo nunca responde
  const FILA_MS = 5000; // da parada até a mensagem na fila aparecer entregue
  const INTERROMPER_MS = 10000; // o mesmo prazo do lado principal

  const { AVISOS, vazia, lerCaixa, guardarCaixa, devolver, juntarPartes, semEspaco, escrito, frase } = CaixaDaConversa;
  const { chaveItem, montarLinhas } = LinhasDaConversa;
  const passou = (ms: number) => (ms < 60000 ? `${Math.max(0, Math.floor(ms / 1000))} s` : duracao((ms / 60000) | 0));

  // ---------- a tela ----------

  function criar(raiz: HTMLElement, ponte: PonteConversa, acoes: AcoesConversa) {
    const { h, botao } = Pecas;

    let vendo = ''; // o orquestrador que o lado principal acompanha; '': nenhum
    let mostrado = ''; // de quem são os itens da lista
    let orq: AgenteTela | undefined;
    let chamando: AgenteTela | undefined; // o orq com a pergunta aberta: só a faixa; a caixa só trava com diálogo na tela
    let missao = '';
    const caixas = new Map<string, CaixaConversa>();
    let caixa = vazia();
    let ultimoN = 0;
    const fins = new Map<number, (situacao: string, motivo: string) => void>(); // de quem mandou por mandar()

    // shortcut: os itens lidos ficam todos na memória (só texto; a página tem até 300 linhas), trocar se alguém rolar
    // por dezenas de milhares deles
    let itens: ItemConversa[] = [];
    const chaves = new Set<string>();
    const casados = new Set<string>(); // itens que já tiraram uma mensagem da espera
    let antes = '';
    let pedindo = false;
    let falhouAntigas = false;
    let recebeu = false;
    let aviso: PaginaConversa['aviso'] = '';
    let ocupado = false;
    let desdeOcupado = 0;
    let interrompendo = false;
    let prazoResposta: ReturnType<typeof setTimeout> | undefined;
    let prazoFila: ReturnType<typeof setTimeout> | undefined;
    let prazoInterromper: ReturnType<typeof setTimeout> | undefined;
    let segundos: ReturnType<typeof setInterval> | undefined;

    let linhas: LinhaConversa[] = [];
    let ini = 0; // o pedaço das linhas que está na página
    let fim = 0;
    let feitas = new Map<string, { sinal: string; el: HTMLElement }>();
    const abertos = new Set<string>(); // o que o dono abriu continua aberto quando a linha se redesenha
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
    const anuncio = h('div', { class: 'oculto', role: 'status' });
    const aoFim = botao('', () => irAoFim(true), '', { class: 'conversa-ao-fim', hidden: true });
    const tempoTrabalho = h('span', { class: 'conversa-tempo' });
    const notaFila = h('span', { class: 'conversa-fraco' }, 'O que está na fila vai em seguida.');
    const parar = botao('Interromper', interromper, 'liso');
    const trabalho = h(
      'div',
      { class: 'conversa-trabalho', hidden: true },
      Pecas.icone('trabalhando', 12),
      h('span', null, 'Trabalhando'),
      tempoTrabalho,
      notaFila,
      parar,
    );
    // parado no limite e continua sozinho: no lugar do "Trabalhando", sem amarelo
    const textoNoLimite = h('span');
    const noLimite = h(
      'div',
      { class: 'conversa-trabalho', hidden: true },
      Pecas.icone('limite', 12, 'sit-limite'),
      textoNoLimite,
    );
    const textoPergunta = h('p');
    const responder = botao('Responder no terminal', () => acoes.terminal(vendo));
    const pergunta = h(
      'div',
      { class: 'conversa-pergunta', role: 'group', 'aria-label': 'O orquestrador precisa de você', hidden: true },
      Pecas.icone('precisa', 16),
      h('div', null, h('b', null, 'O orquestrador precisa de você'), textoPergunta),
      responder,
    );
    const linhaAviso = h('p', { class: 'p-erro', hidden: true });
    const escrever = CaixaDaConversa.criar({
      mudou: () => guardar(),
      impede: () =>
        temPergunta()
          ? {
              texto: orq!.limite
                ? 'O limite parou o orquestrador. Resolva no terminal.'
                : frase('recusada', 'pergunta'),
              terminal: true,
            }
          : null,
      enviar,
      terminal: () => terminal('Ver no terminal'),
    });
    raiz.classList.add('conversa', 'p-tela');
    raiz.replaceChildren(
      rolagem,
      h(
        'div',
        { class: 'conversa-pe' },
        aoFim,
        h(
          'div',
          { class: 'conversa-pe-dentro' },
          h('div', { class: 'conversa-coluna' }, trabalho, noLimite, pergunta, linhaAviso, escrever.nos),
        ),
      ),
      anuncio,
    );

    const terminal = (rotulo = 'Ir para o terminal', k = '') =>
      botao(rotulo, () => acoes.terminal(vendo), '', { 'data-k': k || null });
    function dizer(t: string) {
      if (anuncio.textContent !== t) anuncio.textContent = t;
    }
    /** Guarda a caixa e conta ao lado principal se há o que enviar, para a pergunta com prazo não vencer. */
    function guardar(onde = missao, c = caixa) {
      guardarCaixa(onde, c);
      if (onde) ponte.rascunho?.(onde, !!c.texto.trim());
    }

    const copiar = async (t: string) =>
      (await copiarConferido(t))
        ? acoes.avisar('copiado', 1500)
        : acoes.avisar('Não consegui copiar. Selecione o texto e use Ctrl+C.', 8000, 'erro');

    const desenharLinha = LinhasDaConversa.criar(
      {
        terminal,
        copiar,
        tirar(e) {
          caixa.envios = caixa.envios.filter(x => x !== e);
          guardar();
          desenhar();
          escrever.focar();
        },
      },
      abertos,
    );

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
      const el = desenharLinha(l);
      feitas.set(l.k, { sinal, el });
      return el;
    }

    // ---------- a lista e a rolagem ----------

    /** Refaz a lista. antigas: entraram linhas no começo. Quem lê acima do fim não vê nada sair do lugar. */
    function desenhar(antigas = false) {
      const novas = montarLinhas(itens, caixa.envios);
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
      if (!vendo || !rolagem.clientHeight) return;
      if (rolagem.scrollTop < PERTO) {
        if (ini > 0 && !noFim) {
          ini = Math.max(0, ini - PASSO);
          fim = Math.min(fim, ini + JANELA);
          pintar();
        } else if (ini === 0 && recebeu && antes && !pedindo && !falhouAntigas) {
          pedindo = true;
          pintarTopo();
          ponte.conversaAntes?.(vendo, antes);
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
      const t = !orq
        ? 'Abra uma missão para conversar com o orquestrador dela.'
        : AVISOS[aviso] ||
          (!recebeu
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
          ...(vazio ? [h('p', { class: erro ? 'p-erro' : '' }, t), ...(ver ? [terminal()] : [])] : []),
        );
      }
      estado.hidden = !vazio;
      linhaAviso.hidden = vazio || !erro;
      if (linhaAviso.textContent !== (erro ? t : '')) linhaAviso.textContent = erro ? t : '';
    }

    // ---------- a parte de baixo ----------

    const temPergunta = () => !!orq?.precisa;
    const voltaDoLimite = (volta: string) => (textoVolta(volta) ? ` · ${textoVolta(volta)}` : '');

    function pintarPe() {
      const foco = document.activeElement;
      const esperaLimite = !!orq?.limite?.sozinho && !temPergunta();
      const trabalhando = ocupado && !temPergunta() && !esperaLimite;
      noLimite.hidden = !esperaLimite;
      const situacao = esperaLimite ? `Esperando o limite${voltaDoLimite(orq!.limite!.volta)}` : '';
      if (textoNoLimite.textContent !== situacao) {
        textoNoLimite.textContent = situacao;
        if (situacao) dizer(`O orquestrador está ${situacao.toLowerCase()}`);
      }
      trabalho.hidden = !trabalhando;
      notaFila.hidden = !itens.some(i => i.tipo === 'fila') && !caixa.envios.some(e => e.situacao === 'na-fila');
      const rotulo = interrompendo ? 'Interrompendo…' : 'Interromper';
      if (parar.textContent !== rotulo) parar.textContent = rotulo;
      parar.setAttribute('aria-disabled', String(interrompendo)); // disabled perderia o foco
      if (trabalhando && !segundos) segundos = setInterval(pintarSegundos, 1000);
      if (!trabalhando) {
        clearInterval(segundos);
        segundos = undefined;
      }
      pintarSegundos();
      const p = chamando?.precisa ? chamando.pergunta || 'Veja a pergunta no terminal.' : '';
      pergunta.hidden = !p;
      const rotuloResponder = orq?.limite ? 'Ver no terminal' : 'Responder no terminal';
      if (responder.textContent !== rotuloResponder) responder.textContent = rotuloResponder;
      if (textoPergunta.textContent !== p) {
        textoPergunta.textContent = p;
        if (p) dizer(`O orquestrador precisa de você: ${p}`);
      }
      if ((foco === parar && trabalho.hidden) || (pergunta.hidden && pergunta.contains(foco))) escrever.focar();
      escrever.mostrar(caixa, !!orq && aviso !== 'servidor-antigo', !!orq);
    }
    function pintarSegundos() {
      const t = `há ${passou(Date.now() - desdeOcupado)}`;
      if (tempoTrabalho.textContent !== t) tempoTrabalho.textContent = t;
    }

    function enviar(partes: ParteEnvio[], id = vendo, c = caixa) {
      const n = (ultimoN = Math.max(Date.now(), ultimoN + 1));
      c.envios.push({ n, partes, em: Date.now(), situacao: '', motivo: '' });
      if (c === caixa) irAoFim();
      ponte.enviarConversa?.(n, id, partes);
      return n;
    }
    function caixaDe(codigo: string) {
      const c = caixas.get(codigo) ?? (codigo ? lerCaixa(codigo) : vazia());
      caixas.set(codigo, c);
      return c;
    }

    ponte.aoEnvio?.((n, situacao, motivo) => {
      fins.get(n)?.(situacao, motivo);
      fins.delete(n);
      const achada = [...caixas].find(([, c]) => c.envios.some(e => e.n === n));
      if (!achada) return; // a mensagem já apareceu na conversa
      const [onde, c] = achada;
      const e = c.envios.find(x => x.n === n)!;
      const tirar = () => (c.envios = c.envios.filter(x => x !== e));
      if (situacao === 'recusada') {
        tirar();
        devolver(c, e, motivo);
      } else {
        Object.assign(e, { situacao, motivo });
        const confirmada = situacao !== 'sem-confirmacao' && situacao !== 'no-terminal';
        // confirmada e já há mensagem depois dela: é ela, com o texto escrito de outro jeito
        if (
          confirmada &&
          c === caixa &&
          itens.some(i => ehDoDono(i) && !casados.has(chaveItem(i)) && Date.parse(i.em) >= e.em)
        )
          tirar();
        else if (!confirmada && c === caixa) dizer(frase(situacao, motivo));
      }
      guardar(onde, c);
      if (c !== caixa) return;
      pintarPe();
      desenhar();
    });

    function interromper() {
      if (interrompendo) return;
      interrompendo = true;
      prazoInterromper = setTimeout(() => {
        interrompendo = false;
        pintarPe();
      }, INTERROMPER_MS);
      pintarPe();
      ponte.interromper?.(vendo);
    }

    // ---------- o que chega ----------

    const ehDoDono = (i: ItemConversa) => i.tipo === 'dono' || i.tipo === 'fila' || i.tipo === 'comando';

    /** A mensagem apareceu na conversa: sai a que esperava, na fila ou na caixa. Uma chegada tira uma só. */
    function casar(i: ItemConversa) {
      const t = escrito(i);
      if (i.tipo !== 'fila') {
        const f = itens.findIndex(x => x.tipo === 'fila' && escrito(x) === t);
        if (f >= 0) {
          itens.splice(f, 1);
          return void casados.add(chaveItem(i));
        }
      }
      const quando = Date.parse(i.em);
      const podem = caixa.envios.filter(e => !(quando < e.em)); // sem hora, pode
      const e =
        podem.find(e => semEspaco(juntarPartes(e.partes)) === t) ??
        podem.find(e => e.situacao === 'enviada' || e.situacao === 'na-fila');
      if (!e) return;
      casados.add(chaveItem(i));
      caixa.envios = caixa.envios.filter(x => x !== e);
      guardar();
    }

    function acrescentar(novos: ItemConversa[]) {
      for (const i of novos) {
        if (chaves.has(chaveItem(i))) continue;
        chaves.add(chaveItem(i));
        if (ehDoDono(i)) casar(i);
        itens.push(i);
      }
    }

    function mudarOcupado(agora: boolean, inicio: boolean) {
      if (agora && !ocupado) {
        // aberta no meio do trabalho: conta desde a última mensagem do dono
        const ultima = inicio ? Date.parse([...itens].reverse().find(i => i.tipo === 'dono')?.em ?? '') : NaN;
        desdeOcupado = Number.isNaN(ultima) ? Date.now() : ultima;
        dizer('O orquestrador está trabalhando.');
      }
      ocupado = agora;
      clearTimeout(prazoFila);
      if (agora) return;
      interrompendo = false;
      clearTimeout(prazoInterromper);
      // puxada de volta para a caixa do terminal, a mensagem da fila não gera item: parado, ela não espera mais
      prazoFila = setTimeout(() => {
        if (!itens.some(i => i.tipo === 'fila')) return;
        itens = itens.filter(i => i.tipo !== 'fila');
        desenhar();
      }, FILA_MS);
    }

    ponte.aoConversa?.((id, p) => {
      if (id !== vendo) return;
      if (p.parte === 'antigos') {
        pedindo = false;
        // vazia e na mesma posição pediria a mesma coisa para sempre
        falhouAntigas = p.aviso === 'falhou' || (!p.itens.length && p.antes === antes);
        antes = p.antes;
        const novos = p.itens.filter(i => !chaves.has(chaveItem(i)));
        for (const i of novos) chaves.add(chaveItem(i));
        itens = [...novos, ...itens];
        return desenhar(true);
      }
      clearTimeout(prazoResposta);
      if (p.parte === 'inicio') {
        // voltou à mesma conversa: o que já se leu fica, e a leitura não sai do lugar
        if (p.itens.length && chaves.has(chaveItem(p.itens[0]))) pedindo = falhouAntigas = false;
        else {
          esvaziar();
          antes = p.antes;
        }
      }
      if (p.parte !== 'situacao' || p.aviso === '') recebeu = true;
      aviso = p.aviso;
      acrescentar(p.itens);
      mudarOcupado(p.ocupado, p.parte === 'inicio');
      if (p.parte === 'novos') {
        const resposta = [...p.itens].reverse().find(i => i.tipo === 'resposta');
        if (resposta) dizer(`Orquestrador: ${(resposta.texto ?? '').slice(0, 300)}`);
        if (!noFim && p.itens.some(i => i.tipo !== 'uso' && i.tipo !== 'uso-fim')) temNova = true;
      }
      desenhar();
      pintarPe();
    });

    function esvaziar() {
      itens = [];
      chaves.clear();
      casados.clear();
      antes = '';
      pedindo = falhouAntigas = false;
    }

    function ver(id: string) {
      vendo = id;
      clearTimeout(prazoResposta);
      if (id !== mostrado) {
        mostrado = id;
        esvaziar();
        abertos.clear();
        recebeu = ocupado = interrompendo = temNova = false;
        noFim = true;
        clearTimeout(prazoFila);
        clearTimeout(prazoInterromper);
      }
      aviso = '';
      if (!id) return;
      if (!ponte.verConversa) return void (aviso = 'servidor-antigo');
      prazoResposta = setTimeout(() => {
        aviso = 'servidor-antigo';
        pintarEstado();
        pintarPe();
      }, RESPOSTA_MS);
      ponte.verConversa(id);
    }

    desenhar();
    pintarPe();
    return {
      /** A missão à vista. Pode ser chamada a cada estado: só recomeça se o orquestrador mudou ou se estava oculta. */
      mostrar(m: MissaoTela | undefined) {
        orq = m?.agentes.find(orquestradorAtual);
        chamando = orq && comPergunta(m!, orq);
        const outra = (m?.codigo ?? '') !== missao;
        if (outra) {
          missao = m?.codigo ?? '';
          caixa = caixaDe(missao);
          // o rascunho que sobreviveu à recarga da tela ainda está por enviar
          if (missao && caixa.texto.trim()) ponte.rascunho?.(missao, true);
        }
        const mudouOrq = (orq?.id ?? '') !== vendo;
        if (mudouOrq) {
          if (vendo && !orq) ponte.fecharConversa?.();
          ver(orq?.id ?? '');
        }
        if (outra || mudouOrq) desenhar();
        pintarPe();
      },
      /** Saiu da vista: o lado principal para de ler. O rascunho e a posição de leitura ficam. */
      ocultar() {
        if (vendo) ponte.fecharConversa?.();
        vendo = '';
        clearTimeout(prazoResposta);
        clearInterval(segundos);
        segundos = undefined;
      },
      focar: () => escrever.focar(),
      ...{ faixa: escrever.faixa, microfone: escrever.microfone },
      /** O texto falado: no cursor da caixa à vista ou, com outra missão na tela, no fim da caixa daquela. */
      ditado(codigo: string, texto: string) {
        const c = caixaDe(codigo);
        if (c === caixa) return escrever.ditado(texto);
        c.texto += DitadoRegras.emendar(c.texto, texto);
        guardar(codigo, c);
      },
      /**
       * Manda uma mensagem pronta ao orquestrador (id) da missão, à vista ou não, pelo mesmo caminho da caixa. A recusada
       * volta para a caixa dela. fim: o que aconteceu.
       */
      mandar(codigo: string, id: string, texto: string, fim: (situacao: string, motivo: string) => void) {
        const c = caixaDe(codigo);
        fins.set(enviar([{ texto }], id, c), fim);
        guardar(codigo, c);
      },
      /** Deixa a mensagem na caixa da missão, com o motivo de não ter ido. */
      deixar(codigo: string, texto: string, motivo: string) {
        const c = caixaDe(codigo);
        devolver(c, { n: 0, partes: [{ texto }], em: 0, situacao: '', motivo: '' }, motivo);
        guardar(codigo, c);
        if (c === caixa) pintarPe();
      },
    };
  }

  return { criar };
})();
