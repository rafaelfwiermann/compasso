// Painéis em grade, na ordem do dono (arrastar.ts) ou com o orquestrador no alto à esquerda, todos do mesmo tamanho; ou ele
// fixado na lateral; ou um só, ampliado. Quantos cabem e onde fica cada um é conta de grade.ts. Cada missão tem o próprio
// arranjo; só a que está à vista aparece. Script comum (sem import), depois de agentes.js, pecas.js, grade.js,
// arrastar.js e arranjo.js.

const Paineis = {
  /**
   * aoFocar avisa o ativo da missão à vista (null: não há), para focar o terminal e marcar a lateral; pedido: o dono foi
   * até ele, ou o teclado estava num painel que sumiu. fora: onde vai a linha "Fora da tela", já dentro da raiz.
   * aoFechar: o × de um ajudante foi clicado. opcoes: monta o menu "⋯" em volta dos itens da janela, e a setinha ao lado.
   */
  criar(
    raiz: HTMLElement,
    aoFocar: (id: string | null, pedido: boolean) => void,
    missaoInicial = '',
    fora?: HTMLElement,
    aoFechar?: (id: string) => void,
    opcoes?: { itens(id: string, janela: ItemMenu[]): ItemMenu[]; voltar(id: string): void },
  ) {
    interface Quadro {
      missao: string;
      el: HTMLElement;
      corpo: HTMLElement;
      cabeca: HTMLElement;
      icone: HTMLElement;
      papel: HTMLElement;
      codigo: HTMLElement;
      nome: HTMLElement;
      situacao: HTMLElement;
      modelo: HTMLElement;
      tempo: HTMLElement;
      voltar: HTMLElement;
      opcoes: HTMLElement;
      ampliar: HTMLElement;
      fechar: HTMLElement;
      /** Pausado: a saída do processo não o tira do lugar. */
      pausado?: boolean;
    }
    const quadros = new Map<string, Quadro>();
    const arranjos = new Map<string, Arranjo>();
    // o arranjo de cada missão, para a recarga; até repor() os painéis ainda estão chegando, e o guardado não se regrava
    const CHAVE = 'compasso.paineis';
    let porRepor: [string, Arranjo][] | null = JSON.parse(window.sessionStorage?.getItem(CHAVE) ?? '[]');
    // a escolha do dono, para todas as missões, também depois de fechar o app; sem espaço, a grade comum aparece no lugar
    const CHAVE_FIXAR = 'compasso.fixar-orquestrador';
    let fixar = window.localStorage?.getItem(CHAVE_FIXAR) === '1';
    const vazio: Arranjo = { ids: [], mortos: [], orq: null, vista: [], ativo: null, foco: [] };
    const ordens = ordensGuardadas(window.localStorage);
    const comOrdem = (missao: string, a: Arranjo) => (a.ordem ? a : { ...a, ordem: ordens.da(missao) });
    const arranjo = (missao: string) => arranjos.get(missao) ?? comOrdem(missao, vazio);
    let moveis: string[] = []; // quem pode trocar de lugar agora, na ordem da tela
    let aVista = missaoInicial; // '': nenhuma ainda
    let foraDesenhado = '';
    let tamanho = { largura: Infinity, altura: Infinity }; // até medir, cabe tudo
    raiz.classList.add('paineis');

    const area = () => ({ ...tamanho, letra: typeof aparencia === 'undefined' ? 13 : aparencia.letra });
    function desenhar() {
      // escondida (Mapa, Início) a área mede 0: vale a última medida
      if (raiz.clientWidth) tamanho = { largura: raiz.clientWidth, altura: raiz.clientHeight };
      const m = montarPaineis(arranjo(aVista), area(), fixar);
      const a = m.arranjo;
      if (arranjos.has(aVista)) arranjos.set(aVista, a);
      const ids = a.ampliado ? [a.ativo] : m.ids;
      const g = a.ampliado ? gradePaineis(1, 1) : m.grade;
      moveis = a.ampliado ? [] : m.fixado ? m.ids.slice(1) : m.ids;
      if (moveis.length < 2) moveis = [];
      raiz.classList.toggle('ampliado', !!a.ampliado);
      raiz.classList.toggle('fixado', m.fixado);
      raiz.style.gridTemplateColumns = g.colunas;
      raiz.style.gridTemplateRows = g.linhas;
      // só estilo: mover o elemento no DOM apagaria o estado do xterm
      for (const [id, q] of quadros) {
        const daqui = q.missao === aVista;
        const i = daqui ? ids.indexOf(id) : -1;
        q.el.hidden = i < 0;
        q.el.style.gridColumn = g.celulas[i]?.coluna ?? '';
        q.el.style.gridRow = g.celulas[i]?.linha ?? '';
        q.el.classList.toggle('ativo', daqui && id === a.ativo);
        q.ampliar.title = a.ampliado ? 'Voltar à grade (Ctrl+Shift+Enter)' : 'Ampliar (Ctrl+Shift+Enter)';
        q.ampliar.setAttribute('aria-label', `${a.ampliado ? 'Voltar à grade' : 'Ampliar'} ${q.codigo.textContent}`);
      }
      if (fora) desenharFora(fora, a.ampliado ? [] : m.fora);
      if (!porRepor) window.sessionStorage?.setItem(CHAVE, JSON.stringify([...arranjos]));
      for (const [missao, { ordem }] of arranjos) if (ordem) ordens.gravar(missao, ordem);
      arraste.medir();
      raiz.dispatchEvent?.(new Event('grade')); // quem está por cima dos terminais (arquivos.ts) se ajusta
    }
    /** A área ou a letra mudaram: outra conta de quantos cabem. */
    function remedir() {
      const comFoco = [...quadros.values()].find(q => q.el.contains(document.activeElement));
      desenhar();
      if (comFoco?.el.hidden) avisar(true); // o quadro que se escondeu levaria o teclado junto
    }
    if (window.ResizeObserver) new window.ResizeObserver(remedir).observe(raiz);
    function desenharFora(el: HTMLElement, ids: string[]) {
      el.hidden = !ids.length;
      const itens = ids.map(id => {
        const q = quadros.get(id)!;
        const v = (q.el.dataset.situacao ?? 'abrindo') as Visual;
        return { id, v, codigo: q.codigo.textContent, nome: q.nome.textContent };
      });
      const json = JSON.stringify(itens);
      if (json === foraDesenhado) return;
      foraDesenhado = json;
      redesenhar(el, () =>
        el.replaceChildren(
          novo('span', 'rotulo', 'Fora da tela'),
          ...itens.map(x => {
            const b = novo('button', '');
            b.type = 'button';
            b.dataset.k = x.id;
            b.title = `Mostrar ${x.codigo} ${x.nome}`;
            b.append(
              icone(x.v, 14, `sit-${x.v}`),
              novo('span', 'oculto', `${PALAVRA[x.v]} `),
              novo('span', 'codigo', x.codigo!),
              novo('span', 'nome', x.nome!),
            );
            b.onclick = () => mostrar(x.id);
            return b;
          }),
        ),
      );
    }
    /** para: o lugar na tela, contado sem ele. */
    function mover(id: string, para: number) {
      const antesDe = moveis.filter(x => x !== id)[para] ?? null;
      arranjos.set(aVista, moverNaOrdem(arranjo(aVista), id, antesDe));
      desenhar();
      const { codigo, nome } = quadros.get(id)!;
      fala.textContent = `${codigo.textContent || nome.textContent} agora é o ${para + 1}º de ${moveis.length}`;
    }
    const arraste = criarArraste(
      raiz,
      () => moveis.map(id => ({ id, el: quadros.get(id)!.el })),
      mover,
      () => avisar(true),
    );
    const fala = novo('span', 'oculto'); // para o leitor de tela
    fala.setAttribute('role', 'status');
    raiz.append(fala);
    /** Os itens do menu que mudam o lugar; o teclado fica no "⋯", para mover de novo. */
    function itensLugar(id: string): ItemMenu[] {
      const i = moveis.indexOf(id);
      const item = (texto: string, fazer: () => void): ItemMenu => ({
        texto,
        fazer: () => {
          fazer();
          avisar(); // a agulha da marca aponta para o lugar novo
          quadros.get(id)!.opcoes.focus();
        },
      });
      const a = arranjo(aVista);
      const padrao = a.ordem && montarPaineis(semOrdem(a), area(), fixar).ids.filter(x => moveis.includes(x));
      return [
        ...(i > 0 ? [item('Mover para antes', () => mover(id, i - 1))] : []),
        ...(i >= 0 && i < moveis.length - 1 ? [item('Mover para depois', () => mover(id, i + 1))] : []),
        ...(padrao?.some((x, n) => x !== moveis[n]) ? [item('Voltar à ordem padrão', ordemPadrao)] : []),
      ];
    }
    function ordemPadrao() {
      arranjos.set(aVista, semOrdem(arranjo(aVista)));
      ordens.gravar(aVista);
      desenhar();
      fala.textContent = 'Terminais na ordem padrão';
    }
    /** Amplia; o que já está ampliado volta à grade. */
    function ampliar(id: string | null) {
      const q = quadros.get(id ?? '');
      if (!q) return;
      aplicar(q.missao, 'ampliar', id!);
      if (q.missao === aVista) avisar(true);
    }
    function itensJanela(id: string): ItemMenu[] {
      const a = arranjo(quadros.get(id)!.missao);
      const ampliado = !!a.ampliado && a.ativo === id;
      const cabe = montarPaineis(a, area(), true).fixado;
      const itens: ItemMenu[] = [
        {
          texto: fixar ? 'Soltar da lateral' : 'Fixar na lateral',
          icone: 'fixar',
          marcado: fixar,
          nota: cabe ? undefined : 'falta espaço',
          dica: cabe ? undefined : 'Fixado, ele vai para a lateral quando a janela tiver espaço para todos.',
          fazer: () => {
            fixar = !fixar;
            window.localStorage?.setItem(CHAVE_FIXAR, fixar ? '1' : '');
            desenhar();
            avisar(true);
          },
        },
        {
          texto: ampliado ? 'Voltar à grade' : 'Ampliar',
          icone: ampliado ? 'voltar' : 'ampliar',
          nota: 'Ctrl+Shift+Enter',
          fazer: () => ampliar(id),
        },
        ...itensLugar(id),
      ];
      return id === a.orq ? itens : itens.slice(1); // só o orquestrador vai para a lateral
    }
    function nomearBotoes(q: Quadro, quem: string) {
      for (const [b, nome] of [
        [q.voltar, `Voltar ao terminal ${quem}`],
        [q.opcoes, `Opções do terminal ${quem}`],
        [q.fechar, `Fechar ${quem}`],
      ] as const) {
        b.title = nome;
        b.setAttribute('aria-label', nome);
      }
    }
    function situar(q: Quadro, v: Visual, palavra: string) {
      if (q.el.dataset.situacao !== v) {
        q.icone.className = `icone sit-${v}`;
        q.icone.innerHTML = svg(v, 14);
      }
      q.el.dataset.situacao = v;
      q.situacao.textContent = palavra;
      q.situacao.className = `etiqueta palavra sit-${v}`;
    }
    /** true: mudou o ativo da missão à vista. */
    function aplicar(missao: string, acao: Parameters<typeof arranjarPaineis>[1], alvo: string | number) {
      const antes = arranjo(missao);
      arranjos.set(missao, arranjarPaineis(antes, acao, alvo));
      desenhar();
      return missao === aVista && arranjo(missao).ativo !== antes.ativo;
    }
    function avisar(pedido = false) {
      aoFocar(arranjo(aVista).ativo, pedido);
    }
    /** troca a missão da tela, sem abrir nem fechar nada. semOrq: só os ajudantes, ao lado da conversa */
    function ver(missao: string, semOrq = false) {
      const a = arranjo(missao);
      if (missao === aVista && !!a.semOrq === semOrq) return;
      aVista = missao;
      arranjos.set(missao, arranjarPaineis(a, semOrq ? 'semOrq' : 'comOrq', ''));
      desenhar();
      avisar();
    }
    /** traz à tela (e à missão dele), se preciso, e torna ativo */
    function mostrar(id: string) {
      const q = quadros.get(id);
      if (!q) return;
      aplicar(q.missao, 'mostrar', id);
      aVista = q.missao;
      desenhar();
      avisar(true); // mesmo já ativo: o clique na lateral ou no cabeçalho tirou o foco do terminal
    }
    /** tira o painel de vez; id sem painel é ignorado */
    function remover(id: string) {
      const q = quadros.get(id);
      if (!q) return;
      quadros.delete(id);
      const tinhaFoco = q.el.contains(document.activeElement); // fechado pelo ×: o teclado não fica no nada
      q.el.remove();
      if (aplicar(q.missao, 'remover', id) || tinhaFoco) avisar(tinhaFoco);
    }

    return {
      /** Todos os painéis de antes da recarga já chegaram: cada um volta ao seu lugar. projeto: de quem é a ordem guardada. */
      repor(projeto?: string): void {
        const antes = porRepor ?? [];
        porRepor = null;
        for (const [missao, a] of antes)
          if (arranjos.has(missao)) arranjos.set(missao, reporArranjo(arranjo(missao), a));
        if (projeto !== undefined) ordens.abrir(projeto);
        for (const [missao, a] of arranjos) arranjos.set(missao, comOrdem(missao, a));
        desenhar();
        if (antes.length) avisar();
      },
      /** devolve o corpo onde o xterm é montado; id que já tinha painel ganha um novo */
      adicionar(id: string, titulo: string, missao: string): HTMLElement {
        remover(id);
        const criarEm = (pai: HTMLElement, tag: string, classe: string) => {
          const e = pai.appendChild(document.createElement(tag));
          e.className = classe;
          return e;
        };
        const el = criarEm(raiz, 'section', 'quadro');
        el.setAttribute('aria-label', titulo);
        const cabeca = criarEm(el, 'header', 'quadro-cabeca');
        const linha = criarEm(cabeca, 'div', 'quadro-linha');
        const situacao = criarEm(linha, 'span', 'icone');
        const etiqueta = criarEm(linha, 'span', 'etiqueta papel');
        const q: Quadro = {
          missao,
          el,
          cabeca,
          icone: situacao,
          papel: criarEm(etiqueta, 'span', 'icone agulha'),
          codigo: criarEm(etiqueta, 'b', ''),
          nome: criarEm(linha, 'span', 'nome'),
          situacao: criarEm(linha, 'span', 'etiqueta palavra'),
          modelo: criarEm(linha, 'span', 'etiqueta modelo'),
          tempo: criarEm(linha, 'span', 'tempo'),
          voltar: criarEm(linha, 'button', 'botao-icone voltar'),
          opcoes: criarEm(linha, 'button', 'botao-icone opcoes'),
          ampliar: criarEm(linha, 'button', 'botao-icone ampliar'),
          fechar: criarEm(linha, 'button', 'botao-icone fechar'),
          corpo: criarEm(el, 'div', 'quadro-corpo'),
        };
        q.nome.textContent = cabeca.title = titulo;
        q.papel.innerHTML = svg('orquestrador', 16);
        q.papel.hidden = true;
        q.voltar.innerHTML = svg('aoTerminal', 12);
        q.voltar.setAttribute('type', 'button');
        q.voltar.addEventListener('click', e => {
          e.stopPropagation();
          opcoes?.voltar(id);
        });
        q.opcoes.textContent = '⋯';
        q.opcoes.setAttribute('type', 'button');
        q.opcoes.setAttribute('aria-haspopup', 'menu');
        nomearBotoes(q, titulo);
        q.opcoes.addEventListener('click', e => {
          e.stopPropagation(); // não torna ativo
          const janela = itensJanela(id);
          Pecas.menu(q.opcoes, opcoes?.itens(id, janela) ?? janela);
        });
        q.ampliar.innerHTML = svg('ampliar', 12) + svg('voltar', 12); // o CSS mostra um dos dois
        q.ampliar.setAttribute('type', 'button');
        q.ampliar.addEventListener('click', e => {
          e.stopPropagation();
          ampliar(id);
        });
        q.fechar.innerHTML = svg('fechar', 12);
        q.fechar.setAttribute('type', 'button');
        q.fechar.addEventListener('click', e => {
          e.stopPropagation(); // não torna ativo
          if (e.detail < 2) aoFechar?.(id); // o 2º de um duplo clique pode já cair no × de outro painel
        });
        cabeca.addEventListener('pointerdown', e => arraste.segurar(id, el, cabeca, e));
        // só no cabeçalho: no terminal, duplo clique seleciona a palavra
        cabeca.addEventListener('dblclick', e => {
          if (![q.voltar, q.opcoes, q.ampliar, q.fechar].some(b => b.contains(e.target as Node))) ampliar(id);
        });
        quadros.set(id, q);
        if (/^v\d+$/.test(id)) {
          // avulso: a árvore não o conhece, o cabeçalho fica pronto aqui
          el.dataset.papel = 'avulso';
          const ia = iaDoTitulo(titulo);
          if (ia) q.nome.before(Pecas.icone(ia, 14)); // o nome dela já está no título
          situar(q, 'trabalhando', '');
        }
        aVista ||= missao;
        el.addEventListener('click', () => mostrar(id));
        // no corpo, e não no quadro: o botão do cabeçalho recebe o foco do Tab sem perdê-lo para o terminal
        q.corpo.addEventListener('focusin', () => {
          if (aplicar(q.missao, 'mostrar', id)) avisar(true);
        });
        // o aviso do primeiro espera quem chamou montar o terminal no corpo devolvido
        if (aplicar(missao, 'adicionar', id)) queueMicrotask(() => arranjo(aVista).ativo === id && aoFocar(id, false));
        return q.corpo;
      },
      /** atualiza cabeçalho, papel e missão; id sem painel é ignorado */
      agente(a: AgenteTela, missao: string, nomeMissao = ''): void {
        const q = quadros.get(a.id);
        if (!q) return;
        // a árvore manda: o número que veio com a aba pode faltar (app antigo) ou ser de outra missão (servidor antigo)
        if (q.missao !== missao) {
          const trocou = aplicar(q.missao, 'remover', a.id);
          q.missao = missao;
          if (aplicar(missao, 'adicionar', a.id) || trocou) avisar();
        }
        const cara = () => [q.codigo.textContent, q.nome.textContent, q.el.dataset.situacao].join('|');
        const antes = cara();
        const v = visual(a);
        q.el.setAttribute('aria-label', `${a.codigo} ${a.membro ?? a.task ?? a.papel}, ${situacaoAgente(a)}`);
        q.pausado = !!a.pausado;
        if (q.pausado && arranjo(q.missao).mortos.includes(a.id)) aplicar(q.missao, 'pausou', a.id);
        q.papel.hidden = !orquestradorAtual(a);
        q.el.dataset.papel = a.papel;
        q.codigo.textContent = a.codigo;
        nomearBotoes(q, a.codigo);
        if (v === 'fila') {
          q.fechar.title = `Tirar ${a.codigo} da fila`;
          q.fechar.setAttribute('aria-label', q.fechar.title);
        }
        q.nome.textContent = a.task ? nomeAgente(a) : nomeMissao || a.papel;
        const quem = a.membro ?? a.task ?? a.papel;
        q.cabeca.title = [quem, MARCAS[iaDoAgente(a)].nome, a.modelo, a.effort].filter(Boolean).join(', ');
        if (a.limite) q.cabeca.title += `\n${situacaoAgente(a)}`; // apertado, o cabeçalho esconde a hora
        // o nome da IA está no title do cabeçalho, que o leitor de tela lê
        q.modelo.replaceChildren(...(a.modelo ? [Pecas.icone(iaDoAgente(a), 14), a.modelo] : []));
        if (a.limite?.volta) porVolta(q.tempo, a.limite.volta);
        else porTempo(q.tempo, a.desde);
        // "trabalhando" não se escreve: é o normal, e o ponto já diz
        situar(q, v, v === 'trabalhando' ? '' : PALAVRA[v]);
        // a grade só se refaz se algo dela mudou: a cada estado, por agente, custava dezenas de milissegundos
        const marca = v === 'precisa' ? v : v === 'entregou' || v === 'encerrado' ? 'pronto' : 'livre';
        const comanda = !a.anterior && a.papel === 'orquestrador'; // o substituído não toma de volta o lugar do atual
        const { marcas, orq } = arranjo(q.missao);
        if (marcas?.[a.id] !== marca) aplicar(q.missao, marca, a.id);
        else if (cara() !== antes) desenhar(); // a linha "Fora da tela" e o botão de ampliar dizem quem é
        if (comanda !== (orq === a.id) && aplicar(q.missao, comanda ? 'orquestrador' : 'ajudante', a.id)) avisar();
      },
      /** o processo terminou */
      saiu(id: string): void {
        const q = quadros.get(id);
        if (!q || q.pausado) return;
        // a pergunta e a falha continuam no cabeçalho depois que o processo sai
        if (!['precisa', 'falhou', 'interrompido'].includes(q.el.dataset.situacao!)) situar(q, 'encerrado', 'saiu');
        const tinhaFoco = q.el.contains(document.activeElement);
        // o quadro que se esconde leva o foco junto (o × clicado), antes mesmo de ser removido
        if (aplicar(q.missao, 'saiu', id) || (tinhaFoco && q.el.hidden)) avisar(tinhaFoco);
      },
      remover,
      /** Antes de a árvore dizer: a saída que vem aí é a da pausa. */
      pausado(id: string): void {
        const q = quadros.get(id);
        if (q) q.pausado = true;
      },
      remedir,
      ver,
      mostrar,
      ampliar,
      /** Quem recomeça sai e entra de novo: a função devolvida o põe onde estava, ativo e ampliado como antes. */
      guardarLugar(id: string): () => void {
        const missao = quadros.get(id)?.missao ?? aVista;
        const a = arranjo(missao);
        const antes = { ...a, mortos: a.mortos.filter(x => x !== id) };
        return () => {
          arranjos.set(missao, reporArranjo(arranjo(missao), antes));
          desenhar();
          avisar();
        };
      },
      /** ids dos ampliados na grade inteira, um por missão no máximo */
      ampliados: () =>
        [...arranjos.values()].map(a => a.grade ?? a).flatMap(a => (a.ampliado && a.ativo !== null ? [a.ativo] : [])),
      /** o painel inteiro, mesmo escondido; null: não há */
      quadro: (id: string) => quadros.get(id)?.el ?? null,
      /** código da missão à vista */
      aVista: () => aVista,
      /** Ctrl+Tab: percorre os painéis à vista */
      proximo(passo: 1 | -1): void {
        aplicar(aVista, 'proximo', passo);
        avisar(true);
      },
    };
  },
};
Object.assign(window, { Paineis });
