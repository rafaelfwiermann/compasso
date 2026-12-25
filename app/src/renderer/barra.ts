// As abas da barra: a Home, os projetos abertos e "mais N" para os que não cabem. Cada página (home.html e index.html)
// desenha a sua; quem sabe quais abas há é o lado principal. A das Configurações, que fica depois delas, é de config.ts.
// Script comum (sem import), depois de pecas.js; os estilos estão em barra.css.

type AbaProjeto = import('../comum/projetos').AbaProjeto;
type PonteTela = import('../comum/ipc').Ponte & import('../comum/projetos').PonteProjetos;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js e o home-pagina.js
const Barra = (() => {
  const MINIMA = 128; // aba mais estreita que isto não deixa ler o nome
  const PERGUNTA = 96; // com menos que isto, da pergunta ao lado do "precisa de você" sobraria um "O…"

  /**
   * Quais abas ficam à vista. Cada uma encolhe até MINIMA; o que ainda não couber vai para "mais", que ocupa lugar também.
   * atual: a que nunca some (-1: nenhuma). Pura.
   */
  function repartir(larguras: number[], livre: number, mais: number, atual: number): boolean[] {
    const minimas = larguras.map(l => Math.min(l, MINIMA));
    if (minimas.reduce((a, b) => a + b, 0) <= livre) return larguras.map(() => true);
    let resta = livre - mais - (minimas[atual] ?? 0);
    return minimas.map((l, i) => {
      if (i === atual) return true;
      resta = l <= resta ? resta - l : -1; // a primeira que não cabe leva as seguintes: a ordem não pula
      return resta >= 0;
    });
  }

  /** "2 precisam de você, 1 trabalhando"; '' sem ninguém. */
  const quem = ({ precisam, trabalham }: Pick<AbaProjeto, 'precisam' | 'trabalham'>) =>
    [precisam > 0 && quantosEm(precisam, 'precisa'), trabalham > 0 && quantosEm(trabalham, 'trabalhando')]
      .filter(Boolean)
      .join(', ');

  /** home: esta página é a Home. voltar: o clique na aba da própria página. chegou: o dono veio de outra página para esta. */
  function criar(
    nav: HTMLElement,
    ponte: PonteTela,
    { home, voltar, chegou }: { home: boolean; voltar: () => void; chegou: () => void },
  ) {
    const { h, icone } = Pecas;
    let abas: AbaProjeto[] | null = null; // null: o lado principal não disse (o antigo não diz nunca)
    let sozinho = { nome: '', caminho: '' }; // o projeto desta página, que vale enquanto ele não diz
    let coberta = false; // as Configurações estão na frente
    let fechando = ''; // o projeto cujo × espera resposta
    let desenhado = '';
    let deProjeto: HTMLElement[] = [];

    const config = nav.querySelector<HTMLElement>('#aba-config')!;
    const casa = aba('home', 'Home', 'Home: todos os projetos', () => (home ? voltar() : ponte.irProjeto?.('')));
    casa.classList.add('aba-home');
    casa.querySelector('button')!.prepend(icone('casa', 14));
    // sempre o mesmo botão: trocado com o menu aberto, o menu ficaria sem a âncora
    const mais = h('button', {
      type: 'button',
      class: 'projeto aba-mais',
      'data-k': 'mais',
      'aria-haspopup': 'menu',
      onclick: () =>
        Pecas.menu(
          mais,
          escondidas().map(a => ({
            texto: a.nome,
            icone: a.precisam ? ('precisa' as const) : ('pasta' as const),
            nota: quem(a),
            dica: a.caminho,
            fazer: () => ponte.irProjeto?.(a.ws),
          })),
        ),
    });

    function aba(chave: string, nome: string, dica: string, ir: () => void) {
      return h(
        'span',
        { class: 'aba' },
        h(
          'button',
          { type: 'button', class: 'projeto', 'data-k': chave, title: dica, onclick: ir },
          h('span', { class: 'aba-nome' }, nome),
        ),
      );
    }
    function abaDe(a: AbaProjeto) {
      const el = aba(a.ws, a.nome, [a.nome, a.caminho, quem(a)].filter(Boolean).join('\n'), () =>
        a.aqui && !home ? voltar() : ponte.irProjeto?.(a.ws),
      );
      if (a.precisam)
        el.querySelector('button')!.append(
          h(
            'span',
            { class: 'aba-conta' },
            Pecas.icone('precisa', 12, 'sit-precisa'),
            h('span', { 'aria-hidden': 'true' }, a.precisam),
            h('span', { class: 'oculto' }, quantosEm(a.precisam, 'precisa')),
          ),
        );
      const espera = fechando === a.ws;
      const nome = `${espera ? 'Fechando' : 'Fechar'} ${a.nome}${espera ? '…' : ''}`;
      el.append(
        h(
          'button',
          {
            type: 'button',
            class: 'botao-icone',
            title: nome,
            'aria-label': nome,
            'aria-disabled': espera && 'true',
            'data-k': `x ${a.ws}`,
            onclick: () => {
              if (espera) return;
              esperar(a.ws);
              ponte.fecharProjeto?.(a.ws, 'perguntar');
            },
          },
          icone('fechar', 12),
        ),
      );
      return el;
    }

    /** O lugar da aba do projeto à vista; sem a lista das abas, só há a dele. */
    const daqui = () => (abas ? abas.findIndex(a => a.aqui) : 0);
    const escondidas = () => (abas ?? []).filter((_, i) => deProjeto[i]?.hidden);
    const botao = (k: string) =>
      [...nav.querySelectorAll<HTMLElement>('[data-k]')].find(b => b.dataset.k === k && !b.closest('[hidden]'));
    function focarAtual() {
      (nav.querySelector<HTMLElement>('[aria-current]') ?? botao('home'))?.focus();
    }

    function escreverMais(resto: AbaProjeto[]) {
      const pedem = resto.filter(a => a.precisam).length;
      const nome =
        `Mais ${resto.length} ${resto.length === 1 ? 'projeto aberto' : 'projetos abertos'}` +
        (pedem ? `, ${pedem} com alguém que precisa de você` : '');
      if (mais.title === nome) return;
      mais.title = nome;
      mais.setAttribute('aria-label', nome);
      mais.replaceChildren(
        ...(pedem ? [icone('precisa', 12, 'sit-precisa')] : []),
        h('span', null, `mais ${resto.length}`),
        icone('abaixo', 12),
      );
    }

    /** Com todas à mostra: o tamanho natural de cada uma, o de "mais" e o lugar que há para elas. */
    function medir() {
      nav.classList.add('medindo');
      // para cima: uma fração a menos já põe reticências no nome
      const larguras = deProjeto.map(el => Math.ceil(el.getBoundingClientRect().width));
      const [dela, fixas] = [mais.offsetWidth, casa.offsetWidth + config.offsetWidth];
      nav.classList.remove('medindo');
      return { larguras, dela, livre: nav.clientWidth - fixas };
    }

    /** O texto da pergunta aparece cortado antes de dar para ler alguma coisa. */
    function perguntaCortada() {
      const texto = nav.parentElement!.querySelector<HTMLElement>('#chamada > span');
      return !!texto && texto.clientWidth < Math.min(PERGUNTA, texto.scrollWidth);
    }

    /**
     * Esconde as que não cabem. Antes de esconder, a barra cede (barra.css), nesta ordem: os enfeites (.apertada) e o texto da
     * pergunta (.sem-pergunta), que também sai quando não dá para ler. A conta de quem precisa do dono fica.
     */
    function repartirAbas() {
      const foco = document.activeElement;
      const barra = nav.parentElement!;
      const atual = home ? -1 : daqui();
      escreverMais(abas ?? []);
      for (const el of [...deProjeto, mais]) el.hidden = false;
      for (const el of deProjeto) el.style.minWidth = '';
      const dividir = () => {
        const m = medir();
        const falta = m.larguras.reduce((a, l) => a + Math.min(l, MINIMA), 0) > m.livre;
        return { ...m, falta, cabe: repartir(m.larguras, m.livre, m.dela, atual) };
      };
      barra.classList.remove('apertada', 'sem-pergunta');
      let d = dividir();
      if (d.falta || perguntaCortada()) {
        barra.classList.add('apertada');
        d = dividir();
      }
      if (d.falta) {
        barra.classList.add('sem-pergunta');
        const sem = dividir();
        if (sem.falta)
          barra.classList.remove('sem-pergunta'); // vai haver "mais" de todo jeito, e então ela pode caber
        else d = sem;
      }
      const resto = (abas ?? []).filter((_, i) => !d.cabe[i]);
      deProjeto.forEach((el, i) => {
        el.hidden = !d.cabe[i];
        // só a atual encolhe mais que isto, quando nem ela cabe
        const teto = i === atual ? d.livre - (resto.length ? d.dela : 0) : Infinity;
        el.style.minWidth = `${Math.max(0, Math.min(d.larguras[i], MINIMA, teto))}px`;
      });
      mais.hidden = !resto.length;
      escreverMais(resto);
      if (perguntaCortada()) barra.classList.add('sem-pergunta');
      // a aba que tinha o teclado foi para "mais"
      if (foco && nav.contains(foco) && foco.closest('[hidden]'))
        (mais.hidden ? casa.querySelector('button')! : mais).focus();
    }

    function desenhar() {
      const json = JSON.stringify([abas, sozinho, coberta, fechando]);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      const comFoco = nav.contains(document.activeElement);
      casa.hidden = !home && !ponte.irProjeto;
      deProjeto = abas
        ? abas.map(abaDe)
        : sozinho.nome
          ? [aba('sozinho', sozinho.nome, `${sozinho.nome}: voltar à missão\n${sozinho.caminho}`, voltar)]
          : [];
      const daPagina = home ? casa : deProjeto[daqui()];
      if (!coberta) daPagina?.querySelector('button')!.setAttribute('aria-current', 'page');
      if (coberta || daPagina !== casa) casa.querySelector('button')!.removeAttribute('aria-current');
      redesenhar(nav, () => {
        for (const el of [...nav.children]) if (el !== config && el !== mais && el !== casa) el.remove();
        nav.prepend(casa, ...deProjeto, mais);
        repartirAbas();
      });
      // a aba que tinha o teclado fechou
      if (comFoco && !nav.contains(document.activeElement)) focarAtual();
    }

    function esperar(ws: string) {
      fechando = ws;
      desenhar();
    }

    nav.addEventListener('keydown', e => {
      const passo = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!passo || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      const lista = [...nav.querySelectorAll<HTMLElement>('.projeto')].filter(b => !b.closest('[hidden]'));
      const i = lista.findIndex(b => b === document.activeElement || b.parentElement!.contains(document.activeElement));
      e.preventDefault();
      lista[Math.max(0, Math.min(lista.length - 1, i + passo))]?.focus();
    });
    // o lugar das abas também muda quando aparece ou some algo ao lado delas
    let quadro = 0;
    const medidor = new ResizeObserver(() => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(repartirAbas);
    });
    for (const el of nav.parentElement!.children) medidor.observe(el);

    /** Quem está à vista é esta página, pela lista das abas; todas as páginas recebem a mesma. */
    const nestaPagina = (l: AbaProjeto[]) => {
      const aqui = l.find(a => a.aqui);
      return home ? !aqui : !!aqui && aqui.caminho === sozinho.caminho;
    };
    const receberAbas = semCortarClique((novas: AbaProjeto[]) => {
      const veio = !!abas && !nestaPagina(abas) && nestaPagina(novas);
      abas = novas;
      if (!novas.some(a => a.ws === fechando)) fechando = '';
      desenhar();
      // o teclado ficou na aba que o dono usou para sair daqui
      if (veio && !document.querySelector('dialog[open]')) chegou();
    });
    ponte.aoAbas?.(receberAbas);
    desenhar();

    return {
      /** O lado principal que não manda as abas só tem esta página. */
      aVista: () => !abas || nestaPagina(abas),
      /** O nome do projeto desta página, para o lado principal que não manda as abas. */
      projeto(nome: string, caminho: string) {
        sozinho = { nome, caminho };
        desenhar();
      },
      cobrir(sim: boolean) {
        coberta = sim;
        desenhar();
      },
      /** O pedido de fechar teve resposta: a recusa, ou a pergunta na tela. */
      soltar: () => esperar(''),
      /** A pergunta saiu da tela. ws: o projeto que o dono mandou fechar; '' se desistiu. de: o da pergunta. */
      respondeu(ws: string, de: string) {
        if (ws) esperar(ws);
        // a barra pode ter sido redesenhada com a pergunta aberta, e o × de antes não existe mais
        if (document.activeElement === document.body) (botao(`x ${de}`) ?? botao('mais'))?.focus();
      },
    };
  }

  return { repartir, criar };
})();
