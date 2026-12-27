// A página "Quem faz cada tarefa" das Configurações (config.ts): com que modelo, esforço e skills nasce o ajudante de cada
// tipo de tarefa. O que se digita fica só na tela, guardado num rascunho, até o Salvar; quem confere e guarda é o servidor.
// As contas estão em tabela-regras.ts, e a linha aberta em config-tabela-linha.ts. Script comum (sem import), depois deles.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigTabela = (() => {
  type TabelaTela = import('../comum/tabela').TabelaTela;
  type Pedido = import('../comum/tabela').PedidoTabela;
  type Resposta = import('../comum/ipc').ParaRenderer['tabela'][0];

  const ID = 'tabela';
  const RASCUNHO = 'compasso.tabela'; // o que falta salvar, para não se perder na recarga nem ao fechar o app
  const LINHAS = 'Linhas da tabela';
  const HISTORICO = 'Histórico da tabela';
  const SEM_NADA = 'Nada respondeu: feche e abra o compasso.';
  const SEM_ERRO = { id: '', campo: '', texto: '' };
  const R = TabelaRegras;
  const categoria: CategoriaConfig = {
    id: ID,
    grupo: 'Missões',
    nome: 'Quem faz cada tarefa',
    curta: 'modelo, esforço e skills',
    icone: 'tabela',
    frase: 'Com que modelo, esforço e skills nasce o ajudante de cada tipo de tarefa.',
    oculta: true, // até o servidor mostrar que tem a tabela
    ajustes: [
      [LINHAS, 'delegar ajudante opus sonnet haiku fable effort exemplo'],
      [HISTORICO, 'desfazer voltar versão'],
      ['Ligar o Jev', 'decisor modelo escolhe typesafe openrouter chave'], // config-decisor.ts
    ],
  };

  /**
   * aoAparecer: a categoria passou a existir (false) ou sumiu (true).
   * aoFalhar: o Salvar foi recusado; quem chama avisa se a página já não está à vista.
   * aoLinhas: quantas linhas tem a salva no servidor (config-decisor.ts); undefined: ainda não veio.
   */
  function criar(
    aoAparecer: (sumiu: boolean) => void,
    aoFalhar: (texto: string) => void,
    aoLinhas?: (n?: number) => void,
  ) {
    const { h, icone, botao, etiqueta } = Pecas;
    let projeto: string | undefined; // a pasta desta página, '' na Home; sem saber, o rascunho não se lê nem se grava
    let base: Tabela | null = null; // a do servidor, a que se compara
    let atual: Tabela = { versao: 0, padrao: {}, linhas: [] };
    let vista: TabelaTela | null = null; // a última resposta: avisos, histórico e arquivo estragado
    let outra: TabelaTela | null = null; // a que outra janela salvou, com mudanças minhas por salvar
    let ocupado: Pedido['tipo'] | '' = '';
    let erro = SEM_ERRO; // a última recusa
    let recado = ''; // o que acabou de acontecer
    let seguir: (() => void) | null = null; // o que o dono ia fazer quando pediu para salvar
    let verHistorico = false;
    // a janela aberta sobre o que falta salvar; depois: para onde o dono ia
    let pergunta: { janela: HTMLDialogElement; depois?: () => void } | null = null;
    let config: ConfigServidor | null = null; // se há a marca do teto, e os modelos do Codex
    const abertas = new Set<string>();
    let semResposta: ReturnType<typeof setTimeout>;

    const falta = () => (base ? R.mudancas(base, atual) : []);

    // ---------- pedidos
    function pedir(p: Pedido) {
      ocupado = p.tipo;
      clearTimeout(semResposta);
      semResposta = setTimeout(() => {
        // lado principal antigo não responde ao primeiro: a categoria segue escondida
        if (base || !categoria.oculta) receber({ pedido: p.tipo, erro: SEM_NADA, mudou: false });
      }, 30000);
      ponte.tabela?.(p);
    }
    function ler() {
      if (ponte.tabela && !ocupado) pedir({ tipo: 'ler' });
    }
    /** Ao abrir as Configurações: o recado e a recusa de antes já não contam. */
    function reler() {
      recado = '';
      if (!erro.id) erro = SEM_ERRO;
      ler();
    }
    // a leitura em curso não segura quem salva ou desfaz: o lado principal atende em ordem
    const gravando = () => ocupado === 'salvar' || ocupado === 'desfazer';
    function salvar() {
      if (gravando() || outra) return;
      erro = SEM_ERRO;
      recado = '';
      pedir({ tipo: 'salvar', tabela: R.paraEnviar(atual) });
      desenhar();
    }
    function desfazer(id: string) {
      if (gravando() || !base) return;
      recado = '';
      pedir({ tipo: 'desfazer', versao: base.versao, id });
      desenhar();
    }

    function receber(r: Resposta) {
      if (r && ocupado && r.pedido !== ocupado) return; // a leitura que o Salvar atropelou
      clearTimeout(semResposta);
      ocupado = '';
      const some = !r;
      if (!r) {
        base = null;
        seguir = null;
      } else if ('erro' in r) recusou(r);
      else if (r.pedido === 'ler') leu(r.ok);
      else {
        recado =
          r.pedido === 'salvar'
            ? 'Salvo. Vale para os próximos ajudantes.'
            : 'Voltou. Para refazer, é só desfazer de novo.';
        usar(r.ok);
      }
      const mudou = categoria.oculta !== some;
      categoria.oculta = some;
      desenhar();
      if (erro.id) focar(`${erro.campo || 'abre'}:${erro.id}`);
      if (mudou || some) aoAparecer(some);
      if (r && 'erro' in r && r.pedido === 'salvar') aoFalhar(`A tabela não foi salva: ${r.erro}`);
      // sem nada por salvar, a pergunta perdeu o sentido
      if (pergunta?.janela.open && !falta().length) {
        const { janela, depois } = pergunta;
        pergunta = null;
        janela.close();
        if (depois) setTimeout(depois); // depois que ela devolver o foco
      }
      if (r && 'ok' in r && r.pedido === 'salvar') {
        const depois = seguir;
        seguir = null;
        depois?.();
      }
    }
    /** A tabela do servidor passa a ser a da tela, sem nada por salvar. */
    function usar(t: TabelaTela) {
      vista = t;
      base = atual = t.tabela;
      outra = null;
      erro = SEM_ERRO;
      guardar();
    }
    function leu(t: TabelaTela) {
      const guardado =
        base || projeto === undefined
          ? null
          : R.lerRascunho(R.rascunhoDe(window.localStorage, RASCUNHO, projeto, () => true));
      if (guardado) ({ base, atual } = guardado);
      if (!base || !falta().length) {
        const recusa = erro;
        usar(t);
        erro = recusa; // a que levou a reler continua à vista
        return;
      }
      vista = t;
      const mesma = base.versao === t.tabela.versao && !R.mudancas(base, t.tabela).length;
      outra = mesma ? null : t;
    }
    function recusou(r: { pedido: Pedido['tipo']; erro: string; mudou: boolean }) {
      seguir = null;
      if (r.mudou) {
        // com mudanças por salvar, quem explica é o recado de "outra janela", depois da leitura
        erro = {
          id: '',
          campo: '',
          texto: falta().length ? '' : 'Outra janela mudou a tabela. Esta é a nova: confira.',
        };
        return ler();
      }
      // a posição só vale para o que foi enviado, e a lista fica parada enquanto se salva
      erro = r.pedido === 'salvar' ? R.lerErro(r.erro, atual) : { id: '', campo: '', texto: r.erro };
      if (erro.id) abertas.add(erro.id);
    }
    function recarregar() {
      if (!base || !outra) return;
      const { tabela, choques } = R.juntar(base, atual, outra.tabela);
      base = outra.tabela;
      vista = outra;
      outra = null;
      atual = tabela;
      recado = choques.length
        ? `Recarregada. Você e a outra janela mexeram em: ${choques.join(', ')}. Confira antes de salvar.`
        : 'Recarregada. As suas mudanças continuam aqui, por salvar.';
      guardar();
      desenhar();
    }
    function descartar() {
      if (!base) return;
      usar(outra ?? { ...vista!, tabela: base });
      recado = 'Mudanças descartadas.';
      desenhar();
    }

    // ---------- mudar a tabela
    function guardar() {
      if (projeto === undefined) return;
      const chave = `${RASCUNHO}|${projeto}`;
      if (falta().length) window.localStorage.setItem(chave, JSON.stringify({ base, atual }));
      else window.localStorage.removeItem(chave);
    }
    function abrirProjeto(caminho: string) {
      if (projeto !== undefined) return; // uma página, um projeto
      projeto = caminho;
      // a tabela chegou antes: o rascunho dele entra agora
      if (!base || falta().length) return;
      base = null;
      leu(vista!);
      desenhar();
    }
    /** Troca as linhas e redesenha. foco: o data-k de quem recebe o teclado. */
    function trocar(linhas: LinhaTabela[], foco = '') {
      atual = { ...atual, linhas };
      recado = '';
      if (!erro.id) erro = SEM_ERRO;
      guardar();
      desenhar();
      if (foco) focar(foco);
    }
    /** O que se digita: a lista não é redesenhada, para o cursor não sair do lugar. */
    function escrever(id: string, campo: string, valor: unknown) {
      atual = { ...atual, linhas: atual.linhas.map(l => (l.id === id ? { ...l, [campo]: valor } : l)) };
      recado = '';
      if (erro.id === id && erro.campo === campo) {
        erro = SEM_ERRO;
        const el = achar(`${campo}:${id}`);
        el?.removeAttribute('aria-invalid');
        el?.closest('.p-campo')?.querySelector('.p-erro')?.remove();
      } else if (!erro.id) erro = SEM_ERRO;
      guardar();
      desenharBarra();
      const l = atual.linhas.find(x => x.id === id)!;
      const dela = lista.querySelector(`[data-linha="${id}"]`);
      dela?.querySelector('.tabela-abre')!.replaceChildren(...resumo(l));
      dela?.querySelector('.tabela-avisos')!.replaceChildren(...avisosDe(l));
    }
    function nova() {
      const l = R.linhaNova(atual.linhas);
      abertas.add(l.id);
      trocar([...atual.linhas, l], `titulo:${l.id}`);
    }
    function exemplo() {
      const linhas = R.exemplos(atual.linhas);
      trocar(linhas, `abre:${linhas[0].id}`);
    }
    function duplicar(id: string) {
      const linhas = R.duplicar(atual.linhas, id);
      const copia = linhas[linhas.findIndex(l => l.id === id) + 1];
      abertas.add(copia.id);
      trocar(linhas, `titulo:${copia.id}`);
    }
    function apagar(id: string) {
      const i = atual.linhas.findIndex(l => l.id === id);
      const linhas = atual.linhas.filter(l => l.id !== id);
      const vizinha = linhas[i] ?? linhas[i - 1];
      if (erro.id === id) erro = SEM_ERRO;
      trocar(linhas, vizinha ? `abre:${vizinha.id}` : 'nova');
    }

    // ---------- a lista
    const lista = h('div');
    const padrao = h('div');
    const achar = (k: string) => [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => e.dataset.k === k);
    const focar = (k: string) => {
      const el = achar(k);
      el?.focus({ preventScroll: true });
      el?.closest('.p-campo, .tabela-linha')?.scrollIntoView({ block: 'nearest' });
    };
    const doPadrao = (campo: string) => String(atual.padrao[campo] ?? '');
    /** A marca do teto do Claude, de uma linha ou, com '', do ajudante sem linha. */
    const marca = (id: string, de: Record<string, unknown>) =>
      TabelaTeto.campo(config, {
        ...{ id, de, cli: String(de.cli || doPadrao('cli')) },
        erro: id && erro.id === id && erro.campo === 'no_teto' ? erro.texto : '',
        mudar(no_teto, foco) {
          if (id && erro.id === id && erro.campo === 'no_teto') erro = SEM_ERRO;
          if (!id) atual = { ...atual, padrao: { ...atual.padrao, no_teto } };
          trocar(id ? atual.linhas.map(l => (l.id === id ? { ...l, no_teto } : l)) : atual.linhas, foco);
        },
      });
    function pintar(c: ConfigServidor | null) {
      const mudou = TabelaTeto.usa(c) !== TabelaTeto.usa(config);
      config = c;
      if (mudou) desenhar();
    }

    function resumo(l: LinhaTabela): HTMLElement[] {
      const antes = base?.linhas.find(b => b.id === l.id);
      return [
        icone('seta', 12),
        h(
          'span',
          { class: 'tabela-nome' },
          h('b', null, R.nomeLinha(l)),
          !antes ? etiqueta('nova') : R.camposMudados(antes, l).length > 0 && etiqueta('mudou'),
          l.no_teto && TabelaTeto.aparece(config) && etiqueta('Codex no teto'),
        ),
        h(
          'span',
          null,
          h('span', { class: 'oculto' }, 'Modelo: '),
          TabelaLinha.nomeModelo(l.modelo || doPadrao('modelo')),
        ),
        h(
          'span',
          null,
          h('span', { class: 'oculto' }, 'Esforço: '),
          TabelaLinha.nomeEsforco(l.effort || doPadrao('effort')),
        ),
        h('span', null, h('span', { class: 'oculto' }, 'Skills: '), l.skills.join(', ') || 'nenhuma'),
      ];
    }

    /** O que está errado na linha e não é de um campo dela. A recusa da skill já diz, no campo, o mesmo que o aviso. */
    function avisosDe(l: LinhaTabela): HTMLElement[] {
      const recusa = erro.id === l.id ? erro : SEM_ERRO;
      const textos = recusa.campo === 'skills' ? [] : R.avisosDaLinha(l, vista?.avisos[l.id]);
      if (recusa.id && !recusa.campo) textos.unshift(recusa.texto);
      return textos.map(t => h('p', { class: 'p-erro' }, t));
    }

    function linha(l: LinhaTabela, i: number): HTMLElement {
      const aberta = abertas.has(l.id);
      const mais: HTMLButtonElement = h(
        'button',
        {
          type: 'button',
          class: 'p-botao-icone',
          'data-k': `mais:${l.id}`,
          title: 'Mais ações',
          'aria-label': `Mais ações de ${R.nomeLinha(l)}`,
          'aria-haspopup': 'menu',
          onclick: () => Pecas.menu(mais, acoes(l, i)),
        },
        h('span', { 'aria-hidden': 'true' }, '⋯'),
      );
      return h(
        'li',
        { class: 'tabela-linha', 'data-linha': l.id },
        h(
          'div',
          { class: 'tabela-topo' },
          h(
            'button',
            {
              type: 'button',
              class: 'tabela-abre tabela-colunas',
              'data-k': `abre:${l.id}`,
              'aria-expanded': String(aberta),
              onclick: () => {
                if (!abertas.delete(l.id)) abertas.add(l.id);
                desenhar();
              },
            },
            resumo(l),
          ),
          mais,
        ),
        h('div', { class: 'tabela-avisos' }, avisosDe(l)),
        aberta &&
          TabelaLinha.formulario(l, {
            antes: base?.linhas.find(b => b.id === l.id),
            padrao: doPadrao,
            erro: erro.id === l.id ? erro : { campo: '', texto: '' },
            escrever: (chave, valor) => escrever(l.id, chave, valor),
            teto: marca(l.id, l),
          }),
      );
    }

    function acoes(l: LinhaTabela, i: number): ItemMenu[] {
      const mover = (passo: 1 | -1) => () => trocar(R.mover(atual.linhas, l.id, passo), `mais:${l.id}`);
      const cheia = atual.linhas.length >= R.MAX.linhas;
      return [
        ...(i > 0 ? [{ texto: 'Subir', icone: 'cima' as const, fazer: mover(-1) }] : []),
        ...(i < atual.linhas.length - 1 ? [{ texto: 'Descer', icone: 'baixo' as const, fazer: mover(1) }] : []),
        ...(cheia ? [] : [{ texto: 'Duplicar', icone: 'duplicar' as const, fazer: () => duplicar(l.id) }]),
        { texto: 'Apagar a linha', icone: 'apagar', fazer: () => apagar(l.id) },
      ];
    }

    // ---------- em volta da lista
    const estragada = h('p', { class: 'p-erro tabela-estragada', role: 'alert' });
    const botaoNova = botao('Nova linha', nova, '', { 'data-k': 'nova', 'data-ajuste': LINHAS }, 'mais');
    const botaoExemplo = botao('Usar um exemplo', exemplo);
    const cheia = h('p', { class: 'p-ajuda' }, `A tabela aceita até ${R.MAX.linhas} linhas.`);
    const botaoDesfazer = botao(
      'Desfazer a última mudança',
      () => vista?.copias?.[0] && desfazer(vista.copias[0].id),
      '',
      {},
      'recomecar',
    );
    const botaoHistorico = botao(
      'Histórico',
      () => {
        verHistorico = !verHistorico;
        desenhar();
      },
      '',
      { 'data-ajuste': HISTORICO },
      'historico',
    );
    const acoesTabela = h('div', { class: 'tabela-acoes' }, botaoNova, botaoExemplo, botaoDesfazer, botaoHistorico);
    const historico = h('div');

    function desenharHistorico(porSalvar: boolean) {
      const copias = vista?.copias;
      const tem = copias === null || !!copias?.length;
      const parado = porSalvar || !!ocupado;
      botaoHistorico.hidden = botaoDesfazer.hidden = !tem;
      botaoDesfazer.disabled = porSalvar || !copias?.length;
      botaoHistorico.setAttribute('aria-expanded', String(verHistorico));
      historico.hidden = !tem || !verHistorico;
      if (historico.hidden) return;
      historico.replaceChildren(
        Pecas.cartao(
          'Histórico',
          { frase: porSalvar ? 'Salve ou descarte as mudanças para poder voltar.' : 'Voltar também se desfaz.' },
          copias === null && h('p', { class: 'p-erro' }, 'O histórico não foi lido. Abra as Configurações de novo.'),
          copias?.map(c =>
            Pecas.linha(
              R.quantasLinhas(c.linhas).replace(/^./, x => x.toUpperCase()),
              `Valeu até ${R.quando(c.quando)}`,
              botao('Voltar a esta', () => desfazer(c.id), '', {
                'data-k': `copia:${c.id}`,
                disabled: parado,
                'aria-label': `Voltar à tabela que valeu até ${R.quando(c.quando)}, ${R.quantasLinhas(c.linhas)}`,
              }),
            ),
          ),
        ),
      );
    }

    // ---------- a barra do que falta salvar
    const falhou = h('p', { class: 'p-erro', role: 'alert' });
    const situacao = h('p', { role: 'status' });
    const botaoDescartar = botao(
      'Descartar',
      () => {
        if (gravando()) return;
        const janela = Pecas.confirmar(
          'Descartar as mudanças?',
          'O que falta salvar se perde, e a tabela fica como estava.',
          'Descartar',
          descartar,
        );
        pergunta = { janela };
      },
      'liso',
    );
    const botaoSalvar = botao('Salvar', () => (outra ? recarregar() : salvar()), 'forte');
    const barra = h(
      'div',
      { class: 'tabela-barra' },
      h('div', null, falhou, situacao),
      h('div', { class: 'p-acoes' }, botaoDescartar, botaoSalvar),
    );
    const escreverEm = (el: HTMLElement, texto: string) => {
      if (el.textContent !== texto) el.textContent = texto; // o leitor de tela não repete o que não mudou
    };
    function desenharBarra() {
      const mudancas = falta();
      const porSalvar = mudancas.length > 0;
      const salvando = ocupado === 'salvar';
      const deLinha = !!erro.id;
      escreverEm(falhou, deLinha ? 'Não salvou: veja a linha marcada.' : erro.texto);
      const lista = `Falta salvar: ${mudancas.join(' · ')}`;
      escreverEm(
        situacao,
        outra
          ? `Outra janela salvou a tabela enquanto você mexia. Recarregar traz a dela e mantém o que você mudou. ${lista}`
          : [recado, porSalvar && lista].filter(Boolean).join(' '),
      );
      // o botão que some com o foco nele o entrega à página
      if (!porSalvar && barra.contains(document.activeElement)) botaoNova.focus({ preventScroll: true });
      botaoDescartar.hidden = botaoSalvar.hidden = !porSalvar;
      escreverEm(botaoSalvar, outra ? 'Recarregar' : salvando ? 'Salvando…' : 'Salvar');
      if (salvando) botaoSalvar.setAttribute('aria-disabled', 'true');
      else botaoSalvar.removeAttribute('aria-disabled');
      barra.hidden = !porSalvar && !falhou.textContent && !situacao.textContent;
      desenharHistorico(porSalvar);
    }

    const vazia = () =>
      h(
        'div',
        { class: 'p-caixa tabela-vazia' },
        h('h2', null, 'Hoje o orquestrador escolhe'),
        h('p', { class: 'p-ajuda' }, 'A tabela está vazia. Com linhas aqui, ele passa a usar a do tipo da tarefa.'),
      );

    function desenhar() {
      const carregou = !!base;
      estragada.textContent = vista?.estragada
        ? 'O arquivo da tabela está estragado, e vale a tabela vazia. Se você salvar aqui ou voltar a uma do histórico, ' +
          `o compasso guarda o estragado ao lado dele, com outro nome. Detalhe: ${vista.estragada}`
        : '';
      estragada.hidden = !estragada.textContent;
      lista.inert = gravando();
      redesenhar(pagina, () => {
        lista.replaceChildren(
          !carregou
            ? h('p', { class: 'config-estado' }, ocupado ? 'Lendo a tabela…' : 'A tabela não foi lida.')
            : !atual.linhas.length
              ? vazia()
              : h(
                  'div',
                  { class: 'p-caixa tabela-lista' },
                  h(
                    'div',
                    { class: 'tabela-titulos tabela-colunas', 'aria-hidden': 'true' },
                    ['', 'Tipo de tarefa', 'Modelo', 'Esforço', 'Skills'].map(t => h('span', null, t)),
                  ),
                  h('ul', { 'aria-label': 'Tipos de tarefa' }, atual.linhas.map(linha)),
                ),
          ...(carregou || ocupado ? [] : [botao('Tentar de novo', tentar, '', { 'data-k': 'tentar' })]),
        );
        const semLinha = carregou && marca('', atual.padrao);
        padrao.replaceChildren(
          ...(semLinha ? [Pecas.cartao('Ajudante sem linha', { frase: 'Quando nenhuma linha serve.' }, semLinha)] : []),
        );
        acoesTabela.hidden = !carregou;
        botaoExemplo.hidden = atual.linhas.length > 0;
        cheia.hidden = atual.linhas.length < R.MAX.linhas;
        botaoNova.disabled = !cheia.hidden;
        aoLinhas?.(vista?.tabela.linhas.length);
        desenharBarra();
      });
    }
    function tentar() {
      reler();
      desenhar();
    }

    const ordem = h(
      'p',
      { class: 'p-ajuda' },
      'Quem manda: primeiro, o que você pede; depois, o orquestrador, se escrever o motivo; por último, esta tabela. ' +
        'Mudar aqui vale para os próximos ajudantes.',
    );
    const pagina = h('div', { class: 'tabela' }, ordem, estragada, lista, cheia, acoesTabela, padrao, historico, barra);

    /** Com algo por salvar, pergunta antes de sair e devolve true; depois da resposta, faz `ir`. */
    function segurar(ir: () => void): boolean {
      const mudancas = falta();
      // o que está indo já foi pedido: não se pergunta, e quem saiu não é levado de volta quando a resposta chega
      if (ocupado === 'salvar') seguir = null;
      if (!mudancas.length || ocupado === 'salvar') return false;
      const janela = Pecas.janela(
        'Salvar as mudanças da tabela?',
        [
          h(
            'ul',
            { class: 'tabela-mudancas' },
            mudancas.map(m => h('li', null, m)),
          ),
          outra && h('p', { class: 'p-ajuda' }, 'Outra janela salvou a tabela: para salvar as suas, recarregue antes.'),
        ],
        [
          ...(outra
            ? []
            : [
                {
                  texto: 'Salvar',
                  fazer: () => {
                    seguir = ir;
                    salvar();
                  },
                },
              ]),
          {
            texto: 'Descartar',
            classe: 'perigo',
            fazer: () => {
              descartar();
              // depois que a janela fechar: ela devolve o foco para onde estava
              setTimeout(ir);
            },
          },
        ],
        { 'data-cancelar': 'Continuar aqui' },
      );
      pergunta = { janela, depois: ir };
      return true;
    }

    // a página que estava aberta antes da recarga não some enquanto o servidor não responde
    categoria.oculta = window.sessionStorage.getItem('compasso.config.categoria') !== ID;
    ponte.aoTabela?.(receber);
    if (!ponte.aoTabela) categoria.oculta = true; // preload antigo
    desenhar();
    return { pagina: [pagina], ler: reler, segurar, projeto: abrirProjeto, pintar, ordem };
  }

  return { categoria, criar };
})();
