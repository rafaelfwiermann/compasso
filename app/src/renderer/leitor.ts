// O leitor de um arquivo: cabeçalho, texto com número de linha, .md formatado, o que não é texto, os avisos na própria
// tela e a busca. Só desenha; quem abre, lê e põe no lugar é o arquivos.ts. Nada do conteúdo entra como HTML. Script comum
// (sem import), depois de marcacao.js e busca.js; estilos em leitor.css.

type Ficha = import('../comum/arquivos').FichaArquivo;

/** Um arquivo da lista. */
interface ArquivoAberto {
  caminho: string;
  /** A última leitura boa. */
  ficha?: Exclude<Ficha, { tipo: 'erro' }>;
  /** Por que a última leitura falhou. */
  motivo?: string;
  sumiu?: boolean;
  lido?: string; // 14:10, a última leitura boa
  mudou?: string; // 14:10
  /** .md visto como texto (true) ou formatado (false); sem escolha, decide o tamanho e a linha. */
  cru?: boolean;
  linha?: number;
  rolagem?: number;
  /** A pergunta "Executar?" está aberta para o arquivo com esta marca. */
  confirma?: string;
  /** Por que o Windows não recebeu o último pedido de abrir. */
  recusa?: string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o arquivos.js
const Leitor = (() => {
  const BLOCO = 500; // linhas: só os blocos à vista são desenhados
  const MAX_NA_LINHA = 10_000; // uma linha de megabytes travaria a tela; "Copiar tudo" leva inteira
  const FORMATA_ATE = 200_000; // caracteres: medido, 200 KB levam 1,4 s para desenhar
  const MAX_ACHADAS = 1000;

  const nomeDe = (c: string) => c.slice(c.lastIndexOf('\\') + 1) || c;
  /** A pasta como se lê no cabeçalho e na lista: a partir do projeto, quando é dele. Pura. */
  function pastaCurta(caminho: string, projeto: string): string {
    const pasta = caminho.slice(0, Math.max(caminho.lastIndexOf('\\'), 0));
    const raiz = projeto.replace(/\\+$/, '');
    if (!raiz) return pasta;
    if (pasta.toLowerCase() === raiz.toLowerCase()) return 'na raiz do projeto';
    return pasta.toLowerCase().startsWith(`${raiz.toLowerCase()}\\`) ? pasta.slice(raiz.length + 1) : pasta;
  }
  const tamanhoLegivel = (b: number) => {
    const em = b < 1024 ? 0 : b < 1024 ** 2 ? 1 : b < 1024 ** 3 ? 2 : 3;
    return `${(b / 1024 ** em).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${['B', 'KB', 'MB', 'GB'][em]}`;
  };
  const ehMd = (c: string) => /\.(md|markdown|mdown)$/i.test(c);
  const comoTexto = (a: ArquivoAberto) =>
    a.ficha?.tipo === 'texto' && (!ehMd(a.caminho) || (a.cru ?? (!!a.linha || a.ficha.texto.length > FORMATA_ATE)));

  /** O que o Windows vai fazer com o programa, para a pergunta. Pura. */
  function vaiFazer(caminho: string): string {
    const ext = caminho.slice(caminho.lastIndexOf('.') + 1).toLowerCase();
    if (ext === 'reg') return 'O Windows vai gravar o que está nele no Registro deste computador.';
    if (/^(msi|msp|msu|appx|appxbundle|msix|msixbundle|appinstaller|application)$/.test(ext))
      return 'O Windows vai começar a instalar um programa neste computador.';
    if (ext === 'lnk' || ext === 'url')
      return 'É um atalho: o Windows vai abrir o que ele aponta, que pode ser um programa.';
    return 'O Windows vai executá-lo com as suas permissões: ele pode mudar ou apagar arquivos.';
  }

  const decodificado = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s; // "%" solto no nome: vale como está
    }
  };

  /** Para onde leva o link de um .md. Só http e https saem do app; o resto é âncora, arquivo ou nada. Pura. */
  function destino(base: string, href: string): { tipo: 'ancora' | 'web' | 'arquivo' | 'nada'; alvo: string } {
    if (href.startsWith('#')) return { tipo: 'ancora', alvo: href.slice(1) };
    if (/^https?:\/\//i.test(href)) return { tipo: 'web', alvo: href };
    const caminho = decodificado(href.replace(/[#?].*$/, ''));
    const completo = /^[a-z]:[\\/]/i.test(caminho);
    if (!caminho || (!completo && /^([a-z][a-z0-9+.-]+:|[\\/])/i.test(caminho))) return { tipo: 'nada', alvo: href };
    const inteiro = completo ? caminho : `${base.slice(0, base.lastIndexOf('\\'))}\\${caminho}`;
    const rede = inteiro.startsWith('\\\\') ? '\\\\' : '';
    const partes: string[] = [];
    for (const p of inteiro.split(/[\\/]+/).filter(Boolean))
      if (p === '..') {
        if (partes.length > 1) partes.pop();
      } else if (p !== '.') partes.push(p);
    return { tipo: 'arquivo', alvo: rede + partes.join('\\') };
  }
  const ancora = (t: string) =>
    `md-${t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')}`;
  // mesmo tamanho do original, para a achada cair no lugar
  const plano = (s: string) => s.replace(/[^\x00-\x7f]/g, c => c.normalize('NFD')[0]).toLowerCase(); // eslint-disable-line no-control-regex

  interface Acoes {
    voltar(): void;
    fechar(): void;
    ampliar(): void;
    abrir(caminho: string): void;
    web(endereco: string): void;
    mostrarNaPasta(): void;
    abrirFora(executar: boolean, marca: string): void;
    copiar(texto: string, dito: string): void;
    /** A vista mudou (formatado ou texto): desenhar de novo. */
    redesenhar(): void;
    avisar(mensagem: string): void;
  }
  interface Jeito {
    projeto: string;
    cheio: boolean;
    podeAoLado: boolean;
    /** Por baixo está a conversa, e não os terminais. */
    conversa?: boolean;
  }

  function criar(raiz: HTMLElement, acoes: Acoes) {
    const { h, icone, botao, botaoIcone, menu } = Pecas;
    const CHAVE_QUEBRA = 'compasso.leitor.quebra';
    let quebra = window.localStorage.getItem(CHAVE_QUEBRA) !== '0';
    let atual: ArquivoAberto | null = null;
    let desenhado: unknown[] = []; // o que está no miolo: igual, a rolagem e a seleção ficam
    let busca: HTMLElement | null = null;
    let achadas: Range[] = [];
    let vez = 0;

    const topo = h('header', { class: 'leitor-topo' });
    const faixas = h('div', { class: 'leitor-faixas', role: 'status' });
    const rolo = h('div', {
      class: 'leitor-rolo',
      tabindex: '0',
      'data-k': 'rolo',
      role: 'region',
      'aria-labelledby': 'leitor-nome',
    });
    const rodape = h('p', { class: 'leitor-destino', hidden: true });
    raiz.setAttribute('aria-labelledby', 'leitor-nome');
    raiz.replaceChildren(topo, faixas, rolo, rodape);

    // o destino de um link à vista, com o mouse ou com o teclado em cima
    const mostrarDestino = (e: Event) => {
      const alvo = (e.target as HTMLElement).closest?.('[data-destino]') as HTMLElement | null;
      rodape.hidden = !alvo;
      rodape.textContent = alvo?.dataset.destino ?? '';
    };
    for (const tipo of ['mouseover', 'focusin']) rolo.addEventListener(tipo, mostrarDestino);
    for (const tipo of ['mouseleave', 'focusout']) rolo.addEventListener(tipo, () => (rodape.hidden = true));

    function seguir(href: string) {
      const d = destino(atual!.caminho, href);
      if (d.tipo === 'web') return acoes.web(d.alvo);
      if (d.tipo === 'arquivo') return acoes.abrir(d.alvo);
      if (d.tipo === 'nada') return acoes.avisar(`Este link não abre aqui: ${href}`);
      const titulo = rolo.querySelector<HTMLElement>(`#${CSS.escape(ancora(decodificado(d.alvo)))}`);
      titulo?.scrollIntoView();
      titulo?.focus({ preventScroll: true });
    }
    const extras: ExtrasMarcacao = {
      link(imagem, texto, href) {
        const props = { title: href, 'data-destino': href };
        // imagem não se carrega: é um botão que leva a ela
        if (imagem) return botao(`Imagem: ${texto || nomeDe(href)}`, () => seguir(href), '', props, 'arquivo');
        const clicar = (e: Event) => {
          e.preventDefault();
          seguir(href);
        };
        return h('a', { ...props, href: '#', class: 'md-link', onclick: clicar }, texto || href);
      },
      titulo(nivel, nos) {
        const n = Math.min(nivel, 4);
        const el = h((['h3', 'h4', 'h5', 'h6'] as const)[n - 1], { class: `md-t${n}`, tabindex: '-1' }, ...nos);
        el.id = ancora(el.textContent ?? '');
        return el;
      },
      tarefa: feita =>
        h('input', { type: 'checkbox', disabled: true, checked: feita, 'aria-label': feita ? 'feito' : 'falta' }),
    };

    function folha(texto: string, citada?: number): HTMLElement {
      const linhas = texto.split('\n');
      if (linhas.at(-1) === '') linhas.pop();
      if (!linhas.length) return h('p', { class: 'leitor-nada' }, 'Este arquivo está vazio.');
      const caixa = h('div', { class: 'folha-texto', style: `--digitos: ${String(linhas.length).length}ch` });
      for (let i = 0; i < linhas.length; i += BLOCO) {
        const parte = linhas.slice(i, i + BLOCO);
        caixa.append(
          h(
            'div',
            { class: 'bloco', style: `--linhas: ${parte.length}` },
            parte.map((t, j) => {
              const n = i + j + 1;
              const curta = t.length > MAX_NA_LINHA ? `${t.slice(0, MAX_NA_LINHA)} … (linha cortada)` : t;
              return h(
                'div',
                { class: n === citada ? 'linha citada' : 'linha', 'data-n': String(n) },
                `${curta.replace(/\r$/, '')}\n`,
              );
            }),
          ),
        );
      }
      return caixa;
    }

    // ---------- o que vai para o Windows: abrir direto, ou perguntar antes de executar
    const focarEm = (k: string) => raiz.querySelector<HTMLElement>(`[data-k="${k}"]`)?.focus();
    function pedirFora(a: ArquivoAberto) {
      const f = a.ficha!;
      a.recusa = undefined;
      if (f.fora === 'executar') a.confirma = f.marca;
      else acoes.abrirFora(false, f.marca ?? ''); // antes de redesenhar: ainda dentro do clique
      acoes.redesenhar(); // e o erro do pedido anterior sai
      if (a.confirma) focarEm('cancelar');
    }
    function responder(a: ArquivoAberto, sim: boolean) {
      const marca = a.confirma!;
      a.confirma = undefined; // vale uma vez
      if (sim) acoes.abrirFora(true, marca); // antes de redesenhar: ainda dentro do clique
      acoes.redesenhar();
      focarEm('abrir-fora');
      if (!raiz.contains(document.activeElement)) rolo.focus({ preventScroll: true });
    }
    const botaoFora = (a: ArquivoAberto, classe: '' | 'forte') =>
      botao(a.ficha!.fora === 'executar' ? 'Executar…' : 'Abrir no programa do PC', () => pedirFora(a), classe, {
        'data-k': 'abrir-fora',
        disabled: !!a.sumiu,
      });
    function pergunta(a: ArquivoAberto): HTMLElement {
      const f = a.ficha!;
      const pasta = a.caminho.slice(0, a.caminho.lastIndexOf('\\'));
      return h(
        'section',
        { class: 'faixa pergunta', role: 'group', 'aria-labelledby': 'executar-titulo' },
        h(
          'div',
          { id: 'executar-texto' },
          h('b', { id: 'executar-titulo' }, `Executar ${nomeDe(a.caminho)}?`),
          h('p', null, `Na pasta ${pasta}`),
          h('p', null, vaiFazer(a.caminho)),
          f.internet &&
            h('p', { class: 'da-internet' }, 'Este arquivo veio da internet. Execute só se confia em quem mandou.'),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          botao('Cancelar', () => responder(a, false), 'liso', {
            'data-k': 'cancelar',
            'aria-describedby': 'executar-texto',
          }),
          botao('Executar', () => responder(a, true), 'perigo', { 'data-k': 'executar' }),
        ),
      );
    }

    const semTexto = (nome: string, ...dentro: (Node | string | false)[]) =>
      h('div', { class: 'leitor-outro' }, icone('arquivo', 24), h('h3', null, nome), ...dentro);

    function miolo(a: ArquivoAberto): HTMLElement {
      const f = a.ficha;
      if (!f) return semTexto(nomeDe(a.caminho), h('p', null, a.motivo ?? 'Lendo…'));
      if (f.tipo === 'outro') {
        const data = new Date(f.mudou).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
        return semTexto(
          nomeDe(a.caminho),
          h('p', { class: 'p-ajuda' }, `${tamanhoLegivel(f.tamanho)} · ${data}`),
          h('p', null, f.fora === 'executar' ? 'É um programa. Não há o que ler aqui.' : 'Este tipo não aparece aqui.'),
          h(
            'div',
            { class: 'p-acoes' },
            f.fora && botaoFora(a, f.fora === 'abrir' ? 'forte' : ''),
            botao('Mostrar na pasta', acoes.mostrarNaPasta, '', { 'data-k': 'na-pasta', disabled: !!a.sumiu }, 'pasta'),
          ),
        );
      }
      return comoTexto(a) ? folha(f.texto, a.linha) : Marcacao.montar(f.texto, extras);
    }

    function avisos(a: ArquivoAberto): string[] {
      const f = a.ficha;
      if (!f) return [];
      const ultima = f.tipo === 'texto' ? ` Abaixo está a última leitura, das ${a.lido}.` : '';
      const grande = f.tipo === 'texto' && f.cortado;
      return [
        a.sumiu ? `Este arquivo não existe mais.${ultima}` : a.motivo ? `${a.motivo}${ultima}` : '',
        grande ? `Arquivo grande (${tamanhoLegivel(f.tamanho)}): aqui está só o começo.` : '',
        ehMd(a.caminho) && a.cru === undefined && !a.linha && comoTexto(a)
          ? 'Arquivo grande: mostrado como texto. "Formatado" pode demorar alguns segundos.'
          : '',
      ].filter(Boolean);
    }

    function menuDoArquivo(botaoMenu: HTMLElement, a: ArquivoAberto) {
      const f = a.ficha;
      menu(botaoMenu, [
        ...(f?.tipo === 'texto'
          ? [
              {
                texto: 'Copiar tudo',
                icone: 'duplicar' as const,
                dica: f.cortado ? 'Só o começo, que está na tela.' : undefined,
                fazer: () => acoes.copiar(f.texto, f.cortado ? 'Copiei o começo do arquivo' : 'Arquivo copiado'),
              },
            ]
          : []),
        { texto: 'Copiar o caminho', icone: 'duplicar', fazer: () => acoes.copiar(a.caminho, 'Caminho copiado') },
        ...(a.sumiu ? [] : [{ texto: 'Mostrar na pasta', icone: 'pasta' as const, fazer: acoes.mostrarNaPasta }]),
        ...(f?.fora === 'abrir' && !a.sumiu ? [{ texto: 'Abrir no programa do PC', fazer: () => pedirFora(a) }] : []),
        ...(comoTexto(a)
          ? [
              'divisa' as const,
              {
                texto: 'Quebrar linhas compridas',
                marcado: quebra,
                fazer: () => {
                  quebra = !quebra;
                  window.localStorage.setItem(CHAVE_QUEBRA, quebra ? '1' : '0');
                  rolo.classList.toggle('quebra', quebra);
                },
              },
            ]
          : []),
        'divisa',
        { texto: 'Fechar o arquivo', icone: 'fechar', fazer: acoes.fechar },
      ]);
    }

    function cabeca(a: ArquivoAberto, j: Jeito): Node[] {
      const f = a.ficha;
      const vista = (cru: boolean, nome: string) =>
        h(
          'button',
          {
            type: 'button',
            'data-k': cru ? 'ver-texto' : 'ver-formatado',
            'aria-pressed': String(!!comoTexto(a) === cru),
            onclick: () => {
              a.cru = cru;
              a.rolagem = 0;
              fecharBusca(false);
              acoes.redesenhar();
            },
          },
          nome,
        );
      const quantas =
        f?.tipo === 'texto' && comoTexto(a) ? f.texto.split('\n').length - (f.texto.endsWith('\n') ? 1 : 0) : 0;
      const info = [
        quantas > 0 &&
          `${(f as { cortado: boolean }).cortado ? 'começo, ' : ''}${quantas.toLocaleString('pt-BR')} ${quantas > 1 ? 'linhas' : 'linha'}`,
        f?.tipo === 'texto' && f.codificacao !== 'UTF-8' && f.codificacao,
        a.mudou && !a.sumiu && `mudou às ${a.mudou}`,
      ]
        .filter(Boolean)
        .join(' · ');
      const linhas = [
        h(
          'div',
          { class: 'leitor-linha' },
          icone('arquivo', 14),
          h('h2', { id: 'leitor-nome', title: a.caminho }, nomeDe(a.caminho)),
          h('span', { class: 'leitor-pasta', title: a.caminho }, pastaCurta(a.caminho, j.projeto)),
          j.podeAoLado &&
            botaoIcone(
              j.cheio ? 'voltar' : 'ampliar',
              j.cheio ? 'Pôr ao lado do terminal (Ctrl+Shift+Enter)' : 'Ampliar (Ctrl+Shift+Enter)',
              acoes.ampliar,
              { 'data-k': 'ampliar' },
            ),
          botao(
            j.conversa ? 'Voltar à conversa' : 'Voltar ao terminal',
            acoes.voltar,
            'liso',
            { 'data-k': 'voltar', title: 'Esc. O arquivo continua na lista' },
            'aoTerminal',
          ),
        ),
      ];
      if (f?.tipo === 'texto')
        linhas.push(
          h(
            'div',
            { class: 'leitor-linha' },
            ehMd(a.caminho) &&
              h(
                'div',
                { class: 'lado-vistas', role: 'group', 'aria-label': 'Como ver' },
                vista(false, 'Formatado'),
                vista(true, 'Texto'),
              ),
            h('span', { class: 'leitor-info' }, info),
            f.fora === 'executar' && botaoFora(a, ''),
            botaoIcone('busca', 'Buscar no arquivo (Ctrl+F)', abrirBusca, { 'data-k': 'buscar' }),
            h(
              'button',
              {
                type: 'button',
                class: 'p-botao-icone',
                'data-k': 'mais-leitor',
                title: 'Mais opções',
                'aria-label': 'Mais opções do arquivo',
                'aria-haspopup': 'menu',
                onclick: (e: MouseEvent) => menuDoArquivo(e.currentTarget as HTMLElement, a),
              },
              '⋯',
            ),
          ),
        );
      return linhas;
    }

    // ---------- buscar: marca por cima, sem mexer na página
    const campo = h('input', {
      type: 'text',
      'data-k': 'campo-busca',
      'aria-label': 'Buscar no arquivo',
      placeholder: 'Buscar no arquivo',
      spellcheck: 'false',
      oninput: () => {
        vez = 0;
        procurar(true);
      },
    });
    const conta = h('span', { class: 'busca-conta', role: 'status' });
    function pintar(ir = false) {
      window.CSS.highlights.set('achadas', new window.Highlight(...achadas));
      const daVez = new window.Highlight(...(achadas[vez] ? [achadas[vez]] : []));
      daVez.priority = 1;
      window.CSS.highlights.set('achada', daVez);
      conta.textContent = campo.value ? contaBusca(vez, achadas.length, MAX_ACHADAS) : '';
      if (ir) achadas[vez]?.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    // shortcut: não acha o que atravessa um negrito ou um link no .md formatado; se incomodar, juntar o texto do parágrafo
    function procurar(ir = false) {
      const q = plano(campo.value);
      achadas = [];
      const nos = document.createTreeWalker(rolo, NodeFilter.SHOW_TEXT);
      for (
        let n = nos.nextNode() as Text | null;
        q && n && achadas.length < MAX_ACHADAS;
        n = nos.nextNode() as Text | null
      ) {
        const t = plano(n.data);
        for (let i = t.indexOf(q); i >= 0 && achadas.length < MAX_ACHADAS; i = t.indexOf(q, i + q.length)) {
          const r = new Range();
          r.setStart(n, i);
          r.setEnd(n, i + q.length);
          achadas.push(r);
        }
      }
      vez = Math.min(vez, Math.max(0, achadas.length - 1));
      pintar(ir);
    }
    function andar(passo: number) {
      if (!achadas.length) return;
      vez = (vez + passo + achadas.length) % achadas.length;
      pintar(true);
    }
    function abrirBusca() {
      if (atual?.ficha?.tipo !== 'texto') return;
      if (!busca) {
        busca = h(
          'div',
          { class: 'busca', role: 'search' },
          campo,
          conta,
          botaoIcone('cima', 'Anterior (Shift+Enter)', () => andar(-1)),
          botaoIcone('baixo', 'Próximo (Enter)', () => andar(1)),
          botaoIcone('fechar', 'Fechar a busca (Esc)', () => fecharBusca()),
        );
        faixas.before(busca);
      }
      campo.focus();
      campo.select();
      procurar(true);
    }
    function fecharBusca(focar = true) {
      if (!busca) return;
      busca.remove();
      busca = null;
      campo.value = '';
      achadas = [];
      pintar();
      if (focar) rolo.focus({ preventScroll: true });
    }

    raiz.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (atual?.confirma) responder(atual, false);
        else if (busca) fecharBusca();
        else acoes.voltar();
      } else if (e.key === 'Enter' && e.target === campo) andar(e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });

    return {
      desenhar(a: ArquivoAberto, j: Jeito) {
        const outro = atual !== a;
        if (outro) fecharBusca(false);
        atual = a;
        const texto = comoTexto(a);
        const chave = [a, a.ficha, texto, a.linha, a.ficha ? (a.ficha.tipo === 'outro' ? a.sumiu : '') : a.motivo];
        redesenhar(raiz, () => {
          topo.replaceChildren(...cabeca(a, j));
          faixas.replaceChildren(
            ...[...avisos(a), ...(a.recusa ? [a.recusa] : [])].map(t =>
              h('div', { class: 'faixa' }, icone('info', 16), h('p', null, t)),
            ),
            ...(a.confirma ? [pergunta(a)] : []),
          );
          rolo.classList.toggle('quebra', quebra);
          if (chave.every((v, i) => v === desenhado[i])) return;
          // quem estava no fim segue o fim; o resto fica onde estava
          const noFim = !outro && rolo.scrollTop > 0 && rolo.scrollHeight - rolo.scrollTop - rolo.clientHeight < 8;
          const onde = outro ? (a.rolagem ?? 0) : rolo.scrollTop;
          const citar = a.linha && (outro || desenhado[3] !== a.linha || !desenhado[1]);
          desenhado = chave;
          rodape.hidden = true;
          rolo.replaceChildren(miolo(a));
          rolo.scrollTop = noFim ? rolo.scrollHeight : onde;
          if (citar) rolo.querySelector('.citada')?.scrollIntoView({ block: 'center' });
          if (busca) procurar();
        });
      },
      /** Esconder: a rolagem fica com o arquivo, e a busca fecha. */
      largar() {
        if (atual) Object.assign(atual, { rolagem: rolo.scrollTop, confirma: undefined, recusa: undefined });
        fecharBusca(false);
        atual = null;
        desenhado = [];
        topo.replaceChildren();
        rolo.replaceChildren();
      },
      focar: () => rolo.focus({ preventScroll: true }),
      buscar: abrirBusca,
    };
  }

  return { criar, destino, pastaCurta, tamanhoLegivel, nomeDe };
})();
