// A seção do Jev, no alto de "Quem faz cada tarefa" (config.ts): ligar o modelo que escolhe a linha, o serviço perguntado
// primeiro, a chave de cada serviço e, numa frase, se ele vai rodar. A chave sai do campo no mesmo instante em que vai, e não
// é guardada em lugar nenhum daqui. Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigDecisor = (() => {
  type Servico = import('../comum/decisor').ServicoDecisor;
  type Pedido = import('../comum/decisor').PedidoDecisor;
  type Resposta = import('../comum/ipc').ParaRenderer['decisor'][0];

  const LIGAR = 'Ligar o Jev'; // o mesmo nome está na busca (config-tabela.ts)
  const SEM_NADA = 'Nada respondeu: feche e abra o compasso.';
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

  const maiuscula = (s: string) => s && s[0].toUpperCase() + s.slice(1);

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

  /** Só troca o que mudou: o leitor de tela não repete o que já disse. */
  const escrever = (el: HTMLElement, texto: string) => {
    if (el.textContent !== texto) el.textContent = texto;
  };
  const ocupar = (b: HTMLElement, ocupado: boolean, texto: string) => {
    escrever(b, texto);
    if (ocupado) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  };

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, botao, cartao, chave, etiqueta, linha, seletor } = Pecas;
    let config: ConfigServidor | null = null;
    let servicos: Servico[] | null = null; // null: não veio, ou o servidor não tem o Jev
    let linhas: number | undefined;
    let ordem: { el: HTMLElement; semJev: string } | undefined;

    /** Uma linha por serviço: a chave dele e o que se faz com ela. */
    function doServico(id: string) {
      let s: Servico = { id, nome: id, tem_chave: false };
      let ocupado: '' | 'gravar' | 'apagar' | 'testar' = '';
      let trocando = false;
      let apagando = false;
      let erro = '';
      let certo = '';
      let prazo: ReturnType<typeof setTimeout>;

      function pedir(tipo: 'gravar' | 'apagar' | 'testar', valor = '') {
        ocupado = tipo;
        erro = certo = '';
        // lado principal que não responde: os botões voltam
        prazo = setTimeout(() => receber({ pedido: tipo, servico: id, erro: SEM_NADA }), 20000);
        ponte.decisor?.((tipo === 'gravar' ? { tipo, servico: id, chave: valor } : { tipo, servico: id }) as Pedido);
        desenhar();
      }
      const campo = h('input', {
        type: 'password',
        autocomplete: 'new-password', // o navegador não preenche sozinho
        spellcheck: 'false',
        maxlength: '4096',
        placeholder: 'Cole a chave aqui',
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            gravarChave();
          }
        },
      });
      function gravarChave() {
        if (ocupado) return;
        const valor = campo.value;
        campo.value = ''; // sai da tela agora, dê certo ou não
        if (valor.trim()) return pedir('gravar', valor);
        erro = 'Cole a chave no campo antes de gravar.';
        certo = '';
        desenhar();
        campo.focus();
      }
      /** Sai de "Trocar" ou da pergunta de apagar, e devolve o teclado a quem abriu. */
      function desistir() {
        const volta = apagando ? apagar : trocar;
        trocando = apagando = false;
        campo.value = '';
        erro = '';
        desenhar();
        volta.focus();
      }

      const gravarBotao = botao('Gravar', gravarChave);
      const cancelar = botao('Cancelar', desistir, 'liso');
      const testar = botao('Testar', () => !ocupado && pedir('testar'));
      const trocar = botao('Trocar', () => {
        if (ocupado) return;
        trocando = true;
        erro = certo = '';
        desenhar();
        campo.focus();
      });
      const apagar = botao('Apagar', () => {
        if (ocupado) return;
        apagando = true;
        erro = certo = '';
        desenhar();
        nao.focus();
      });
      const pergunta = h('span', null, 'Apagar a chave?');
      const nao = botao('Cancelar', desistir, 'liso');
      const sim = botao('Apagar a chave', () => !ocupado && pedir('apagar'), 'perigo');

      const selo = h('span');
      const nome = h('span');
      const guarda = h('p', { class: 'p-ajuda' }, GUARDA[id] ?? '');
      const sobreTestar = h('p', { class: 'p-ajuda' }, TESTAR);
      const falha = h('p', { class: 'p-erro', role: 'alert' });
      const bom = h('p', { class: 'p-ajuda', role: 'status' });
      const controle = h(
        'div',
        {
          class: 'p-controle',
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || ocupado || !(trocando || apagando)) return;
            e.preventDefault();
            e.stopPropagation(); // o Esc é só desta linha
            desistir();
          },
        },
        campo,
        gravarBotao,
        cancelar,
        testar,
        trocar,
        apagar,
        pergunta,
        nao,
        sim,
      );
      const el = h(
        'div',
        { class: 'p-linha decisor-linha', 'data-servico': id },
        h('div', { class: 'p-texto' }, h('div', { class: 'p-titulo' }, nome, selo), guarda, sobreTestar, falha, bom),
        controle,
      );

      function desenhar() {
        const tem = s.tem_chave;
        const fechada = !tem && !!s.erro; // há uma gravada, e ela não abre
        const escrevendo = !tem || trocando;
        escrever(nome, s.nome);
        const marca = tem ? 'chave gravada' : fechada ? 'não abre' : '';
        if (selo.textContent !== marca) selo.replaceChildren(marca ? etiqueta(marca, tem ? 'ok' : 'erro') : '');
        campo.setAttribute('aria-label', `Chave do ${s.nome}`);
        campo.hidden = gravarBotao.hidden = !escrevendo || apagando;
        cancelar.hidden = !trocando;
        testar.hidden = trocar.hidden = sobreTestar.hidden = !tem || trocando || apagando;
        apagar.hidden = !(tem || fechada) || trocando || apagando;
        pergunta.hidden = nao.hidden = sim.hidden = !apagando;
        ocupar(gravarBotao, ocupado === 'gravar', ocupado === 'gravar' ? 'Gravando…' : 'Gravar');
        ocupar(testar, ocupado === 'testar', ocupado === 'testar' ? 'Testando…' : 'Testar');
        ocupar(sim, ocupado === 'apagar', ocupado === 'apagar' ? 'Apagando…' : 'Apagar a chave');
        // o que se apertou diz a quem: há duas linhas com os mesmos botões
        for (const b of [gravarBotao, testar, trocar, apagar]) b.setAttribute('aria-describedby', `decisor-${id}`);
        escrever(falha, erro || (fechada ? `${maiuscula(s.erro!)}.` : ''));
        escrever(bom, certo);
      }

      function receber(r: NonNullable<Resposta>) {
        clearTimeout(prazo);
        ocupado = '';
        const tinha = el.contains(document.activeElement); // o botão que some leva o teclado junto
        if ('erro' in r) erro = r.erro;
        else if ('teste' in r) {
          if (r.teste.ok) certo = 'A chave funcionou.';
          else erro = `O teste falhou: ${r.teste.motivo}.`;
        } else {
          trocando = apagando = false;
          certo = r.pedido === 'gravar' ? 'Chave gravada. Use Testar para conferir.' : 'Chave apagada.';
        }
        desenhar();
        if (!tinha) return;
        if ('erro' in r && r.pedido === 'gravar') campo.focus();
        else if (r.pedido === 'gravar') testar.focus();
        else if (r.pedido === 'apagar' && !('erro' in r)) campo.focus();
      }

      nome.id = `decisor-${id}`;
      return {
        el,
        receber,
        mudou(novo: Servico) {
          s = novo;
          desenhar();
        },
        /** Ao abrir as Configurações de novo: o que ficou pela metade não volta. */
        limpar() {
          campo.value = '';
          if (ocupado) return;
          trocando = apagando = false;
          erro = certo = '';
          desenhar();
        },
      };
    }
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
