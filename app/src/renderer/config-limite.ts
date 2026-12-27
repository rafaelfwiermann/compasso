// A página "Limite de uso" das Configurações (config.ts): se quem parou pelo limite da conta continua sozinho quando ele
// volta, se o ajudante novo espera com o Claude no teto, e quanto já se usou de cada conta (a leitura e os tetos). Script comum (sem import), depois de pecas.js e antes de
// config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigLimite = (() => {
  const AJUSTE = 'Continuar quando o limite voltar';
  const AVISAR = 'Avisar quando o limite acabar e voltar';
  const MOSTRAR = 'Mostrar os limites na barra de cima';
  const TETOS = 'Tetos de uso';
  const ESPERA = 'Ajudante novo espera quando as 5 horas estão no teto';
  /** Os números, com as escolhas de cada um; padrao é o do servidor. */
  const NUMEROS: {
    campo: 'uso_a_cada_min';
    titulo: string;
    palavras: string;
    ajuda: string;
    unidade: string;
    opcoes: number[];
    padrao: number;
  }[] = [
    {
      campo: 'uso_a_cada_min',
      titulo: 'Ler a cada',
      palavras: 'tempo intervalo atualizar',
      ajuda:
        'Com algum agente aberto. Sem nenhum, a cada 15 min ou mais. O Claude aberto aqui também atualiza a cada resposta.',
      unidade: ' min',
      opcoes: [5, 10, 15, 30, 60],
      padrao: 5,
    },
  ];
  const categoria: CategoriaConfig = {
    id: 'limite',
    grupo: 'Missões',
    nome: 'Limite de uso',
    curta: 'leitura, avisos e continuar sozinho',
    icone: 'limite',
    frase: 'Quanto já se usou de cada conta, e o que acontece quando o limite do Claude acaba no meio do trabalho.',
    ajustes: [
      [AJUSTE, 'cinco horas semana acabou parou esperar sozinho retomar'],
      [AVISAR, 'aviso sino notificação voltou'],
      [MOSTRAR, 'uso contas porcentagem leitura'],
      ...NUMEROS.map((n): [string, string] => [n.titulo, n.palavras]),
      [TETOS, 'porcentagem'],
      [ESPERA, 'fila segurar abrir'],
    ],
  };

  /** O que a tela mostra. null ou sem o campo (servidor antigo): a opção não faria nada, então não aparece. */
  function estado(c: ConfigServidor | null) {
    const ligado = c?.limite_continuar;
    return {
      disponivel: ligado !== undefined,
      ligado: !!ligado,
      avisar: c?.limite_avisar, // undefined: o servidor não tem a opção
      // faltando mais de 24 horas, só o compasso acorda, e ele precisa da leitura para saber que o limite voltou
      frase: ligado
        ? c?.uso_ligado
          ? 'Quem parou pelo limite de 5 horas ou da semana continua sozinho quando ele volta.'
          : 'Quem parou pelo limite de 5 horas continua sozinho. Se faltar mais de 24 horas, você é avisado.'
        : 'Quem parar pelo limite espera você ou o orquestrador mandar continuar.',
      uso: c?.uso_ligado, // undefined: o servidor não tem a leitura
      fraseUso: c?.uso_ligado
        ? 'Lê o Claude Code, o Codex e o Antigravity instalados, com o login deles, sem gastar mensagem.'
        : 'Desligado: nenhuma IA é lida, os limites saem da barra e o sino não avisa do teto.',
      espera: c?.fila_limite_5h, // undefined: o servidor não tem a opção
      fraseEspera: !c?.fila_limite_5h
        ? 'Desligada: o ajudante novo abre mesmo com o Claude no teto, e pode parar no meio.'
        : c.uso_ligado
          ? `Ligada: com ${c.uso_teto_5h_pct ?? 90}% das 5 horas do Claude usados, o ajudante novo espera na fila e abre ` +
            'sozinho quando o limite voltar.'
          : 'Não vale agora: com os limites desligados aqui embaixo, o compasso não sabe quanto já se usou.',
      numeros: NUMEROS.map(n => c?.[n.campo] ?? n.padrao),
    };
  }

  /** aosTetos: abre onde os tetos se ajustam, em Suas IAs. */
  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string, aosTetos: () => void) {
    const { h, cartao, chave } = Pecas;
    const linha = chave(
      AJUSTE,
      false,
      v => gravar({ limite_continuar: v }),
      'No orquestrador e nos ajudantes. Vale na próxima abertura de cada agente. Os terminais avulsos seguem a ' +
        'configuração do seu Claude Code.',
      { disabled: true },
    );
    linha.dataset.ajuste = AJUSTE;
    const controle = linha.querySelector('input')!;
    const efeito = h('p', { class: 'p-ajuda', role: 'status' });
    const linhaAvisar = chave(
      AVISAR,
      false,
      v => gravar({ limite_avisar: v }),
      'Um aviso no sino quando o limite acaba, outro quando volta e um quando uma conta passa do teto. Desligado, os ' +
        'agentes continuam dizendo que esperam o limite; só o aviso do sino some. Vale na hora.',
      { disabled: true },
    );
    linhaAvisar.dataset.ajuste = AVISAR;
    const avisar = linhaAvisar.querySelector('input')!;
    const opcao = cartao('Quando o limite acaba', {}, linha, efeito, linhaAvisar);
    const linhaEspera = chave(
      ESPERA,
      false,
      v => gravar({ fila_limite_5h: v }),
      'Quem já trabalha segue, e sobra limite para o orquestrador. O limite da semana não segura ninguém. “Abrir agora”, no ajudante ' +
        'que está na fila, não espera. Vale em até 5 segundos, também para quem já está na fila. Padrão: ligada.',
      { disabled: true },
    );
    linhaEspera.dataset.ajuste = ESPERA;
    const espera = linhaEspera.querySelector('input')!;
    const efeitoEspera = h('p', { class: 'p-ajuda', role: 'status' });
    const cartaoEspera = cartao('Quando o Claude chega ao teto', {}, linhaEspera, efeitoEspera);
    const linhaMostrar = chave(
      MOSTRAR,
      false,
      v => gravar({ uso_ligado: v }),
      'Quanto já se usou das 5 horas e da semana em cada IA. Vale na hora, como os ajustes abaixo. Padrão: ligado.',
      { disabled: true },
    );
    linhaMostrar.dataset.ajuste = MOSTRAR;
    const mostrar = linhaMostrar.querySelector('input')!;
    const efeitoUso = h('p', { class: 'p-ajuda', role: 'status' });
    const seletores = NUMEROS.map(n => {
      const texto = (v: number) => [String(v), `${v}${n.unidade}`] as [string, string];
      const s = Pecas.seletor(n.opcoes.map(texto), '', () => gravar({ [n.campo]: Number(s.value) }), {
        disabled: true,
      });
      const linhaDele = Pecas.linha(n.titulo, `${n.ajuda} Padrão: ${texto(n.padrao)[1]}.`, s);
      linhaDele.dataset.ajuste = n.titulo;
      return { linhaDele, s, texto };
    });
    const linhaTetos = Pecas.linha(
      TETOS,
      'A partir de quanto o compasso avisa e, nas 5 horas do Claude, segura o ajudante novo. Cada IA tem os seus, na página dela, em Suas IAs.',
      Pecas.botao('Ajustar tetos', aosTetos),
    );
    linhaTetos.dataset.ajuste = TETOS;
    const cartaoUso = cartao(
      'Quanto já usou',
      {},
      linhaMostrar,
      efeitoUso,
      ...seletores.map(x => x.linhaDele),
      linhaTetos,
    );
    const recado = h('p', { class: 'config-estado', role: 'status' });

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      const e = estado(c);
      opcao.hidden = controle.disabled = !e.disponivel;
      controle.checked = e.ligado;
      efeito.textContent = e.disponivel ? e.frase : '';
      linhaAvisar.hidden = avisar.disabled = e.avisar === undefined;
      avisar.checked = !!e.avisar;
      cartaoEspera.hidden = espera.disabled = e.espera === undefined;
      espera.checked = !!e.espera;
      efeitoEspera.textContent = e.fraseEspera;
      cartaoUso.hidden = mostrar.disabled = e.uso === undefined;
      mostrar.checked = !!e.uso;
      efeitoUso.textContent = e.fraseUso;
      seletores.forEach(({ s, texto }, i) => {
        const [valor, nome] = texto(e.numeros[i]);
        // gravado por fora da lista: entra nela, em vez de aparecer outro valor
        if (![...s.options].some(o => o.value === valor)) s.append(h('option', { value: valor }, nome));
        s.value = valor;
        s.disabled = !e.uso;
      });
      recado.textContent = aviso || (e.disponivel ? '' : indisponivel);
    }
    pintar(null, '');
    return { pagina: [recado, opcao, cartaoEspera, cartaoUso], pintar };
  }

  return { categoria, estado, criar };
})();
