// A página "Orquestrador" das Configurações (config.ts): a permissão dele, o prazo das perguntas (config-prazo.ts), como o
// projeto e a missão abrem e a volta da pausa. Script comum (sem import), depois de config-prazo.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigOrquestrador = (() => {
  const categoria: CategoriaConfig = {
    id: 'orquestrador',
    grupo: 'Missões',
    nome: 'Orquestrador',
    curta: 'permissões, perguntas e como a missão abre',
    icone: 'orquestrador',
    frase: 'Como o orquestrador de cada missão trabalha.',
    ajustes: [
      ['Trabalhar sem pedir permissão', 'bypass permissions'],
      ['Pedir a situação ao abrir uma missão', 'primeiro pedido gastar uso abrir parado'],
      ['Retomar o orquestrador ao abrir o projeto', 'home aba continuar voltar sozinho'],
      ['Abrir a missão em', 'conversa terminais vista tela'],
      ['Orquestrador pausado volta sozinho quando chega um aviso', 'pausar continuar memória'],
      ...PrazoPergunta.ajustes,
    ],
  };

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
    const { h, cartao, chave } = Pecas;
    /** A busca acha a linha pelo nome do ajuste. */
    const ajuste = (nome: string, linhaDele: HTMLElement) => {
      linhaDele.dataset.ajuste = nome;
      return linhaDele;
    };
    const interruptor = (nome: string, frase: string, mudou: (ligado: boolean) => unknown) =>
      ajuste(nome, chave(nome, false, mudou, frase, { disabled: true }));
    const linhaBypass = interruptor(
      'Trabalhar sem pedir permissão',
      'Ligado, o orquestrador roda comandos e altera arquivos sem pedir a sua permissão (bypass permissions). ' +
        'Desligado, o Claude Code pergunta antes. Vale na próxima abertura do orquestrador. Os ajudantes continuam ' +
        'sempre em bypass. Se o seu Claude Code já usa bypass como padrão, desligar aqui não muda nada.',
      v => gravar({ bypass_orquestrador: v }),
    );
    const bypass = linhaBypass.querySelector('input')!;
    const abrirEm = Pecas.escolha<NonNullable<ConfigServidor['abrir_missao_em']>>(
      [
        { valor: 'terminais', titulo: 'Terminais (Padrão)', frase: 'O orquestrador e os ajudantes, em grade.' },
        { valor: 'conversa', titulo: 'Conversa', frase: 'As mensagens do orquestrador, com um painel ao lado.' },
        { valor: 'ultima', titulo: 'Como eu deixei', frase: 'Do jeito em que cada missão estava.' },
      ],
      'terminais',
      v => gravar({ abrir_missao_em: v }),
      'Abrir a missão em',
    );
    const cartaoAbrir = cartao(
      'Abrir a missão em',
      { frase: 'Vale na primeira vez que a missão aparece depois de abrir o compasso. Depois, Ctrl+Shift+T troca.' },
      ajuste('Abrir a missão em', abrirEm),
    );
    const linhaRetomar = interruptor(
      'Retomar o orquestrador ao abrir o projeto',
      'Ligado, abrir um projeto retoma o orquestrador da missão mais recente, e só o dela. Desligado, a missão aparece e ' +
        'ele espera o seu clique. Os das outras missões sempre esperam. Vale na próxima vez que você abrir um projeto. ' +
        'Padrão: ligado.',
      v => gravar({ projeto_retomar: v }),
    );
    const retomar = linhaRetomar.querySelector('input')!;
    const cartaoRetomar = cartao('Ao abrir um projeto', {}, linhaRetomar);
    const linhaPedir = interruptor(
      'Pedir a situação ao abrir uma missão',
      'Ligado, o orquestrador abre já contando onde a missão está, e isso gasta uso. Desligado, ele abre parado, mesmo ' +
        'com objetivo escrito: escreva para começar. O time escolhido no Início abre do mesmo jeito, e avisos e entregas ' +
        'continuam chegando. Vale na próxima abertura. Padrão: ligado.',
      v => gravar({ pedir_situacao: v }),
    );
    const pedir = linhaPedir.querySelector('input')!;
    const cartaoPedir = cartao('Ao abrir uma missão', {}, linhaPedir);
    const linhaVolta = interruptor(
      'Orquestrador pausado volta sozinho quando chega um aviso',
      'Ligado, quando um ajudante entrega ou falha, o orquestrador pausado abre de novo na mesma conversa e recebe o ' +
        'aviso. Desligado, ele continua pausado, o aviso espera por ele e o sino conta. Vale na hora. Padrão: ligado.',
      v => gravar({ orquestrador_pausado_volta: v }),
    );
    const voltaSozinho = linhaVolta.querySelector('input')!;
    const cartaoPausa = cartao('Pausa para poupar memória', {}, linhaVolta);
    const semConfig = h('p', { class: 'config-estado', role: 'status' }, indisponivel);
    const perguntas = PrazoPergunta.criar(gravar);

    /** aviso: por que a última mudança não valeu. */
    function pintar(real: ConfigServidor | null, aviso: string) {
      bypass.disabled = !real;
      bypass.checked = !!real?.bypass_orquestrador;
      // servidor antigo: a opção não faria nada, então não aparece
      cartaoRetomar.hidden = retomar.disabled = real?.projeto_retomar === undefined;
      retomar.checked = !!real?.projeto_retomar;
      cartaoPedir.hidden = pedir.disabled = real?.pedir_situacao === undefined;
      pedir.checked = !!real?.pedir_situacao;
      cartaoPausa.hidden = voltaSozinho.disabled = real?.orquestrador_pausado_volta === undefined;
      voltaSozinho.checked = !!real?.orquestrador_pausado_volta;
      cartaoAbrir.hidden = !real?.abrir_missao_em;
      for (const r of abrirEm.querySelectorAll('input')) {
        r.disabled = cartaoAbrir.hidden;
        r.checked = r.value === real?.abrir_missao_em;
      }
      semConfig.textContent = aviso || (real ? '' : indisponivel);
      perguntas.pintar(real);
    }
    return {
      pagina: [
        semConfig,
        cartao('Permissões', {}, linhaBypass),
        perguntas.opcao,
        cartaoRetomar,
        cartaoPedir,
        cartaoAbrir,
        cartaoPausa,
      ],
      pintar,
    };
  }

  return { categoria, criar };
})();
