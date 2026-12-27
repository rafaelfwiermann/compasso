// O que o dono escreve na conversa (conversa.ts): a caixa, os textos colados, o rascunho guardado por missão e as frases
// de cada situação, da leitura e do envio. Script comum (sem import), depois de pecas.js e ditado-regras.js; os estilos estão
// em conversa.css.
type ItemConversa = import('../comum/ipc').ItemConversa;
type ParteEnvio = import('../comum/ipc').ParteEnvio;

/** Mensagem que saiu da caixa e ainda não apareceu na conversa. */
interface Envio {
  n: number;
  partes: ParteEnvio[];
  em: number;
  /** '' enquanto não há resposta; 'recarga': a tela recarregou antes dela. */
  situacao: '' | 'recarga' | import('../comum/ipc').SituacaoEnvio;
  motivo: string;
}
/** O que se escreve em cada missão. No texto, "[Texto colado 1]" marca o lugar do colado 1. */
interface CaixaConversa {
  texto: string;
  colados: Map<number, string>;
  envios: Envio[];
  recado: { texto: string; terminal: boolean } | null;
}
/** O que a caixa pede a quem a mostra. */
interface AcoesCaixa {
  /** O texto mudou e já pode ser guardado. */
  mudou(): void;
  /** Por que não dá para enviar agora; null: dá. */
  impede(): CaixaConversa['recado'];
  enviar(partes: ParteEnvio[]): void;
  /** O botão que leva ao terminal. */
  terminal(): HTMLElement;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts da conversa
const CaixaDaConversa = (() => {
  const MAX_LETRAS = 1024 * 1024; // MAX_MENSAGEM do ipc.ts, que um script comum não importa; o teste confere
  const MAX_PARTES = 100;

  /** Por que a conversa não aparece. */
  const AVISOS: Record<import('../comum/ipc').PaginaConversa['aviso'], string> = {
    '': '',
    'sem-arquivo': '',
    formato: 'Não consegui ler esta conversa nesta versão do Claude Code. Use os terminais.',
    'servidor-antigo': 'Feche e abra o compasso para usar a conversa.',
    'sem-servidor': 'Sem contato com o servidor. Tentando de novo.',
    falhou: 'Não consegui ler a conversa. Tentando de novo.',
  };
  const FRASES: Record<string, string> = {
    '': 'Enviando…',
    recarga: 'A tela recarregou durante o envio. Confira na conversa se a mensagem chegou.',
    enviada: '',
    'na-fila': 'Na fila',
    'sem-confirmacao': 'Não confirmei o envio. Veja no terminal.',
    'sem-confirmacao fechado': 'O orquestrador fechou antes de confirmar. Confira na conversa se a mensagem chegou.',
    'no-terminal': 'A mensagem ficou escrita no terminal, sem enviar.',
    'no-terminal comando': 'O comando está escrito no terminal. Confira e dê Enter lá.',
    'no-terminal pergunta':
      'Abriu uma pergunta antes do envio. Responda no terminal; sua mensagem ficou escrita lá, sem enviar.',
    'no-terminal digitado':
      'Você digitou no terminal durante o envio. A mensagem ficou lá, junto com o que você digitou.',
    'no-terminal incerto': 'Não sei se abriu uma pergunta. Veja o terminal: a mensagem ficou escrita lá, sem enviar.',
    'no-terminal servidor': 'O servidor parou de responder. A mensagem ficou escrita no terminal, sem enviar.',
    recusada: 'Não enviei a mensagem. Ela continua aqui.',
    'recusada vazia': 'Escreva uma mensagem.',
    'recusada comando-windows': 'Mensagem que começa com "!" vira comando do Windows. Use o terminal para isso.',
    'recusada imagem':
      'Para mandar uma imagem, use o terminal. Se for só o caminho, escreva algo depois dele, na mesma linha.',
    'recusada pergunta': 'O orquestrador espera uma resposta sua. Responda no terminal.',
    'recusada incerto': 'Não sei se há uma pergunta aberta. Veja o terminal antes de enviar.',
    'recusada digitado':
      'Pode haver texto ou um menu aberto no terminal. Lá, envie ou apague o texto, ou feche o menu com Esc. Se continuar assim, envie uma mensagem curta por lá.',
    'recusada abrindo': 'O orquestrador ainda está abrindo.',
    'recusada fechado': 'O orquestrador está fechado.',
    'recusada pausado': 'O orquestrador não voltou da pausa. A mensagem continua aqui; veja o motivo no terminal dele.',
    'recusada servidor': 'O servidor não respondeu. Nada foi enviado.',
    'recusada servidor-antigo': 'Feche e abra o compasso para usar a conversa.',
  };
  /** A frase de cada situação; motivo que esta tela não conhece fica com a da situação. */
  const frase = (situacao: string, motivo: string) =>
    FRASES[`${situacao} ${motivo}`.trim()] ?? FRASES[situacao] ?? FRASES['sem-confirmacao'];
  const noTerminal = (motivo: string) =>
    ['pergunta', 'incerto', 'digitado', 'comando-windows', 'imagem', 'abrindo', 'fechado', 'pausado'].includes(motivo);

  const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const numeroLinhas = (t: string) => contar(t.replace(/\n$/, '').split('\n').length, 'linha', 'linhas');
  /** Acima disso o próprio Claude Code trata o texto como colado de outro lugar. */
  const coladoGrande = (t: string) => t.length > 800 || t.split('\n').length > 3;

  /** O texto da caixa em partes, com cada colado no lugar da sua marca. */
  function emPartes(texto: string, colados: Map<number, string>): ParteEnvio[] {
    const partes: ParteEnvio[] = [];
    let solto = '';
    for (const [i, p] of texto.split(/\[Texto colado (\d+)\]/).entries()) {
      const colado = i % 2 ? colados.get(Number(p)) : undefined;
      if (colado === undefined) solto += i % 2 ? `[Texto colado ${p}]` : p;
      else {
        if (solto) partes.push({ texto: solto });
        solto = '';
        partes.push({ texto: colado, colado: true });
      }
    }
    if (solto) partes.push({ texto: solto });
    return partes;
  }

  const juntarPartes = (partes: ParteEnvio[]) => partes.map(p => p.texto).join('');
  // o terminal e a transcrição mudam espaços e quebras: a comparação não olha para eles
  const semEspaco = (t: string) => t.replace(/[\s\p{Cc}]+/gu, '');
  /** O que foi escrito, sem espaços: é o único elo entre a mensagem na fila, a entregue e a que saiu da caixa. */
  const escrito = (i: ItemConversa) =>
    semEspaco(
      i.tipo === 'comando'
        ? `${i.nome ?? ''} ${i.texto ?? ''}`
        : (i.texto ?? '').replace(/\[Texto colado (\d+)\]/g, (marca, n) => i.colado?.[Number(n) - 1] ?? marca),
    );

  // ---------- o rascunho guardado ----------

  const CHAVE = 'compasso.conversa.';
  const vazia = (): CaixaConversa => ({ texto: '', colados: new Map(), envios: [], recado: null });
  function lerCaixa(missao: string): CaixaConversa {
    const c = vazia();
    try {
      const g = JSON.parse(window.sessionStorage.getItem(CHAVE + missao) ?? '{}');
      c.texto = String(g.texto ?? '');
      c.colados = new Map(g.colados ?? []);
      // a resposta de um envio em curso se perdeu com a recarga; a mensagem, não
      c.envios = (g.envios ?? []).map((e: Envio) => (e.situacao ? e : { ...e, situacao: 'recarga' }));
    } catch (e) {
      console.error(`conversa: rascunho guardado ilegível: ${(e as Error).message}`);
    }
    return c;
  }
  const usados = (c: CaixaConversa) => [...c.colados].filter(([n]) => c.texto.includes(`[Texto colado ${n}]`));
  function guardarCaixa(missao: string, c: CaixaConversa) {
    try {
      const { texto, envios } = c;
      if (!texto && !envios.length) window.sessionStorage.removeItem(CHAVE + missao);
      else window.sessionStorage.setItem(CHAVE + missao, JSON.stringify({ texto, colados: usados(c), envios }));
    } catch {
      c.recado = {
        texto: 'Este rascunho é grande demais para guardar: ele se perde se a tela recarregar.',
        terminal: false,
      };
    }
  }
  /** Guarda o texto colado e devolve a marca dele. */
  function novoColado(c: CaixaConversa, texto: string): string {
    const n = Math.max(0, ...c.colados.keys()) + 1;
    c.colados.set(n, texto);
    return `[Texto colado ${n}]`;
  }

  // ---------- a tela ----------

  function criar(ao: AcoesCaixa) {
    const { h, botao, botaoIcone } = Pecas;
    let caixa = vazia();
    let ligada = false; // desligada: guarda o que se escreve e não envia

    const blocos = h('ul', { class: 'conversa-colados', 'aria-label': 'Textos colados', hidden: true });
    const texto = h('textarea', {
      id: 'conversa-texto',
      rows: '1',
      placeholder: 'Escreva ao orquestrador',
      'aria-label': 'Mensagem para o orquestrador',
      'aria-describedby': 'conversa-dica',
    });
    const mandar = botao('Enviar', null, 'forte', { type: 'submit' });
    // quem o mostra e o liga é o ditado (ditado-destinos.ts)
    const microfone = botaoIcone('microfone', 'Ditar', null, { hidden: true });
    const form = h(
      'form',
      { class: 'conversa-caixa', novalidate: true },
      blocos,
      texto,
      h(
        'div',
        { class: 'conversa-caixa-pe' },
        h('span', { class: 'conversa-fraco', id: 'conversa-dica' }, 'Enter envia, Shift+Enter quebra a linha'),
        h('div', { class: 'conversa-caixa-acoes' }, microfone, mandar),
      ),
    );
    const recado = h('div', { class: 'conversa-recado', role: 'alert' });
    const faixa = h('div', { class: 'conversa-ditado' });

    function bloco([n, colado]: [number, string]) {
      const nome = `Texto colado ${n}`;
      const tirar = () => {
        caixa.texto = caixa.texto.replaceAll(`[${nome}]`, '');
        mudou();
        texto.focus();
      };
      return h(
        'li',
        { title: colado.slice(0, 300) },
        h('span', null, `${nome} (${numeroLinhas(colado)})`),
        botaoIcone('fechar', `Tirar ${nome.toLowerCase()}`, tirar, { 'data-k': nome }),
      );
    }

    function pintar() {
      if (texto.value !== caixa.texto) texto.value = caixa.texto;
      mandar.disabled = !ligada || !caixa.texto.trim();
      const lista = usados(caixa);
      blocos.hidden = !lista.length;
      redesenhar(blocos, () => blocos.replaceChildren(...lista.map(bloco)));
      const r = caixa.recado;
      const t = r?.texto ?? '';
      // trocar igual faria o leitor de tela repetir
      if (recado.dataset.t === t) return;
      recado.dataset.t = t;
      recado.replaceChildren(...(r ? [h('p', { class: 'p-erro' }, t), ...(r.terminal ? [ao.terminal()] : [])] : []));
    }
    function mudou() {
      caixa.recado = null;
      ao.mudou();
      pintar();
    }
    function recusar(r: CaixaConversa['recado']) {
      caixa.recado = r;
      pintar();
    }

    function enviar() {
      if (!ligada || !caixa.texto.trim()) return;
      const partes = emPartes(caixa.texto, caixa.colados);
      const sobra = juntarPartes(partes).length - MAX_LETRAS;
      if (sobra > 0)
        return recusar({
          texto: `A mensagem passa do limite em ${contar(sobra, 'letra', 'letras')}. Tire um pedaço, ou salve num arquivo e mande o caminho.`,
          terminal: false,
        });
      if (partes.length > MAX_PARTES)
        return recusar({ texto: 'Há textos colados demais nesta mensagem. Mande em duas.', terminal: false });
      const impede = ao.impede();
      if (impede) return recusar(impede);
      caixa.texto = '';
      caixa.colados.clear();
      ao.enviar(partes);
      mudou();
    }

    /** No cursor. */
    function inserir(t: string) {
      // insertText mantém o Ctrl+Z da caixa e já avisa a mudança; sem ele, ou sem o teclado na caixa, o texto entra direto
      if (document.activeElement === texto && document.execCommand('insertText', false, t)) return;
      texto.setRangeText(t, texto.selectionStart, texto.selectionEnd, 'end');
      caixa.texto = texto.value;
      mudou();
    }

    texto.oninput = () => {
      caixa.texto = texto.value;
      mudou();
    };
    texto.onkeydown = e => {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) enviar();
    };
    texto.onpaste = e => {
      const colado = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n');
      if (!colado) {
        if (e.clipboardData?.files.length) recusar({ texto: frase('recusada', 'imagem'), terminal: true });
        return;
      }
      if (!coladoGrande(colado)) return;
      e.preventDefault();
      inserir(novoColado(caixa, colado));
    };
    form.onsubmit = e => {
      e.preventDefault();
      enviar();
    };

    return {
      nos: [faixa, form, recado],
      ...{ faixa, microfone },
      focar: () => texto.focus(),
      ditado(t: string) {
        if (document.activeElement === microfone) texto.focus(); // o próximo passo é conferir e enviar
        inserir(DitadoRegras.emendar(texto.value.slice(0, texto.selectionStart), t));
      },
      /** Mostra o que há na caixa da missão. ligada: dá para enviar. */
      mostrar(c: CaixaConversa, podeEnviar: boolean, podeEscrever: boolean) {
        caixa = c;
        ligada = podeEnviar;
        texto.disabled = microfone.disabled = !podeEscrever;
        pintar();
      },
    };
  }

  /** A mensagem recusada volta para a caixa, antes do que já se escreveu depois dela. */
  function devolver(c: CaixaConversa, e: Envio, motivo: string) {
    const volta = e.partes.map(p => (p.colado ? novoColado(c, p.texto) : p.texto)).join('');
    c.texto = c.texto ? `${volta}\n${c.texto}` : volta;
    c.recado = { texto: frase('recusada', motivo), terminal: noTerminal(motivo) };
  }

  return {
    ...{ criar, vazia, lerCaixa, guardarCaixa, devolver, emPartes, juntarPartes, coladoGrande },
    AVISOS,
    ...{ semEspaco, escrito, contar, numeroLinhas, frase, MAX_LETRAS },
  };
})();
