// A página "Ajudantes" das Configurações (config.ts): a fila em que o ajudante novo espera quando o computador está
// apertado, o que fazer com quem pede permissão para um comando, se ele pode abrir no Codex (ir para lá no teto do Claude, e só se a
// task couber) e com que MCPs. O dono pensa no que sobra livre; o servidor guarda o uso do processador (100 menos o livre) e a espera em
// segundos. Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigAjudantes = (() => {
  const CHAVE = 'Fila de ajudantes';
  const PERMISSAO = 'Quando um ajudante pede permissão para um comando';
  const MCPS = 'Ajudante abre só com os MCPs que usa';
  const CODEX = 'Ajudantes em Codex';
  const NO_TETO = 'Passar para o Codex quando o Claude estiver no teto';
  const CABE = 'No Codex, só abrir a task que cabe';
  const ENXUTO = 'Abrir ajudantes sem as skills e a memória do próprio Claude que eles não usam';
  const PARADO = {
    titulo: 'Avisar do ajudante parado depois de',
    palavras: 'sem entregar travado tempo tolerância',
    unidade: 'minutos',
    min: 1,
    max: 30,
    ajuda:
      'O orquestrador é avisado de quem parou sem entregar. De 1 a 30. Vale para quem parar depois. Padrão: 2 minutos.',
    ler: (c: ConfigServidor) => c.parado_aviso_min ?? 2,
    mudanca: (n: number): Partial<ConfigServidor> => ({ parado_aviso_min: n }),
  };
  /** Os três ajustes, nas unidades da tela. min e max são os do servidor, já convertidos. */
  const NUMEROS = [
    {
      titulo: 'Deixar livre na memória',
      palavras: 'ram',
      unidade: '%',
      min: 5,
      max: 50,
      ajuda: 'Com menos que isso livre, o ajudante novo espera. De 5 a 50%. Padrão: 10%.',
      ler: (c: ConfigServidor) => c.fila_memoria_pct ?? 10,
      mudanca: (n: number): Partial<ConfigServidor> => ({ fila_memoria_pct: n }),
    },
    {
      titulo: 'Deixar livre no processador',
      palavras: 'cpu',
      unidade: '%',
      min: 0,
      max: 50,
      ajuda: 'Média do último minuto. De 0 a 50%; com 0% o processador não é olhado. Padrão: 40%.',
      ler: (c: ConfigServidor) => 100 - (c.fila_processador_pct ?? 60),
      mudanca: (n: number): Partial<ConfigServidor> => ({ fila_processador_pct: 100 - n }),
    },
    {
      titulo: 'Avisar se esperar mais de',
      palavras: 'tempo demora',
      unidade: 'minutos',
      min: 1,
      max: 1440,
      ajuda: 'O orquestrador é avisado e o ajudante continua na fila. De 1 a 1440 (24 horas). Padrão: 15 minutos.',
      // gravado por fora em segundos quebrados: mostra a fração em vez de arredondar para outro valor
      ler: (c: ConfigServidor) => Math.round(((c.fila_aviso_s ?? 15 * 60) / 60) * 100) / 100,
      mudanca: (n: number): Partial<ConfigServidor> => ({ fila_aviso_s: n * 60 }),
    },
  ];

  const categoria: CategoriaConfig = {
    id: 'ajudantes',
    grupo: 'Missões',
    nome: 'Ajudantes',
    curta: 'fila, permissão, parados e MCPs',
    icone: 'ajudantes',
    frase:
      'Quando um ajudante novo espera o computador ter espaço, o que acontece quando ele pede permissão, se ele pode abrir ' +
      'no Codex, o que ele leva ao abrir e quando o parado é avisado.',
    ajustes: [
      [CHAVE, 'lento travando computador apertado esperar'],
      ...NUMEROS.map((n): [string, string] => [n.titulo, n.palavras]),
      [PERMISSAO, 'recusar refazer perigoso apagar parado'],
      [CODEX, 'openai chatgpt gpt ia passar teto'],
      [CABE, 'limite gasto esforço esperar fila teto'],
      [MCPS, 'servidores ferramentas plugin leve enxuto'],
      [ENXUTO, 'conectores claude.ai leve'],
      [PARADO.titulo, PARADO.palavras],
    ],
  };

  /** O que foi digitado, já como o servidor grava; null: não é um inteiro dentro dos limites. */
  function digitado(titulo: string, texto: string): Partial<ConfigServidor> | null {
    const campo = [...NUMEROS, PARADO].find(n => n.titulo === titulo)!;
    const n = Number(texto);
    return /^\s*\d+\s*$/.test(texto) && n >= campo.min && n <= campo.max ? campo.mudanca(n) : null;
  }

  /** O que a tela mostra. null ou sem os campos (servidor antigo): a opção não faria nada, então não aparece. */
  function estado(c: ConfigServidor | null) {
    const disponivel = c?.fila_ligada !== undefined;
    const ligado = !!c?.fila_ligada;
    return {
      disponivel,
      ligado,
      valores: NUMEROS.map(n => (disponivel ? String(n.ler(c!)) : '')),
      semProcessador: disponivel && c!.fila_processador_pct === 100 ? 'Agora só a memória conta.' : '',
      frase: !disponivel
        ? ''
        : ligado
          ? 'Ligada: com o computador apertado, o ajudante novo espera na fila.'
          : 'Desligada: todo ajudante abre na hora, mesmo com o computador apertado, e quem esperava por isso abre agora.',
    };
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, indisponivel: string) {
    const { h, cartao, chave, escolha } = Pecas;
    const linha = chave(
      CHAVE,
      false,
      v => gravar({ fila_ligada: v }),
      'O primeiro ajudante sempre abre, mesmo com o computador apertado, e quem espera abre sozinho quando houver ' +
        'espaço. O que você mudar aqui vale em até 5 segundos. Padrão: ligada.',
      { disabled: true },
    );
    linha.dataset.ajuste = CHAVE;
    const liga = linha.querySelector('input')!;
    const efeito = h('p', { class: 'p-ajuda', role: 'status' });
    const semProcessador = h('p', { class: 'p-ajuda', role: 'status' });
    let valores = estado(null).valores; // o que o servidor disse: é para onde o campo recusado volta

    /** anterior: para onde o campo recusado volta. */
    const campoNumero = (n: (typeof NUMEROS)[number], anterior: () => string) => {
      const entrada = h('input', { type: 'number', min: n.min, max: n.max, step: 1, disabled: true });
      const dela = Pecas.linha(n.titulo, n.ajuda, entrada);
      dela.dataset.ajuste = n.titulo;
      dela.lastElementChild!.append(h('span', { class: 'p-suave' }, n.unidade));
      const erro = h('p', { class: 'p-erro', role: 'alert' });
      dela.firstElementChild!.append(erro);
      entrada.onchange = () => {
        const m = digitado(n.titulo, entrada.value);
        erro.textContent = m ? '' : `Use um número inteiro de ${n.min} a ${n.max}. O valor anterior foi mantido.`;
        if (m) gravar(m);
        else entrada.value = anterior();
      };
      return { entrada, erro, linha: dela };
    };
    const campos = NUMEROS.map((n, i) => campoNumero(n, () => valores[i]));
    let parado = ''; // o que o servidor disse
    const doParado = campoNumero(PARADO, () => parado);
    const cartaoParado = cartao('Ajudante parado', {}, doParado.linha);
    campos[1].linha.firstElementChild!.append(semProcessador);

    const opcoes = [
      cartao('Fila', {}, linha, efeito),
      cartao('Quando o computador está apertado', {}, ...campos.map(x => x.linha)),
    ];
    const permissoes = escolha<NonNullable<ConfigServidor['ajudante_permissao']>>(
      [
        {
          valor: 'recusar',
          titulo: 'Recusar e mandar refazer (Padrão)',
          frase:
            'O comando não roda, e o ajudante tenta de outro jeito sem parar. Depois de 3 recusas no mesmo turno, a ' +
            'pergunta aparece para você.',
        },
        {
          valor: 'esperar',
          titulo: 'Esperar por mim',
          frase: 'A pergunta fica no terminal dele, e o ajudante para até você responder.',
        },
      ],
      'recusar',
      v => gravar({ ajudante_permissao: v }),
      PERMISSAO,
    );
    permissoes.dataset.ajuste = PERMISSAO;
    const permissao = cartao(
      PERMISSAO,
      {
        frase:
          'O Claude Code ainda pergunta antes de alguns comandos, como apagar um alvo que só se descobre na hora. Vale na ' +
          'hora. Perguntas, planos e o orquestrador não mudam.',
      },
      permissoes,
    );
    const noCodex = chave(
      CODEX,
      false,
      v => gravar({ ajudante_codex: v }),
      'O orquestrador passa a poder abrir ajudantes no Codex, com a sua assinatura do ChatGPT. Só abre aqui no app, e não ' +
        'abre com chave de API nem com créditos pagos na conta. Se o limite do Codex acabar no meio de uma task, o ' +
        'orquestrador é avisado, e o ajudante continua sozinho quando ele voltar, com “Continuar quando o limite voltar” e ' +
        '“Mostrar os limites na barra de cima” ligadas em Limite de uso. Vale no próximo ajudante. Padrão: desligada.',
    );
    noCodex.dataset.ajuste = CODEX;
    const emCodex = noCodex.querySelector('input')!;
    const efeitoCodex = h('p', { class: 'p-ajuda', role: 'status' });
    const passar = chave(
      NO_TETO,
      false,
      v => gravar({ ajudante_codex_no_teto: v }),
      'Com as 5 horas ou a semana do Claude no teto, o ajudante novo abre no Codex, só nas linhas que você marcar em “Quem faz cada ' +
        'tarefa”. Espera o Claude quem você pediu pelo nome (“usa o opus nessa”) e a task com skill ou MCP do Claude. ' +
        'Vale em até 5 segundos, também para quem já está na fila. Padrão: desligada.',
    );
    const passa = passar.querySelector('input')!;
    const efeitoPassar = h('p', { class: 'p-ajuda', role: 'status' });
    const soCabe = chave(
      CABE,
      false,
      v => gravar({ codex_so_se_couber: v }),
      'Antes de abrir, conta quanto a task deve gastar das 5 horas: esforço baixo 5%, médio 15%, alto 25%, muito alto 45%. ' +
        'Se passar do teto do Codex, com o que os abertos ainda devem gastar, ela espera na fila. Vale em até 5 segundos, ' +
        'também para quem já espera. Padrão: ligada.',
    );
    soCabe.dataset.ajuste = CABE;
    const cabe = soCabe.querySelector('input')!;
    const efeitoCabe = h('p', { class: 'p-ajuda', role: 'status' });
    const codex = cartao('Codex', {}, noCodex, efeitoCodex, passar, efeitoPassar, soCabe, efeitoCabe);
    const dosMcps = chave(
      MCPS,
      false,
      v => gravar({ ajudante_mcps_enxutos: v }),
      'Vão o compasso, a memória, os MCPs do projeto e os que o orquestrador pedir. Os outros nem abrem, e cada ajudante ' +
        'usa menos memória do computador. Vale nos próximos ajudantes. Padrão: ligada.',
    );
    dosMcps.dataset.ajuste = MCPS;
    const enxutos = dosMcps.querySelector('input')!;
    const efeitoMcps = h('p', { class: 'p-ajuda', role: 'status' });
    const semSobras = chave(
      ENXUTO,
      false,
      v => gravar({ ajudante_enxuto: v }),
      'No Claude: sem a memória dele, sem as skills que ajudante não usa e sem os conectores do claude.ai. A skill pedida ' +
        'na task continua. Vale nos próximos ajudantes. Padrão: ligada.',
    );
    semSobras.dataset.ajuste = ENXUTO;
    const enxugar = semSobras.querySelector('input')!;
    const efeitoEnxugar = h('p', { class: 'p-ajuda', role: 'status' });
    const leva = cartao('O que o ajudante leva', {}, dosMcps, efeitoMcps, semSobras, efeitoEnxugar);
    const recado = h('p', { class: 'config-estado', role: 'status' });

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      const e = estado(c);
      valores = e.valores;
      for (const o of opcoes) o.hidden = !e.disponivel;
      // servidor antigo: a opção não faria nada, então não aparece
      permissao.hidden = !c?.ajudante_permissao;
      for (const r of permissoes.querySelectorAll('input')) {
        r.disabled = permissao.hidden;
        r.checked = r.value === c?.ajudante_permissao;
      }
      codex.hidden = emCodex.disabled = c?.ajudante_codex === undefined;
      emCodex.checked = !!c?.ajudante_codex;
      efeitoCodex.textContent = !c?.ajudante_codex
        ? 'Desligada: nenhum ajudante abre no Codex.'
        : c.codex_ligado === false
          ? 'O Codex está desligado em Suas IAs: enquanto estiver, nenhum ajudante abre nele.'
          : 'Ligada: por enquanto, o ajudante no Codex abre sem a memória do compasso, e a conversa dele não reabre.';
      // só faz algo com os ajudantes em Codex ligados; o servidor antigo não tem
      passar.hidden =
        efeitoPassar.hidden =
        passa.disabled =
          !c?.ajudante_codex || c.ajudante_codex_no_teto === undefined;
      passa.checked = !!c?.ajudante_codex_no_teto;
      efeitoPassar.textContent = !c?.ajudante_codex_no_teto
        ? 'Desligada: nenhum ajudante troca de IA sozinho.'
        : c.uso_ligado === false
          ? 'Não vale agora: “Mostrar os limites na barra de cima” está desligada em Limite de uso, e sem ela o compasso não ' +
            'sabe quando o Claude chega ao teto.'
          : 'Ligada: se a task não couber no Codex, ou ele não puder abrir, o ajudante espera; no teto da semana, abre no Claude.';
      soCabe.hidden = efeitoCabe.hidden = cabe.disabled = !c?.ajudante_codex || c.codex_so_se_couber === undefined;
      cabe.checked = !!c?.codex_so_se_couber;
      efeitoCabe.textContent =
        c?.uso_ligado === false
          ? 'Não vale agora: “Mostrar os limites na barra de cima” está desligada em Limite de uso, e sem ela nenhum ' +
            'ajudante espera pelo limite do Codex.'
          : c?.codex_so_se_couber
            ? ''
            : 'Desligada: abre no Codex enquanto ele não chegar ao teto, e a task pode parar no meio.';
      dosMcps.hidden = enxutos.disabled = c?.ajudante_mcps_enxutos === undefined;
      leva.hidden = dosMcps.hidden && c?.ajudante_enxuto === undefined;
      enxutos.checked = !!c?.ajudante_mcps_enxutos;
      efeitoMcps.textContent =
        c?.ajudante_mcps_enxutos === false ? 'Desligada: todo ajudante abre com todos os seus MCPs, como antes.' : '';
      semSobras.hidden = enxugar.disabled = c?.ajudante_enxuto === undefined;
      enxugar.checked = !!c?.ajudante_enxuto;
      efeitoEnxugar.textContent =
        c?.ajudante_enxuto === false ? 'Desligada: o ajudante abre como o seu Claude, e gasta mais contexto.' : '';
      cartaoParado.hidden = doParado.entrada.disabled = c?.parado_aviso_min === undefined;
      parado = cartaoParado.hidden ? '' : String(PARADO.ler(c!));
      if (doParado.entrada !== document.activeElement) {
        doParado.entrada.value = parado;
        doParado.erro.textContent = '';
      }
      liga.disabled = !e.disponivel;
      liga.checked = e.ligado;
      campos.forEach(({ entrada, erro }, i) => {
        entrada.disabled = !e.ligado;
        if (entrada === document.activeElement) return; // a resposta do campo de antes não apaga o que se digita neste
        entrada.value = valores[i];
        erro.textContent = '';
      });
      efeito.textContent = e.frase;
      semProcessador.textContent = e.semProcessador;
      recado.textContent = aviso || (e.disponivel ? '' : indisponivel);
    }
    pintar(null, '');
    return { pagina: [recado, ...opcoes, permissao, cartaoParado, codex, leva], pintar };
  }

  return { categoria, MCPS, NO_TETO, CABE, digitado, estado, criar };
})();
