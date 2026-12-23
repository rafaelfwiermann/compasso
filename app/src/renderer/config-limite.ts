// A página "Limite de uso" das Configurações (config.ts): se quem parou pelo limite da conta continua sozinho quando ele
// volta. Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigLimite = (() => {
  const AJUSTE = 'Continuar quando o limite voltar';
  const AVISAR = 'Avisar quando o limite acabar e voltar';
  const categoria: CategoriaConfig = {
    id: 'limite',
    grupo: 'Missões',
    nome: 'Limite de uso',
    curta: 'continuar e avisar',
    icone: 'limite',
    frase: 'O que acontece quando o limite da sua conta do Claude acaba no meio do trabalho.',
    ajustes: [
      [AJUSTE, 'cinco horas semana acabou parou esperar sozinho retomar'],
      [AVISAR, 'aviso sino notificação voltou'],
    ],
  };

  /** O que a tela mostra. null ou sem o campo (servidor antigo): a opção não faria nada, então não aparece. */
  function estado(c: ConfigServidor | null) {
    const ligado = c?.limite_continuar;
    return {
      disponivel: ligado !== undefined,
      ligado: !!ligado,
      avisar: c?.limite_avisar, // undefined: o servidor não tem a opção
      frase: ligado
        ? 'Quem parou pelo limite de 5 horas continua sozinho. Se faltar mais de 24 horas, você é avisado.'
        : 'Quem parar pelo limite espera você ou o orquestrador mandar continuar.',
    };
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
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
      'Um aviso no sino quando o limite acaba e outro quando volta. Desligado, os agentes continuam dizendo que ' +
        'esperam o limite; só o aviso do sino some. Vale na hora.',
      { disabled: true },
    );
    linhaAvisar.dataset.ajuste = AVISAR;
    const avisar = linhaAvisar.querySelector('input')!;
    const opcao = cartao('Quando o limite acaba', {}, linha, efeito, linhaAvisar);
    const recado = h('p', { class: 'config-estado', role: 'status' });

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      const e = estado(c);
      opcao.hidden = controle.disabled = !e.disponivel;
      controle.checked = e.ligado;
      efeito.textContent = e.disponivel ? e.frase : '';
      linhaAvisar.hidden = avisar.disabled = e.avisar === undefined;
      avisar.checked = !!e.avisar;
      recado.textContent = aviso || (e.disponivel ? '' : indisponivel);
    }
    pintar(null, '');
    return { pagina: [recado, opcao], pintar };
  }

  return { categoria, estado, criar };
})();
