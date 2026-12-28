// A tela "Vamos começar" (primeira.html): três linhas que se conferem sozinhas e o botão de abrir. Quem confere e faz é o
// main/primeira.ts; aqui ficam os textos, os botões e o terminal. Script comum (sem import), depois de pecas.js e
// terminal.js.

type EstadoPrimeira = import('../comum/ipc').EstadoPrimeira;
type AcaoPrimeira = import('../comum/ipc').AcaoPrimeira;

/** andando: o pedido do clique não voltou; o botão segue aceso e não aceita outro. */
interface BotaoPrimeira {
  texto: string;
  acao: AcaoPrimeira | '';
}
interface LinhaPrimeira {
  visual: Visual;
  palavra: string;
  frase: string;
  /** O caminho da pasta, ou o que ela pede de cuidado: em destaque, embaixo da frase. */
  forte?: string;
  erro?: string;
  botoes: BotaoPrimeira[];
}

const PARTES = ['claude', 'conta', 'pasta'] as const;
const PROCURAR_DE_NOVO: BotaoPrimeira = { texto: 'Procurar de novo', acao: 'procurar' };
const CANCELAR: BotaoPrimeira = { texto: 'Cancelar', acao: 'cancelar' };
const CUIDADOS: Record<import('../comum/ipc').CuidadoPasta, string> = {
  onedrive:
    'Cuidado: esta pasta está no OneDrive, e a sincronização pode estragar os dados do compasso. Prefira uma pasta fora dele.',
  raiz: 'Cuidado: isto é o disco inteiro, e os agentes poderiam mudar qualquer arquivo dele. Prefira uma pasta só do projeto.',
  usuario:
    'Cuidado: aqui dentro estão todos os seus arquivos pessoais, e os agentes poderiam mudá-los. Prefira uma pasta só do projeto.',
  windows: 'Cuidado: esta pasta é do Windows, e mudar arquivos nela pode estragar o computador. Prefira outra.',
};

function linhaClaude({ claude, minimo }: EstadoPrimeira): LinhaPrimeira {
  const denovo = claude.motivo === 'denovo';
  switch (claude.situacao) {
    case 'procurando':
      return {
        visual: 'abrindo',
        palavra: 'procurando',
        frase: 'Procurando o Claude Code neste computador…',
        botoes: [],
      };
    case 'pronto':
      return { visual: 'entregou', palavra: 'pronto', frase: `Instalado, versão ${claude.versao}.`, botoes: [] };
    case 'falta':
      return {
        visual: 'encerrado',
        palavra: 'falta',
        frase:
          'Falta o Claude Code, o programa da Anthropic que faz o trabalho. São uns 330 MB, baixados do site dela.',
        forte: denovo
          ? 'Procurei de novo e não achei. Se você acabou de instalar por outro caminho, feche o compasso e abra outra vez.'
          : '',
        botoes: [
          { texto: 'Instalar o Claude Code', acao: 'instalar' },
          { texto: 'Já instalei, procurar de novo', acao: 'procurar' },
        ],
      };
    case 'variavel':
      return {
        visual: 'falhou',
        palavra: 'falta',
        frase:
          'A variável COMPASSO_APP_CLAUDE do Windows aponta para um arquivo que não existe. Corrija ou apague essa variável, feche o compasso e abra outra vez.',
        botoes: [PROCURAR_DE_NOVO],
      };
    case 'mudo':
      return {
        visual: 'falhou',
        palavra: 'não respondeu',
        frase: `O Claude Code está neste computador, mas ${denovo ? 'continua sem responder' : 'não respondeu'}. Procure de novo ou instale outra vez.`,
        botoes: [PROCURAR_DE_NOVO, { texto: 'Instalar o Claude Code', acao: 'instalar' }],
      };
    case 'antiga':
      return {
        visual: 'encerrado',
        palavra: 'versão antiga',
        frase: `O Claude Code ${denovo ? 'continua' : 'está'} na versão ${claude.versao}, e o compasso precisa da ${minimo} ou de uma mais nova.`,
        botoes: [{ texto: 'Atualizar o Claude Code', acao: 'atualizar' }, PROCURAR_DE_NOVO],
      };
    case 'instalando':
      return {
        visual: 'trabalhando',
        palavra: 'instalando',
        frase: 'É o instalador da Anthropic. Ele baixa sem mostrar o andamento e pode levar alguns minutos.',
        botoes: [{ texto: 'Instalando…', acao: '' }, CANCELAR],
      };
    case 'atualizando':
      return {
        visual: 'trabalhando',
        palavra: 'atualizando',
        frase: 'O Claude Code está baixando a versão nova. Pode levar alguns minutos.',
        botoes: [{ texto: 'Atualizando…', acao: '' }, CANCELAR],
      };
    case 'falhou':
      return {
        visual: 'falhou',
        palavra: 'falhou',
        frase: '',
        erro: claude.versao
          ? `Não consegui atualizar: ele continua na versão ${claude.versao}, e o compasso precisa da ${minimo}. Se você o instalou pelo npm ou pelo winget, atualize por lá e procure de novo.`
          : claude.motivo === 'rede'
            ? 'Não consegui conectar ao site da Anthropic para instalar. Confira a internet e, em rede de empresa, se ela libera claude.ai. Depois, tente de novo.'
            : 'Não consegui instalar. O motivo está abaixo.',
        botoes: [
          { texto: 'Tentar de novo', acao: claude.versao ? 'atualizar' : 'instalar' },
          { texto: 'Abrir a página oficial', acao: 'pagina' },
          { texto: 'Já instalei, procurar de novo', acao: 'procurar' },
        ],
      };
  }
}

function linhaConta({ conta, novo }: EstadoPrimeira): LinhaPrimeira {
  const pular: BotaoPrimeira[] = novo ? [] : [{ texto: 'Abrir assim mesmo', acao: 'pular' }];
  switch (conta) {
    case 'espera':
      return { visual: 'encerrado', palavra: '', frase: 'Confiro depois do Claude Code.', botoes: [] };
    case 'conferindo':
      return {
        visual: 'abrindo',
        palavra: 'conferindo',
        frase: 'Conferindo se você já entrou na sua conta…',
        botoes: [],
      };
    case 'pronto':
      return { visual: 'entregou', palavra: 'pronto', frase: 'Você já entrou na sua conta do Claude.', botoes: [] };
    case 'fora':
      return {
        visual: 'encerrado',
        palavra: 'falta',
        frase:
          'Entre na sua conta do Claude. O navegador vai abrir. É preciso um plano pago; o compasso não vê a sua senha.',
        forte: 'O compasso usa a sua assinatura: uma chave paga do Windows, como ANTHROPIC_API_KEY, não é usada.',
        botoes: [{ texto: 'Entrar na conta', acao: 'entrar' }, ...pular],
      };
    case 'entrando':
      return {
        visual: 'trabalhando',
        palavra: 'entrando',
        frase: 'Termine no navegador. Se ele mostrar um código, cole no terminal abaixo e aperte Enter.',
        botoes: [{ texto: 'Entrando…', acao: '' }, CANCELAR],
      };
    case 'falhou':
      return {
        visual: 'falhou',
        palavra: 'falhou',
        frase: '',
        erro: 'Não consegui entrar na conta. O motivo está abaixo.',
        botoes: [{ texto: 'Tentar de novo', acao: 'entrar' }, ...pular],
      };
    case 'duvida':
      return {
        visual: 'encerrado',
        palavra: 'não respondeu',
        frase:
          'O Claude Code não disse se você já entrou na conta. Confira de novo, ou abra assim: se faltar, ele pede no terminal.',
        botoes: [
          { texto: 'Conferir de novo', acao: 'conferir' },
          { texto: 'Entrar na conta', acao: 'entrar' },
        ],
      };
  }
}

function linhaPasta({ pasta, sugerida, novo }: EstadoPrimeira): LinhaPrimeira {
  if (pasta.caminho)
    return {
      visual: 'entregou',
      palavra: 'pronto',
      frase: pasta.caminho,
      forte: pasta.cuidados.map(c => CUIDADOS[c]).join(' '),
      erro: pasta.erro,
      botoes: novo ? [{ texto: 'Escolher outra', acao: 'escolher' }] : [],
    };
  return {
    visual: 'encerrado',
    palavra: 'falta',
    frase: `Onde fica o seu projeto? Os agentes vão ler e mudar arquivos desta pasta. A sugerida é ${sugerida.caminho}, ${
      sugerida.existe ? 'que já existe: o que está nela continua lá.' : 'que o compasso cria.'
    }`,
    erro: pasta.erro,
    botoes: [
      { texto: 'Escolher pasta', acao: 'escolher' },
      { texto: 'Usar a sugerida', acao: 'sugerida' },
    ],
  };
}

function textoAbrir({ abrir, novo, semPasta }: EstadoPrimeira): string {
  if (abrir === 'falta') return `O botão acende quando as ${semPasta ? 'duas' : 'três'} linhas estiverem prontas.`;
  return novo
    ? 'O Claude vai fazer duas perguntas no terminal: se você confia na pasta e se aceita trabalhar sem pedir permissão. No segundo caso, os agentes mudam arquivos e rodam comandos sozinhos. Quem responde é você.'
    : 'Tudo pronto.';
}

const Primeira = {
  criar(raiz: HTMLElement, ponte: import('../comum/ipc').Ponte) {
    const { h, botao, cabecalho } = Pecas;
    const abas = new Map<string, Aba>();
    let antes: EstadoPrimeira | undefined;
    let pendente = ''; // terminal pedido, ainda sem linha
    let dono: '' | 'claude' | 'conta' = ''; // em que linha o terminal está

    const topo = cabecalho('Vamos começar', ' ');
    const titulo = topo.querySelector('h1')!;
    const abertura = topo.querySelector('p')!;
    // cada linha nasce uma vez: refazer tiraria o terminal da página
    const linha = (nome: string, id: string) => {
      const p = {
        icone: h('span', { class: 'icone' }),
        etiqueta: h('span'),
        frase: h('p'),
        forte: h('p', { class: 'primeira-forte' }),
        erro: h('p', { class: 'p-erro' }),
        acoes: h('div', { class: 'p-acoes' }),
        terminal: h('div', { class: 'primeira-terminal', hidden: true }),
        ajuda: h('p', { class: 'p-ajuda', hidden: true }, 'F6 leva o teclado do terminal aos botões e de volta.'),
      };
      const el = h(
        'li',
        { class: 'primeira-linha', role: 'group', 'aria-labelledby': id },
        p.icone,
        h('div', { class: 'primeira-nome' }, h('h2', { id }, nome), p.etiqueta),
        ...[p.frase, p.forte, p.erro, p.acoes, p.terminal, p.ajuda],
      );
      return { ...p, el, feita: '' };
    };
    const linhas = {
      claude: linha('Claude Code', 'primeira-claude'),
      conta: linha('Conta do Claude', 'primeira-conta'),
      pasta: linha('Pasta do projeto', 'primeira-pasta'),
    };
    const fala = h('p', { class: 'oculto', role: 'status' });
    const texto = h('p', { id: 'primeira-texto' });
    const erro = h('p', { class: 'p-erro', role: 'alert' });
    const abrir = botao('Abrir o compasso', () => pedir('abrir'), 'forte', {
      'aria-describedby': 'primeira-texto',
    });
    raiz.replaceChildren(
      h(
        'div',
        { class: 'primeira-coluna' },
        topo,
        // role: sem os marcadores, o leitor de tela deixaria de anunciar a lista
        h(
          'ol',
          { class: 'p-caixa primeira-linhas', role: 'list' },
          Object.values(linhas).map(l => l.el),
        ),
        h('div', { class: 'primeira-abrir' }, texto, erro, abrir),
        fala,
      ),
    );

    const pedir = (acao: AcaoPrimeira) => ponte.fazerPrimeira?.(acao);
    const noTerminal = () => !!document.activeElement?.closest('.primeira-terminal');
    let levar = false; // o teclado está no título, à espera de haver um próximo passo
    /** O próximo passo: a ação principal da tela. Enquanto algo se confere, ainda não há. */
    function focarPasso() {
      const passo = raiz.querySelector<HTMLElement>('.p-botao.forte:not(:disabled)');
      levar = !passo;
      (passo ?? titulo).focus();
    }

    function pintar(l: (typeof linhas)['claude'], novo: LinhaPrimeira, forte: boolean) {
      const feita = JSON.stringify([novo, forte]);
      if (l.feita === feita) return;
      l.feita = feita;
      l.icone.replaceWith((l.icone = Pecas.icone(novo.visual, 14, `sit-${novo.visual}`)));
      const cor = { entregou: 'ok', falhou: 'erro' }[novo.visual as string] ?? '';
      l.etiqueta.replaceChildren(novo.palavra ? Pecas.etiqueta(novo.palavra, cor) : '');
      l.frase.textContent = novo.frase;
      l.forte.textContent = novo.forte ?? '';
      l.erro.textContent = novo.erro ?? '';
      redesenhar(l.acoes, () =>
        l.acoes.replaceChildren(
          ...novo.botoes.map((b, i) =>
            botao(
              b.texto,
              () => b.acao && pedir(b.acao),
              i === 0 && forte ? 'forte' : b.acao === 'cancelar' || b.acao === 'pular' ? 'liso' : '',
              { 'data-k': String(i), 'aria-disabled': b.acao ? null : 'true' },
            ),
          ),
        ),
      );
    }

    function desenhar(e: EstadoPrimeira) {
      const perto = raiz.contains(document.activeElement) && document.activeElement !== titulo;
      const eraNoTerminal = noTerminal();
      titulo.textContent = e.novo || e.semPasta ? 'Vamos começar' : 'Antes de abrir o projeto';
      linhas.pasta.el.hidden = !!e.semPasta;
      abertura.textContent = e.sumida
        ? `A pasta do último projeto não existe mais: ${e.sumida}. Escolha outra para continuar.`
        : e.novo
          ? 'Três coisas, uma vez só, e o compasso abre.'
          : e.abrir === 'falta'
            ? 'O compasso conferiu este computador, e falta uma coisa.'
            : 'Não falta mais nada.';
      const textos = { claude: linhaClaude(e), conta: linhaConta(e), pasta: linhaPasta(e) };
      // uma ação principal por vez: a da primeira linha que ainda não está pronta
      const vez = PARTES.find(k => textos[k].visual !== 'entregou' && !linhas[k].el.hidden);
      for (const k of ['claude', 'conta', 'pasta'] as const)
        pintar(linhas[k], textos[k], k === vez && e.abrir === 'falta');
      if (dono && dono !== e.terminal) tirarTerminal();
      texto.textContent = textoAbrir(e);
      erro.textContent = e.erro;
      abrir.disabled = e.abrir === 'falta';
      abrir.textContent = e.abrir === 'abrindo' ? 'Abrindo…' : 'Abrir o compasso';
      if (e.abrir === 'abrindo') abrir.setAttribute('aria-disabled', 'true');
      else abrir.removeAttribute('aria-disabled');

      const mudou = PARTES.filter(k => antes && JSON.stringify(antes[k]) !== JSON.stringify(e[k]));
      if (mudou.length)
        fala.textContent = mudou
          .map(k => [textos[k].palavra, textos[k].erro, textos[k].frase, textos[k].forte].filter(Boolean).join('. '))
          .join(' ');
      // o botão em que a pessoa estava sumiu, ou o que ela via no terminal acabou: o teclado vai ao próximo passo
      const acabou =
        eraNoTerminal &&
        !['instalando', 'atualizando'].includes(e.claude.situacao) &&
        !['entrando', 'conferindo'].includes(e.conta);
      const esperava = levar && document.activeElement === titulo;
      if ((perto && !raiz.contains(document.activeElement)) || acabou || esperava) focarPasso();
      antes = e;
    }

    function tirarTerminal() {
      for (const [id, aba] of abas) {
        aba.tamanho.disconnect();
        aba.term.dispose();
        ponte.soltar(id);
      }
      abas.clear();
      dono = '';
      for (const l of [linhas.claude, linhas.conta]) {
        l.terminal.replaceChildren();
        l.terminal.hidden = l.ajuda.hidden = true;
      }
    }

    ponte.aoAbrirAba(id => {
      // a mensagem vem antes do estado: quem pediu está no estado seguinte
      pendente = id;
      if (antes?.terminal && !dono) porTerminal(antes); // a página recarregou, e o estado chegou primeiro
    });
    function porTerminal(e: EstadoPrimeira) {
      if (!pendente || !e.terminal) return;
      const id = pendente;
      pendente = '';
      tirarTerminal();
      dono = e.terminal;
      const l = linhas[dono];
      l.terminal.hidden = l.ajuda.hidden = false;
      const abrirTerminal = Terminais.criar(id, l.terminal, {
        ponte,
        abas,
        paineis: { proximo: focarPasso, saiu: () => {} },
        avisar: mensagem => (fala.textContent = mensagem),
        sincronizar: () => {},
      });
      abrirTerminal(ajustar => ajustar());
      if (dono === 'conta') abas.get(id)!.term.focus(); // o código do navegador é colado aqui
      l.ajuda.scrollIntoView({ block: 'nearest' });
    }

    document.addEventListener(
      'keydown',
      ev => {
        if (ev.key !== 'F6' || ev.ctrlKey || ev.altKey || ev.shiftKey || !dono) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!noTerminal()) return [...abas.values()][0]?.term.focus();
        linhas[dono].acoes.querySelector<HTMLElement>('.p-botao')?.focus();
      },
      true,
    );
    ponte.aoPrimeira?.(e => {
      desenhar(e);
      porTerminal(e);
    });
    ponte.lerPrimeira?.();
    titulo.focus();
  },
};

const telaPrimeira = document.getElementById('primeira');
if (telaPrimeira) {
  Primeira.criar(telaPrimeira, ponte);
  Saida.ouvir(ponte);
}
