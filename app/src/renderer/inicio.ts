// Início do projeto: o dono escreve o pedido e a missão nasce dele, com um time se ele escolher um (inicio-time.ts). Script
// comum (sem import), depois de agentes.js, pecas.js e inicio-time.js; os estilos estão em inicio.css.

/** O que só o renderer sabe fazer. */
interface AcoesInicio {
  /** Missão nova com o pedido como objetivo. */
  criar(nome: string, objetivo: string): void;
  /** A mesma, com um time: a resposta diz se nasceu. */
  criarComTime: ComecarComTime;
  times: Omit<AcoesInicioTime, 'mudou'>;
  avisar(mensagem: string): void;
  /** Vai à missão (código: M2) e reabre o orquestrador se ela está fechada. */
  continuar(missao: string): void;
  /** Traz de volta uma arquivada (código: M2). */
  trazer(missao: string): void;
  /** O menu de abrir um terminal, preso ao botão. */
  abrirTerminais(ancora: HTMLElement): void;
  mapa(): void;
  /** A tela tem o processo do agente de pé. */
  vivo(id: string): boolean;
  /** As contas deste projeto (inicio-contas.ts). */
  contas?: HTMLElement;
}
type NomeDeMissao = { codigo: string; nome: string };

const LIMITE_NOME = 48; // do nome tirado do pedido; o digitado vai até 200, como o servidor aceita
const LIMITE_PEDIDO = 20000; // o mesmo do validador do main

/** Uma linha só, sem caractere de controle (o main recusa o nome com eles) e com os espaços juntos. */
function limparNome(texto: string): string {
  return texto
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Como o servidor casa o nome: sem diferenciar maiúsculas, o código também vale, a última ganha. */
function missaoComNome<T extends NomeDeMissao>(missoes: T[], nome: string): T | undefined {
  const n = nome.toLowerCase();
  return [...missoes].reverse().find(m => m.codigo.toLowerCase() === n || m.nome.toLowerCase() === n);
}

/** "M7": o servidor lê como código de missão e recusa criar uma com esse nome. */
const pareceCodigo = (nome: string) => /^m\d+$/i.test(nome);

/** A primeira frase do pedido, curta e que ainda não é nome de missão; '' se o pedido não tem letra nem número. */
function nomeDoPedido(pedido: string, missoes: NomeDeMissao[]): string {
  const linha =
    pedido
      .split(/[\r\n\u2028\u2029]+/)
      .map(l => limparNome(l).replace(/^[-*#>• ]+/, ''))
      .find(l => /[\p{L}\p{N}]/u.test(l)) ?? '';
  let nome = linha.split(/(?<=[.!?…]) /)[0];
  const letras = Array.from(nome); // por caractere: cortar no meio de um emoji sobraria meio
  if (letras.length > LIMITE_NOME) {
    const corte = letras.slice(0, LIMITE_NOME + 1).join('');
    const espaco = corte.lastIndexOf(' ');
    nome = espaco > 0 ? corte.slice(0, espaco) : letras.slice(0, LIMITE_NOME).join('');
  }
  nome = nome.replace(/[ .,;:!?…–—-]+$/, '');
  if (!nome) return '';
  if (pareceCodigo(nome)) nome = `Pedido ${nome}`;
  let livre = nome;
  for (let n = 2; missaoComNome(missoes, livre); n++) livre = `${nome} ${n}`;
  return livre;
}

/** A mais recente primeiro: o número da missão só cresce. */
function ordemMissoes<T extends NomeDeMissao>(missoes: T[]): T[] {
  return [...missoes].sort((a, b) => Number(b.codigo.slice(1)) - Number(a.codigo.slice(1)));
}

/** O que a linha da missão diz; quem precisa do dono ganha de tudo. */
function situacaoMissao(m: MissaoTela, vivo: (id: string) => boolean): { visual: Visual; texto: string } {
  const a = m.agentes.map(x => comPergunta(m, x)).find(x => x.precisa);
  if (a) {
    // chamado pelas perguntas, o texto dele já diz todas: o "e mais" é o resto
    const resto = quantosPrecisam(m) - (m.agentes.includes(a) ? 1 : perguntasAbertas(m)!.n);
    const mais = resto ? ` (e mais ${resto})` : '';
    return { visual: 'precisa', texto: `precisa de você · ${a.codigo}: ${a.pergunta || nomeAgente(a)}${mais}` };
  }
  const r = resumoMissao(m, vivo);
  if (r.selo === 'falhou') return { visual: 'falhou', texto: r.frase };
  return m.aberta ? { visual: 'trabalhando', texto: `aberta · ${r.frase}` } : { visual: 'encerrado', texto: CONTINUAR };
}

/** "2 missões, 1 painel aberto." Painel: todo terminal de pé, de agente ou avulso. */
function contagemInicio(
  missoes: MissaoTela[],
  avulsos: { vivo: boolean }[],
  vivo: (id: string) => boolean,
  arquivadas = 0,
): string {
  const paineis =
    missoes.flatMap(m => m.agentes).filter(a => !a.fechado && vivo(a.id)).length + avulsos.filter(a => a.vivo).length;
  const m = missoes.length;
  const nenhuma = arquivadas ? 'Nenhuma missão na lista' : 'Nenhuma missão ainda';
  return `${m ? `${m} ${m === 1 ? 'missão' : 'missões'}` : nenhuma}, ${
    paineis ? `${paineis} ${paineis === 1 ? 'painel aberto' : 'painéis abertos'}` : 'nenhum painel aberto'
  }.`;
}

const Inicio = {
  criar(raiz: HTMLElement, acoes: AcoesInicio) {
    const CHAVE = 'compasso.inicio';
    // um por página: cada projeto tem a sua, com sessionStorage próprio
    const rascunho: { pedido: string; nome: string; enviado: string } = {
      pedido: '',
      nome: '', // '': o tirado do pedido
      enviado: '', // o nome pedido ao servidor; o rascunho só sai quando a missão aparece
      ...JSON.parse(window.sessionStorage.getItem(CHAVE) ?? '{}'),
    };
    const guardar = () => window.sessionStorage.setItem(CHAVE, JSON.stringify(rascunho));
    let estado: EstadoSeparado | undefined;
    let prazo: ReturnType<typeof setTimeout> | undefined; // de pé: esperando a missão nascer
    let conferindo = false; // o servidor confere o time antes de criar a missão
    const esperando = () => conferindo || prazo !== undefined;

    const { h, botao, cabecalho } = Pecas;
    const contagem = h('span');
    const topo = cabecalho(
      '',
      contagem,
      botao('Mapa', () => acoes.mapa(), '', {}, 'mapa'),
    );
    const titulo = topo.querySelector('h1')!;
    const texto = h('textarea', {
      id: 'inicio-pedido',
      rows: '3',
      maxlength: String(LIMITE_PEDIDO),
      placeholder: 'O que vamos fazer agora?',
      'aria-label': 'O que vamos fazer agora?',
      'aria-describedby': 'inicio-aviso',
      value: rascunho.pedido,
    });
    const nome = h('input', {
      id: 'inicio-nome',
      maxlength: '200',
      autocomplete: 'off',
      'aria-describedby': 'inicio-aviso',
    });
    nome.value = rascunho.nome;
    const linhaNome = h('label', { class: 'inicio-nome' }, h('span', {}, 'Nome da missão'), nome);
    const comecar = botao('Começar', null, 'forte', { type: 'submit' });
    const aviso = h('p', { id: 'inicio-aviso', class: 'p-ajuda inicio-aviso', role: 'status' });
    // a recusa da arquivada com o mesmo nome, no lugar e com o caminho de volta
    let guardada: string | undefined;
    const trazer = botao('Trazer de volta', () => guardada && acoes.trazer(guardada), '', {
      class: 'inicio-trazer',
      'aria-describedby': 'inicio-aviso',
    });
    const time = InicioTime.criar({ ...acoes.times, mudou: () => atualizar() });
    const caixa = h(
      'form',
      { class: 'inicio-caixa', novalidate: true },
      texto,
      h('div', { class: 'inicio-pe' }, time.quem, linhaNome, comecar),
    );

    const daIa = (ia: Marca) => h('span', { class: 'marca-nome' }, marcaComNome(ia));
    const doOrquestrador = h('span', { class: 'marcas' }, daIa(iaDoAgente()));
    const dosTerminais = h('span', { class: 'marcas' });
    type Clique = (e: MouseEvent) => void;
    const jeito = (nomeDoJeito: string, frase: string, ias: HTMLElement, onclick: Clique, atual = false) =>
      h(
        'button',
        { type: 'button', class: 'inicio-jeito', onclick, 'aria-current': atual ? 'true' : null },
        h('b', {}, nomeDoJeito),
        h('span', {}, frase),
        ias,
      );
    const jeitos = h(
      'details',
      {
        class: 'inicio-jeitos',
        // só ao abrir: a lista das instaladas chega depois da tela
        ontoggle: () => dosTerminais.replaceChildren(...Abrir.instaladas().map(daIa)),
      },
      h('summary', {}, 'Outros jeitos de começar'),
      h(
        'div',
        {},
        jeito(
          'Com o orquestrador',
          'Você escreve o pedido, ele divide o trabalho. É o padrão.',
          doOrquestrador,
          () => texto.focus(),
          true,
        ),
        jeito('Eu abro os terminais', 'Você abre e dirige cada um.', dosTerminais, e =>
          acoes.abrirTerminais(e.currentTarget as HTMLElement),
        ),
      ),
    );
    const lista = h('div', { class: 'inicio-lista' });
    const missoes = h('section', { class: 'inicio-missoes', hidden: true }, h('h2', {}, 'Missões'), lista);

    raiz.classList.add('inicio', 'p-tela');
    const { contas } = acoes;
    raiz.replaceChildren(
      h('div', { class: 'inicio-coluna' }, topo, caixa, aviso, trazer, time.bloco, jeitos, contas, missoes),
    );

    // o nome sugerido também não repete o de uma arquivada, que o servidor recusaria
    const nomesEmUso = () => [...(estado?.missoes ?? []), ...(estado?.arquivadas ?? [])];
    const nomeFinal = () => limparNome(rascunho.nome) || nomeDoPedido(texto.value, nomesEmUso());

    /** O nome sugerido, o botão e o aviso. Não toca no que o dono está digitando. */
    function atualizar() {
      const final = nomeFinal();
      const existe = missaoComNome(estado?.missoes ?? [], final);
      // o servidor recusa criar com o nome de uma arquivada: a recusa vem antes, com o "Trazer de volta"
      const arquivada = existe ? undefined : missaoComNome(estado?.arquivadas ?? [], final);
      const codigo = !existe && !arquivada && pareceCodigo(final);
      const tinhaFoco = document.activeElement === trazer;
      guardada = arquivada?.codigo;
      trazer.hidden = !arquivada;
      if (!rascunho.nome && document.activeElement !== nome && nome.value !== final) nome.value = final;
      linhaNome.hidden = !texto.value.trim() && !rascunho.nome;
      texto.readOnly = nome.readOnly = time.quem.inert = time.bloco.inert = esperando();
      const rotulo = esperando() ? 'Começando…' : existe ? `Abrir a ${existe.codigo}` : 'Começar';
      if (comecar.textContent !== rotulo) comecar.textContent = rotulo;
      // esperando, continua aceso e com o foco: quem barra o segundo clique é o onsubmit
      if (!esperando()) comecar.removeAttribute('aria-disabled');
      else comecar.setAttribute('aria-disabled', 'true');
      comecar.disabled =
        !esperando() &&
        (!estado || codigo || !!arquivada || (!existe && (!(texto.value.trim() && final) || time.preso())));
      const recado = arquivada
        ? `A ${arquivada.codigo}, "${arquivada.nome}", está arquivada. Traga de volta ou escolha outro nome.`
        : existe
          ? `Já existe a missão ${existe.codigo} com esse nome. O pedido não vai para ela e continua guardado aqui: para começar outra, troque o nome.`
          : codigo
            ? `${final} é o código de uma missão: escolha outro nome.`
            : texto.value.length >= LIMITE_PEDIDO - 1
              ? 'O pedido chegou a 20.000 caracteres: o que passar disso fica de fora.'
              : '';
      if (aviso.textContent !== recado) aviso.textContent = recado; // trocar igual faria o leitor de tela repetir
      // trouxe de volta: o botão sumiu, e o próximo passo é o "Abrir"
      if (tinhaFoco && !arquivada) comecar.focus();
    }

    /** O prazo é da missão que já se pediu: se ela não aparece, o botão volta. */
    function esperarNascer() {
      prazo = setTimeout(() => {
        soltar();
        aviso.textContent = 'A missão não apareceu. O pedido continua aqui: tente de novo.';
      }, 30000);
    }
    async function comecarComTime(final: string, pedido: string, t: TimeDesta) {
      conferindo = true;
      atualizar();
      const r = await acoes.criarComTime(final, pedido, t);
      conferindo = false;
      if (r && 'feito' in r) {
        if (rascunho.enviado) esperarNascer(); // o estado com ela ainda não chegou
        return atualizar();
      }
      const recusa = r ?? {
        erro: 'Nada respondeu. Veja se a missão está na lista antes de tentar de novo',
        membro: '',
        mudou: true,
      };
      // já nasceu, e o Início pode nem estar à vista
      if (!rascunho.enviado) acoes.avisar(recusa.erro);
      else time.recusar(recusa);
      rascunho.enviado = '';
      guardar();
      atualizar();
    }
    function soltar() {
      clearTimeout(prazo);
      prazo = undefined;
      atualizar();
    }

    texto.oninput = () => {
      rascunho.pedido = texto.value;
      rascunho.enviado = '';
      guardar();
      time.esquecerRecusa();
      atualizar();
    };
    nome.oninput = () => {
      rascunho.nome = nome.value.trim() ? nome.value : '';
      rascunho.enviado = '';
      guardar();
      time.esquecerRecusa();
      atualizar();
    };
    nome.onblur = atualizar; // apagado: volta a sugestão
    texto.onkeydown = e => {
      // Enter começa; Shift+Enter quebra a linha
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) caixa.requestSubmit();
    };
    caixa.onsubmit = e => {
      e.preventDefault();
      if (esperando() || comecar.disabled || !estado) return;
      const final = nomeFinal();
      const existe = missaoComNome(estado.missoes, final);
      // criar com um nome que já existe abriria a antiga sem o pedido: só vai até ela
      if (existe) return acoes.continuar(existe.codigo);
      rascunho.enviado = final;
      guardar();
      const doTime = time.pedido();
      if (doTime) return void comecarComTime(final, texto.value.trim(), doTime);
      esperarNascer();
      atualizar();
      acoes.criar(final, texto.value.trim());
    };

    function linhaMissao(m: MissaoTela) {
      const s = situacaoMissao(m, acoes.vivo);
      return h(
        'button',
        { type: 'button', class: 'inicio-missao', 'data-k': m.codigo, onclick: () => acoes.continuar(m.codigo) },
        h('span', { class: 'inicio-missao-nome', title: m.nome }, m.nome),
        h('span', { class: 'inicio-missao-codigo' }, m.codigo),
        h(
          'span',
          { class: `inicio-situacao sit-${s.visual}`, title: s.texto },
          icone(s.visual, 12),
          h('span', {}, s.texto),
        ),
      );
    }

    atualizar();
    return {
      desenhar(e: EstadoSeparado) {
        if (!estado) void time.ler(); // antes dele, o lado principal não responde
        estado = e;
        if (rascunho.enviado && missaoComNome(e.missoes, rascunho.enviado)) {
          Object.assign(rascunho, { pedido: '', nome: '', enviado: '' });
          texto.value = nome.value = '';
          guardar();
          time.limpar();
          soltar();
        }
        titulo.textContent = e.projeto;
        titulo.title = e.caminho;
        contagem.textContent = contagemInicio(e.missoes, e.avulsos ?? [], id => acoes.vivo(id), e.arquivadas?.length);
        missoes.hidden = !e.missoes.length;
        redesenhar(lista, () => lista.replaceChildren(...ordemMissoes(e.missoes).map(linhaMissao)));
        atualizar();
      },
      focar() {
        texto.focus();
        if (estado) void time.ler(); // um time pode ter sido salvo ou mudado desde que se olhou
      },
      usarTime: (chave: string) => void time.usar(chave),
      /** O servidor recusou um pedido: o botão volta, e o que foi escrito continua ali. */
      soltar,
    };
  },
};
Object.assign(window, { Inicio });
