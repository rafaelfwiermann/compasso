// A página "Times" das Configurações (config.ts): a lista, a proposta de um agente e apagar. Criar e editar é do
// time-editor.ts; as contas, do times-regras.ts. Quem confere e guarda é o servidor. Nada aqui abre janela: o campo de dizer
// não a uma proposta é o mesmo das outras. Script comum (sem import), depois deles e de pergunta-ok.js.

type PropostaTime = import('../comum/times').PropostaTime;
interface AcoesTimes {
  pedir: PedirTimes;
  /** Leva ao Início com o time escolhido. ancora: o botão clicado. */
  usar(i: ItemTime, ancora: HTMLElement): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigTimes = (() => {
  type Vista = { tela: 'lista' } | { tela: 'editor' } | { tela: 'proposta'; chave: string };

  const ID = 'times';
  const CHAVE = 'compasso.config.time'; // o que estava aberto: volta depois da recarga
  const LISTA = 'Seus times';
  const R = TimesRegras;
  const categoria: CategoriaConfig = {
    id: ID,
    grupo: 'Missões',
    nome: 'Times',
    curta: 'quem trabalha junto',
    icone: 'times',
    frase:
      'Quem trabalha junto num trabalho que se repete, cada um com a sua parte, a sua IA e o seu modelo. Se um tem de ' +
      'esperar o outro, passo a passo, use um workflow.',
    oculta: true, // até o servidor mostrar que os tem
    ajustes: [[LISTA, 'time membros modelo esforço skills mcps criar novo editar duplicar apagar proposta aprovar']],
  };

  /** aoAparecer: a categoria passou a existir (false) ou sumiu (true). naFrente: esta página está à vista. */
  function criar(
    { pedir, usar }: AcoesTimes,
    aoAparecer: (sumiu: boolean) => void,
    avisar: (texto: string) => void,
    naFrente: () => boolean,
  ) {
    const { h, icone, botao, cabecalho, etiqueta } = Pecas;
    let lista: ListaTimes | null = null;
    let missoes: MissaoTela[] = [];
    let leitura = 0; // só a última vale
    let lendo = false;
    let ocupado = ''; // o pedido em curso
    let erro = '';
    let recado: { texto: string; acao?: HTMLElement } | null = null;
    let paraEditar = ''; // de editar, até a leitura chegar
    let procurada: { missao: string; p: PerguntaTela } | null = null; // de verPergunta, até a leitura chegar

    const editor = TimeEditor.criar({
      pedir,
      lista: () => lista,
      reler: () => ler(),
      mostrar: () => irPara({ tela: 'editor' }, false),
      avista: () => vista.tela === 'editor' && naFrente(),
      avisar(texto) {
        avisar(texto);
        desenhar(); // a lista mostra o rascunho
      },
      salvou(nome) {
        // quem saiu antes da resposta não é levado de volta
        if (vista.tela === 'editor') {
          irPara({ tela: 'lista' });
          recado = { texto: `"${nome}" salvo. Vale na próxima vez que você usar.` };
        }
        void ler();
      },
      descartou(nome, desfazer) {
        irPara({ tela: 'lista' });
        const acao = botao('Desfazer', desfazer, '', { 'data-k': 'desdescartar' });
        recado = { texto: `Descartei o que não estava salvo em "${nome}".`, acao };
        desenhar();
      },
    });
    let vista: Vista = lerVista();

    function lerVista(): Vista {
      try {
        const v = JSON.parse(window.sessionStorage.getItem(CHAVE) ?? '') as Vista;
        if (v.tela === 'editor' || (v.tela === 'proposta' && typeof v.chave === 'string')) return v;
      } catch {
        /* nada guardado: a lista */
      }
      return { tela: 'lista' };
    }
    function irPara(v: Vista, focar = true) {
      vista = v;
      erro = '';
      recado = null;
      window.sessionStorage.setItem(CHAVE, JSON.stringify(v));
      desenhar();
      if (focar) pagina.querySelector<HTMLElement>('h1')?.focus();
      pagina.closest('.config-conteudo')?.scrollTo(0, 0);
    }
    const proposta = () => {
      const v = vista;
      return v.tela === 'proposta' ? lista?.propostas.find(p => p.chave === v.chave) : undefined;
    };

    // ---------- pedidos
    /** Devolve se leu. */
    async function ler(): Promise<boolean> {
      const vez = ++leitura;
      lendo = true;
      const r = await pedir({ tipo: 'ler' });
      if (vez !== leitura) return !!r && 'lista' in r;
      lendo = false;
      const some = !r;
      if (r && 'lista' in r) {
        const primeira = !lista;
        lista = r.lista;
        if (primeira) editor.desenhar(); // ele se desenhou sem as skills nem o projeto
        achar();
      } else if (r && 'erro' in r) erro = r.erro;
      const mudou = categoria.oculta !== some;
      categoria.oculta = some;
      // "Ver o time" com um servidor de antes desta página
      if (some && procurada) avisar('Este compasso ainda não mostra o time: feche e abra o app.');
      if (some) procurada = null;
      desenhar();
      if (mudou || some) aoAparecer(some);
      return !!r && 'lista' in r;
    }
    /** O que estava aberto pode ter saído, e a pergunta clicada diz qual abrir. */
    function achar() {
      if (paraEditar) {
        const i = lista!.itens.find(x => x.chave === paraEditar);
        paraEditar = '';
        if (i) return editor.editar(i);
        irPara({ tela: 'lista' });
        erro = 'Esse time não está mais aqui. Veja a lista.';
      } else if (procurada) {
        const { missao, p } = procurada;
        procurada = null;
        const dela = lista!.propostas.find(x => x.missao === missao && x.pergunta === p.codigo);
        if (dela) return irPara({ tela: 'proposta', chave: dela.chave });
        irPara({ tela: 'lista' });
        erro = `A ${p.codigo} fala de um time que já foi decidido, mudou ou saiu. Veja a lista.`;
      } else if (vista.tela === 'proposta' && !proposta()) {
        const antes = { recado, erro };
        irPara({ tela: 'lista' });
        ({ recado, erro } = antes);
        if (!recado && !erro) recado = { texto: 'Essa proposta já foi decidida.' };
      }
    }
    /** Faz o pedido com o botão esperando. Devolve por que não valeu; '' se valeu. O que mudou por fora é lido de novo. */
    async function fazer(p: PedidoTimes): Promise<string> {
      ocupado = p.tipo;
      erro = '';
      recado = null;
      desenhar();
      const r = await pedir(p);
      ocupado = '';
      erro = !r ? 'Nada respondeu: feche e abra o compasso.' : 'erro' in r ? r.erro : '';
      if (r && 'erro' in r && r.mudou) void ler();
      desenhar();
      return erro;
    }

    // ---------- ações
    async function apagar(i: ItemTime) {
      const { chave, versao } = i;
      if (ocupado || (await fazer({ tipo: 'apagar', chave, versao }))) return;
      const desfazer = async () => {
        if (ocupado || (await fazer({ tipo: 'desfazer', chave, versao }))) return;
        recado = { texto: `"${i.time.nome}" voltou.` };
        await ler();
        pagina.querySelector<HTMLElement>('h1')?.focus();
      };
      const acao = botao('Desfazer', () => void desfazer(), '', { 'data-k': 'desapagar' });
      recado = { texto: `"${i.time.nome || chave}" apagado.`, acao };
      await ler();
      acao.focus();
    }
    async function decidir(p: PropostaTime, ok: boolean, resposta = ''): Promise<string> {
      const { chave, versao, versaoAtual } = p;
      const recusa = await fazer({ tipo: 'proposta', chave, versao, versaoAtual, ok, resposta });
      if (recusa) return recusa;
      irPara({ tela: 'lista' });
      recado = { texto: ok ? `"${p.time.nome}" aprovado. Já vale.` : 'Proposta recusada.' };
      void ler();
      return '';
    }
    const ondeNao = (p: PropostaTime) => `time ${p.chave}`;
    const deNao = (p: PropostaTime) => ({ missao: p.missao, codigo: p.pergunta });
    function recusar(p: PropostaTime) {
      if (ocupado) return;
      PerguntaOk.campoNao(
        ondeNao(p),
        deNao(p),
        {
          acao: 'Recusar',
          ajuda:
            `"${p.time.nome}" sai daqui e não passa a valer. Se você escrever, o orquestrador lê e pode propor de ` +
            'novo. Em branco, o assunto termina aqui.',
        },
        resposta => decidir(p, false, resposta),
        () => {
          desenhar();
          pagina.querySelector<HTMLElement>('[data-k="recusar"]')?.focus();
        },
      );
      desenhar();
      pagina.querySelector<HTMLElement>('textarea')?.focus();
    }

    // ---------- o que se desenha
    const voltar = () => irPara({ tela: 'lista' });
    const caminho = (nome: string) =>
      h(
        'nav',
        { class: 'config-caminho', 'aria-label': 'Caminho' },
        h('button', { type: 'button', 'data-k': 'voltar', onclick: voltar }, categoria.nome),
        ' › ',
        h('span', { 'aria-current': 'page' }, nome),
      );
    const recadoDe = () =>
      recado && h('div', { class: 'wf-recado', role: 'status' }, h('span', null, recado.texto), recado.acao);
    const falhas = () => [
      erro && h('p', { class: 'p-erro wf-texto', role: 'alert' }, erro),
      lista?.falha && h('p', { class: 'p-erro wf-texto', role: 'alert' }, `Alguma coisa não foi lida. ${lista.falha}`),
    ];
    const onde = (t: TimeTela) =>
      t.projeto &&
      etiqueta(
        `só em ${t.projeto
          .replace(/[\\/]+$/, '')
          .split(/[\\/]/)
          .pop()}`,
      );

    function menu(i: ItemTime) {
      const botaoMais: HTMLButtonElement = h(
        'button',
        {
          type: 'button',
          class: 'p-botao-icone',
          'data-k': `mais:${i.chave}`,
          title: 'Mais ações',
          'aria-label': `Mais ações de ${i.time.nome || i.chave}`,
          'aria-haspopup': 'menu',
          onclick: () =>
            Pecas.menu(botaoMais, [
              ...(i.time.membros.length
                ? [{ texto: 'Duplicar', icone: 'duplicar' as const, fazer: () => editor.duplicar(i.time) }]
                : []),
              // sem versão, o servidor não leu o arquivo, e não teria como guardar a cópia
              ...(i.versao ? [{ texto: 'Apagar', icone: 'apagar' as const, fazer: () => void apagar(i) }] : []),
            ]),
        },
        h('span', { 'aria-hidden': 'true' }, '⋯'),
      );
      return botaoMais;
    }

    /** Na Home, o projeto se escolhe no clique; num projeto, só os que valem nele. */
    const daParaUsar = (i: ItemTime) =>
      lista!.comeca && !!ponte.criarMissaoTime && !i.erro && (i.aqui || !lista!.projeto);
    function linha(i: ItemTime): HTMLElement {
      const t = i.time;
      const nome = t.nome || i.chave;
      return h(
        'li',
        { class: 'wf-linha' },
        h(
          'div',
          null,
          h('h3', null, h('span', null, nome), onde(t)),
          t.serve && h('p', { class: 'wf-texto' }, t.serve),
          h(
            'div',
            { class: 'time-membros' },
            t.membros.map(m =>
              h(
                'span',
                {
                  class: m.depois && 'p-suave',
                  title: `${m.nome}: ${TimeMembro.com(m.cli, m)}${m.depois ? ', entra depois' : ''}`,
                },
                icone(m.cli as 'claude', 14),
                m.nome,
                m.depois && h('span', { class: 'oculto' }, ', entra depois'),
              ),
            ),
          ),
          i.erro
            ? h('p', { class: 'p-erro wf-texto' }, `Com erro: ${i.erro}`)
            : h('p', { class: 'p-ajuda' }, R.gasto(t.membros, lista!.tokens)),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          daParaUsar(i) &&
            botao(
              'Usar',
              e => usar(i, e.currentTarget as HTMLElement),
              '',
              { 'data-k': `usar:${i.chave}`, 'aria-label': `Usar ${nome}` },
              'usar',
            ),
          t.membros.length > 0 &&
            botao('Editar', () => editor.editar(i), 'liso', {
              'data-k': `editar:${i.chave}`,
              'aria-label': `Editar ${nome}`,
            }),
          menu(i),
        ),
      );
    }

    function linhaProposta(p: PropostaTime): HTMLElement {
      return h(
        'li',
        { class: 'wf-linha' },
        h(
          'div',
          null,
          h('h3', null, h('span', null, p.time.nome), etiqueta(p.versaoAtual ? 'mudança' : 'novo'), onde(p.time)),
          h('p', { class: 'p-ajuda' }, R.gasto(p.time.membros, lista!.tokens)),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          botao('Ver o time', () => irPara({ tela: 'proposta', chave: p.chave }), '', {
            'data-k': `ver:${p.chave}`,
            'aria-label': `Ver o time ${p.time.nome}`,
          }),
        ),
      );
    }

    function telaLista(l: ListaTimes): FilhoPeca {
      const rascunho = editor.rascunho();
      const vazia = !l.itens.length && !l.propostas.length;
      const placa = (titulo: string, ajuda: string, itens: HTMLElement[]) =>
        itens.length > 0 && Pecas.cartao(titulo, { frase: ajuda }, h('ul', { class: 'wf-lista' }, itens));
      return [
        cabecalho(
          categoria.nome,
          categoria.frase,
          botao('Novo time', editor.novo, 'forte', { 'data-k': 'novo' }, 'mais'),
        ),
        falhas(),
        recadoDe(),
        rascunho &&
          (editor.salvando()
            ? h('p', { class: 'config-estado', role: 'status' }, `Salvando "${rascunho}"…`)
            : h(
                'div',
                { class: 'p-caixa wf-ed-rascunho' },
                h('div', null, h('b', null, `Rascunho por salvar: "${rascunho}"`)),
                h('div', { class: 'p-acoes' }, botao('Continuar', editor.continuar, '', { 'data-k': 'continuar' })),
              )),
        placa(
          'Esperando o seu ok',
          'Um agente propôs. Só passa a valer se você aprovar.',
          l.propostas.map(linhaProposta),
        ),
        vazia &&
          h(
            'div',
            { class: 'p-caixa wf-vazia' },
            h('h2', null, 'Você ainda não tem times'),
            h(
              'p',
              { class: 'p-ajuda' },
              'Crie um em "Novo time" ou peça ao orquestrador na conversa. O exemplo "Criar um site" vem preenchido: mude o ' +
                'que quiser e salve.',
            ),
            l.exemplo &&
              h(
                'div',
                { class: 'wf-acoes' },
                botao('Começar pelo exemplo', () => editor.exemplo(l.exemplo!), '', { 'data-k': 'exemplo' }),
              ),
          ),
        placa('', '', l.itens.map(linha)),
      ];
    }

    function telaProposta(p: PropostaTime): FilhoPeca {
      const t = p.time;
      const atual = lista!.itens.find(i => i.chave === p.chave);
      const missao = missoes.find(m => m.codigo === p.missao);
      const agente = !p.quem ? 'Um agente' : `O ${p.quem[0] === 'O' ? 'orquestrador' : 'ajudante'} ${p.quem}`;
      const quem = missao
        ? `${agente} da missão "${missao.nome}" propôs`
        : `${agente} propôs, em outro projeto ou missão`;
      const muda = atual && p.versaoAtual ? R.mudancas(atual.time, t) : [];
      const props = (k: string) => ({ 'data-k': k, 'aria-disabled': ocupado === 'proposta' && 'true' });
      const nao = PerguntaOk.campoAberto(ondeNao(p), deNao(p));
      const membro = (m: MembroTela) =>
        h(
          'li',
          { class: 'wf-passo' },
          icone(m.cli as 'claude', 16),
          h(
            'div',
            null,
            h('h3', null, h('span', null, m.nome), m.depois && etiqueta('entra depois')),
            h('p', { class: 'wf-texto' }, m.faz),
            h(
              'p',
              { class: 'p-ajuda wf-texto' },
              [
                TimeMembro.com(m.cli, m),
                m.muda.length ? `muda ${m.muda.join(', ')}` : 'só lê',
                m.skills.length && `skills: ${m.skills.join(', ')}`,
                m.mcps.length && `MCPs: ${m.mcps.join(', ')}`,
                m.agente && `agente ${m.agente}`,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            lista!.desligadas[m.cli] && h('p', { class: 'p-erro' }, lista!.desligadas[m.cli]),
          ),
        );
      return [
        caminho(t.nome),
        cabecalho(
          t.nome,
          `${quem}${p.versaoAtual ? ' uma mudança' : ''} · ainda não vale · ${R.gasto(t.membros, lista!.tokens)}`,
        ),
        recadoDe(),
        p.erro && h('p', { class: 'p-erro wf-texto' }, p.erro),
        muda.length > 0 &&
          Pecas.cartao(
            'O que muda',
            {},
            muda.map(x => h('p', { class: 'wf-texto' }, x)),
          ),
        t.serve && h('p', { class: 'wf-texto' }, t.serve),
        h('p', { class: 'p-ajuda' }, `Orquestrador: ${TimeMembro.com('claude', t.orquestrador)}.`),
        h('ul', { class: 'wf-passos' }, t.membros.map(membro)),
        h(
          'div',
          { class: 'wf-barra' },
          nao ?? [
            erro
              ? h('p', { class: 'p-erro wf-texto', role: 'alert' }, `Não valeu: ${erro}`)
              : h('p', null, p.versaoAtual ? 'O de hoje vai para o histórico.' : 'Só vale se você aprovar.'),
            h(
              'div',
              { class: 'p-acoes' },
              botao('Recusar', () => recusar(p), 'liso', props('recusar')),
              !p.erro &&
                botao(
                  ocupado === 'proposta' ? 'Enviando…' : 'Aprovar',
                  () => void (ocupado || decidir(p, true)),
                  'forte',
                  props('aprovar'),
                ),
            ),
          ],
        ),
      ];
    }

    // ---------- a página
    const pagina = h('div', { class: 'wf' });
    function conteudo(): FilhoPeca {
      if (!lista)
        return [
          cabecalho(categoria.nome, categoria.frase),
          falhas(),
          lendo
            ? h('p', { class: 'config-estado' }, 'Lendo os times…')
            : botao('Tentar de novo', reler, '', { 'data-k': 'tentar' }),
        ];
      if (vista.tela === 'editor') return [caminho(editor.nome()), editor.pagina];
      const p = proposta();
      return p ? telaProposta(p) : telaLista(lista);
    }
    function desenhar() {
      // uma leitura no meio da edição não pode tirar o cursor de onde o dono digita
      if (vista.tela === 'editor' && lista && pagina.contains(editor.pagina)) return;
      const corpo = h('div', { class: 'wf', 'data-ajuste': LISTA }, conteudo());
      redesenhar(pagina, () => pagina.replaceChildren(...corpo.childNodes));
    }
    function reler() {
      erro = '';
      void ler();
      desenhar();
    }

    // a proposta chega e sai pelas perguntas: o servidor não avisa de outro jeito
    let assunto = '';
    function estado(ms: MissaoTela[]) {
      missoes = ms;
      const agora = JSON.stringify(ms.map(m => [m.codigo, m.nome, perguntasDeBotao(m).filter(p => p.tipo === 'time')]));
      if (agora === assunto) return;
      const primeiro = !assunto;
      assunto = agora;
      if (!primeiro && lista) void ler();
    }
    let sabeOProjeto = false;
    /** A pasta desta página, '' na Home: só agora se sabe qual rascunho é dela. */
    function abrirProjeto(caminho: string) {
      if (sabeOProjeto) return;
      sabeOProjeto = true;
      editor.projeto(caminho);
      if (vista.tela === 'editor') {
        if (!editor.tem()) return irPara({ tela: 'lista' }, false);
        editor.pagina.remove(); // para o caminho no alto ganhar o nome do rascunho
      }
      desenhar();
    }
    ponte.aoEstado(e => {
      abrirProjeto(e.caminho);
      estado(e.missoes);
    });

    pagina.dataset.ajuste = LISTA;
    // a página que estava aberta antes da recarga não some enquanto o servidor não responde
    categoria.oculta = window.sessionStorage.getItem('compasso.config.categoria') !== ID || !ponte.times;
    desenhar();
    return {
      pagina: [pagina],
      ler: reler,
      projeto: abrirProjeto,
      /** O clique no menu das Configurações volta à lista; o que não foi salvo fica guardado. */
      inicio: () => vista.tela !== 'lista' && irPara({ tela: 'lista' }, false),
      /** O time de uma missão no editor. Nada é gravado aqui. */
      async guardar(missao: string) {
        const r = await pedir({ tipo: 'de-missao', missao });
        const veio = r && 'daMissao' in r ? r.daMissao : null;
        // a lista antes: é dela que saem os nomes já usados, as skills e o projeto
        if ((await ler()) && veio && lista) return editor.deMissao(veio);
        irPara({ tela: 'lista' });
        erro = r && 'erro' in r ? r.erro : 'Nada respondeu: feche e abra o compasso.';
        desenhar();
      },
      editar(chave: string) {
        paraEditar = chave;
        void ler();
      },
      verPergunta(missao: string, p: PerguntaTela) {
        procurada = { missao, p };
        void ler();
      },
    };
  }

  return { categoria, criar };
})();
