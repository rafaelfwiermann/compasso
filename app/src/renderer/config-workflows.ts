// A página "Workflows" das Configurações (config.ts): a lista, um workflow aberto, a proposta de um agente, o histórico e
// apagar. O desenho dos passos está em workflow-passos.ts; criar e editar, em workflow-editor.ts; e as contas, em
// workflow-regras.ts. Quem confere e guarda é o servidor. Script comum (sem import), depois deles e de pergunta-ok.js.

type PropostaTela = import('../comum/workflows').PropostaTela;
interface AcoesWorkflows {
  pedir: PedirWorkflows;
  /** O botão "Usar" (usar-workflow.ts). */
  usar(w: WorkflowTela): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigWorkflows = (() => {
  type Copia = import('../comum/workflows').CopiaWorkflowTela;
  type Alvo = { origem: 'dono' | 'projeto'; nome: string };
  /** O que está na página. A proposta e o item se acham de novo a cada leitura, pela origem e pelo nome. */
  type Vista =
    | { tela: 'lista' }
    | { tela: 'editor' }
    | { tela: 'item' | 'proposta'; origem: WorkflowTela['origem']; nome: string };

  const ID = 'workflows';
  const CHAVE = 'compasso.config.workflow'; // o que estava aberto: volta depois da recarga
  const LISTA = 'Seus workflows';
  const R = WorkflowRegras;
  const categoria: CategoriaConfig = {
    id: ID,
    grupo: 'Missões',
    nome: 'Workflows',
    curta: 'trabalhos que se repetem',
    icone: 'workflows',
    frase:
      'Um trabalho que se repete, escrito em passos. O orquestrador segue a ordem, entrega cada passo a um ajudante e ' +
      'espera o seu ok nas pausas.',
    oculta: true, // até o servidor mostrar que os tem
    ajustes: [[LISTA, 'passos pausa proposta aprovar recusar usar criar novo editar receita teste rápido yaml']],
  };

  /** aoAparecer: a categoria passou a existir (false) ou sumiu (true). */
  function criar({ pedir, usar }: AcoesWorkflows, aoAparecer: (sumiu: boolean) => void) {
    const { h, icone, botao, cabecalho, cartao, etiqueta } = Pecas;
    let lista: import('../comum/workflows').ListaWorkflows | null = null;
    let missoes: MissaoTela[] = [];
    let leitura = 0; // só a última vale
    let lendo = false;
    let ocupado = ''; // o pedido em curso
    let erro = '';
    let recado: { texto: string; acao?: HTMLElement } | null = null;
    let copias: Copia[] | null = null; // null: o histórico está fechado
    let verArquivo = false;
    let procurada: { missao: string; p: PerguntaTela } | null = null; // de verPergunta, até a leitura chegar

    const editor = WorkflowEditor.criar({
      pedir,
      itens: () => lista?.itens ?? [],
      reler: async () => ((await ler()) ? lista!.itens : null),
      mostrar: () => irPara({ tela: 'editor' }, false),
      salvou(origem, nome) {
        irPara({ tela: 'item', origem, nome });
        recado = { texto: 'Salvo. Vale na próxima vez que ele for usado.' };
        void ler();
      },
    });
    let vista: Vista = lerVista();

    const mesmo = (w: WorkflowTela) => 'nome' in vista && w.origem === vista.origem && w.nome === vista.nome;
    const item = () => (vista.tela === 'item' ? lista?.itens.find(mesmo) : undefined);
    const proposta = () => (vista.tela === 'proposta' ? lista?.propostas.find(mesmo) : undefined);
    const alvoDe = (w: WorkflowTela) => ({ origem: w.origem, nome: w.nome }) as Alvo;
    const doDono = (w: WorkflowTela) => w.origem !== 'compasso';

    function lerVista(): Vista {
      try {
        const v = JSON.parse(window.sessionStorage.getItem(CHAVE) ?? '');
        if (v.tela === 'editor' && editor.tem()) return { tela: 'editor' };
        if ((v.tela === 'item' || v.tela === 'proposta') && typeof v.nome === 'string') return v;
      } catch {
        /* nada guardado: a lista */
      }
      return { tela: 'lista' };
    }
    function irPara(v: Vista, focar = true) {
      vista = v;
      copias = null;
      verArquivo = false;
      erro = '';
      recado = null;
      window.sessionStorage.setItem(CHAVE, JSON.stringify(v));
      desenhar();
      if (focar) pagina.querySelector<HTMLElement>('h1')?.focus();
      pagina.closest('.config-conteudo')?.scrollTo(0, 0);
    }
    const abrir = (w: WorkflowTela, tela: 'item' | 'proposta' = 'item') =>
      irPara({ tela, origem: w.origem, nome: w.nome });

    /** Com algo por salvar no editor, pergunta antes de sair e devolve true; depois da resposta, faz `ir`. */
    function segurar(ir: () => void): boolean {
      if (vista.tela !== 'editor') return false;
      const largar = () => irPara({ tela: 'lista' }, false);
      if (editor.segurar(() => (largar(), ir()))) return true;
      largar();
      return false;
    }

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
        lista = r.lista;
        achar();
      } else if (r && 'erro' in r) erro = r.erro;
      const mudou = categoria.oculta !== some;
      categoria.oculta = some;
      desenhar();
      if (mudou || some) aoAparecer(some);
      return !!r && 'lista' in r;
    }
    /** O que estava aberto pode ter saído, e a pergunta clicada na lateral diz qual abrir. */
    function achar() {
      if (procurada) {
        const { missao, p } = procurada;
        procurada = null;
        const dela = lista!.propostas.find(x => x.missao === missao && x.pergunta === p.codigo);
        const w = lista!.itens.find(x => R.doPrimeiroUso(p, x));
        if (dela) return abrir(dela, 'proposta');
        if (w) return abrir(w);
        irPara({ tela: 'lista' });
        erro = `A ${p.codigo} fala de um workflow que já foi decidido, mudou ou saiu. Veja a lista.`;
      } else if ('nome' in vista && !item() && !proposta()) {
        const antes = { recado, erro };
        const { nome, tela } = vista;
        irPara({ tela: 'lista' });
        ({ recado, erro } = antes);
        if (!recado && !erro)
          recado = {
            texto: tela === 'proposta' ? `A proposta "${nome}" já foi decidida.` : `"${nome}" não existe mais.`,
          };
      }
    }
    /** Faz o pedido com o botão esperando. Devolve por que não valeu; '' se valeu. O que mudou por fora é lido de novo. */
    async function fazer(p: PedidoWorkflows): Promise<string> {
      ocupado = p.tipo;
      erro = '';
      recado = null;
      desenhar();
      const r = await pedir(p);
      ocupado = '';
      erro = PedidosWorkflows.recusa(r);
      if (r && 'erro' in r && r.mudou) void ler();
      desenhar();
      return erro;
    }

    // ---------- ações
    async function aprovar(p: PropostaTela) {
      if (ocupado) return;
      const { versao, versaoAtual } = p;
      if (await fazer({ tipo: 'proposta', ...alvoDe(p), versao, versaoAtual, ok: true, resposta: '' })) return;
      irPara({ tela: 'item', origem: p.origem, nome: p.nome });
      recado = { texto: `Aprovado. Já dá para usar, e está em "${R.ONDE[p.origem]}".` };
      await ler();
    }
    function recusar(p: PropostaTela) {
      if (ocupado) return;
      const { versao, versaoAtual } = p;
      PerguntaOk.dizerNao(
        'Recusar a proposta?',
        h('p', null, `"${p.nome}" sai daqui e não passa a valer.`),
        {
          acao: 'Recusar',
          ajuda: 'Se você escrever, o orquestrador lê e pode propor de novo. Em branco, o assunto termina aqui.',
        },
        async resposta => {
          const recusa = await fazer({ tipo: 'proposta', ...alvoDe(p), versao, versaoAtual, ok: false, resposta });
          if (recusa) return recusa;
          // depois que a janela fechar: atrás dela, nada recebe o teclado
          setTimeout(() => {
            irPara({ tela: 'lista' });
            recado = { texto: 'Proposta recusada.' };
            void ler();
          });
          return '';
        },
      );
    }
    function apagar(w: WorkflowTela) {
      const onde = w.origem === 'projeto' ? 'O arquivo sai da pasta do projeto' : 'Ele sai da sua lista';
      Pecas.confirmar(`Apagar "${w.nome}"?`, `${onde}, e o que já está andando continua.`, 'Apagar', async () => {
        if (ocupado || (await fazer({ tipo: 'apagar', ...alvoDe(w), versao: w.versao }))) return;
        irPara({ tela: 'lista' });
        const acao = botao('Desfazer', () => void trazerDeVolta(alvoDe(w)), '', { 'data-k': 'desapagar' });
        recado = { texto: `"${w.nome}" apagado.`, acao };
        await ler();
        acao.focus();
      });
    }
    async function trazerDeVolta(alvo: Alvo) {
      if (ocupado) return;
      const r = await pedir({ tipo: 'historico', ...alvo });
      const ultima = r && 'copias' in r ? r.copias[0] : undefined;
      if (!ultima) {
        erro = PedidosWorkflows.recusa(r) || 'Não achei a cópia dele no histórico.';
        return desenhar();
      }
      await voltarPara(alvo, '', ultima.id);
    }
    async function voltarPara(alvo: Alvo, versao: string, id: string) {
      if (await fazer({ tipo: 'desfazer', ...alvo, versao, id })) return;
      irPara({ tela: 'item', ...alvo });
      recado = { texto: 'Voltou. Para refazer, abra o histórico e volte à outra.' };
      await ler();
    }
    async function historico(w: WorkflowTela) {
      if (copias) copias = null;
      else {
        const r = await pedir({ tipo: 'historico', ...alvoDe(w) });
        if (!mesmo(w)) return; // o dono já saiu daqui
        if (r && 'copias' in r) copias = r.copias;
        else erro = PedidosWorkflows.recusa(r);
      }
      desenhar();
    }

    // ---------- a lista
    const problemas = (ps: WorkflowTela['erros'], classe: string) =>
      ps.map(p => h('p', { class: `${classe} wf-texto` }, R.problema(p)));

    function linha(w: WorkflowTela, tela: 'item' | 'proposta' = 'item'): HTMLElement {
      const k = `${tela}:${w.origem}:${w.nome}`;
      const ruim = w.erros.length > 0;
      const mudaUm = tela === 'proposta' && !!(w as PropostaTela).versaoAtual;
      return h(
        'li',
        { class: 'wf-linha' },
        h(
          'div',
          null,
          h(
            'h3',
            null,
            h('span', null, w.nome),
            ruim && tela === 'item' && etiqueta(R.ONDE[w.origem]),
            tela === 'proposta' && etiqueta(mudaUm ? 'mudança' : 'novo'),
            w.novo && !ruim && etiqueta('ainda sem o seu ok'),
            w.encoberto && etiqueta('não vale'),
          ),
          ruim
            ? problemas(w.erros.slice(0, 3), 'p-erro')
            : [h('p', { class: 'wf-texto' }, w.entrega), h('p', { class: 'p-ajuda' }, R.resumo(w))],
          w.encoberto &&
            h('p', { class: 'p-ajuda' }, `Há outro com este nome em "${R.ONDE[w.encoberto]}", e é ele que vale.`),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          tela === 'item' &&
            !ruim &&
            !w.encoberto &&
            botao('Usar', () => usar(w), '', { 'data-k': `usar ${k}`, 'aria-label': `Usar ${w.nome}` }, 'usar'),
          botao(
            tela === 'proposta' ? 'Ver a proposta' : ruim ? 'Ver o arquivo' : 'Ver os passos',
            () => {
              abrir(w, tela);
              if (ruim) {
                verArquivo = true;
                desenhar();
              }
            },
            tela === 'proposta' ? '' : 'liso',
            { 'data-k': k, 'aria-label': `Ver ${w.nome}` },
          ),
        ),
      );
    }
    const grupo = (titulo: string, frase: string, ws: WorkflowTela[], tela?: 'proposta') =>
      ws.length > 0 &&
      cartao(
        titulo,
        { frase },
        h(
          'ul',
          { class: 'wf-lista' },
          ws.map(w => linha(w, tela)),
        ),
      );

    function telaLista(l: NonNullable<typeof lista>): FilhoPeca {
      const g = R.grupos(l.itens);
      const vazia = !l.propostas.length && !l.itens.some(doDono);
      return [
        cabecalho(
          categoria.nome,
          categoria.frase,
          l.editor && botao('Novo workflow', editor.novo, 'forte', { 'data-k': 'novo' }, 'mais'),
        ),
        avisos(l.falha),
        l.editor && editor.aviso(desenhar),
        grupo('Esperando o seu ok', 'Um agente propôs. Só passa a valer se você aprovar.', l.propostas, 'proposta'),
        vazia &&
          h(
            'div',
            { class: 'p-caixa wf-vazia' },
            h('h2', null, 'Você ainda não tem workflows'),
            h(
              'p',
              { class: 'p-ajuda' },
              `Tem um trabalho que se repete? ${l.editor ? 'Crie um em "Novo workflow". Ou peça' : 'Peça'} ao orquestrador para ` +
                'criar um workflow dele: a proposta aparece aqui para você aprovar. Para ver como funciona, use o "Teste rápido".',
            ),
          ),
        grupo('Seus', 'Os que você criou ou aprovou. Valem em todos os projetos.', g.dono),
        grupo('Do projeto', 'Vieram com a pasta do projeto. O primeiro uso pede o seu ok.', g.projeto),
        grupo(
          'Do compasso',
          l.editor ? 'Já vêm prontos. Para mudar um, duplique.' : 'Já vêm prontos e não mudam.',
          g.compasso,
        ),
        grupo('Com erro', 'Não dá para usar enquanto o arquivo não for corrigido.', g.comErro),
        apagados(l.apagados ?? []),
      ];
    }

    const apagados = (as: NonNullable<typeof lista>['apagados'] & object) =>
      as.length > 0 &&
      cartao(
        'Apagados',
        { frase: 'Os últimos que saíram, e os que trocaram de nome.' },
        as.map(({ nome, origem, id, quando }) =>
          Pecas.linha(
            nome,
            `${R.ONDE[origem]} · saiu ${TabelaRegras.quando(quando)}`,
            botao('Trazer de volta', () => !ocupado && void voltarPara({ origem, nome }, '', id), '', {
              'data-k': `apagado ${origem}:${nome}`,
              'aria-label': `Trazer ${nome} de volta`,
            }),
          ),
        ),
      );

    // ---------- um aberto
    const voltar = () => irPara({ tela: 'lista' });
    const caminho = (nome: string) =>
      h(
        'nav',
        { class: 'config-caminho', 'aria-label': 'Caminho' },
        h('button', { type: 'button', 'data-k': 'voltar', onclick: () => segurar(voltar) || voltar() }, categoria.nome),
        ' › ',
        h('span', { 'aria-current': 'page' }, nome),
      );
    function avisos(falha = ''): FilhoPeca {
      return [
        erro && h('p', { class: 'p-erro wf-texto', role: 'alert' }, erro),
        falha && h('p', { class: 'p-erro wf-texto', role: 'alert' }, `Alguma pasta não foi lida. ${falha}`),
        recadoDe(),
      ];
    }
    const recadoDe = () =>
      recado && h('div', { class: 'wf-recado', role: 'status' }, h('span', null, recado.texto), recado.acao);
    const arquivo = (w: WorkflowTela) => [
      botao(
        verArquivo ? 'Esconder o arquivo' : 'Ver o arquivo',
        () => {
          verArquivo = !verArquivo;
          desenhar();
        },
        '',
        { 'data-k': 'arquivo', 'aria-expanded': String(verArquivo) },
        'arquivo',
      ),
      verArquivo &&
        h('pre', { class: 'wf-arquivo', tabindex: '0', 'aria-label': 'Arquivo' }, w.texto || 'O arquivo não foi lido.'),
    ];

    /** A pergunta do primeiro uso deste workflow, em qualquer missão. */
    function primeiroUso(w: WorkflowTela) {
      for (const m of missoes)
        for (const p of perguntasDeBotao(m)) if (p.tipo === 'workflow' && R.doPrimeiroUso(p, w)) return { m, p };
      return null;
    }

    function telaItem(w: WorkflowTela): FilhoPeca {
      const uso = primeiroUso(w);
      const ruim = w.erros.length > 0;
      return [
        caminho(w.nome),
        cabecalho(
          w.nome,
          `${R.ONDE[w.origem]}${ruim ? '' : ` · ${R.resumo(w)}`}`,
          lista!.editor && editar(w),
          !ruim && !w.encoberto && !uso && botao('Usar', () => usar(w), 'forte', { 'data-k': 'usar' }, 'usar'),
        ),
        avisos(),
        uso &&
          h(
            'div',
            { class: 'wf-decidir', role: 'group', 'aria-label': 'Primeiro uso' },
            h('b', null, `O orquestrador de "${uso.m.nome}" quer usar este workflow`),
            h(
              'p',
              null,
              'Ele veio com a pasta do projeto, e é a primeira vez deste texto neste computador. Leia os passos antes.',
            ),
            PerguntaOk.botoes(uso.m, uso.p, { passos: false }),
          ),
        problemas(w.erros, 'p-erro'),
        problemas(w.avisos, 'p-ajuda'),
        !ruim && WorkflowPassos.desenho(w),
        h(
          'div',
          { class: 'wf-acoes' },
          arquivo(w)[0],
          doDono(w) &&
            botao(
              'Histórico',
              () => void historico(w),
              '',
              { 'data-k': 'historico', 'aria-expanded': String(!!copias) },
              'historico',
            ),
          // sem versão, o servidor não conseguiu ler o arquivo, e não teria como guardar a cópia
          doDono(w) && w.versao && botao('Apagar', () => apagar(w), '', { 'data-k': 'apagar' }, 'apagar'),
        ),
        arquivo(w)[1],
        copias && telaHistorico(w, copias),
      ];
    }

    /** O com erro não abre no formulário: corrige-se no texto. */
    const editar = (w: WorkflowTela) => {
      const ruim = w.erros.length > 0;
      const abre = () => (ruim ? editor.editarTexto(w) : editor.editar(w));
      return [
        doDono(w) && w.versao && botao(ruim ? 'Editar o texto' : 'Editar', abre, '', { 'data-k': 'editar' }, 'editar'),
        !ruim && botao('Duplicar', () => editor.duplicar(w), '', { 'data-k': 'duplicar' }, 'duplicar'),
      ];
    };

    const telaHistorico = (w: WorkflowTela, cs: Copia[]) =>
      cartao(
        'Histórico',
        { frase: cs.length ? 'Voltar também se desfaz.' : 'Ainda não mudou.' },
        cs.map(c => {
          const quando = TabelaRegras.quando(c.quando);
          const voltar = () =>
            Pecas.janela(
              'Voltar a esta versão?',
              [
                h('p', null, 'A de agora vai para o histórico.'),
                h('pre', { class: 'wf-arquivo', tabindex: '0' }, c.texto),
              ],
              [{ texto: 'Voltar a esta', fazer: () => void voltarPara(alvoDe(w), w.versao, c.id) }],
              { class: 'larga' },
            );
          return Pecas.linha(
            `Valeu até ${quando}`,
            '',
            botao('Voltar a esta', voltar, '', {
              'data-k': `copia ${c.id}`,
              'aria-label': `Voltar à que valeu até ${quando}`,
            }),
          );
        }),
      );

    function telaProposta(p: PropostaTela): FilhoPeca {
      const antes = lista!.itens.find(w => w.origem === p.origem && w.versao === p.versaoAtual);
      const missao = missoes.find(m => m.codigo === p.missao);
      const agente = !p.quem ? 'Um agente' : `O ${p.quem[0] === 'O' ? 'orquestrador' : 'ajudante'} ${p.quem}`;
      const quem = missao
        ? `${agente} da missão "${missao.nome}" propôs`
        : `${agente} propôs, em outro projeto ou missão`;
      const muda = antes && WorkflowPassos.mudancas(R.mudancas(antes, p));
      const props = (k: string) => ({ 'data-k': k, 'aria-disabled': ocupado === 'proposta' && 'true' });
      return [
        caminho(p.nome),
        cabecalho(p.nome, `${quem}${p.versaoAtual ? ' uma mudança' : ''} · ainda não vale · ${R.resumo(p)}`),
        recadoDe(),
        problemas(p.erros, 'p-erro'),
        p.avisos.length > 0 &&
          h(
            'div',
            { class: 'wf-decidir', role: 'note' },
            h('b', null, icone('precisa', 16), 'Antes de aprovar'),
            problemas(p.avisos, ''),
          ),
        p.versaoAtual &&
          cartao(
            'O que muda',
            {},
            muda?.hasChildNodes()
              ? muda
              : h(
                  'p',
                  null,
                  antes
                    ? 'Os passos são os mesmos. Só o texto do arquivo mudou.'
                    : 'Não achei o de hoje para comparar.',
                ),
          ),
        WorkflowPassos.desenho(p),
        h('div', { class: 'wf-acoes' }, arquivo(p)[0]),
        arquivo(p)[1],
        h(
          'div',
          { class: 'wf-barra' },
          erro
            ? h('p', { class: 'p-erro wf-texto', role: 'alert' }, `Não valeu: ${erro}`)
            : h(
                'p',
                null,
                p.versaoAtual
                  ? 'Aprovar troca o de hoje, que vai para o histórico.'
                  : 'Só depois de aprovado ele pode ser usado.',
              ),
          h(
            'div',
            { class: 'p-acoes' },
            botao('Recusar', () => recusar(p), 'liso', props('recusar')),
            !p.erros.length &&
              botao(ocupado === 'proposta' ? 'Enviando…' : 'Aprovar', () => void aprovar(p), 'forte', props('aprovar')),
          ),
        ),
      ];
    }

    // ---------- a página
    const pagina = h('div', { class: 'wf' });
    function conteudo(): FilhoPeca {
      if (!lista)
        return [
          cabecalho(categoria.nome, categoria.frase),
          avisos(),
          lendo
            ? h('p', { class: 'config-estado' }, 'Lendo os workflows…')
            : botao('Tentar de novo', reler, '', { 'data-k': 'tentar' }),
        ];
      if (vista.tela === 'editor') return [caminho(editor.titulo()), editor.pagina];
      const [w, p] = [item(), proposta()];
      return w ? telaItem(w) : p ? telaProposta(p) : telaLista(lista);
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

    // a proposta e o primeiro uso chegam e saem pelas perguntas: o servidor não avisa de outro jeito
    let assunto = '';
    function estado(ms: MissaoTela[]) {
      missoes = ms;
      const agora = JSON.stringify(
        ms.map(m => [m.codigo, m.nome, m.aberta, perguntasDeBotao(m).filter(p => p.tipo === 'workflow')]),
      );
      if (agora === assunto) return;
      const primeiro = !assunto;
      assunto = agora;
      if (!primeiro && lista) void ler();
    }
    ponte.aoEstado(e => {
      editor.projeto(e.caminho);
      estado(e.missoes);
    });

    pagina.dataset.ajuste = LISTA;
    // a página que estava aberta antes da recarga não some enquanto o servidor não responde
    categoria.oculta = window.sessionStorage.getItem('compasso.config.categoria') !== ID || !ponte.workflows;
    desenhar();
    return {
      pagina: [pagina],
      ler: reler,
      /** O clique no menu das Configurações volta à lista. */
      inicio: () => vista.tela !== 'lista' && irPara({ tela: 'lista' }, false),
      verPergunta(missao: string, p: PerguntaTela) {
        procurada = { missao, p };
        void ler();
      },
      segurar,
    };
  }

  return { categoria, criar };
})();
