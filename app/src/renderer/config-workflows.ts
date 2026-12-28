// A página "Workflows" das Configurações (config.ts): um workflow aberto, a proposta de um agente, o histórico e apagar. O
// desenho da lista está em workflows-lista.ts; o dos passos, em workflow-passos.ts; criar e editar, em workflow-editor.ts; e
// as contas, em workflow-regras.ts. Quem confere e guarda é o servidor. Script comum (sem import), depois deles e de
// pergunta-ok.js.

type PropostaTela = import('../comum/workflows').PropostaTela;
interface AcoesWorkflows {
  pedir: PedirWorkflows;
  /** O formulário do "Usar" (usar-workflow.ts); undefined: não dá agora, e já se disse. */
  usar(w: WorkflowTela, fechar: () => void): HTMLElement | undefined;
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

  /** aoAparecer: a categoria passou a existir (false) ou sumiu (true). naFrente: esta página está à vista. */
  function criar(
    { pedir, usar }: AcoesWorkflows,
    aoAparecer: (sumiu: boolean) => void,
    avisar: (texto: string) => void,
    naFrente: () => boolean,
  ) {
    const { h, icone, botao, cabecalho, cartao } = Pecas;
    let lista: import('../comum/workflows').ListaWorkflows | null = null;
    let missoes: MissaoTela[] = [];
    let leitura = 0; // só a última vale
    let lendo = false;
    let ocupado = ''; // o pedido em curso
    let erro = '';
    let recado: { texto: string; acao?: HTMLElement } | null = null;
    let copias: Copia[] | null = null; // null: o histórico está fechado
    let verCopia = ''; // a do histórico com o texto à vista
    let apagando = ''; // o com erro, que espera o sim na página (idVersao)
    let usando: { de: string; nome: string; el: HTMLElement } | null = null; // o formulário do "Usar" aberto
    let verArquivo = false;
    let procurada: { missao: string; p: PerguntaTela } | null = null; // de verPergunta, até a leitura chegar

    const editor = WorkflowEditor.criar({
      pedir,
      itens: () => lista?.itens ?? [],
      reler: async () => ((await ler()) ? lista!.itens : null),
      mostrar: () => irPara({ tela: 'editor' }, false),
      avista: () => vista.tela === 'editor' && naFrente(),
      avisar(texto) {
        avisar(texto);
        desenhar(); // a lista mostra o rascunho
      },
      salvou(origem, nome) {
        // quem saiu antes da resposta não é levado de volta
        if (vista.tela === 'editor') {
          irPara({ tela: 'item', origem, nome });
          recado = { texto: 'Salvo. Vale na próxima vez que ele for usado.' };
        }
        void ler();
      },
    });
    let vista: Vista = lerVista();

    const mesmo = (w: WorkflowTela) => 'nome' in vista && w.origem === vista.origem && w.nome === vista.nome;
    const item = () => (vista.tela === 'item' ? lista?.itens.find(mesmo) : undefined);
    const proposta = () => (vista.tela === 'proposta' ? lista?.propostas.find(mesmo) : undefined);
    const alvoDe = (w: WorkflowTela) => ({ origem: w.origem, nome: w.nome }) as Alvo;
    const idVersao = (w: WorkflowTela) => `${w.origem}:${w.nome}:${w.versao}`;
    /** O formulário aberto, se é o dele. */
    const formulario = (w: WorkflowTela) => (usando?.de === idVersao(w) ? usando.el : undefined);
    /** O teclado vai ao botão daquele data-k. */
    const focar = (...ks: string[]) =>
      [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => ks.includes(e.dataset.k!))?.focus();
    const doDono = (w: WorkflowTela) => w.origem !== 'compasso';

    function lerVista(): Vista {
      try {
        const v = JSON.parse(window.sessionStorage.getItem(CHAVE) ?? '');
        if (v.tela === 'editor') return { tela: 'editor' }; // sem rascunho, abrirProjeto volta à lista
        if ((v.tela === 'item' || v.tela === 'proposta') && typeof v.nome === 'string') return v;
      } catch {
        /* nada guardado: a lista */
      }
      return { tela: 'lista' };
    }
    function irPara(v: Vista, focar = true) {
      vista = v;
      copias = null;
      verCopia = '';
      verArquivo = false;
      apagando = '';
      usando = null; // o que foi escrito nele fica guardado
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
        const primeira = !lista;
        lista = r.lista;
        // o editor se desenhou sem a lista, que diz se há "Editar o texto"; e só agora ele vai para a tela
        if (primeira) editor.desenhar();
        achar();
        conferir();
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
        if (dela) return abrir(dela, 'proposta');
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
    /** O que estava sendo pedido na página pode ter mudado por fora. */
    function conferir() {
      const vale = (de: string) => lista!.itens.find(w => idVersao(w) === de);
      if (apagando && !vale(apagando)) {
        apagando = '';
        avisar('O workflow mudou: confira antes de apagar.');
      }
      if (!usando) return;
      const { de, nome } = usando;
      const w = vale(de);
      if (w && !w.erros.length && !w.encoberto) return;
      usando = null;
      avisar(`"${nome}" mudou ou saiu: use de novo. O que você escreveu fica guardado.`);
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
    const ondeNao = (p: PropostaTela) => `workflow ${p.origem} ${p.nome}`;
    const deNao = (p: PropostaTela) => ({ missao: p.missao, codigo: p.pergunta });
    function recusar(p: PropostaTela) {
      if (ocupado) return;
      const { versao, versaoAtual } = p;
      PerguntaOk.campoNao(
        ondeNao(p),
        deNao(p),
        {
          acao: 'Recusar',
          ajuda:
            `"${p.nome}" sai daqui e não passa a valer. Se você escrever, o orquestrador lê e pode propor de novo. ` +
            'Em branco, o assunto termina aqui.',
        },
        async resposta => {
          const recusa = await fazer({ tipo: 'proposta', ...alvoDe(p), versao, versaoAtual, ok: false, resposta });
          if (recusa) return recusa;
          irPara({ tela: 'lista' });
          recado = { texto: 'Proposta recusada.' };
          void ler();
          return '';
        },
        () => {
          desenhar();
          focar('recusar');
        },
      );
      desenhar();
      pagina.querySelector<HTMLElement>('textarea')?.focus();
    }
    /** O válido sai na hora, com "Desfazer". O com erro o servidor não traz de volta: a página pergunta antes. */
    function apagar(w: WorkflowTela) {
      if (ocupado) return;
      if (!w.erros.length) return void tirar(w);
      apagando = idVersao(w);
      desenhar();
      focar('pergunta-nao');
    }
    async function tirar(w: WorkflowTela) {
      if (ocupado || (await fazer({ tipo: 'apagar', ...alvoDe(w), versao: w.versao }))) return;
      irPara({ tela: 'lista' });
      const acao = !w.erros.length
        ? botao('Desfazer', () => void trazerDeVolta(alvoDe(w)), '', { 'data-k': 'desapagar' })
        : undefined;
      recado = { texto: `"${w.nome}" apagado. O que já está andando continua.`, acao };
      await ler();
      if (acao) acao.focus();
      else pagina.querySelector<HTMLElement>('h1')?.focus();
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
      if (ocupado) return;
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

    // ---------- usar
    function fecharUso(w: WorkflowTela) {
      usando = null;
      desenhar();
      focar('usar', `usar item:${w.origem}:${w.nome}`);
    }
    /** Abre o formulário embaixo do botão; o mesmo botão o fecha. */
    function usarAqui(w: WorkflowTela) {
      if (formulario(w)) return fecharUso(w);
      const el = usar(w, () => fecharUso(w));
      if (!el) return;
      usando = { de: idVersao(w), nome: w.nome, el };
      desenhar();
      el.querySelector<HTMLElement>('textarea')?.focus();
    }

    // ---------- um aberto
    const { problemas } = WorkflowsLista;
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

    function telaItem(w: WorkflowTela): FilhoPeca {
      const ruim = w.erros.length > 0;
      return [
        caminho(w.nome),
        cabecalho(
          w.nome,
          `${R.ONDE[w.origem]}${ruim ? '' : ` · ${R.resumo(w)}`}`,
          lista!.editor && editar(w),
          !ruim &&
            !w.encoberto &&
            botao(
              'Usar',
              () => usarAqui(w),
              'forte',
              { 'data-k': 'usar', 'aria-expanded': String(!!formulario(w)) },
              'usar',
            ),
        ),
        formulario(w),
        avisos(),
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
        apagando === idVersao(w) &&
          PerguntaOk.confirmar(
            `Apagar "${w.nome}"? Com erro, o compasso não consegue trazê-lo de volta.`,
            'Apagar',
            () => void tirar(w),
            () => {
              apagando = '';
              desenhar();
              focar('apagar');
            },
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
          const aberta = verCopia === c.id;
          const ver = () => {
            verCopia = aberta ? '' : c.id;
            desenhar();
          };
          return [
            Pecas.linha(`Valeu até ${quando}`, '', [
              botao(aberta ? 'Esconder o texto' : 'Ver o texto', ver, 'liso', {
                'data-k': `texto ${c.id}`,
                'aria-expanded': String(aberta),
                'aria-label': `${aberta ? 'Esconder' : 'Ver'} o texto da que valeu até ${quando}`,
              }),
              botao('Voltar a esta', () => void voltarPara(alvoDe(w), w.versao, c.id), '', {
                'data-k': `copia ${c.id}`,
                'aria-label': `Voltar à que valeu até ${quando}`,
              }),
            ]),
            aberta &&
              h(
                'pre',
                { class: 'wf-arquivo', tabindex: '0', 'aria-label': `Texto da que valeu até ${quando}` },
                c.texto,
              ),
          ];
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
      const nao = PerguntaOk.campoAberto(ondeNao(p), deNao(p));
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
          nao ?? [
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
                botao(
                  ocupado === 'proposta' ? 'Enviando…' : 'Aprovar',
                  () => void aprovar(p),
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
          avisos(),
          lendo
            ? h('p', { class: 'config-estado' }, 'Lendo os workflows…')
            : botao('Tentar de novo', reler, '', { 'data-k': 'tentar' }),
        ];
      if (vista.tela === 'editor') return [caminho(editor.titulo()), editor.pagina];
      const [w, p] = [item(), proposta()];
      if (w) return telaItem(w);
      if (p) return telaProposta(p);
      const recados = [avisos(lista.falha), lista.editor && editor.aviso(desenhar)];
      return WorkflowsLista.desenho(lista, [categoria.nome, categoria.frase], recados, {
        ...{ usar: usarAqui, formulario, novo: editor.novo },
        abrir(x, tela) {
          abrir(x, tela);
          verArquivo = x.erros.length > 0; // do com erro, só há o arquivo para ver
          if (verArquivo) desenhar();
        },
        trazer: (alvo, id) => !ocupado && void voltarPara(alvo, '', id),
      });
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
      const agora = JSON.stringify(
        ms.map(m => [m.codigo, m.nome, perguntasDeBotao(m).filter(p => p.tipo === 'workflow')]),
      );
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
    categoria.oculta = window.sessionStorage.getItem('compasso.config.categoria') !== ID || !ponte.workflows;
    desenhar();
    return {
      pagina: [pagina],
      ler: reler,
      projeto: abrirProjeto,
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
