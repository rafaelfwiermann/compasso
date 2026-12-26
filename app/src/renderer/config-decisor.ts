// A seção do Jev, no alto de "Quem faz cada tarefa" (config.ts): ligar o modelo que escolhe a linha, o serviço perguntado
// primeiro, a chave de cada serviço (chave-linha.ts) e, numa frase, se ele vai rodar. Script comum (sem import), depois de
// pecas.js e chave-linha.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigDecisor = (() => {
  type Servico = import('../comum/decisor').ServicoDecisor;
  type Pedido = import('../comum/decisor').PedidoDecisor;
  type Resposta = import('../comum/ipc').ParaRenderer['decisor'][0];

  const LIGAR = 'Ligar o Jev'; // o mesmo nome está na busca (config-tabela.ts)
  const GUARDA: Record<string, string> = {
    openrouter: 'O compasso exige que o texto não seja guardado.',
    typesafe: 'Não guardar o texto depende do seu contrato com eles.',
  };
  const SAI =
    'O título, o objetivo, o que fazer e os nomes de arquivo de cada task, e as linhas da tabela, são enviados ao ' +
    'serviço escolhido. Contexto, prints, caminhos e código não vão. Task com e-mail, telefone, IP, CPF, CNPJ, RG, ' +
    'cartão, texto de conexão, chave, senha ou token reconhecível não é enviada; o que vem depois de “senha” ou ' +
    '“token” e pode ser o valor é escondido. Nome de cliente, e senha escrita sem essas palavras antes, o compasso ' +
    'não reconhece.';
  const TESTAR = 'Testar só roda no seu clique, não leva texto de task e funciona também com o Jev desligado.';
  // quem manda na linha com o Jev rodando; sem ele, vale a frase da própria tabela
  const ORDEM =
    'Quem manda: primeiro, o que você pede; depois, o passo do workflow; por último, a linha que o Jev escolher. O ' +
    'orquestrador só escolhe depois de o Jev falhar na task. Mudar aqui vale para os próximos ajudantes.';

  /** A frase da situação, e se o Jev vai ser perguntado. linhas: as da tabela salva; undefined: ainda não veio. Pura. */
  function situacao(ligado: boolean, preferido: string, servicos: Servico[], linhas?: number) {
    const parado = (texto: string) => ({ texto, roda: false });
    if (!ligado) return parado('Desligado: quem escolhe a linha é o orquestrador.');
    const boas = servicos.filter(s => s.tem_chave);
    if (!boas.length && !servicos.some(s => s.erro))
      return parado('Ligado, mas sem chave: o orquestrador continua escolhendo.');
    if (linhas === 0) return parado('Ligado, mas a tabela está vazia: o orquestrador continua escolhendo.');
    if (linhas === undefined) return parado('Ligado. Conferindo a tabela…');
    if (!boas.length)
      return {
        texto: 'Ligado, mas a chave gravada não abre: grave-a de novo. Até lá, o orquestrador escolhe a linha.',
        roda: true, // o servidor pergunta, falha e entrega a linha ao orquestrador
      };
    const primeiro = boas.find(s => s.id === preferido) ?? boas[0];
    const outro = boas.length > 1 ? ' Se um falhar, a task vai para o outro.' : '';
    return { texto: `Rodando: o Jev escolhe a linha, pelo ${primeiro.nome}.${outro}`, roda: true };
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, cartao, chave, linha, seletor } = Pecas;
    const { escrever } = LinhaChave;
    let config: ConfigServidor | null = null;
    let servicos: Servico[] | null = null; // null: não veio, ou o servidor não tem o Jev
    let linhas: number | undefined;
    let ordem: { el: HTMLElement; semJev: string } | undefined;

    /** Uma linha por serviço: a chave dele e o que se faz com ela. */
    const doServico = (id: string) =>
      LinhaChave.criar({
        id,
        guarda: GUARDA[id] ?? '',
        testar: TESTAR,
        pedir: (tipo, valor) =>
          ponte.decisor?.((tipo === 'gravar' ? { tipo, servico: id, chave: valor } : { tipo, servico: id }) as Pedido),
      });
    const doId = new Map<string, ReturnType<typeof doServico>>();

    const liga = chave(
      LIGAR,
      false,
      v => gravar({ decisor_ligado: v }),
      'Um modelo de decisão escolhe a linha da tabela. Desligado, quem escolhe é o orquestrador. Se ele falhar 3 vezes, ' +
        'o orquestrador escolhe a linha daquela task e avisa você. Vale na próxima delegação. Padrão: desligado.',
      { disabled: true },
    );
    liga.dataset.ajuste = LIGAR;
    const ligado = liga.querySelector('input')!;
    const frase = h('p', { role: 'status' });
    const recusa = h('p', { class: 'p-erro', role: 'alert' });
    const preferido = seletor(
      [
        ['openrouter', 'OpenRouter (Padrão)'],
        ['typesafe', 'TypeSafe'],
      ],
      'openrouter',
      () => gravar({ decisor_servico: preferido.value as ConfigServidor['decisor_servico'] }),
    );
    const cartaoChaves = cartao(
      'Chaves',
      {},
      linha('Serviço perguntado primeiro', 'Com chave nos dois, o outro fica para quando este falhar.', preferido),
    );
    const caixa = cartaoChaves.lastElementChild as HTMLElement; // cada serviço entra como mais uma linha dela
    const secao = h(
      'div',
      { class: 'decisor' },
      cartao(
        'Jev, o modelo que escolhe a linha',
        {},
        liga,
        frase,
        h('p', { class: 'p-ajuda' }, h('b', null, 'O que sai do computador: '), SAI),
        recusa,
      ),
      cartaoChaves,
    );

    let aviso = ''; // por que a última mudança não valeu
    let falhaLer = '';
    function desenhar() {
      const tem = config?.decisor_ligado !== undefined && (servicos !== null || !!falhaLer);
      secao.hidden = !tem;
      ligado.disabled = preferido.disabled = !tem;
      ligado.checked = !!config?.decisor_ligado;
      preferido.value = config?.decisor_servico ?? 'openrouter';
      cartaoChaves.hidden = !servicos;
      const agora = situacao(ligado.checked, preferido.value, servicos ?? [], linhas);
      escrever(frase, servicos ? agora.texto : '');
      escrever(recusa, aviso || falhaLer);
      if (ordem) escrever(ordem.el, tem && agora.roda ? ORDEM : ordem.semJev);
    }

    function receber(r: Resposta) {
      if (!r) servicos = null;
      else if (r.pedido === 'ler' && 'erro' in r) falhaLer = r.erro;
      else {
        if ('ok' in r) {
          falhaLer = '';
          servicos = r.ok;
          for (const s of r.ok) {
            let dele = doId.get(s.id);
            if (!dele) {
              doId.set(s.id, (dele = doServico(s.id)));
              caixa.append(dele.el);
            }
            dele.mudou(s);
          }
        }
        if (r.pedido !== 'ler') doId.get(r.servico)?.receber(r);
      }
      desenhar();
    }
    ponte.aoDecisor?.(receber);
    desenhar();

    return {
      pagina: [secao],
      /** a: por que a última mudança não valeu. */
      pintar(c: ConfigServidor | null, a: string) {
        config = c;
        aviso = a;
        desenhar();
      },
      ler() {
        for (const s of doId.values()) s.limpar();
        ponte.decisor?.({ tipo: 'ler' });
      },
      /** n: quantas linhas tem a tabela salva. */
      linhas(n: number | undefined) {
        linhas = n;
        desenhar();
      },
      /** A frase "Quem manda" da tabela, que muda com o Jev rodando. */
      ordem(el: HTMLElement) {
        ordem = { el, semJev: el.textContent ?? '' };
        desenhar();
      },
    };
  }

  return { situacao, criar };
})();
