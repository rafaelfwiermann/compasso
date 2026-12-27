// A página "Mensagens automáticas" das Configurações (config.ts): o que o compasso escreve sozinho às IAs, com o texto exato que o
// servidor manda, e o texto que o dono acrescenta no fim das que aceitam. Script comum (sem import), depois de pecas.js e antes
// de config.js.

type MensagemDoServidor = import('../comum/mensagens').MensagemAuto;
type RespostaDasMensagens = import('../comum/mensagens').RespostaMensagens;
type CampoDoDono = 'texto_instrucoes' | 'texto_entrega' | 'texto_modelo_task' | 'texto_protocolo';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigMensagens = (() => {
  const ANTIGO = 'O compasso aberto é de uma versão anterior e não diz os textos. Feche e abra o compasso.';
  // o que a busca acha mesmo antes de o servidor dizer os nomes das mensagens
  const FIXO: [string, string] = ['Acrescentar um texto seu', 'instruções modelo da task protocolo aviso de entrega'];
  const categoria: CategoriaConfig = {
    id: 'mensagens',
    grupo: 'Automático',
    nome: 'Mensagens automáticas',
    curta: 'o que o compasso escreve às IAs',
    icone: 'mensagens',
    frase: 'O que o compasso escreve sozinho às IAs, com o texto exato.',
    ajustes: [FIXO],
  };
  // [o que vai na linha, o que se lê ao abrir]; uso que esta tela não conhece não diz nada
  const USO: Record<string, [string, string]> = {
    abre: ['gasta uso', 'Gasta uso: é o pedido que começa uma resposta.'],
    acorda: ['gasta uso', 'Gasta uso: acorda quem está parado, e ele responde.'],
    junto: ['vai junto', 'Vai junto de algo que a IA já ia ler: não começa uma resposta.'],
    nada: ['não gasta', 'Não gasta uso: não chega à IA.'],
  };
  const PARA: [string, string][] = [
    ['orquestrador', 'Para o orquestrador'],
    ['ajudante', 'Para o ajudante'],
  ];
  const EXEMPLO: Record<CampoDoDono, string> = {
    texto_instrucoes: 'Me responda em até 5 linhas.',
    texto_entrega: 'Antes de fechar a etapa, me mostre a captura.',
    texto_modelo_task: 'Toda task de tela pede captura nos três temas.',
    texto_protocolo: 'Escreva os comentários do código em português.',
  };

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, icone, botao, etiqueta, seletor, campo } = Pecas;
    let config: ConfigServidor | null = null;
    let itens: MensagemDoServidor[] = [];
    let maximo = 2000;
    let problema = 'Lendo as mensagens…';
    let espera: ReturnType<typeof setTimeout> | undefined;
    let motivo = ''; // o que o servidor disse ao recusar a mudança que está no ar
    const linhas = new Map<string, ReturnType<typeof novaLinha>>();

    const busca = h('input', {
      type: 'search',
      placeholder: 'Buscar no nome ou no texto',
      'aria-label': 'Buscar no nome ou no texto',
      oninput: () => desenhar(),
    });
    const filtro = seletor(
      [
        ['', 'Todas'],
        ['uso', 'As que gastam uso'],
        ['aceita', 'Aceitam texto seu'],
        ['com', 'Com o seu texto'],
      ],
      '',
      () => desenhar(),
      { 'aria-label': 'Mostrar' },
    );
    let exemplo = false;
    const vistas = ['Com os nomes', 'Com um exemplo'].map((nome, i) =>
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            exemplo = !!i;
            desenhar();
          },
        },
        nome,
      ),
    );
    const vista = h('div', { class: 'lado-vistas', role: 'group', 'aria-label': 'O que muda aparece' }, vistas);
    const filtros = h(
      'div',
      { class: 'auto-filtros', 'data-ajuste': FIXO[0] },
      h('div', { class: 'config-busca' }, icone('busca', 14), busca),
      filtro,
      vista,
    );
    const explica = h(
      'p',
      { class: 'p-ajuda msg-explica' },
      'O que está marcado muda a cada vez. Os avisos ao orquestrador, e os pedidos que acordam um ajudante, chegam ' +
        'depois da linha “Aviso do compasso (não é erro):”.',
    );
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const deNovo = botao('Tentar de novo', () => ler());
    const nada = h('p', { class: 'config-estado', role: 'status' });
    const grupos = PARA.map(([para, nome]) => {
      const lista = h('ul', { class: 'p-caixa auto-itens' });
      return { para, lista, el: h('section', { class: 'auto-secao' }, h('h2', { class: 'msg-grupo' }, nome), lista) };
    });

    const doDono = (m: MensagemDoServidor) =>
      (m.campo && (config?.[m.campo as CampoDoDono] as string | undefined)) || '';

    function novaLinha(id: string) {
      const area = `msg-${id}`;
      let m: MensagemDoServidor;
      let editando = false;
      let antes: string | null = null; // o texto de antes da última mudança: o Desfazer
      let enviado: { valor: string; antes: string | null } | null = null; // mudança ainda sem resposta
      let falhou = '';

      const nome = h('b');
      const marcas = h('span', { class: 'msg-marcas' });
      const quando = h('span', { class: 'p-ajuda' });
      const uso = h('span', { class: 'p-suave' });
      const abre = h(
        'button',
        {
          type: 'button',
          class: 'auto-abre',
          'aria-expanded': 'false',
          'aria-controls': area,
          onclick: () => abrir(detalhe.hidden),
        },
        icone('seta', 14),
        h('span', null, h('span', { class: 'auto-nome' }, nome, marcas), quando),
      );

      const texto = h('div');
      const doTexto = h('pre', { class: 'msg-texto' });
      const seu = h('div', null, h('p', { class: 'msg-caso' }, 'O seu texto, no fim'), doTexto);
      const fixa = h('p', { class: 'p-ajuda' });
      const custo = h('p', { class: 'p-ajuda' });
      const erro = h('p', { class: 'p-erro', role: 'alert' });
      const mudar = botao('', () => editar());
      const original = botao('Voltar ao original', () => mandar(''), 'liso');
      const desfazer = botao('Desfazer', () => mandar(antes ?? '', true), 'liso');
      const acoes = h('div', { class: 'msg-acoes' }, mudar, original, desfazer);

      const escrita = h('textarea', {
        rows: '4',
        oninput: () => {
          falhou = '';
          desenharDono();
        },
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          if (escrita.value.trim() === doDono(m).trim()) cancelar(); // com mudança, só o botão descarta
        },
      });
      const contador = h('span', { class: 'p-suave msg-contador' });
      const salvar = botao(
        'Salvar',
        () => {
          const v = escrita.value.trim();
          if (v) return mandar(v);
          falhou = 'Escreva algo, ou cancele.';
          desenharDono();
          escrita.focus();
        },
        'forte',
      );
      const cancela = botao('Cancelar', () => cancelar(), 'liso');
      const quadro = campo('O seu texto, no fim', escrita);
      const ajuda = h('p', { class: 'p-ajuda' });
      const editor = h('div', null, quadro, ajuda, h('div', { class: 'msg-acoes' }, salvar, cancela, contador));
      const dono = h('div', null, seu, custo, editor, acoes, erro, fixa);
      const detalhe = h('div', { class: 'auto-detalhe', id: area, hidden: true }, texto, dono);
      const el = h('li', null, h('div', { class: 'auto-linha' }, abre, uso), detalhe);

      function abrir(sim: boolean) {
        detalhe.hidden = !sim;
        abre.setAttribute('aria-expanded', String(sim));
      }
      function editar() {
        editando = true;
        falhou = '';
        escrita.value = doDono(m);
        desenharDono();
        escrita.focus();
      }
      function cancelar() {
        editando = false;
        falhou = '';
        desenharDono();
        mudar.focus();
      }
      /** desfazendo: não sobra o que desfazer depois. */
      function mandar(valor: string, desfazendo = false) {
        if (enviado) return;
        const n = [...valor].length;
        if (n > maximo) {
          falhou = `O texto tem ${n} letras, e o máximo é ${maximo}. Encurte e salve.`;
          return desenharDono();
        }
        enviado = { valor, antes: desfazendo ? null : doDono(m) };
        falhou = '';
        desenharDono();
        gravar({ [m.campo!]: valor });
      }
      /** A config chegou: o que se mandou valeu, ou não. */
      function responder(aviso: string) {
        if (!enviado) return;
        const { valor, antes: o } = enviado;
        enviado = null;
        if (doDono(m) !== valor) {
          const porque = aviso || (motivo ? `Não salvei: ${motivo.replace(/\.$/, '')}.` : 'Não salvei.');
          falhou = `${porque} O que você escreveu continua aqui; tente de novo.`;
          return;
        }
        antes = o;
        const noEditor = editando;
        editando = false;
        // o foco estava num botão que vai sumir
        if (noEditor || document.activeElement === document.body) queueMicrotask(() => mudar.focus());
      }
      function desenharDono() {
        const meu = doDono(m);
        const aceita = !!m.campo && config?.[m.campo as CampoDoDono] !== undefined;
        fixa.textContent = m.fixa ? `Texto fixo. ${m.fixa}` : '';
        fixa.hidden = !m.fixa;
        seu.hidden = !aceita || editando || !meu;
        doTexto.textContent = meu;
        editor.hidden = !aceita || !editando;
        acoes.hidden = !aceita || editando;
        mudar.textContent = meu ? 'Mudar o seu texto' : 'Acrescentar um texto seu';
        original.hidden = !meu;
        desfazer.hidden = antes === null;
        for (const b of [mudar, original, desfazer, cancela]) b.disabled = !!enviado;
        // esperando a resposta, o botão fica aceso e não perde o teclado
        salvar.setAttribute('aria-disabled', String(!!enviado));
        salvar.textContent = enviado ? 'Salvando…' : 'Salvar';
        const n = [...escrita.value.trim()].length;
        contador.textContent = `${n} de ${maximo}`;
        contador.className = `p-suave msg-contador${n > maximo ? ' msg-passou' : ''}`;
        erro.textContent = falhou;
        erro.hidden = !falhou;
        custo.textContent = m.custo ?? '';
        custo.hidden = !m.custo || (!editando && !meu);
      }
      function desenharTexto() {
        const [, gasto = ''] = USO[m.uso] ?? [];
        texto.replaceChildren(
          h('p', { class: 'p-ajuda' }, gasto),
          ...(m.desligada
            ? [h('p', { class: 'p-ajuda' }, 'Como as suas Configurações estão, esta mensagem não sai.')]
            : []),
          ...m.textos.flatMap(t => [
            ...(t.caso ? [h('p', { class: 'msg-caso' }, t.caso)] : []),
            h(
              'pre',
              { class: 'msg-texto', tabindex: '0', 'aria-label': t.caso || m.nome },
              t.pedacos.map(p => (p.nome ? h('mark', null, exemplo ? p.t : p.nome) : p.t)),
            ),
          ]),
        );
      }
      function pintar(nova: MensagemDoServidor) {
        m = nova;
        nome.textContent = m.nome;
        quando.textContent = m.quando;
        abre.setAttribute('data-ajuste', m.nome);
        uso.textContent = USO[m.uso]?.[0] ?? '';
        marcas.replaceChildren(
          ...(doDono(m) ? [etiqueta('com o seu texto')] : []),
          ...(m.desligada ? [etiqueta('não sai agora')] : []),
        );
        const ex = m.campo && EXEMPLO[m.campo as CampoDoDono];
        ajuda.textContent =
          (ex ? `Ex.: “${ex}” ` : '') + 'Vai em toda mensagem destas, em todos os projetos. Não ponha senha.';
        desenharTexto();
        desenharDono();
      }
      return { el, pintar, responder, abrir, m: () => m };
    }

    /** Um texto por trecho, como o dono lê: com os nomes e com o exemplo, para a busca achar os dois. */
    const tudo = (m: MensagemDoServidor) =>
      [m.nome, ...m.textos.flatMap(t => [t.pedacos.map(p => p.t).join(''), t.pedacos.map(p => p.nome || p.t).join('')])]
        .concat(doDono(m))
        .join('\n');

    function passa(m: MensagemDoServidor) {
      const { simples } = ConfigAutomaticoRegras;
      const f = filtro.value;
      if (f === 'uso' && m.uso !== 'abre' && m.uso !== 'acorda') return false;
      if (f === 'aceita' && !m.campo) return false;
      if (f === 'com' && !doDono(m)) return false;
      return simples(tudo(m)).includes(simples(busca.value.trim()));
    }

    function desenhar() {
      const ha = !!config && !!itens.length;
      vistas.forEach((b, i) => b.setAttribute('aria-pressed', String(exemplo === !!i)));
      recado.textContent = problema;
      deNovo.hidden = !problema.startsWith('Não consegui');
      filtros.hidden = explica.hidden = !ha;
      let total = 0;
      for (const g of grupos) {
        const dele = ha ? itens.filter(m => m.para === g.para) : [];
        const els = dele.map(m => {
          let l = linhas.get(m.id);
          if (!l) linhas.set(m.id, (l = novaLinha(m.id)));
          l.pintar(m);
          l.el.hidden = !passa(m);
          if (!l.el.hidden) total++;
          return l.el;
        });
        // mexer na lista tira o foco de quem está escrevendo: só quando ela muda
        if (els.length !== g.lista.children.length || els.some((e, i) => g.lista.children[i] !== e))
          g.lista.replaceChildren(...els);
        g.el.hidden = !dele.some(m => !linhas.get(m.id)!.el.hidden);
      }
      nada.textContent = ha && !total ? 'Nada com essa busca.' : '';
    }

    function chegou(r: RespostaDasMensagens | null) {
      clearTimeout(espera);
      if (!r) [itens, problema] = [[], ANTIGO];
      else if ('erro' in r) problema = `Não consegui ler as mensagens: ${r.erro}`;
      else {
        [itens, maximo, problema] = [r.itens, r.max_texto, ''];
        categoria.ajustes = [FIXO, ...itens.map((m): [string, string] => [m.nome, ''])];
      }
      desenhar();
    }
    function ler() {
      if (!ponte.lerMensagens) return chegou(null);
      ponte.lerMensagens();
      clearTimeout(espera);
      // lado principal antigo descarta o pedido sem responder
      espera = setTimeout(() => chegou(null), 8000); // o pedido ao servidor desiste em 5 s (main/mensagens.ts)
    }
    ponte.aoMensagens?.(chegou);

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      config = c;
      for (const l of linhas.values()) l.responder(aviso);
      motivo = '';
      desenhar();
    }
    /** Chega antes do pintar que responde à mudança recusada. */
    const recusa = (porque: string) => void (motivo = porque);
    /** Antes de a busca das Configurações levar o teclado a uma linha: ela aparece e abre. */
    function revelar(nome: string) {
      busca.value = '';
      filtro.value = '';
      desenhar();
      [...linhas.values()].find(l => l.m().nome === nome)?.abrir(true);
    }
    desenhar();
    return { pagina: [recado, deNovo, filtros, explica, nada, ...grupos.map(g => g.el)], pintar, ler, revelar, recusa };
  }

  return { categoria, criar };
})();
