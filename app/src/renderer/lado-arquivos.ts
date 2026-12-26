// A aba Arquivos, ao lado da conversa: os abertos no leitor e, embaixo, os citados na conversa desta missão que existem
// no disco, do mais novo para o mais velho. Quem abre é o arquivos.ts. Script comum (sem import), depois de arquivos.js;
// estilos em lado-abas.css.

/** O que a aba usa do resto da tela. */
interface TelaLadoArquivos {
  arquivos: Pick<ReturnType<typeof Arquivos.criar>, 'abertos' | 'abrir' | 'procurar'>;
  conversa: Pick<ReturnType<typeof Conversa.criar>, 'lido'>;
  /** A pasta do projeto. */
  projeto(): string;
  /** O número da aba mudou. */
  contar(): void;
}
interface Citado {
  caminho: string;
  linha?: number;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const LadoArquivos = (() => {
  const MAX_TRECHOS = 500; // o de comum/arquivos.ts (MAX_GRUPOS)
  const MAX_NA_LINHA = 2000;
  const ESPERA = 300; // as mensagens chegam em rajada

  /** O que na conversa pode ser caminho de arquivo, do mais novo para o mais velho, sem trecho repetido. Pura. */
  function citadosNa(itens: readonly ItemConversa[]): TrechoCaminho[] {
    const trechos = new Map<string, TrechoCaminho>();
    for (let i = itens.length - 1; i >= 0 && trechos.size < MAX_TRECHOS; i--) {
      const { texto, resumo, colado } = itens[i];
      const linhas = [texto, ...(colado ?? []), resumo].filter(Boolean).join('\n').split('\n');
      for (let l = linhas.length - 1; l >= 0 && trechos.size < MAX_TRECHOS; l--) {
        // o negrito do markdown grudaria no nome
        for (const t of Caminhos.achar(linhas[l].slice(0, MAX_NA_LINHA).replaceAll('**', '  ')).trechos.reverse()) {
          const chave = t.candidatos.map(c => c.texto).join('\n');
          if (trechos.size < MAX_TRECHOS && !trechos.has(chave)) trechos.set(chave, t);
        }
      }
    }
    return [...trechos.values()];
  }

  /** ↑ e ↓ andam pelas linhas de uma lista. */
  function setas(raiz: HTMLElement, seletor: string) {
    raiz.addEventListener('keydown', e => {
      const linhas = [...raiz.querySelectorAll<HTMLElement>(seletor)];
      const i = linhas.indexOf(document.activeElement as HTMLElement);
      const passo = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (i < 0 || !passo) return;
      e.preventDefault();
      linhas[i + passo]?.focus();
    });
  }

  function criar(raiz: HTMLElement, tela: TelaLadoArquivos) {
    const { h, icone } = Pecas;
    let missao = '';
    let aoLado = false;
    let aVista = false;
    /** undefined: ainda procurando; null: o lado principal não sabe procurar. */
    let citados: Citado[] | null | undefined;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    let vez = 0;
    let desenhado = '';

    /** Os citados que não estão abertos. */
    function outros(abertos = tela.arquivos.abertos()) {
      const ja = new Set(abertos.map(a => a.caminho.toLowerCase()));
      return (citados ?? []).filter(c => !ja.has(c.caminho.toLowerCase()));
    }

    async function procurar() {
      const minha = ++vez;
      const { id, itens } = tela.conversa.lido();
      const trechos = id ? citadosNa(itens) : [];
      const achados = trechos.length
        ? await tela.arquivos.procurar(
            id,
            trechos.map(t => t.candidatos.map(c => c.texto)),
          )
        : [];
      if (minha !== vez) return; // outra procura, mais nova, já saiu
      const unicos = new Map<string, Citado>();
      achados?.forEach((a, i) => {
        if (a && !unicos.has(a.caminho.toLowerCase()))
          unicos.set(a.caminho.toLowerCase(), { caminho: a.caminho, linha: trechos[i].linha });
      });
      citados = achados && [...unicos.values()];
      desenhar();
      tela.contar();
    }
    function agendar() {
      clearTimeout(prazo);
      prazo = setTimeout(() => void procurar(), ESPERA);
    }

    function linha({ caminho, linha, sumiu }: Citado & { sumiu?: boolean }) {
      const nome = Leitor.nomeDe(caminho);
      return h(
        'button',
        {
          type: 'button',
          class: 'lado-arquivo',
          'data-k': `a ${caminho}`,
          title: caminho,
          onclick: () => tela.arquivos.abrir(caminho, { linha }),
        },
        icone('arquivo', 14),
        h('span', { class: 'nome' }, linha ? `${nome}:${linha}` : nome),
        h('span', { class: 'embaixo' }, sumiu ? 'não existe mais' : Leitor.pastaCurta(caminho, tela.projeto())),
      );
    }

    function desenhar() {
      if (!aVista) return;
      const abertos = tela.arquivos.abertos();
      const citadosAqui = outros(abertos);
      const agora = JSON.stringify([abertos, citados === undefined, citados === null, citadosAqui]);
      if (agora === desenhado) return;
      desenhado = agora;
      const nada = (t: string) => h('p', { class: 'lado-nada' }, t);
      redesenhar(raiz, () =>
        raiz.replaceChildren(
          h(
            'section',
            null,
            h('h2', null, 'Abertos no leitor'),
            abertos.length ? abertos.map(linha) : nada('Nenhum. Clique num arquivo para ler aqui.'),
          ),
          h(
            'section',
            null,
            h('h2', null, 'Citados na conversa'),
            citados === undefined
              ? nada('Procurando…')
              : citados === null
                ? nada('Para ver os citados, feche e abra o compasso.')
                : citadosAqui.length
                  ? citadosAqui.map(linha)
                  : nada(
                      citados.length
                        ? 'Os citados já estão abertos, acima.'
                        : 'Os arquivos deste computador citados na conversa aparecem aqui.',
                    ),
          ),
        ),
      );
    }
    setas(raiz, '.lado-arquivo');

    return {
      ver(m: MissaoTela | undefined, visivel: boolean, perto: boolean) {
        const codigo = m?.codigo ?? '';
        const entrou = (visivel && !aVista) || (perto && !aoLado) || codigo !== missao;
        if (codigo !== missao) citados = undefined;
        [missao, aVista, aoLado] = [codigo, visivel, perto];
        // de volta à aba, confere de novo: o citado pode ter nascido ou sumido
        if (perto && entrou) agendar();
        desenhar();
      },
      quantos: () => (aoLado && citados !== undefined ? tela.arquivos.abertos().length + outros().length : undefined),
      /** A conversa ou a lista dos abertos mudou. */
      mudou() {
        if (!aoLado) return;
        desenhar();
        tela.contar();
        agendar();
      },
    };
  }

  return { criar, citadosNa, setas };
})();
