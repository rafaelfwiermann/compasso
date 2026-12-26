// A Home: a lista de projetos, a primeira vez e o que o compasso vai gravar numa pasta nova. Quem lê, abre e grava é o lado
// principal; a tela nunca manda caminho de pasta. Script comum (sem import), depois de clique-inteiro.js e barra.js; os estilos estão em home.css.

type ProjetoTela = import('../comum/projetos').ProjetoTela;
type PastaNova = import('../comum/projetos').PastaNova;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o home-pagina.js
const Home = (() => {
  const BUSCA_ACIMA = 8; // com menos, a lista inteira cabe na tela
  const PRAZO_MS = 75000; // o lado principal desiste de abrir um projeto em 60 s
  const REABRIR = 'O compasso que está rodando é antigo e não tem a lista de projetos. Feche e abra o compasso.';

  /** "agora", "há 12 min", "ontem", "há 3 dias", "há 2 semanas"; '' se não se sabe. Pura. */
  function haQuanto(desde: string, agora = Date.now()): string {
    const min = Math.floor((agora - Date.parse(desde)) / 60000);
    if (Number.isNaN(min)) return '';
    if (min < 1) return 'agora';
    if (min < 1440) return `há ${duracao(min)}`;
    const dias = Math.floor(min / 1440);
    const de = (n: number, um: string, varios: string) => `há ${n} ${n === 1 ? um : varios}`;
    if (dias < 7) return dias === 1 ? 'ontem' : `há ${dias} dias`;
    if (dias < 30) return de(Math.floor(dias / 7), 'semana', 'semanas');
    return dias < 365 ? de(Math.floor(dias / 30), 'mês', 'meses') : de(Math.floor(dias / 365), 'ano', 'anos');
  }

  const simples = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();

  /** As listas, na ordem da tela. A ordem de uso já vem do servidor; com busca, uma lista só. Pura. */
  function listas(projetos: ProjetoTela[], busca: string): { titulo: string; itens: ProjetoTela[] }[] {
    const b = simples(busca.trim());
    const da = projetos.filter(p => p.daUltimaVez);
    const todas =
      b || !da.length
        ? [{ titulo: '', itens: projetos.filter(p => simples(`${p.nome} ${p.caminho}`).includes(b)) }]
        : [
            { titulo: 'Abertos da última vez', itens: da },
            { titulo: 'Outros projetos', itens: projetos.filter(p => !p.daUltimaVez) },
          ];
    return todas.filter(l => l.itens.length);
  }

  /** A frase do alto. "Nada rodando" só quando se sabe de todos. Pura. */
  function resumo(projetos: ProjetoTela[]): string {
    const soma = (de: 'vivos' | 'trabalham' | 'precisam') => projetos.reduce((n, p) => n + (p.contas?.[de] ?? 0), 0);
    const [precisam, trabalham] = [soma('precisam'), soma('trabalham')];
    const frase = [precisam && quantosEm(precisam, 'precisa'), trabalham && quantosEm(trabalham, 'trabalhando')]
      .filter(Boolean)
      .join(' · ');
    if (frase) return `${frase}.`;
    if (soma('vivos')) return 'Ninguém trabalhando agora.';
    return projetos.every(p => p.contas) ? 'Nada rodando.' : 'Clique num projeto para abrir.';
  }

  /** Por que a pasta não serve agora: a etiqueta e o que fazer. */
  const MOTIVO: Record<Exclude<ProjetoTela['pasta'], ''>, [etiqueta: string, frase: string]> = {
    sumiu: ['pasta não encontrada', 'A pasta não está mais aqui. Se ela mudou de lugar, clique em Procurar.'],
    sem_acesso: [
      'sem acesso',
      'O Windows não deixou ler esta pasta. Confira a sua permissão nela e clique para tentar de novo.',
    ],
    fora_do_ar: [
      'fora do ar',
      'O disco ou a rede desta pasta está desligado. Quando voltar, clique para tentar de novo.',
    ],
  };

  const PARA_QUE = new Map([
    ['.mcp.json', 'Liga o Claude deste projeto ao compasso.'],
    ['.claude\\settings.local.json', 'Libera essa ligação, para o Claude não perguntar a cada vez.'],
    ['.compasso\\', 'As missões e o histórico deste projeto.'],
    ['.nucleo\\', 'O histórico da versão antiga. Vai para .compasso\\legado.'],
  ]);
  /** O que se diz de cada arquivo que o compasso vai gravar. Pura. */
  function gravacao({ arquivo, como }: PastaNova['grava'][number]) {
    const pasta = arquivo.endsWith('\\');
    return {
      como: {
        cria: pasta ? 'pasta nova' : 'arquivo novo',
        acrescenta: 'já existe: só acrescenta',
        move: 'muda de lugar',
      }[como],
      frase: PARA_QUE.get(arquivo) ?? 'O compasso precisa dele para trabalhar neste projeto.',
    };
  }

  function criar(raiz: HTMLElement, ponte: PonteTela) {
    const { h, icone, botao, botaoIcone, etiqueta, cabecalho } = Pecas;
    let projetos: ProjetoTela[] | null | undefined = ponte.lerProjetos ? undefined : null; // undefined: ainda não veio
    let nova: PastaNova | null = null;
    /** O pedido do dono sem resposta ainda; ws '' é o da pasta nova. */
    let pedido: { oque: 'abrir' | 'procurar' | 'esquecer' | 'gravar' | 'fechar'; ws: string; nome: string } | null =
      null;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    let desenhado = '';

    // ---------- o que fica na página; só a lista e a pasta nova são refeitas, e a busca não perde o cursor
    const frase = h('span');
    const abrirPasta = () =>
      botao('Abrir pasta', escolher, 'forte', { 'data-k': 'abrir-pasta', class: 'home-abrir' }, 'pasta');
    const topo = cabecalho('Projetos', frase, abrirPasta());
    const vazia = h(
      'div',
      { class: 'home-vazia' },
      h('h1', { tabindex: '-1' }, 'Vamos começar'),
      h('p', { class: 'p-suave' }, 'Abra a pasta de um projeto. Ela pode já ter arquivos ou estar vazia.'),
      abrirPasta(),
    );
    const recado = h('p', { class: 'p-suave', role: 'status' });
    const erro = h('p', { class: 'p-erro home-erro', role: 'alert' });
    const fala = h('p', { class: 'oculto', role: 'status' });
    const busca = h('input', {
      type: 'search',
      'aria-label': 'Buscar projeto',
      oninput: () => {
        desenhar();
        const n = lista.querySelectorAll('.home-linha').length;
        fala.textContent = busca.value.trim() ? `${n} ${n === 1 ? 'projeto' : 'projetos'}` : '';
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          busca.value = '';
          desenhar();
        } else if (e.key === 'Enter') lista.querySelector<HTMLElement>('button.home-linha')?.click();
      },
    });
    const caixaBusca = h('div', { class: 'config-busca home-busca' }, icone('busca', 14), busca);
    const lista = h('div', { class: 'home-listas' });
    const pagina = h('div', { class: 'home-nova' });
    raiz.replaceChildren(
      h('div', { class: 'home-coluna' }, topo, vazia, recado, erro, caixaBusca, lista, pagina, fala),
    );

    // ---------- pedidos
    function pedir(p: NonNullable<typeof pedido>, mandar: () => void) {
      if (pedido?.oque === 'abrir' || pedido?.oque === 'gravar') return; // um por vez: o segundo clique abriria outro
      // o segundo clique não acharia o projeto, ou pediria outra vez a mesma coisa
      if (['esquecer', 'fechar'].includes(p.oque) && pedido?.oque === p.oque && pedido.ws === p.ws) return;
      soltar();
      pedido = p;
      erro.textContent = '';
      if (p.oque === 'abrir' || p.oque === 'gravar') {
        fala.textContent = `Abrindo ${p.nome}…`;
        prazo = setTimeout(() => recusar(`${p.nome} não abriu a tempo. Tente de novo.`, p.ws), PRAZO_MS);
      }
      desenhar();
      mandar();
    }
    function soltar() {
      clearTimeout(prazo);
      pedido = null;
      fala.textContent = '';
    }
    /** ws: de que projeto era o pedido. O do dono só solta com a recusa dele, e não com a de outro. */
    function recusar(mensagem: string, ws: string) {
      if (pedido?.ws === ws) soltar();
      escreverErro(mensagem);
    }
    const escreverErro = semCortarClique((mensagem: string) => {
      erro.textContent = mensagem; // a frase empurra a lista para baixo
      desenhar();
    });
    function escolher() {
      if (pedido?.oque === 'abrir') return;
      soltar();
      erro.textContent = '';
      desenhar();
      ponte.escolherProjeto?.();
    }

    // ---------- a lista
    function contas(p: ProjetoTela) {
      const conta = (n: number, v: 'precisa' | 'trabalhando') =>
        n > 0 && h('span', { class: 'home-conta' }, icone(v, 14, `sit-${v}`), quantosEm(n, v));
      const espera = pedido?.ws === p.ws && { abrir: 'abrindo…', fechar: 'fechando…' }[pedido.oque as string];
      const parados = p.contas?.parados ?? 0;
      return h(
        'span',
        { class: 'home-estado' },
        espera
          ? h('span', { class: 'home-conta' }, icone('abrindo', 14, 'sit-abrindo'), espera)
          : p.contas && [
              conta(p.contas.precisam, 'precisa'),
              conta(p.contas.trabalham, 'trabalhando'),
              parados > 0 &&
                h(
                  'span',
                  { class: 'home-conta', title: 'Com o processo aberto, sem trabalhar' },
                  icone('parado', 14, 'sit-parado'),
                  `${parados} ${parados === 1 ? 'aberto' : 'abertos'}`,
                ),
            ],
      );
    }
    /** O × da aba que não existe mais: fecha, ou pergunta se há alguém no meio de algo. */
    function fechar({ ws, nome }: ProjetoTela) {
      return botaoIcone(
        'fechar',
        `Fechar ${nome}`,
        () => pedir({ oque: 'fechar', ws, nome }, () => ponte.fecharProjeto?.(ws, 'perguntar')),
        { 'data-k': `fechar ${ws}` },
      );
    }
    function linha(p: ProjetoTela) {
      const { ws, nome } = p;
      const [motivo, oque] = p.pasta ? MOTIVO[p.pasta] : ['', p.erro];
      const texto = h(
        'span',
        { class: 'home-texto' },
        h(
          'span',
          { class: 'home-nome' },
          h('b', { title: nome }, nome),
          p.aba && etiqueta('aberto'),
          motivo && etiqueta(motivo),
        ),
        h('span', { class: 'home-pasta', title: p.caminho }, p.caminho),
        oque && h('span', { class: 'home-motivo' }, oque),
      );
      const classe = `home-linha${p.pasta ? ' sem-pasta' : ''}`;
      if (p.pasta === 'sumiu')
        return h(
          'li',
          { class: classe, 'data-ws': ws },
          icone('pasta', 16),
          texto,
          h(
            'div',
            { class: 'p-acoes' },
            botao('Procurar', () => pedir({ oque: 'procurar', ws, nome }, () => ponte.procurarProjeto?.(ws)), '', {
              'data-k': `procurar ${ws}`,
              'aria-label': `Procurar a pasta de ${nome}`,
            }),
            botao(
              'Tirar da lista',
              () => pedir({ oque: 'esquecer', ws, nome }, () => ponte.esquecerProjeto?.(ws)),
              'liso',
              { 'data-k': `tirar ${ws}`, 'aria-label': `Tirar ${nome} da lista` },
            ),
          ),
        );
      return h(
        'li',
        { 'data-ws': ws, class: p.mantido && 'home-mantido' },
        h(
          'button',
          {
            type: 'button',
            class: classe,
            'data-k': ws,
            'aria-disabled': pedido?.oque === 'abrir' && pedido.ws === ws && 'true',
            onclick: () => pedir({ oque: 'abrir', ws, nome }, () => ponte.irProjeto?.(ws)),
          },
          icone('pasta', 16),
          texto,
          contas(p),
          h('span', { class: 'home-uso' }, haQuanto(p.usadoEm)),
        ),
        p.mantido && fechar(p),
      );
    }

    // ---------- a pasta nova
    function paginaNova(n: PastaNova) {
      const esperando = pedido?.oque === 'gravar';
      return [
        cabecalho(n.nome, n.caminho),
        Pecas.cartao(
          'O compasso vai gravar nesta pasta',
          { id: 'home-grava' },
          n.grava.map(g => {
            const { como, frase } = gravacao(g);
            return h(
              'div',
              { class: 'p-linha' },
              h(
                'div',
                { class: 'p-texto' },
                h('div', { class: 'p-titulo' }, h('code', null, g.arquivo)),
                h('p', { class: 'p-ajuda' }, frase),
              ),
              h('div', { class: 'p-controle' }, etiqueta(como)),
            );
          }),
        ),
        h(
          'p',
          { class: 'p-ajuda home-nota' },
          'O que já está nesses arquivos fica como está. No Git ou no SVN da equipe, eles podem aparecer como novos ou alterados.',
        ),
        h(
          'div',
          { class: 'p-acoes' },
          botao(
            esperando ? 'Abrindo…' : 'Gravar e abrir',
            () => pedir({ oque: 'gravar', ws: '', nome: n.nome }, () => ponte.gravarProjeto?.(n.n)),
            'forte',
            { 'data-k': 'gravar', 'aria-describedby': 'home-grava', 'aria-disabled': esperando && 'true' },
          ),
          !esperando && botao('Cancelar', () => trocarNova(null), 'liso', { 'data-k': 'cancelar-nova' }),
        ),
      ];
    }
    function trocarNova(p: PastaNova | null) {
      if (pedido?.oque === 'gravar') soltar();
      erro.textContent = '';
      nova = p;
      desenhar();
      if (p) achar('gravar')?.focus();
    }

    // ---------- desenhar
    const visivel = (el: Element) => !el.closest('[hidden]');
    const achar = (k: string) =>
      [...raiz.querySelectorAll<HTMLElement>('[data-k]')].find(b => b.dataset.k === k && visivel(b));

    function desenhar() {
      const ls = listas(projetos ?? [], (projetos?.length ?? 0) > BUSCA_ACIMA ? busca.value : '');
      const tempos = ls.flatMap(l => l.itens.map(p => haQuanto(p.usadoEm)));
      const json = JSON.stringify([
        projetos === undefined,
        projetos === null,
        ls,
        projetos?.length,
        tempos,
        nova,
        pedido,
      ]);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;

      const foco = document.activeElement as HTMLElement | null;
      const comFoco = raiz.contains(foco);
      const linhaDoFoco = foco?.closest<HTMLElement>('[data-ws]')?.dataset.ws;
      const lugar = [...lista.querySelectorAll<HTMLElement>('[data-ws]')].findIndex(l => l.dataset.ws === linhaDoFoco);

      const naLista = !nova && !!projetos?.length;
      topo.hidden = lista.hidden = !naLista;
      caixaBusca.hidden = !naLista || projetos!.length <= BUSCA_ACIMA;
      vazia.hidden = !!nova || projetos?.length !== 0;
      recado.hidden = !!nova || !!projetos;
      recado.textContent = projetos === null ? REABRIR : 'Procurando os projetos…';
      pagina.hidden = !nova;
      if (projetos?.length) {
        frase.textContent = resumo(projetos);
        busca.placeholder = `Buscar em ${projetos.length} projetos`;
      }
      redesenhar(raiz, () => {
        pagina.replaceChildren(...(nova ? paginaNova(nova) : []));
        lista.replaceChildren(
          ...ls.map(l =>
            h(
              'section',
              { 'aria-label': l.titulo || 'Projetos' },
              l.titulo && h('h2', null, l.titulo),
              h('ul', { class: 'home-lista' }, l.itens.map(linha)),
            ),
          ),
          ...(ls.length ? [] : [h('p', { class: 'p-suave' }, `Nenhum projeto com “${busca.value.trim()}”.`)]),
        );
      });
      if (comFoco) acudirFoco(linhaDoFoco, lugar);
    }
    /** O que tinha o teclado sumiu: vai ao mesmo projeto, ao que ficou no lugar dele ou a "Abrir pasta". */
    function acudirFoco(ws: string | undefined, lugar: number) {
      const agora = document.activeElement;
      if (agora && raiz.contains(agora) && visivel(agora)) return;
      const linhas = [...lista.querySelectorAll<HTMLElement>('[data-ws]')];
      const l = ws && (linhas.find(x => x.dataset.ws === ws) ?? linhas[lugar] ?? linhas.at(-1));
      ((l && visivel(l) && l.querySelector('button')) || achar('abrir-pasta'))?.focus();
    }

    // ---------- o que chega
    const receberProjetos = semCortarClique((novos: ProjetoTela[] | null) => {
      const primeira = projetos === undefined;
      projetos = novos;
      const p = pedido;
      const agora = novos?.find(x => x.ws === p?.ws);
      const [achou, saiu] = [p?.oque === 'procurar' && agora?.pasta === '', p?.oque === 'esquecer' && !agora];
      if (achou || saiu || (p?.oque === 'fechar' && !agora?.mantido)) soltar();
      desenhar();
      if (achou) avisar(`${p!.nome} está na lista de novo, com as missões e o histórico.`);
      if (saiu) avisar(`${p!.nome} saiu da lista. Nenhum arquivo foi apagado.`);
      if (primeira && document.activeElement === document.body) focar();
    });
    ponte.aoProjetos?.(receberProjetos);
    const receberAbas = semCortarClique((abas: AbaProjeto[]) => {
      // abriu: a aba dele chegou, à vista ou não (o dono pode ter ido a outra enquanto isso)
      if (pedido?.oque !== 'abrir' || !abas.some(a => a.ws === pedido!.ws)) return;
      soltar();
      desenhar();
    });
    ponte.aoAbas?.(receberAbas);
    ponte.aoAbrindo?.(ws => {
      const p = projetos?.find(x => x.ws === ws);
      if (p) pedir({ oque: 'abrir', ws, nome: p.nome }, () => {}); // o lado principal já está abrindo
    });
    ponte.aoPastaNova?.(trocarNova);
    ponte.aoFechando?.(() => {
      if (pedido?.oque !== 'fechar') return; // a pergunta está na tela: quem fala agora é ela
      soltar();
      desenhar();
    });

    raiz.addEventListener('keydown', e => {
      const passo = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!passo || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      const foco = document.activeElement;
      const linhas = [...lista.querySelectorAll<HTMLElement>('[data-ws]')];
      const i = linhas.findIndex(l => l.contains(foco));
      if (i < 0 && foco !== busca) return;
      e.preventDefault();
      if (i + passo < 0) return caixaBusca.hidden ? undefined : busca.focus();
      linhas[Math.min(linhas.length - 1, i + passo)]?.querySelector('button')?.focus();
    });

    function focar() {
      [...raiz.querySelectorAll('h1')].find(visivel)?.focus();
    }
    desenhar();
    ponte.lerProjetos?.();
    return {
      focar,
      /** O lado principal recusou um pedido: a frase fica na página até o próximo. */
      recusar,
      passarTempo: semCortarClique<void>(desenhar),
    };
  }

  return { haQuanto, listas, resumo, gravacao, MOTIVO, criar };
})();
