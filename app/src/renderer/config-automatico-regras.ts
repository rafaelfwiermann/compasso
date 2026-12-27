// O que o compasso faz sozinho: a lista da página "O que é automático" (config-automatico.ts) e as regras dela. Função nova
// que age sozinha entra aqui; opção de ligar e desligar nova no servidor sem linha aqui reprova em automatico.test.ts.
// Script comum (sem import), antes de config-automatico.js e config.js.

type CampoAutomatico = keyof ConfigServidor;

interface FuncaoAutomatica {
  grupo: string;
  nome: string; // é também o que a busca acha: não repete
  frase: string | ((c: ConfigServidor) => string);
  quando: string;
  campo?: CampoAutomatico; // a opção do servidor; sem ela na resposta, a linha não aparece
  valores?: [string, string]; // escolha de dois lados: [ligada, desligada]
  leva?: 'por projeto' | 'pede confirmação' | 'na página'; // não se muda daqui: só leva à página
  desligada?: string; // com campo: o que muda
  porque?: string; // sem campo: por que não se desliga
  uso?: string; // como gasta uso; sem ele, não gasta
  vemDesligada?: true;
  precisa?: CampoAutomatico; // só vale com esta ligada
  tem?: CampoAutomatico; // servidor sem esta opção é anterior à função
  ajusta?: CampoAutomatico; // sem chave, o que se ajusta na página dela: servidor sem isto não ganha o botão
  pagina?: [para: string, ajuste?: string]; // onde se ajusta
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são a config-automatico.js e a config.js
const ConfigAutomaticoRegras = (() => {
  const GRUPOS: [id: string, nome: string][] = [
    ['orquestrador', 'Orquestrador'],
    ['ajudantes', 'Ajudantes'],
    ['limite', 'Limite de uso'],
    ['contas', 'Contas e IAs'],
    ['memoria', 'Memória e histórico'],
    ['app', 'Aplicativo'],
    ['outras', 'Outras chaves'],
  ];
  const PAGINAS: Record<string, string> = {
    orquestrador: 'Orquestrador',
    ajudantes: 'Ajudantes',
    tabela: 'Quem faz cada tarefa',
    limite: 'Limite de uso',
    memoria: 'Memória',
    terminal: 'Terminal',
    navegador: 'Navegador',
    cofre: 'Cofre',
    cobranca: 'Cobrança',
    extras: 'Skills e MCPs',
    ditado: 'Ditado',
    'ias/claude': 'Claude Code',
    'ias/codex': 'Codex',
    'ias/antigravity': 'Antigravity',
  };

  const minutos = (n: number) => `${n} ${n === 1 ? 'minuto' : 'minutos'}`;
  const doOrquestrador = (nome: string): [string, string] => ['orquestrador', nome];
  const dosAjudantes = (nome: string): [string, string] => ['ajudantes', nome];
  const doLimite = (nome: string): [string, string] => ['limite', nome];
  const AVISA = 'Sim: o aviso acorda o orquestrador, e ele responde.';
  const NO_PROXIMO = 'Vale no próximo terminal que abrir.';

  const doNavegador = (nome: string, f: Omit<FuncaoAutomatica, 'grupo' | 'nome' | 'pagina'>): FuncaoAutomatica => ({
    ...{ grupo: 'app', nome, pagina: ['navegador', nome] },
    ...f,
  });

  type Ia = 'claude' | 'codex' | 'antigravity';
  const NOME_IA: Record<Ia, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
  const IAS_DAQUI: Ia[] = ['claude', 'codex', 'antigravity'];
  const ligadaNoCompasso = (ia: Ia): FuncaoAutomatica => ({
    grupo: 'outras',
    nome: `${NOME_IA[ia]} ligado no compasso`,
    frase: `Terminais podem abrir com ele${ia === 'claude' ? ', e as missões também' : ''}.`,
    quando: 'Vale na hora.',
    campo: `${ia}_ligado`,
    leva: 'pede confirmação',
    desligada: 'Nada novo abre com ele. Os abertos continuam.',
    pagina: [`ias/${ia}`],
  });
  const ultimoModelo = (ia: Ia): FuncaoAutomatica => ({
    grupo: 'contas',
    nome: `Último modelo do ${NOME_IA[ia]} aberto vira o padrão`,
    frase: 'Conta só o que você abre pelo menu.',
    quando: 'Ao abrir um terminal pelo menu.',
    campo: `${ia}_ultimo_padrao`,
    desligada: 'O padrão só muda na página dele.',
    vemDesligada: true,
    pagina: [`ias/${ia}`, 'Último modelo aberto vira o padrão'],
  });
  const detalhada = (ia: Ia): FuncaoAutomatica => ({
    grupo: 'outras',
    nome: `Saída detalhada do ${NOME_IA[ia]}`,
    frase: 'Mostra cada comando ou passo, sem resumir.',
    quando: NO_PROXIMO,
    campo: `${ia}_verbose`,
    desligada: 'Fica como está no programa.',
    vemDesligada: true,
    pagina: [`ias/${ia}`, 'Saída detalhada (verbose)'],
  });
  const naBarra = (ia: Ia, campo: string, janela: string): FuncaoAutomatica => ({
    grupo: 'outras',
    nome: `Limite ${janela} do ${NOME_IA[ia]} na barra`,
    frase: 'Quanto já se usou, na barra de cima.',
    quando: 'Vale na hora.',
    campo: campo as CampoAutomatico,
    desligada: 'Some da barra. O aviso do teto continua.',
    pagina: [`ias/${ia}`, 'Limites na barra'],
  });

  const FUNCOES: FuncaoAutomatica[] = [
    {
      grupo: 'orquestrador',
      nome: 'Retomar o orquestrador ao abrir o projeto',
      frase: 'Só o da missão mais recente. Os outros esperam o seu clique.',
      quando: 'Ao abrir um projeto.',
      campo: 'projeto_retomar',
      desligada: 'A missão aparece, e o orquestrador espera o seu clique.',
      uso: 'Só se há aviso, entrega por ler ou ajudante aberto: aí ele conta o que mudou.',
      pagina: doOrquestrador('Retomar o orquestrador ao abrir o projeto'),
    },
    {
      grupo: 'orquestrador',
      nome: 'Orquestrador pausado volta sozinho quando chega um aviso',
      frase: 'Entrega, falha ou resposta: ele volta na mesma conversa e cuida.',
      quando: 'Só no que você pausou para poupar memória, com o compasso aberto.',
      campo: 'orquestrador_pausado_volta',
      desligada: 'O aviso espera, e o sino conta. Ele volta quando você continuar.',
      uso: 'Sim: o aviso acorda o orquestrador, e ele responde.',
      pagina: doOrquestrador('Orquestrador pausado volta sozinho quando chega um aviso'),
    },
    {
      grupo: 'orquestrador',
      nome: 'Seguir com a recomendação se você não responder',
      frase: c => {
        const s = c.pergunta_prazo_s ?? 30 * 60;
        return (
          `Depois de ${s % 60 ? `${s} segundos` : minutos(s / 60)}. Dinheiro, publicação, dados, regra de negócio e ` +
          'senha sempre esperam você.'
        );
      },
      quando: 'Conta com o orquestrador aberto. Enquanto você escreve para ele, nada vence.',
      campo: 'pergunta_prazo_ligado',
      desligada: 'Toda pergunta espera a sua resposta, sem prazo.',
      uso: AVISA,
      pagina: doOrquestrador('Se eu não responder, seguir com a recomendação'),
    },
    {
      grupo: 'orquestrador',
      nome: 'Trabalhar sem pedir permissão',
      frase: 'O orquestrador roda comandos e altera arquivos sem perguntar.',
      quando: 'Vale na próxima abertura do orquestrador.',
      campo: 'bypass_orquestrador',
      desligada: 'O Claude Code pergunta antes. Os ajudantes seguem sem pedir.',
      pagina: doOrquestrador('Trabalhar sem pedir permissão'),
    },
    {
      grupo: 'orquestrador',
      nome: 'Pedir a situação ao abrir uma missão',
      frase: 'O orquestrador abre já contando onde a missão está.',
      quando: 'Em conversa nova, sempre. Ao reabrir, só se há aviso, entrega por ler ou ajudante aberto.',
      campo: 'pedir_situacao',
      desligada:
        'Ele abre parado, sem gastar, mesmo com objetivo escrito: escreva para começar. O time escolhido no Início abre do ' +
        'mesmo jeito, e avisos e entregas continuam chegando.',
      uso: 'Sim, a cada pedido.',
      pagina: doOrquestrador('Pedir a situação ao abrir uma missão'),
    },
    {
      grupo: 'orquestrador',
      nome: 'Avisar o orquestrador do que houve com os ajudantes',
      frase: 'Entregou, parou, fechou ou não abriu: ele acorda e cuida.',
      quando: 'Na hora. No limite de uso, o aviso espera o limite voltar.',
      porque: 'Sem o aviso, o trabalho para até você perguntar.',
      uso: AVISA,
    },
    {
      grupo: 'orquestrador',
      nome: 'Avisar que duas missões mexem no mesmo arquivo',
      frase: 'O orquestrador fica sabendo ao delegar. A task segue assim mesmo.',
      quando: 'Ao delegar uma task.',
      porque: 'É só um aviso, e evita que uma missão desfaça a outra.',
    },
    {
      grupo: 'orquestrador',
      nome: 'Relembrar as frentes depois de resumir a conversa',
      frase: 'O estado de cada frente volta para a conversa do orquestrador.',
      quando: 'Depois de um /compact ou /clear.',
      porque: 'Sem isso ele seguiria a lista velha.',
      tem: 'ajudante_mcps_enxutos',
    },
    {
      grupo: 'orquestrador',
      nome: 'Manter o orquestrador sem agentes escondidos',
      frase: 'Ele só trabalha por ajudantes, que você vê na lateral.',
      quando: 'Em toda abertura do orquestrador.',
      porque: 'O trabalho feito fora dos ajudantes não apareceria para você.',
    },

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
      quando: 'Com as 5 horas do Claude no teto, também para quem já está na fila.',
      campo: 'ajudante_codex_no_teto',
      precisa: 'ajudante_codex',
      desligada: 'Nenhum ajudante troca de IA sozinho.',
      uso: 'Sim: gasta o limite do Codex.',
      vemDesligada: true,
      pagina: dosAjudantes('Ajudantes em Codex'), // o mesmo cartão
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

    {
      grupo: 'contas',
      nome: 'Usar só a sua assinatura',
      frase: c => {
        const n = Object.keys(c.arquivo_manda ?? {}).length;
        const liberados = n ? `${n} ${n === 1 ? 'projeto liberado' : 'projetos liberados'}` : 'Nenhum projeto liberado';
        return `Chave ou endereço que venha num projeto é ignorado. ${liberados}.`;
      },
      quando: 'Em todo Claude que o compasso abre. O sino avisa quando um arquivo tenta trocar.',
      campo: 'arquivo_manda',
      tem: 'codex_ligado',
      leva: 'por projeto',
      desligada: 'No projeto liberado, vale o que os arquivos dele mandam, e a cobrança pode ser outra.',
      vemDesligada: true,
      pagina: ['cobranca', 'Liberar este projeto'],
    },
    {
      grupo: 'contas',
      nome: 'Assinar commits como coautor',
      frase: 'O Claude aparece nos commits e nos pull requests.',
      quando: 'Vale para todo Claude aberto depois da mudança.',
      campo: 'claude_assinar',
      desligada: 'Os commits saem sem a linha dele.',
      pagina: ['ias/claude', 'Assinar commits (Co-Authored-By)'],
    },
    ...IAS_DAQUI.map(ultimoModelo),

    {
      grupo: 'memoria',
      nome: 'Lembrar entre conversas',
      frase: 'Guarda pedidos e decisões, e os agentes consultam antes de perguntar.',
      quando: 'Vale para os agentes abertos depois. Se você já usa o ai-memory, vale o seu.',
      campo: 'memoria_ligada',
      desligada: 'Os agentes começam sem lembrar. O que já foi guardado fica.',
      uso: 'Sim: o que é consultado entra na conversa.',
      pagina: ['memoria', 'Memória entre conversas'],
    },
    {
      grupo: 'memoria',
      nome: 'Copiar a memória uma vez por dia',
      frase: 'Ficam as 7 últimas cópias, neste computador.',
      quando: 'No primeiro uso do dia, com a memória do compasso ligada.',
      porque: 'É o que permite voltar atrás se a memória estragar.',
      tem: 'memoria_ligada',
    },
    {
      grupo: 'memoria',
      nome: 'Reabrir a memória se ela cair',
      frase: 'Até 5 vezes. Enquanto isso, os agentes abrem sem ela.',
      quando: '5 segundos depois da queda.',
      porque: 'É um conserto. Quem não quer a memória desliga a chave dela.',
      tem: 'memoria_ligada',
    },
    {
      grupo: 'memoria',
      nome: 'Guardar uma cópia de cada conversa',
      frase: 'Fica na pasta .compasso do projeto, e não é apagada sozinha.',
      quando: 'Quando a conversa ou o agente acaba, e a cada entrega.',
      porque: 'É por ela que uma conversa volta se o Claude Code apagar a dele.',
    },

    {
      grupo: 'app',
      nome: 'Guardar na missão a imagem colada',
      frase: 'E escrever o caminho dela no terminal.',
      quando: 'Ao colar com Ctrl+V. Arrastar sempre guarda.',
      campo: 'colar_imagem',
      valores: ['arquivo', 'area'],
      desligada: 'O programa do terminal lê a área de transferência.',
      pagina: ['terminal', 'Ao colar imagem'],
    },
    {
      grupo: 'app',
      nome: 'F5 reorganiza a tela',
      frase: 'Redesenha e acerta o tamanho dos terminais, sem parar ninguém.',
      quando: 'Ao apertar F5.',
      campo: 'f5_reorganiza',
      desligada: 'A tecla vai para o programa do terminal.',
      pagina: ['terminal', 'F5 reorganiza a tela'],
    },
    doNavegador('Navegador dentro do compasso', {
      frase: 'Um site num painel à direita, com os logins de cada projeto guardados.',
      quando: 'Ao apertar o botão da barra ou Ctrl+Shift+B.',
      campo: 'navegador_ligado',
      desligada: 'O botão some e nenhuma página é carregada.',
    }),
    doNavegador('Voltar às abas ao reabrir o projeto', {
      frase: 'O navegador do projeto volta com as abas que tinha; cada uma só carrega quando você olha.',
      quando: 'Ao abrir o navegador de um projeto.',
      campo: 'navegador_abas',
      precisa: 'navegador_ligado',
      desligada: 'Começa com uma aba vazia.',
    }),
    doNavegador('Agentes usam o navegador', {
      frase: 'Orquestrador e ajudantes abrem e usam páginas, cada um numa aba só dele, sem os seus logins.',
      quando: 'Quando um agente precisa ver, testar ou operar uma tela.',
      campo: 'navegador_agentes',
      precisa: 'navegador_ligado',
      desligada: 'As abas deles fecham, e quem abrir depois não recebe as ferramentas.',
      uso: 'Sim: a descrição das ferramentas vai em toda conversa, e cada leitura de página conta.',
    }),
    {
      grupo: 'app',
      nome: 'Agentes vão a sites da internet',
      frase: c =>
        ({
          todos: 'Hoje: qualquer site.',
          lista: `Hoje: só os da sua lista (${c.navegador_sites_lista?.length ?? 0}).`,
          nenhum: 'Hoje: nenhum.',
        })[c.navegador_sites ?? 'nenhum'],
      quando: 'Quando um agente abre um endereço de fora. Vale na hora.',
      campo: 'navegador_sites',
      precisa: 'navegador_agentes',
      leva: 'na página',
      desligada: 'Só abrem páginas deste computador.',
      pagina: ['navegador', 'Aonde os agentes vão'],
    },
    doNavegador('Agentes na rede interna', {
      frase: 'Abrem também roteador, impressora e sistemas da sua rede.',
      quando: 'Quando um agente abre um endereço interno. Vale na hora.',
      campo: 'navegador_rede',
      precisa: 'navegador_agentes',
      desligada: 'Esses endereços são recusados. Um site da internet nunca leva o agente a eles, nem com ela ligada.',
      vemDesligada: true,
    }),
    {
      ...{ grupo: 'app', nome: 'Agentes entram nos sites com o cofre' },
      frase: 'O agente diz o nome da credencial, e o compasso preenche o campo sem mostrar o valor a ele.',
      quando: 'Na primeira vez de cada credencial em cada missão, pergunta a você: na lateral e no sino.',
      porque: 'A escolha é de cada credencial: perguntar (como vem), liberada, ou agentes não usam.',
      pagina: ['cofre'],
    },
    {
      grupo: 'app',
      nome: 'Avisar no sino',
      frase: 'Perguntas, falhas, entregas e o que o prazo decidiu.',
      quando: 'Só dentro do compasso, sem som e sem aviso do Windows.',
      porque: 'É o único lugar que junta o que espera você.',
    },
    {
      grupo: 'app',
      nome: 'Subir e encerrar o servidor',
      frase: 'Sobe com o app e sai 30 segundos depois que nada mais o usa.',
      quando: 'Ao abrir o app, e de novo se ele cair.',
      porque: 'Sem ele nenhuma missão funciona, e parado ele só ocuparia memória.',
    },

    ...IAS_DAQUI.map(ligadaNoCompasso),
    {
      grupo: 'outras',
      nome: 'Skills e MCPs desligados no compasso',
      frase: 'O que você desligar não vai para os próximos terminais.',
      quando: NO_PROXIMO,
      campo: 'claude_extras',
      tem: 'ajudante_codex',
      leva: 'por projeto',
      desligada: 'Tudo o que o seu Claude tem vai junto.',
      vemDesligada: true,
      pagina: ['extras'],
    },
    {
      grupo: 'outras',
      nome: 'Ditado por voz',
      frase: 'Falar em vez de digitar. O texto entra sem ser enviado.',
      quando: 'Só quando você aperta a tecla. Pelo Groq, a fala sai do computador.',
      campo: 'voz_servico',
      leva: 'na página',
      desligada: 'A tecla não grava.',
      vemDesligada: true,
      pagina: ['ditado', 'Quem transcreve'],
    },
    ...IAS_DAQUI.map(detalhada),
    {
      grupo: 'outras',
      nome: 'Resposta rápida do Codex',
      frase: 'Responde até 2 vezes mais rápido.',
      quando: NO_PROXIMO,
      campo: 'codex_rapido',
      desligada: 'Ele responde na velocidade normal.',
      uso: 'Gasta mais do limite.',
      vemDesligada: true,
      pagina: ['ias/codex', 'Resposta rápida (Fast)'],
    },
    naBarra('claude', 'claude_barra_5h', 'de 5 horas'),
    naBarra('claude', 'claude_barra_semana', 'da semana'),
    { ...naBarra('claude', 'claude_barra_fable', 'do Fable'), vemDesligada: true },
    naBarra('codex', 'codex_barra_5h', 'de 5 horas'),
    naBarra('codex', 'codex_barra_semana', 'da semana'),
    naBarra('antigravity', 'antigravity_barra_5h', 'de 5 horas'),
    naBarra('antigravity', 'antigravity_barra_semana', 'da semana'),
  ];

  /** Sem acento nem maiúscula: é como as buscas das Configurações comparam. */
  const simples = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();

  /** Servidor antigo: o que ele não tem não aparece. null: ainda não disse nada. */
  const existe = (f: FuncaoAutomatica, c: ConfigServidor | null) => {
    const campo = f.tem ?? f.campo;
    return !!c && (!campo || c[campo] !== undefined);
  };

  /** Só das que têm campo. */
  function ligada(f: FuncaoAutomatica, c: ConfigServidor): boolean {
    const v = c[f.campo!];
    if (f.valores) return v === f.valores[0];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') return v !== 'desligada';
    return Object.keys(v ?? {}).length > 0; // por projeto: algum escolhido
  }

  const mudanca = (f: FuncaoAutomatica, liga: boolean) =>
    ({ [f.campo!]: f.valores ? f.valores[liga ? 0 : 1] : liga }) as Partial<ConfigServidor>;

  const frase = (f: FuncaoAutomatica, c: ConfigServidor) => (typeof f.frase === 'string' ? f.frase : f.frase(c));

  /** A chave de que esta depende e está desligada; '' se não há. */
  const falta = (f: FuncaoAutomatica, c: ConfigServidor) =>
    f.precisa && !c[f.precisa] ? FUNCOES.find(x => x.campo === f.precisa)!.nome : '';

  type Filtro = '' | 'com' | 'sem' | 'fora';
  /** A busca e o filtro do alto da página. */
  function passa(f: FuncaoAutomatica, c: ConfigServidor, texto: string, filtro: Filtro) {
    if (!simples(`${f.nome} ${frase(f, c)}`).includes(simples(texto.trim()))) return false;
    const comChave = !!f.campo && !f.leva;
    if (filtro === 'com') return comChave;
    if (filtro === 'sem') return !comChave;
    if (filtro === 'fora') return !!f.campo && ligada(f, c) === !!f.vemDesligada;
    return true;
  }

  return { GRUPOS, PAGINAS, FUNCOES, simples, existe, ligada, mudanca, frase, falta, passa };
})();
