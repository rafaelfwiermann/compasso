// "Conta de cada projeto", na página da IA (config-ia-contas.ts): em qual das contas cada projeto da Home abre. Sabe também o
// projeto desta página e as missões abertas que seguem noutra conta. Script comum (sem import), depois de contas-regras.js e
// pecas.js, e antes de config-ia-contas.js.

/** Como está cada conta, pelo id; a do programa também. */
type ContasLidas = Map<string, import('../comum/contas').SituacaoDaConta>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o config-ia-contas.js e o renderer.js
const ContasDosProjetos = (() => {
  type Config = import('../comum/ipc').Config;
  type Projeto = { nome: string; caminho: string };
  const TITULO = 'Conta de cada projeto';
  const igual = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase();

  interface Acoes {
    /** conta '': segue a padrão. k: o data-k do seletor. dizer: a frase de quando valeu. */
    escolher(projeto: string, conta: string, k: string, dizer: () => string): void;
    /** A lista, o projeto ou as missões mudaram. */
    mudou(): void;
  }

  function criar(ia: 'claude' | 'codex', curto: string, o: Acoes) {
    const { cartao, etiqueta, linha, seletor } = Pecas;
    let aqui: Projeto | null = null; // o projeto desta página; null: a Home
    let missoes: MissaoTela[] = [];
    let lista: Projeto[] = [];
    let entrando: (string | undefined)[] = []; // as contas com o terminal do login aberto

    function linhaDe(x: Projeto, c: Config | null, lidas: ContasLidas | null) {
      const nome = (id: string) => ContasIa.nome(c, ia, id);
      const daqui = igual(x.caminho, aqui?.caminho);
      const id = ContasIa.doProjeto(c, ia, x.caminho);
      const escolhida = ContasIa.escolhida(c, ia, x.caminho);
      const lida = lidas?.get(id);
      const k = `conta-projeto:${x.caminho}`;
      const seguem = daqui && ContasIa.seguemNoutra(c, missoes, ia, id);
      const frases = [
        lida?.repetida && 'O login desta conta é o de outra da lista: entre com o certo.',
        (lida?.situacao === 'fora' || lida?.situacao === 'outra') &&
          'Falta entrar nesta conta: nada novo abre com ela.',
        seguem,
        seguem && 'A nova vale na próxima missão, ou ao recomeçar do zero.',
      ];
      // a repetida fica sem uso: só aparece onde já estava escolhida
      const ids = ContasIa.lista(c, ia).filter(i => i === escolhida || !lidas?.get(i)?.repetida);
      const opcoes: [string, string][] = [
        ['', `Padrão (${nome(ContasIa.padrao(c, ia))})`],
        ...ids.map((i): [string, string] => [i, nome(i)]),
      ];
      const escolheu = (e: Event) => {
        const conta = (e.target as HTMLSelectElement).value;
        const novo = nome(conta || ContasIa.padrao(c, ia));
        o.escolher(x.caminho, conta, k, () => `${x.nome} usa ${novo} a partir da próxima conversa.`);
      };
      return linha(
        [x.nome, daqui && etiqueta('aberto agora', 'claro')],
        frases.filter(Boolean).join(' '),
        seletor(opcoes, escolhida, escolheu, { 'data-k': k, 'aria-label': `Conta do ${curto} em ${x.nome}` }),
      );
    }

    ponte.aoProjetos?.(l => {
      const novos = (l ?? []).map(({ nome, caminho }) => ({ nome, caminho }));
      if (JSON.stringify(novos) === JSON.stringify(lista)) return;
      lista = novos;
      o.mudou();
    });
    // o estado chega a toda hora: só o que muda a conta redesenha
    let doEstado = '';
    ponte.aoEstado?.(e => {
      entrando = (e.avulsos ?? []).filter(a => a.vivo && a.comando).map(a => a.conta);
      const resumo = JSON.stringify([e.caminho, e.projeto, e.missoes.map(m => [m.codigo, m.aberta, m.contas])]);
      if (resumo === doEstado) return;
      doEstado = resumo;
      [aqui, missoes] = [{ nome: e.projeto, caminho: e.caminho }, e.missoes];
      o.mudou();
    });

    return {
      aqui: () => aqui,
      loginAberto: (conta: string) => entrando.includes(conta),
      /** O nome do projeto desta pasta, que no cadastro das contas está em minúsculas. */
      nome: (caminho: string) =>
        lista.find(x => igual(x.caminho, caminho))?.nome ?? caminho.split(/[\\/]/).filter(Boolean).at(-1) ?? caminho,
      /** null: não há projeto nenhum. */
      cartao(c: Config | null, lidas: ContasLidas | null) {
        const todos = [...(aqui ? [aqui] : []), ...lista.filter(x => !igual(x.caminho, aqui?.caminho))];
        if (!todos.length) return null;
        const frase =
          'Escolha pelo assunto do projeto, não pelo limite. Orquestrador, ajudantes e terminais seguem a do projeto.';
        const el = cartao(TITULO, { frase }, ...todos.map(x => linhaDe(x, c, lidas)));
        el.dataset.ajuste = TITULO;
        return el;
      },
    };
  }

  return { criar, TITULO };
})();
