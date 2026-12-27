// As linhas dos grupos "ajudantes" e "limite" da página "O que é automático"; o resto da lista e as regras estão em
// config-automatico-regras.ts. Script comum (sem import), antes de config-automatico-regras.js, que o chama.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-automatico-regras.js
const ConfigAutomaticoAjudantes = (minutos: (n: number) => string, AVISA: string): FuncaoAutomatica[] => {
  const dosAjudantes = (nome: string): [string, string] => ['ajudantes', nome];
  const doLimite = (nome: string): [string, string] => ['limite', nome];

  return [
    {
      grupo: 'ajudantes',
      nome: 'Segurar o ajudante novo com o computador apertado',
      frase: c => {
        const cpu = 100 - (c.fila_processador_pct ?? 60);
        const processador = cpu ? ` ou ${cpu}% de processador` : '';
        return `Espera na fila com menos de ${c.fila_memoria_pct ?? 10}% de memória${processador} livre, e abre sozinho.`;
      },
      quando: 'O computador é medido a cada 5 segundos. O primeiro ajudante sempre abre.',
      campo: 'fila_ligada',
      desligada: 'Todo ajudante abre na hora, mesmo com o computador apertado.',
      uso: 'Quem espera muito gera um aviso ao orquestrador.',
      pagina: dosAjudantes('Fila de ajudantes'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Recusar o comando que pede permissão',
      frase: 'O ajudante tenta de outro jeito, sem parar.',
      quando: 'Até 3 vezes no mesmo turno. Depois, a pergunta aparece para você.',
      campo: 'ajudante_permissao',
      valores: ['recusar', 'esperar'],
      desligada: 'A pergunta fica no terminal, e o ajudante para até você responder.',
      pagina: dosAjudantes('Quando um ajudante pede permissão para um comando'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Avisar do ajudante que parou sem entregar',
      frase: c => `Depois de ${minutos(c.parado_aviso_min ?? 2)} parado, o orquestrador é avisado.`,
      quando: 'Login, cobrança e outros erros que não passam sozinhos avisam na hora.',
      porque: 'Sem isso, ninguém saberia que a task parou.',
      ajusta: 'parado_aviso_min',
      uso: AVISA,
      pagina: dosAjudantes('Avisar do ajudante parado depois de'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Abrir de novo quem cai ao abrir',
      frase: 'Uma vez, 15 segundos depois. Vale também para o orquestrador.',
      quando: 'Se o programa sai com erro nos primeiros 15 segundos, como quando o Claude Code se atualiza.',
      porque: 'É um conserto: só repete a abertura que você já pediu.',
    },
    {
      grupo: 'ajudantes',
      nome: 'Desistir de quem não abre em 1 minuto',
      frase: 'O orquestrador é avisado e decide se delega de novo.',
      quando: '1 minuto sem sinal do programa.',
      porque: 'Sem prazo, a task ficaria presa em “abrindo”.',
      uso: AVISA,
    },
    {
      grupo: 'ajudantes',
      nome: 'Pedir a prova de quem mudou arquivo',
      frase: 'A entrega volta uma vez se o ajudante não diz como conferiu.',
      quando: 'Só na primeira vez. Na segunda, a entrega passa com a ressalva.',
      porque: 'É o que permite confiar na entrega sem refazer a conferência.',
      uso: 'Sim: o ajudante entrega de novo.',
    },
    {
      grupo: 'ajudantes',
      nome: 'Impedir commit e push dos ajudantes',
      frase: 'Quem escreve no Git é você, ou o orquestrador com a sua liberação.',
      quando: 'Em todo ajudante, no Claude e no Codex.',
      porque: 'Vários ajudantes ao mesmo tempo misturariam o trabalho no Git.',
    },
    {
      grupo: 'ajudantes',
      nome: 'Abrir ajudantes sem as skills e a memória do próprio Claude que eles não usam',
      frase: 'Também sem os conectores do claude.ai. Cada um abre mais leve.',
      quando: 'Vale nos próximos ajudantes do Claude. A skill pedida na task continua.',
      campo: 'ajudante_enxuto',
      desligada: 'Eles abrem como o seu Claude, com a memória, as skills e os conectores dele, e gastam mais contexto.',
      pagina: dosAjudantes('Abrir ajudantes sem as skills e a memória do próprio Claude que eles não usam'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Ajudante abre só com os MCPs que usa',
      frase: 'O compasso, a memória, os do projeto e os que o orquestrador pedir.',
      quando: 'Vale nos próximos ajudantes.',
      campo: 'ajudante_mcps_enxutos',
      desligada: 'Todo ajudante abre com todos os seus MCPs.',
      pagina: dosAjudantes('Ajudante abre só com os MCPs que usa'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Ajudantes em Codex',
      frase: 'O orquestrador pode abrir ajudantes no Codex.',
      quando: 'Vale no próximo ajudante.',
      campo: 'ajudante_codex',
      desligada: 'Nenhum ajudante abre no Codex.',
      uso: 'Sim: o ajudante gasta o limite do Codex.',
      vemDesligada: true,
      pagina: dosAjudantes('Ajudantes em Codex'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Passar para o Codex quando o Claude estiver no teto',
      frase: 'Só nas linhas marcadas em “Quem faz cada tarefa”.',
      quando: 'Com as 5 horas ou a semana do Claude no teto, também para quem já está na fila.',
      campo: 'ajudante_codex_no_teto',
      precisa: 'ajudante_codex',
      desligada: 'Nenhum ajudante troca de IA sozinho.',
      uso: 'Sim: gasta o limite do Codex.',
      vemDesligada: true,
      pagina: dosAjudantes('Ajudantes em Codex'), // o mesmo cartão
    },
    {
      grupo: 'ajudantes',
      nome: 'No Codex, só abrir a task que cabe',
      frase: 'Conta quanto a task deve gastar. Se passar do teto do Codex, ela espera na fila.',
      quando: 'Ao abrir no Codex, e a cada 5 segundos para quem espera. Precisa da leitura dos limites.',
      campo: 'codex_so_se_couber',
      precisa: 'ajudante_codex',
      desligada: 'Abre no Codex enquanto ele não chegar ao teto, e a task pode parar no meio.',
      pagina: dosAjudantes('No Codex, só abrir a task que cabe'),
    },
    {
      grupo: 'ajudantes',
      nome: 'Jev escolhe quem faz cada tarefa',
      frase: 'Um serviço de fora recebe o texto da task e escolhe a linha da tabela. Precisa de chave.',
      quando: 'Ao delegar.',
      campo: 'decisor_ligado',
      desligada: 'Quem escolhe a linha é o orquestrador.',
      uso: 'Sim, o do serviço da chave.',
      vemDesligada: true,
      pagina: ['tabela', 'Ligar o Jev'],
    },

    {
      grupo: 'limite',
      nome: 'Continuar quando o limite voltar',
      frase: c =>
        c.uso_ligado
          ? 'Quem parou pelo limite de 5 horas ou da semana segue de onde estava.'
          : 'Quem parou pelo limite de 5 horas segue de onde estava. O da semana precisa da leitura dos limites.',
      quando: 'Primeiro o orquestrador, depois um ajudante de cada vez, no Claude e no Codex.',
      campo: 'limite_continuar',
      desligada: 'Quem parar espera você ou o orquestrador mandar continuar.',
      uso: 'Sim: eles voltam a trabalhar.',
      pagina: doLimite('Continuar quando o limite voltar'),
    },
    {
      grupo: 'limite',
      nome: 'Ajudante novo espera quando as 5 horas estão no teto',
      frase: c => `Com ${c.uso_teto_5h_pct ?? 90}% usados, ele espera na fila e abre quando o limite voltar.`,
      quando: 'Confere a cada 5 segundos. Precisa da leitura dos limites.',
      campo: 'fila_limite_5h',
      precisa: 'uso_ligado',
      desligada: 'O ajudante novo abre mesmo com o Claude no teto, e pode parar no meio.',
      pagina: doLimite('Ajudante novo espera quando as 5 horas estão no teto'),
    },
    {
      grupo: 'limite',
      nome: 'Ler os limites das contas',
      frase: c => `A cada ${minutos(c.uso_a_cada_min ?? 5)} com agente aberto, e ao abrir o quadro dos limites.`,
      quando: 'Com o compasso aberto. Sem nenhum agente, a cada 15 minutos ou mais.',
      campo: 'uso_ligado',
      desligada: 'Os limites saem da barra, o teto não avisa e o limite da semana não continua sozinho.',
      pagina: doLimite('Mostrar os limites na barra de cima'),
    },
    {
      grupo: 'limite',
      nome: 'Avisar no sino quando o limite acabar e voltar',
      frase: c =>
        `E quando uma conta passa do teto: no Claude, ${c.uso_teto_5h_pct ?? 90}% das 5 horas ou ` +
        `${c.uso_teto_semana_pct ?? 90}% da semana.`,
      quando: 'Um aviso por acontecimento, e não um por agente.',
      campo: 'limite_avisar',
      desligada: 'Só o aviso do sino some. Os agentes continuam dizendo que esperam o limite.',
      pagina: doLimite('Avisar quando o limite acabar e voltar'),
    },
    {
      grupo: 'limite',
      nome: 'Não continuar quem já entregou',
      frase: 'O limite volta, e o ajudante com a task pronta fica como está.',
      quando: 'Na volta do limite.',
      porque: 'Ele refaria trabalho pronto e gastaria uso.',
    },
  ];
};
