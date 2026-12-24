// A página "Memória" das Configurações (config.ts): se o que os agentes lembram entre conversas está funcionando, a chave
// dela e o que ela guarda. Quem diz o estado é o servidor (/api/memoria). Script comum (sem import), depois de pecas.js e
// antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigMemoria = (() => {
  const CHAVE = 'Memória entre conversas';
  const PRIVACIDADE = 'Privacidade';
  const ABRINDO = 'a memória está abrindo'; // o motivo do servidor enquanto ela abre (nucleo/memoria.go)
  const NAO_ABERTA = 'a memória ainda não foi aberta'; // o começo do motivo antes do primeiro agente (nucleo/memoria_ligar.go)
  const SEM_NADA = 'Nada respondeu: feche e abra o compasso.';
  const categoria: CategoriaConfig = {
    id: 'memoria',
    grupo: 'Missões',
    nome: 'Memória',
    curta: 'entre uma conversa e outra',
    icone: 'memoria',
    frase: 'O que os agentes lembram de uma conversa para a outra.',
    ajustes: [
      [CHAVE, 'lembrar esquecer ai-memory histórico'],
      [PRIVACIDADE, 'senha guardado histórico pasta texto'],
    ],
  };

  type Resposta = import('../comum/ipc').ParaRenderer['memoria'][0];

  const frase = (motivo: string) => `${motivo[0].toUpperCase()}${motivo.slice(1).replace(/\.$/, '')}.`;

  /** A cópia de segurança que falhou; '' = nenhuma. Desligada, ou com o ai-memory da pessoa, não há cópia a fazer. */
  function falhaDaCopia(c: ConfigServidor | null, m: Resposta | undefined) {
    if (!c?.memoria_ligada || !m?.aviso || m.modo === 'do_dono') return '';
    return `${frase(m.aviso)} O compasso tenta de novo quando o próximo agente abrir.`;
  }

  /**
   * O que a tela mostra. m: a resposta de /api/memoria; undefined: ainda não veio; null: o servidor não tem. Sem o campo
   * na configuração (servidor antigo), a página diz que está indisponível.
   */
  function estado(c: ConfigServidor | null, m: Resposta | undefined) {
    const ligada = c?.memoria_ligada;
    const como = (selo: string, frase: string, mais: { tom?: string; tentar?: boolean; pasta?: boolean } = {}) => ({
      disponivel: true,
      ligada: !!ligada,
      chave: true, // false: não há o que ligar ou desligar
      selo,
      tom: '',
      frase,
      tentar: false,
      pasta: false,
      ...mais,
    });
    if (ligada === undefined || m === null) return { ...como('', ''), disponivel: false, chave: false };
    // vale mesmo desligada: a memória em uso não é a do compasso
    if (m?.modo === 'do_dono')
      return {
        ...como(
          'usando o seu',
          'Você já usa o ai-memory neste computador. O compasso usa o seu e não muda nada nele. A chave fica ' +
            `desativada porque aqui não há memória do compasso para ligar.${m.motivo ? ` Achei: ${m.motivo}.` : ''}`,
        ),
        chave: false,
      };
    // a configuração manda: logo depois de desligar, o servidor ainda pode responder "nossa"
    if (!ligada)
      return como(
        'desligada',
        'Os agentes abertos agora começam sem lembrar das outras conversas. O que já foi guardado continua no lugar. ' +
          'Feche e reabra os que já estavam abertos.',
      );
    if (!m || m.modo === 'desligada') return como('conferindo', 'Conferindo a memória…');
    if (m.modo === 'nossa')
      return como('funcionando', 'Os agentes consultam o que já foi decidido.', { tom: 'ok', pasta: true });
    if (m.modo === 'parada' && m.motivo === ABRINDO) return como('abrindo', 'A memória está abrindo…', { pasta: true });
    // normal, e não falha: também é a resposta no instante em que se liga
    if (m.modo === 'parada' && m.motivo.startsWith(NAO_ABERTA))
      return como('ligada', 'Ela abre junto com o próximo agente.');
    if (m.modo === 'parada') {
      const motivo = m.motivo && `${frase(m.motivo)} `;
      return como('parada', `${motivo}Enquanto isso, os agentes abrem sem ela.`, {
        tom: 'erro',
        tentar: true,
        pasta: true,
      });
    }
    return como('sem resposta', m.motivo || `Esta tela não conhece o estado "${m.modo}". Feche e abra o compasso.`);
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
    const { h, botao, cartao, chave, etiqueta, linha } = Pecas;
    let config: ConfigServidor | null = null;
    let resposta: Resposta | undefined;
    let tentando = false;
    let semResposta: ReturnType<typeof setTimeout> | undefined;
    let semTentativa: ReturnType<typeof setTimeout>;

    const liga = chave(
      CHAVE,
      false,
      v => gravar({ memoria_ligada: v }),
      'O compasso guarda os seus pedidos e as decisões de cada projeto, e os agentes consultam antes de perguntar de ' +
        'novo. Ligar ou desligar vale para os agentes abertos depois; ao desligar, feche e reabra os que já estão ' +
        'abertos. Padrão: ligada.',
      { disabled: true },
    );
    liga.dataset.ajuste = CHAVE;
    const controle = liga.querySelector('input')!;

    const selo = h('span');
    const explica = h('span', { role: 'status' });
    const falhou = h('p', { class: 'p-erro', role: 'alert' });
    const tentar = botao('Tentar de novo', () => {
      if (tentando) return;
      tentando = true;
      falhou.textContent = '';
      // lado principal que não responde: o botão volta
      semTentativa = setTimeout(() => receber({ modo: '', motivo: SEM_NADA }), 25000);
      desenhar();
      ponte.memoria?.('tentar');
    });
    const copia = h('p', { class: 'p-erro', role: 'status' });
    const situacao = linha(selo, explica, tentar);
    situacao.firstElementChild!.append(falhou, copia);

    const guardado = linha(
      'O que fica guardado',
      'Os seus pedidos ao orquestrador, as decisões que os agentes anotam e os recados de uma conversa para a outra. ' +
        'Preferências suas podem valer em todos os projetos. Arquivos lidos e saídas de comandos não são guardados. ' +
        'Fica só neste computador, em texto comum. ' +
        'Uma senha digitada numa conversa pode ficar guardada, apesar do filtro. O que um agente consulta entra na ' +
        'conversa dele com o Claude.',
      botao('Abrir a pasta da memória', () => ponte.memoria?.('pasta')),
    );
    const pasta = guardado.querySelector('button')!;
    const privacidade = cartao(PRIVACIDADE, {}, guardado);
    privacidade.dataset.ajuste = PRIVACIDADE;
    const opcoes = [cartao('Memória', {}, liga, situacao), privacidade];
    const recado = h('p', { class: 'config-estado', role: 'status' });
    let aviso = ''; // por que a última mudança não valeu

    /** Só troca o que mudou: a releitura não pode fazer o leitor de tela repetir a situação. */
    const escrever = (el: HTMLElement, texto: string) => {
      if (el.textContent !== texto) el.textContent = texto;
    };
    function desenhar() {
      const e = estado(config, resposta);
      for (const o of opcoes) o.hidden = !e.disponivel;
      controle.disabled = !e.disponivel || !e.chave;
      controle.checked = e.ligada;
      if (selo.textContent !== e.selo) selo.replaceChildren(etiqueta(e.selo, e.tom));
      escrever(explica, e.frase);
      escrever(copia, falhaDaCopia(config, resposta));
      escrever(tentar, tentando ? 'Tentando…' : 'Tentar de novo');
      // o botão que some com o foco nele o entrega à chave
      const some = !e.tentar && !tentando;
      if (some && document.activeElement === tentar) controle.focus();
      tentar.hidden = some;
      if (tentando) tentar.setAttribute('aria-disabled', 'true');
      else tentar.removeAttribute('aria-disabled');
      if (e.selo !== 'parada') falhou.textContent = '';
      pasta.hidden = !e.pasta;
      recado.textContent = aviso || (e.disponivel ? '' : indisponivel);
    }
    function receber(m: Resposta) {
      const tentou = tentando;
      tentando = false;
      clearTimeout(semTentativa);
      clearTimeout(semResposta);
      resposta = m;
      desenhar();
      if (tentou && estado(config, m).selo === 'parada') falhou.textContent = 'Não abriu desta vez.';
    }
    function ler() {
      // lado principal antigo não conhece o pedido: nada responde
      if (resposta === undefined) semResposta ??= setTimeout(() => receber({ modo: '', motivo: SEM_NADA }), 8000);
      ponte.memoria?.('ler');
    }

    /** a: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, a: string) {
      config = c;
      aviso = a;
      if (c && !ponte.aoMemoria) resposta = null; // preload antigo
      desenhar();
      if (c?.memoria_ligada !== undefined) ler();
    }
    pintar(null, '');
    ponte.aoMemoria?.(receber);
    // Com a página na frente, relê sozinha: ela abre, cai e reabre sem avisar a tela.
    setInterval(() => {
      if (config?.memoria_ligada !== undefined && opcoes[0].checkVisibility()) ler();
    }, 2000);
    return { pagina: [recado, ...opcoes], pintar };
  }

  return { categoria, estado, falhaDaCopia, criar };
})();
