// Configurações: uma aba ao lado da do projeto, que cobre a lateral e os painéis sem mexer no tamanho deles. Script comum (sem
// import), depois de tema.js; a marcação está em index.html e os estilos em config.css.

const Configuracoes = {
  /** aoMostrar: a aba passou à frente (true) ou os terminais voltaram; o coberto já está ou deixou de estar inerte. aoAparencia: a paleta ou a letra mudaram. */
  criar(aoMostrar: (avista: boolean) => void, aoAparencia: () => void) {
    const CHAVE = 'compasso.config'; // 'avista', 'aberta' (atrás dos terminais) ou '': volta depois da recarga
    const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
    const secao = el('config');
    const aba = el('aba-config');
    const [titulo, fechar] = aba.querySelectorAll('button');
    const bypass = el<HTMLInputElement>('bypass');
    const semConfig = el('bypass-estado').textContent!;
    let real: boolean | null = null; // o último valor que o servidor disse; null: não disse, e o controle fica desligado
    let pedido = false; // mudança ainda sem resposta

    const CHAVE_CATEGORIA = 'compasso.config.categoria';
    const menu = el('config-menu');
    const categorias = [...secao.querySelectorAll<HTMLElement>('.config-categoria')];
    const itens = categorias.map(c => {
      const b = menu.appendChild(document.createElement('button'));
      b.type = 'button';
      b.textContent = c.querySelector('h1')!.textContent;
      b.onclick = () => escolher(c.dataset.categoria!);
      return b;
    });
    let atual = 0;
    function escolher(nome: string | null) {
      atual = Math.max(
        0,
        categorias.findIndex(c => c.dataset.categoria === nome),
      );
      categorias.forEach((c, i) => (c.hidden = i !== atual));
      itens.forEach((b, i) =>
        i === atual ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'),
      );
      window.sessionStorage.setItem(CHAVE_CATEGORIA, categorias[atual].dataset.categoria!);
    }
    escolher(window.sessionStorage.getItem(CHAVE_CATEGORIA));

    function mostrar(avista: boolean) {
      secao.hidden = !avista;
      // cobertos, sem foco nem leitor de tela, e com o mesmo tamanho: o pty não encolhe
      for (const id of ['lateral', 'paineis']) el(id).inert = avista;
      if (avista) titulo.setAttribute('aria-current', 'page');
      else titulo.removeAttribute('aria-current');
      window.sessionStorage.setItem(CHAVE, aba.hidden ? '' : avista ? 'avista' : 'aberta');
      aoMostrar(avista);
    }
    // o controle marcado ou o primeiro da categoria; sem nenhum ligado, o item dela no menu
    const focar = () =>
      (
        categorias[atual].querySelector<HTMLElement>(
          'input:checked:enabled, input[type=checkbox]:enabled, select:enabled',
        ) ?? itens[atual]
      ).focus();
    function abrir() {
      aba.hidden = false;
      if (secao.hidden) {
        ponte.lerConfig();
        mostrar(true);
      }
      focar();
    }
    titulo.onclick = abrir;
    fechar.onclick = () => {
      aba.hidden = true;
      mostrar(false);
    };

    function mudar(m: Partial<Aparencia>) {
      Object.assign(aparencia, m);
      window.localStorage.setItem(CHAVE_PALETA, aparencia.paleta);
      window.localStorage.setItem(CHAVE_LETRA, String(aparencia.letra));
      document.documentElement.dataset.cores = aparencia.paleta;
      aoAparencia();
    }
    for (const r of secao.querySelectorAll<HTMLInputElement>('input[name=paleta]')) {
      r.checked = r.value === aparencia.paleta;
      r.onchange = () => mudar({ paleta: r.value as Paleta });
    }
    const letra = el<HTMLSelectElement>('letra');
    for (let n = LETRA_MIN; n <= LETRA_MAX; n++) letra.add(new window.Option(String(n)));
    letra.value = String(aparencia.letra);
    letra.onchange = () => mudar({ letra: Number(letra.value) });

    function pintarBypass() {
      bypass.disabled = real === null;
      bypass.checked = !!real;
      el('bypass-estado').textContent = real === null ? semConfig : '';
    }
    ponte.aoConfig(c => {
      real = c?.bypass_orquestrador ?? null;
      pedido = false;
      pintarBypass();
    });
    bypass.onchange = () => {
      pedido = true;
      ponte.mudarConfig({ bypass_orquestrador: bypass.checked });
    };
    // O erro não diz de qual pedido é: só com mudança no ar o controle volta. Ler de novo sem isso entraria em laço.
    ponte.aoErro(() => {
      if (!pedido) return;
      pedido = false;
      pintarBypass();
      ponte.lerConfig();
    });
    // Na recarga, a resposta a um pedido feito antes do primeiro estado se perde no main (recarga.ts): pede de novo.
    let primeiro = true;
    ponte.aoEstado(() => {
      if (primeiro && !secao.hidden) ponte.lerConfig();
      primeiro = false;
    });

    const antes = window.sessionStorage.getItem(CHAVE);
    if (antes) aba.hidden = false;
    if (antes === 'avista') {
      // depois que quem chamou tiver o retorno: aoMostrar usa o que ele ainda está montando
      queueMicrotask(() => {
        ponte.lerConfig();
        mostrar(true);
        focar();
      });
    }

    return {
      abrir,
      /** F6: do menu para o conteúdo e de volta. */
      alternarFoco() {
        if (menu.contains(document.activeElement)) focar();
        else itens[atual].focus();
      },
      /** Volta aos terminais; a aba segue aberta. */
      ocultar() {
        if (!secao.hidden) mostrar(false);
      },
      avista: () => !secao.hidden,
    };
  },
};
Object.assign(window, { Configuracoes });
