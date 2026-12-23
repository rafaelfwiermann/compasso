// Painéis em grade de até 4 colunas, o orquestrador no alto à esquerda, do mesmo tamanho dos outros; ou um só,
// ampliado. Quantos ficam à vista sai do tamanho da área e da letra. Cada missão tem o próprio arranjo; só a que está à
// vista aparece. Script comum (sem import), depois de agentes.js e pecas.js.

interface Arranjo {
  ids: string[]; // por ordem de chegada
  mortos: string[];
  orq: string | null;
  vista: string[]; // ajudantes à vista, na ordem da grade (por linha)
  ativo: string | null;
  foco: string[]; // o focado por último no fim
  marcas?: Record<string, 'precisa' | 'pronto' | 'livre'>; // quem não sai da tela e quem sai primeiro
  ampliado?: boolean; // só o ativo na tela
  vagas?: number; // ajudantes que cabem à vista (montarPaineis)
  semOrq?: boolean; // ao lado da conversa: só os ajudantes
  grade?: Pick<Arranjo, 'vista' | 'ativo' | 'ampliado' | 'vagas'>; // com semOrq: a grade inteira, para voltar igual
}

const MAX_COLUNAS = 4;
const MAX_A_VISTA = 12; // painéis, contando o orquestrador

/** Decide quem fica à vista e quem é o ativo. Pura: não toca no DOM nem no arranjo recebido. */
function arranjarPaineis(
  a: Arranjo,
  acao:
    | 'adicionar'
    | 'orquestrador'
    | 'ajudante'
    | 'saiu'
    | 'remover'
    | 'mostrar'
    | 'proximo'
    | 'ampliar' // o ativo ampliado volta à grade; qualquer outro vira o ativo, ampliado
    | 'precisa'
    | 'pronto'
    | 'livre'
    | 'vagas'
    | 'semOrq'
    | 'comOrq',
  // id do painel; em 'proximo', o passo; em 'vagas', quantos ajudantes cabem; em 'semOrq' e 'comOrq', nada
  alvo: string | number,
): Arranjo {
  const id = String(alvo);
  const semAlvo = ['proximo', 'vagas', 'semOrq', 'comOrq'].includes(acao);
  if (!semAlvo && a.ids.includes(id) === (acao === 'adicionar')) return a;
  // escondido pela conversa, o que se pede do orquestrador vale para quando a grade inteira voltar
  if (a.semOrq && id === a.orq && (acao === 'mostrar' || acao === 'ampliar')) {
    const ampliado = acao === 'ampliar' ? !(a.grade?.ampliado && a.grade.ativo === id) : a.grade?.ampliado;
    return { ...a, grade: { vista: [], ...a.grade, ativo: id, ampliado } };
  }
  const r = { ...a, ids: [...a.ids], mortos: [...a.mortos], vista: [...a.vista], foco: [...a.foco] };
  const semOrq = () => r.orq === null || !!r.semOrq;
  const aVista = () => (semOrq() ? r.vista : [r.orq!, ...r.vista]);
  const espera = (x: string) => x !== r.orq && !r.mortos.includes(x) && !r.vista.includes(x);
  const ativar = (x: string | null) => {
    r.ativo = x;
    if (x !== null) r.foco = [...r.foco.filter(f => f !== x), x];
  };
  const vagas = () => r.vagas ?? MAX_A_VISTA - (semOrq() ? 0 : 1);
  // nunca o ativo nem quem precisa do dono; primeiro quem já entregou, depois o há mais tempo sem uso (-1: nunca focado)
  const quemSai = (entre: string[]) =>
    entre
      .filter(v => v !== r.ativo && r.marcas?.[v] !== 'precisa')
      .map(v => ({ v, peso: r.marcas?.[v] === 'pronto' ? 0 : 1, uso: r.foco.indexOf(v) }))
      .sort((x, y) => x.peso - y.peso || x.uso - y.uso)[0]?.v;
  const mostrar = () => {
    if (!aVista().includes(id)) {
      const sai = quemSai(r.vista);
      if (r.vista.length < vagas()) r.vista.push(id);
      else if (sai !== undefined) r.vista[r.vista.indexOf(sai)] = id;
      else r.ampliado = true; // ninguém pode sair: aparece sozinho, e a grade fica como estava
    }
    ativar(id);
  };

  if (acao === 'adicionar') {
    if (!r.ids.length && !/^v\d+$/.test(id)) r.orq = id; // avulso (v1, v2...) nunca é o orquestrador
    r.ids.push(id);
  } else if (acao === 'orquestrador' && r.orq !== id) {
    const antigo = r.orq;
    r.orq = id;
    const i = r.vista.indexOf(id);
    if (i >= 0) r.vista.splice(i, 1, ...(antigo !== null && !r.mortos.includes(antigo) ? [antigo] : []));
  } else if (acao === 'ajudante' && r.orq === id) {
    r.orq = null;
  } else if (acao === 'saiu' && !r.mortos.includes(id)) {
    r.mortos.push(id);
    const i = r.vista.indexOf(id);
    const proximo = r.ids.find(espera);
    if (i >= 0) r.vista.splice(i, 1, ...(proximo === undefined ? [] : [proximo]));
  } else if (acao === 'remover') {
    const sem = (l: string[]) => l.filter(x => x !== id);
    r.ids = sem(r.ids);
    r.mortos = sem(r.mortos);
    r.vista = sem(r.vista); // quem esperava entra pelo laço do fim
    r.foco = sem(r.foco);
    if (r.orq === id) r.orq = null;
  } else if (acao === 'mostrar') {
    mostrar();
  } else if (acao === 'ampliar') {
    if (r.ampliado && r.ativo === id) r.ampliado = false;
    else {
      mostrar();
      r.ampliado = true;
    }
  } else if (acao === 'precisa' || acao === 'pronto' || acao === 'livre') {
    r.marcas = { ...r.marcas, [id]: acao };
  } else if (acao === 'proximo') {
    const v = aVista();
    if (v.length) ativar(v[(v.indexOf(r.ativo!) + Number(alvo) + v.length) % v.length]);
  } else if (acao === 'vagas') {
    r.vagas = Number(alvo);
    // no empate sai o que chegou por último: ficam os primeiros, como quando a grade enche
    while (r.vista.length > r.vagas) {
      const sai = quemSai([...r.vista].reverse());
      if (sai === undefined) break; // só sobrou quem não pode sair: a grade aperta
      r.vista.splice(r.vista.indexOf(sai), 1);
    }
  } else if (acao === 'semOrq' && !r.semOrq) {
    r.grade = { vista: a.vista, ativo: a.ativo, ampliado: a.ampliado, vagas: a.vagas };
    Object.assign(r, { semOrq: true, ampliado: false, vagas: undefined });
  } else if (acao === 'comOrq' && r.semOrq) {
    const g = r.grade!;
    const ficou = g.ativo !== null && r.ids.includes(g.ativo);
    r.vista = g.vista.filter(x => x !== r.orq && r.ids.includes(x) && !r.mortos.includes(x));
    Object.assign(r, { semOrq: false, grade: undefined, ampliado: ficou && g.ampliado, vagas: g.vagas });
    ativar(ficou ? g.ativo : r.orq);
  }

  for (const x of r.ids) if (r.vista.length < vagas() && espera(x)) r.vista.push(x);
  // o ampliado que acabou ou sumiu devolve a grade (quem já se sabia que saiu, depois de recarregar, não acabou agora)
  const acabou = acao === 'saiu' && id !== r.orq && !a.mortos.includes(id);
  if (id === a.ativo && (acao === 'remover' || acabou)) r.ampliado = false;
  if (r.ativo === null || !(aVista().includes(r.ativo) || (r.ampliado && r.ids.includes(r.ativo))))
    ativar(aVista()[0] ?? null);
  return r;
}

/**
 * Depois da recarga: o arranjo de antes vale para os painéis que voltaram, para ninguém trocar de lugar nem de tamanho.
 * Quem já tinha saído segue fora da grade antes mesmo de o aviso da saída chegar de novo. Pura.
 */
function reporArranjo(agora: Arranjo, antes: Arranjo): Arranjo {
  const voltou = (ids: string[] = []) => ids.filter(id => agora.ids.includes(id));
  const ajudantes = (ids: string[]) => voltou(ids).filter(id => id !== agora.orq);
  const ativo = antes.ativo !== null && agora.ids.includes(antes.ativo);
  return {
    ...antes,
    orq: agora.orq,
    marcas: agora.marcas,
    ids: [...voltou(antes.ids), ...agora.ids.filter(id => !antes.ids.includes(id))],
    mortos: voltou(antes.mortos),
    vista: ajudantes(antes.vista),
    foco: voltou(antes.foco),
    ativo: ativo ? antes.ativo : agora.ativo,
    ampliado: ativo && antes.ampliado,
    grade: antes.grade && { ...antes.grade, vista: ajudantes(antes.grade.vista) },
  };
}

/** Quem roda e não coube na grade, por ordem de chegada. Pura. */
const foraDaTela = (a: Arranjo) => a.ids.filter(id => id !== a.orq && !a.vista.includes(id) && !a.mortos.includes(id));

interface Area {
  largura: number; // px
  altura: number; // px
  letra: number; // a dos terminais
}

// px de um painel que não viram texto: barra de rolagem e recuo do xterm; cabeçalho e recuo. Fora: a linha e o fio dela.
// shortcut: a célula vem do tamanho da letra (conferida com escala de 100%); noutra escala do Windows pode variar, e aí
// medir a do xterm.
const SOBRA_LARGURA = 20;
const SOBRA_ALTURA = 30;
const ALTURA_FORA = 27;

/** Colunas para n painéis: entre as que deixam 50x12 de texto, a mais perto de 72x24; no empate, menos filas. Pura. */
function colunasPara(n: number, { largura, altura, letra }: Area, maxColunas: number) {
  const larguraLetra = letra * 0.5858; // Cascadia Mono; com 13, 7.615 x 15
  const alturaLetra = Math.round(letra * 1.163);
  let melhor = { colunas: 1, cabe: false, nota: -1 };
  for (let c = 1; c <= Math.min(maxColunas, n); c++) {
    const texto = Math.max(0, Math.floor(((largura - c + 1) / c - SOBRA_LARGURA) / larguraLetra));
    const linhas = Math.max(0, Math.floor(((altura + 1) / Math.ceil(n / c) - 1 - SOBRA_ALTURA) / alturaLetra));
    const cabe = texto >= 50 && linhas >= 12;
    const nota = Math.min(texto / 72, 1) * Math.min(linhas / 24, 1);
    if (+cabe > +melhor.cabe || (cabe === melhor.cabe && nota >= melhor.nota)) melhor = { colunas: c, cabe, nota };
  }
  return melhor;
}

/**
 * A grade de n painéis na área: colunas, filas, quantos ficam à vista e quantos caberiam (cabem). Se nem um cabe
 * legível, um fica assim mesmo. Pura.
 */
function caberPaineis(n: number, area: Area, maxColunas = MAX_COLUNAS, maxAVista = MAX_A_VISTA) {
  const semFora = { ...area, altura: area.altura - ALTURA_FORA };
  const limite = (onde: Area) => {
    let k = maxAVista;
    while (k > 1 && !colunasPara(k, onde, maxColunas).cabe) k--;
    return k;
  };
  let cabem = limite(area);
  if (n > cabem) cabem = limite(semFora); // a linha "Fora da tela" come altura
  const aVista = Math.min(n, cabem);
  const { colunas } = colunasPara(aVista, n > aVista ? semFora : area, maxColunas);
  return { colunas, filas: Math.ceil(aVista / colunas) || 1, aVista, cabem };
}

/**
 * Valores de grid-template e grid-column/row para n painéis em até `colunas`, por linha. A última fila incompleta divide
 * a largura toda. fora: há a linha "Fora da tela" embaixo. Pura.
 */
function gradePaineis(n: number, colunas: number, fora = false) {
  const porFila = Math.min(colunas, n) || 1;
  const filas = Math.ceil(n / porFila) || 1;
  const naUltima = n % porFila || porFila;
  const trilhas = naUltima === porFila ? porFila : porFila * naUltima; // divide pelas duas
  return {
    colunas: `repeat(${trilhas}, minmax(0, 1fr))`,
    linhas: `repeat(${filas}, minmax(0, 1fr))${fora ? ' auto' : ''}`,
    celulas: Array.from({ length: n }, (_, i) => {
      const ultima = i >= n - naUltima;
      const vao = trilhas / (ultima ? naUltima : porFila);
      const posicao = ultima ? i - (n - naUltima) : i % porFila;
      return { coluna: `${1 + posicao * vao} / span ${vao}`, linha: String(Math.floor(i / porFila) + 1) };
    }),
  };
}

/**
 * Do arranjo e da área: quem fica à vista (ids, na ordem da grade, o orquestrador primeiro), o arranjo ajustado ao que
 * cabe e a grade. Pura.
 */
function montarPaineis(a: Arranjo, area: Area, maxColunas = MAX_COLUNAS, maxAVista = MAX_A_VISTA) {
  const orq = a.semOrq ? null : a.orq;
  const doOrq = orq === null ? 0 : 1;
  const n = doOrq + a.vista.length + foraDaTela(a).length;
  const { cabem } = caberPaineis(n, area, maxColunas, maxAVista);
  const arranjo = arranjarPaineis(a, 'vagas', cabem - doOrq);
  const ids = orq === null ? arranjo.vista : [orq, ...arranjo.vista];
  const fora = foraDaTela(arranjo);
  const altura = area.altura - (fora.length ? ALTURA_FORA : 0);
  // conta de novo com quem ficou: quem não pode sair passa do que cabe
  const { colunas } = colunasPara(ids.length, { ...area, altura }, maxColunas);
  return { arranjo, ids, fora, grade: gradePaineis(ids.length, colunas, fora.length > 0) };
}

const Paineis = {
  /**
   * aoFocar avisa o ativo da missão à vista (null: não há), para focar o terminal e marcar a lateral; pedido: o dono foi
   * até ele, ou o teclado estava num painel que sumiu. fora: onde vai a linha "Fora da tela", já dentro da raiz.
   * aoFechar: o × de um ajudante foi clicado.
   */
  criar(
    raiz: HTMLElement,
    aoFocar: (id: string | null, pedido: boolean) => void,
    missaoInicial = '',
    fora?: HTMLElement,
    aoFechar?: (id: string) => void,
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
      ampliar: HTMLElement;
      fechar: HTMLElement;
    }
    const quadros = new Map<string, Quadro>();
    const arranjos = new Map<string, Arranjo>();
    // o arranjo de cada missão, para a recarga; até repor() os painéis ainda estão chegando, e o guardado não se regrava
    const CHAVE = 'compasso.paineis';
    let porRepor: [string, Arranjo][] | null = JSON.parse(window.sessionStorage?.getItem(CHAVE) ?? '[]');
    const vazio: Arranjo = { ids: [], mortos: [], orq: null, vista: [], ativo: null, foco: [] };
    const arranjo = (missao: string) => arranjos.get(missao) ?? vazio;
    let aVista = missaoInicial; // '': nenhuma ainda
    let foraDesenhado = '';
    let tamanho = { largura: Infinity, altura: Infinity }; // até medir, cabe tudo
    raiz.classList.add('paineis');

    function desenhar() {
      // escondida (Mapa, Início) a área mede 0: vale a última medida
      if (raiz.clientWidth) tamanho = { largura: raiz.clientWidth, altura: raiz.clientHeight };
      const letra = typeof aparencia === 'undefined' ? 13 : aparencia.letra;
      const m = montarPaineis(arranjo(aVista), { ...tamanho, letra });
      const a = m.arranjo;
      if (arranjos.has(aVista)) arranjos.set(aVista, a);
      const ids = a.ampliado ? [a.ativo] : m.ids;
      const g = a.ampliado ? gradePaineis(1, 1) : m.grade;
      raiz.classList.toggle('ampliado', !!a.ampliado);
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
    /** Amplia; o que já está ampliado volta à grade. */
    function ampliar(id: string | null) {
      const q = quadros.get(id ?? '');
      if (!q) return;
      aplicar(q.missao, 'ampliar', id!);
      if (q.missao === aVista) avisar(true);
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
      /** Todos os painéis de antes da recarga já chegaram: cada um volta ao seu lugar. Fora disso, não muda nada. */
      repor(): void {
        const antes = porRepor ?? [];
        porRepor = null;
        for (const [missao, a] of antes)
          if (arranjos.has(missao)) arranjos.set(missao, reporArranjo(arranjo(missao), a));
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
          ampliar: criarEm(linha, 'button', 'botao-icone'),
          fechar: criarEm(linha, 'button', 'botao-icone fechar'),
          corpo: criarEm(el, 'div', 'quadro-corpo'),
        };
        q.nome.textContent = cabeca.title = titulo;
        q.papel.innerHTML = svg('orquestrador', 16);
        q.papel.hidden = true;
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
        // só no cabeçalho: no terminal, duplo clique seleciona a palavra
        cabeca.addEventListener('dblclick', e => {
          if (![q.ampliar, q.fechar].some(b => b.contains(e.target as Node))) ampliar(id);
        });
        quadros.set(id, q);
        if (/^v\d+$/.test(id)) {
          // avulso: a árvore não o conhece, o cabeçalho fica pronto aqui
          el.dataset.papel = 'avulso';
          const ia = iaDoTitulo(titulo);
          if (ia) q.nome.before(Pecas.icone(ia, 14)); // o nome dela já está no título
          q.fechar.title = `Fechar ${titulo}`;
          q.fechar.setAttribute('aria-label', q.fechar.title);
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
        const v = visual(a);
        q.el.setAttribute('aria-label', `${a.codigo} ${a.task ?? a.papel}, ${situacaoAgente(a)}`);
        q.papel.hidden = !orquestradorAtual(a);
        q.el.dataset.papel = a.papel;
        q.codigo.textContent = a.codigo;
        q.fechar.title = `Fechar ${a.codigo}`;
        q.fechar.setAttribute('aria-label', q.fechar.title);
        q.nome.textContent = a.task ? nomeAgente(a) : nomeMissao || a.papel;
        q.cabeca.title = [a.task ?? a.papel, MARCAS[IA_DO_AGENTE].nome, a.modelo, a.effort].filter(Boolean).join(', ');
        if (a.limite) q.cabeca.title += `\n${situacaoAgente(a)}`; // apertado, o cabeçalho esconde a hora
        // o nome da IA está no title do cabeçalho, que o leitor de tela lê
        q.modelo.replaceChildren(...(a.modelo ? [Pecas.icone(IA_DO_AGENTE, 14), a.modelo] : []));
        if (a.limite?.volta) porVolta(q.tempo, a.limite.volta);
        else porTempo(q.tempo, a.desde);
        // "trabalhando" não se escreve: é o normal, e o ponto já diz
        situar(q, v, v === 'trabalhando' ? '' : PALAVRA[v]);
        aplicar(q.missao, v === 'precisa' ? v : v === 'entregou' || v === 'encerrado' ? 'pronto' : 'livre', a.id);
        // o orquestrador substituído não toma de volta o lugar do atual
        if (aplicar(q.missao, a.anterior ? 'ajudante' : a.papel, a.id)) avisar();
      },
      /** o processo terminou */
      saiu(id: string): void {
        const q = quadros.get(id);
        if (!q) return;
        // a pergunta e a falha continuam no cabeçalho depois que o processo sai
        if (!['precisa', 'falhou'].includes(q.el.dataset.situacao!)) situar(q, 'encerrado', 'saiu');
        const tinhaFoco = q.el.contains(document.activeElement);
        // o quadro que se esconde leva o foco junto (o × clicado), antes mesmo de ser removido
        if (aplicar(q.missao, 'saiu', id) || (tinhaFoco && q.el.hidden)) avisar(tinhaFoco);
      },
      remover,
      remedir,
      ver,
      mostrar,
      ampliar,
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
