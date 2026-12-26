// A aba Código, ao lado da conversa: o que mudou e ainda não foi gravado no git, por arquivo, na pasta do projeto ou na
// cópia de trabalho de um ajudante. Só leitura; quem roda o git é o main/codigo.ts. Atualiza sozinha só com a aba à
// vista. Script comum (sem import), depois de lado-arquivos.js; estilos em lado-abas.css.

type RespostaCodigo = import('../comum/codigo').RespostaCodigo;
type ArquivoMudado = import('../comum/codigo').ArquivoMudado;
type ListaCodigo = Extract<RespostaCodigo, { tipo: 'lista' | 'sem' }>;
type MudancasCodigo = Extract<RespostaCodigo, { tipo: 'mudancas' }>;

/** O que a aba usa do resto da tela. */
interface TelaLadoCodigo {
  ponte: Pick<import('../comum/ipc').Ponte, 'codigo' | 'aoCodigo'>;
  /** Abre no leitor. */
  abrir(caminho: string): void;
  /** O número da aba mudou. */
  contar(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const LadoCodigo = (() => {
  const DE_NOVO = 5000; // depois da resposta
  const REABRIR = 'Para ver as mudanças, feche e abra o compasso.';

  /** "@@ -10,6 +12,7 @@ function x()" como "Linha 12 · function x()". Pura. */
  function onde(cabecalho: string): string {
    const m = /^@@+ .*\+(\d+)(?:,\d+)? @@+ ?(.*)$/.exec(cabecalho);
    return m ? `Linha ${m[1]}${m[2] ? ` · ${m[2]}` : ''}` : cabecalho;
  }

  function criar(raiz: HTMLElement, tela: TelaLadoCodigo) {
    const { h, icone, botao, botaoIcone, seletor, etiqueta } = Pecas;
    const pedir = PedidosNumerados.criar<import('../comum/codigo').PedidoCodigo, RespostaCodigo>(
      tela.ponte.codigo,
      tela.ponte.aoCodigo,
      60000,
    );
    let missao = '';
    let aVista = false;
    let pasta = 0;
    const pastaDe = new Map<string, number>(); // a escolha de cada missão
    let lista: ListaCodigo | null = null;
    const abertos = new Map<string, MudancasCodigo | null>(); // null: vindo
    const liberados = new Set<string>(); // segredos que o dono pediu para ver
    let pedindo = false;
    let deNovo = false;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    let desenhado = '';

    /** Na tela, sem nada por cima (leitor, Configurações) e com a janela à vista. */
    const visivel = () => !document.hidden && raiz.getClientRects().length > 0 && !raiz.closest('[inert]');

    function esquecer() {
      lista = null;
      abertos.clear();
      liberados.clear();
    }

    async function carregar(nome: string) {
      const [m, p] = [missao, pasta];
      const r = await pedir({ missao: m, pasta: p, arquivo: nome, mostrar: liberados.has(nome) || undefined });
      if (m !== missao || p !== pasta || !abertos.has(nome) || r?.tipo === 'parado') return;
      abertos.set(
        nome,
        r?.tipo === 'mudancas' ? r : { tipo: 'mudancas', linhas: [], nota: r && 'motivo' in r ? r.motivo : REABRIR },
      );
      desenhar();
    }

    async function atualizar() {
      clearTimeout(prazo);
      if (!aVista || !missao) return;
      if (pedindo) return void (deNovo = true);
      pedindo = true;
      deNovo = false;
      const [m, p] = [missao, pasta];
      const r = await pedir({ missao: m, pasta: p });
      if (m === missao && p === pasta && r?.tipo !== 'parado') {
        if (!r) lista = { tipo: 'sem', pastas: [], pasta: p, motivo: REABRIR };
        else if (r.tipo !== 'mudancas') {
          if (p && !r.pastas.some(x => x.id === p)) {
            // o ajudante saiu: de volta à pasta do projeto
            pasta = 0;
            pastaDe.delete(m);
            esquecer();
            deNovo = true;
          } else {
            lista = r;
            const nomes = new Set(r.tipo === 'lista' ? r.arquivos.map(a => a.nome) : []);
            for (const nome of abertos.keys()) if (!nomes.has(nome)) abertos.delete(nome);
          }
        }
        desenhar();
        tela.contar();
        for (const nome of [...abertos.keys()]) await carregar(nome);
      }
      pedindo = false;
      if (deNovo) void atualizar();
      else agendar();
    }
    function agendar() {
      clearTimeout(prazo);
      if (aVista) prazo = setTimeout(() => (visivel() ? void atualizar() : agendar()), DE_NOVO);
    }

    function escolherPasta(id: number) {
      pasta = id;
      pastaDe.set(missao, id);
      const pastas = lista?.pastas ?? [];
      esquecer();
      desenhar(pastas);
      tela.contar();
      void atualizar();
    }

    function alternar(a: ArquivoMudado) {
      if (abertos.delete(a.nome)) return desenhar();
      abertos.set(a.nome, null);
      desenhar();
      void carregar(a.nome);
    }

    const nada = (t: string) => h('p', { class: 'lado-nada' }, t);
    const contas = (entrou: number, saiu: number) => [
      h('span', { class: 'entrou' }, `+${entrou.toLocaleString('pt-BR')}`),
      h('span', { class: 'saiu' }, `−${saiu.toLocaleString('pt-BR')}`),
    ];

    function topo(pastas: ListaCodigo['pastas']) {
      return h(
        'div',
        { class: 'codigo-topo' },
        pastas.length > 1
          ? seletor(
              pastas.map((p): [string, string] => [String(p.id), p.nome]),
              String(pasta),
              e => escolherPasta(Number((e.target as HTMLSelectElement).value)),
              {
                'aria-label': 'Pasta das mudanças',
                'data-k': 'pasta',
                title: pastas.find(p => p.id === pasta)?.caminho,
              },
            )
          : h('h2', { title: pastas[0]?.caminho }, 'Pasta do projeto'),
        botaoIcone('atualizar', 'Atualizar', () => void atualizar(), { 'data-k': 'atualizar' }),
      );
    }

    function mudancas(a: ArquivoMudado, raizGit: string, d: MudancasCodigo | null) {
      const dentro: FilhoPeca[] = [];
      if (a.tipo !== 'apagado' && !a.nome.endsWith('/'))
        dentro.push(
          botao(
            'Ver o arquivo',
            () => tela.abrir(`${raizGit.replace(/\\+$/, '')}\\${a.nome.replaceAll('/', '\\')}`),
            '',
            { 'data-k': `ver ${a.nome}` },
            'arquivo',
          ),
        );
      if (!d) dentro.push(nada('Abrindo…'));
      else if (d.segredo)
        dentro.push(
          h('p', null, 'Este arquivo parece guardar senha ou chave. As mudanças aparecem na tela só se você pedir.'),
          botao(
            'Mostrar mesmo assim',
            () => {
              liberados.add(a.nome);
              void carregar(a.nome);
            },
            '',
            { 'data-k': `mostrar ${a.nome}` },
          ),
        );
      else {
        if (d.nota) dentro.push(nada(d.nota));
        if (d.binario) dentro.push(nada('Arquivo binário: não há linhas para comparar.'));
        else if (d.linhas.length)
          dentro.push(
            h(
              'div',
              { class: 'diff', tabindex: '0', role: 'region', 'aria-label': `Mudanças de ${a.nome}` },
              d.linhas.map(l =>
                l.startsWith('@@')
                  ? h('div', { class: 'diff-onde' }, onde(l))
                  : h('div', { class: l[0] === '+' ? 'entrou' : l[0] === '-' ? 'saiu' : null }, l),
              ),
            ),
          );
        else if (!d.nota) dentro.push(nada(a.tipo === 'renomeado' ? 'Só o nome mudou.' : 'Nenhuma linha mudou.'));
        if (d.cortada) dentro.push(nada('Mudança grande demais: aqui está só o começo.'));
      }
      return h('div', { class: 'codigo-mudancas' }, dentro);
    }

    function arquivo(a: ArquivoMudado, raizGit: string) {
      const semBarra = a.nome.replace(/\/$/, '');
      const corte = semBarra.lastIndexOf('/');
      const aberto = abertos.has(a.nome);
      return h(
        'li',
        null,
        h(
          'button',
          {
            type: 'button',
            class: 'codigo-arquivo',
            'aria-expanded': String(aberto),
            'data-k': `f ${a.nome}`,
            title: a.de ? `${a.de} → ${a.nome}` : a.nome,
            onclick: () => alternar(a),
          },
          icone('seta', 12, 'seta'),
          h('span', { class: 'nome' }, a.nome.slice(corte + 1)),
          h(
            'span',
            { class: 'codigo-contas' },
            a.binario ? 'binário' : a.entrou !== undefined && contas(a.entrou, a.saiu ?? 0),
          ),
          h(
            'span',
            { class: 'embaixo' },
            etiqueta(a.tipo, a.tipo === 'conflito' ? 'erro' : ''),
            h(
              'span',
              null,
              a.de ? `antes: ${a.de}` : corte < 0 ? 'na raiz' : a.nome.slice(0, corte),
              a.segredo && ' · parece senha ou chave',
            ),
          ),
        ),
        aberto && mudancas(a, raizGit, abertos.get(a.nome) ?? null),
      );
    }

    function corpo(): FilhoPeca[] {
      if (!lista) return [nada('Procurando as mudanças…')];
      if (lista.tipo === 'sem') return [nada(lista.motivo)];
      const { arquivos, raiz: raizGit, juncao, cortada } = lista;
      const soma = (campo: 'entrou' | 'saiu') => arquivos.reduce((t, a) => t + (a[campo] ?? 0), 0);
      return [
        juncao && h('p', { class: 'codigo-aviso' }, `Há ${juncao} pela metade neste repositório.`),
        arquivos.length
          ? h(
              'p',
              { class: 'codigo-resumo' },
              h('span', null, `${arquivos.length} ${arquivos.length > 1 ? 'arquivos' : 'arquivo'}`),
              contas(soma('entrou'), soma('saiu')),
            )
          : nada('Nada mudado: tudo nesta pasta já está gravado no git.'),
        cortada && nada(`Mudança grande demais: a lista mostra só os primeiros ${arquivos.length}.`),
        h(
          'ul',
          null,
          arquivos.map(a => arquivo(a, raizGit)),
        ),
      ];
    }

    function desenhar(pastas = lista?.pastas ?? []) {
      const agora = JSON.stringify([missao, pasta, pastas, lista, [...abertos]]);
      if (agora === desenhado) return; // igual não redesenha: a rolagem e um clique em andamento ficam
      desenhado = agora;
      redesenhar(raiz, () => raiz.replaceChildren(topo(pastas), ...(corpo().filter(Boolean) as Node[])));
    }
    LadoArquivos.setas(raiz, '.codigo-arquivo');

    return {
      ver(m: MissaoTela | undefined, mostrando: boolean) {
        const codigo = m?.codigo ?? '';
        if (codigo !== missao) {
          missao = codigo;
          pasta = pastaDe.get(codigo) ?? 0;
          esquecer();
          aVista = false;
        }
        if (mostrando === aVista) return;
        aVista = mostrando;
        if (!aVista) return void clearTimeout(prazo);
        desenhar();
        void atualizar();
      },
      /** O da última leitura: fora da vista, o git não roda. */
      quantos: () => (lista?.tipo === 'lista' ? lista.arquivos.length : undefined),
    };
  }

  return { criar, onde };
})();
