// Liga lateral, paineis e tema aos terminais: um xterm.js por sessao ConPTY. Script comum (sem import): xterm e addons
// vem por <script> UMD; Lateral, Paineis, Avisos, Configuracoes e a aparência, dos scripts carregados antes deste.
declare const Terminal: typeof import('@xterm/xterm').Terminal;
declare const FitAddon: typeof import('@xterm/addon-fit');
declare const Unicode11Addon: typeof import('@xterm/addon-unicode11');
declare const ponte: import('../comum/ipc').Ponte;

interface Aba {
  term: import('@xterm/xterm').Terminal;
  emenda: ReturnType<typeof criarEmenda>;
  saiu: number | null;
  tamanho: ResizeObserver;
  ajustar: () => void;
}
const abas = new Map<string, Aba>();
let ativa: Aba | undefined;
let ativoId = '';
let ultimo: import('../comum/ipc').EstadoTela | undefined; // pode chegar antes da aba de um agente

// O que está na frente, a missão à vista, o ativo de cada uma e o ampliado voltam depois que a página recarrega.
const CHAVE_TELA = 'compasso.tela';
type Frente = '' | 'inicio' | 'mapa'; // '': a missão, como conversa ou terminais (lado.ts)
const salvo: { frente: Frente; missao: string; ativos: Record<string, string>; ampliados: string[] } = {
  ...{ frente: '' as const, missao: '', ativos: {}, ampliados: [] }, // o guardado pela tela anterior pode não ter todos
  ...JSON.parse(window.sessionStorage.getItem(CHAVE_TELA) ?? '{}'),
};
const voltar = new Set(Object.values(salvo.ativos)); // ids que voltam a ser o ativo quando a aba deles chegar
const voltarAmpliado = new Set(salvo.ampliados);
const salvar = () => window.sessionStorage.setItem(CHAVE_TELA, JSON.stringify(salvo));

const vivo = (id: string) => abas.get(id)?.saiu === null;
const ehAvulso = (id: string) => /^v\d+$/.test(id);
const avulsoDe = (id: string) => ultimo?.avulsos?.find(a => a.id === id);
// Início e Mapa ficam no lugar dos painéis, com a lateral ao lado. Escondidos, os painéis guardam o tamanho.
const telaInicio = document.getElementById('inicio')!;
const telaMapa = document.getElementById('mapa')!;
const botaoMapa = document.getElementById('ver-mapa')!;
let inicioSozinho = false; // o Início abriu por falta do que mostrar: o primeiro terminal toma o lugar dele
const paineis = Paineis.criar(
  document.getElementById('paineis')!,
  (id, pedido) => {
    ativa = id === null ? undefined : abas.get(id);
    ativoId = id ?? '';
    lerAvisos();
    desenharChamada();
    if (id !== null && !vista.conversando()) salvo.ativos[paineis.aVista()] = id;
    salvo.ampliados = paineis.ampliados();
    salvar();
    // na conversa, um ajudante que chega ou sai não tira o teclado de quem escreve
    if (!vista.conversando() || (pedido && ativa)) ativa?.term.focus();
    else if (pedido) conversa.focar();
  },
  salvo.missao,
  document.getElementById('fora')!,
  pedirFechar,
);
const lateral = Lateral.criar(
  document.getElementById('lateral')!,
  vivo,
  escolher,
  id => (vista.conversando() && id === orquestradorAVista()?.id ? irAoTerminal(id) : paineis.ampliar(id)),
  pedirFechar,
);

const alternarLateral = document.getElementById('alternar-lateral')!;
alternarLateral.append(icone('painel', 16));
function rotularLateral() {
  alternarLateral.setAttribute('aria-expanded', String(!lateral.recolhida()));
  alternarLateral.title = lateral.recolhida() ? 'Abrir a lateral' : 'Recolher a lateral';
  alternarLateral.setAttribute('aria-label', alternarLateral.title);
}
rotularLateral();
alternarLateral.onclick = () => {
  lateral.alternar();
  rotularLateral();
  focarMissao();
};

// Por enquanto ha uma aba so: a do projeto aberto.
const projeto = novo('button', 'projeto');
projeto.type = 'button';
projeto.setAttribute('aria-current', 'page');
projeto.onclick = irAoInicio;
botaoMapa.onclick = () => {
  const abrir = config.avista() || salvo.frente !== 'mapa';
  config.ocultar();
  mostrar(abrir ? 'mapa' : '');
};
botaoMapa.prepend(Pecas.icone('mapa'));
const botaoConfig = document.getElementById('ver-config')!;
botaoConfig.append(icone('engrenagem', 16));
botaoConfig.onclick = () => config.abrir();

// "Precisa de você" na barra: quantos esperam e a pergunta do próximo, que é para onde o clique vai.
const chamada = document.getElementById('chamada')!;
// O terminal em que o dono está; sem nenhum (outra tela, ou a conversa sem a aba Agentes), a fila começa do primeiro.
const terminalAVista = () => (salvo.frente || config.avista() || !vista.comTerminais() ? '' : ativoId);
const aSeguir = () => proximoQuePrecisa(ultimo?.missoes ?? [], terminalAVista());
const bussola = Bussola.criar(document.getElementById('marca')!, chamada, document.getElementById('paineis')!);
function desenharChamada() {
  const p = aSeguir();
  chamada.hidden = !p;
  bussola.apontar(p && !config.avista() ? paineis.quadro(p.primeiro.id) : null); // as Configurações cobrem os terminais
  if (!p) return;
  const onde = p.missao.codigo === paineis.aVista() ? '' : ` em ${p.missao.nome}`;
  const pergunta = p.a.pergunta || nomeAgente(p.a);
  const quantos = novo('b', '');
  quantos.append(icone('precisa', 12), `${p.total} ${p.total > 1 ? 'precisam' : 'precisa'} de você`);
  chamada.replaceChildren(quantos, novo('span', '', `${p.a.codigo}${onde}: ${pergunta}`));
  chamada.title = `${p.total > 1 ? 'Ir para o próximo' : 'Ir para ele'}: ${pergunta}`;
}
chamada.onclick = () => {
  const p = aSeguir();
  if (p) escolher(p.missao.codigo, p.a.id);
};

const caixaAvisos = document.getElementById('avisos')!;
const avisos = Avisos.criar(document.getElementById('sino')!, caixaAvisos, v => {
  caixaAvisos.hidePopover();
  if (vivo(v.id) || v.pendente) return escolher(v.missao, v.id);
  // ler um aviso não abre processo: reabrir a conversa é o clique na lateral
  if (!missaoDe(v.missao)) return;
  config.ocultar();
  ver(v.missao);
  if (abas.has(v.id)) mostrarTerminal(v.id);
  avisar(`${v.codigo} já está fechado. Para reabrir a conversa, clique nele na lateral.`);
});

// Os botões da janela e o fundo dela são do main: recebem as cores da paleta.
function pintarJanela() {
  const cor = (nome: string) => window.getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
  ponte.coresJanela(cor('--moldura'), cor('--texto-suave')); // --moldura: a barra segue num tom só por trás deles
}
pintarJanela();
function aplicarAparencia() {
  for (const aba of abas.values()) {
    aba.term.options.theme = TEMAS[aparencia.paleta];
    aba.term.options.fontSize = aparencia.letra;
    aba.ajustar(); // a letra muda sem o painel mudar de tamanho: o ResizeObserver não avisa
  }
  paineis.remedir(); // e com outra letra cabe outra quantidade de painéis
  pintarJanela();
}
const config = Configuracoes.criar(avista => {
  desenharChamada();
  (alternarLateral as HTMLButtonElement).disabled = avista; // a lateral está coberta
  if (avista) return projeto.removeAttribute('aria-current');
  projeto.setAttribute('aria-current', 'page');
  if (salvo.frente) return focarFrente();
  lerAvisos();
  focarMissao();
}, aplicarAparencia);

// A missão à vista tem duas caras: os terminais e a conversa com o orquestrador, com um painel ao lado.
const conversa = Conversa.criar(document.getElementById('conversa')!, ponte, { terminal: irAoTerminal, avisar });
const vista = Lado.criar(ponte, conversa, paineis, {
  vivo,
  mudou: foco => {
    arrumar();
    lerAvisos();
    desenharChamada();
    if (foco && !config.avista()) focarMissao();
  },
  escolher,
  terminal: irAoTerminal,
  mapa: codigo => {
    mostrar('mapa');
    mapa.desenhar(ultimo!);
    telaMapa.querySelector<HTMLElement>(`[data-k="m:${codigo}"]`)?.focus();
  },
  abrirTerminal: () => Abrir.janela(pedirAvulso, missaoAVista()),
  avisar,
});
const arrumar = (codigo = paineis.aVista()) => vista.aplicar(codigo, !salvo.frente);
const orquestradorAVista = () => missaoDe(paineis.aVista())?.agentes.find(orquestradorAtual);
function focarMissao() {
  if (vista.conversando()) conversa.focar();
  else ativa?.term.focus();
}
/** O que está à vista fica lido e marcado na lateral; na conversa sem terminais, quem está na frente é o orquestrador. */
function lerAvisos() {
  const orq = vista.conversando() ? (orquestradorAVista()?.id ?? '') : '';
  lateral.selecionar(vista.comTerminais() ? ativoId : orq);
  if (salvo.frente || config.avista()) return;
  avisos.lerAgente(terminalAVista());
  avisos.lerAgente(orq);
}
/** O terminal, na tela; com a conversa na frente, o do ajudante aparece na aba Agentes. */
function mostrarTerminal(id: string) {
  const orq = id === orquestradorAVista()?.id;
  if (vista.conversando() && orq) return conversa.focar();
  if (vista.conversando()) vista.mostrarAgentes();
  paineis.mostrar(id);
  // o dono veio da conversa para responder a ele
  if (orq && vista.saltou() && !paineis.ampliados().includes(id)) paineis.ampliar(id);
}
/** Da conversa ao terminal do orquestrador, ampliado; encerrado, reabre. */
function irAoTerminal(id: string) {
  vista.saltar();
  escolher(paineis.aVista(), id);
}

const pedidos = criarPedidos(); // em lateral.js
let querVer = ''; // nome da missão criada, para ir a ela quando aparecer

// Sem aba viva o pedido continua: a árvore já diz "reaberto" de quem foi reaberto antes, e soltá-lo tiraria o foco da aba
// que ainda vai chegar.
const conferirPedidos = () => ultimo && pedidos.estado(ultimo, id => !vivo(id));

const missaoDe = (codigo: string) => ultimo?.missoes.find(m => m.codigo === codigo);
// como o servidor casa o nome (núcleo, missaoPara): sem diferenciar maiúsculas, o código também vale, a última ganha
const missaoChamada = (nome: string) =>
  [...(ultimo?.missoes ?? [])]
    .reverse()
    .find(m => m.codigo === nome.toUpperCase() || m.nome.toLowerCase() === nome.toLowerCase());

const inicio = Inicio.criar(telaInicio, {
  criar: (nome, objetivo) => {
    querVer = nome;
    pedidos.pedir(nome, () => ponte.criarMissao(nome, objetivo));
  },
  continuar: codigo => {
    const m = missaoDe(codigo);
    if (!m) return;
    ver(codigo);
    if (!m.aberta) pedidos.pedir(codigo, () => ponte.abrirMissao(codigo));
  },
  abrirTerminais: () => Abrir.janela(pedirAvulso, missaoAVista()),
  mapa: () => mostrar('mapa'),
  vivo,
});
const mapa = Mapa.criar(telaMapa, { vivo, ir: escolher, irAvulso: verAvulso });

/** Só troca o que está na frente; nada abre nem fecha. */
function mostrar(frente: Frente, codigo = paineis.aVista()) {
  inicioSozinho = false;
  salvo.frente = frente;
  telaInicio.hidden = frente !== 'inicio';
  telaMapa.hidden = frente !== 'mapa';
  arrumar(codigo);
  botaoMapa.setAttribute('aria-pressed', String(frente === 'mapa'));
  desenharChamada();
  salvar();
  if (frente) return focarFrente();
  if (config.avista()) return;
  lerAvisos();
  focarMissao();
}
function focarFrente() {
  if (salvo.frente === 'inicio') inicio.focar();
  else telaMapa.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
}
function irAoInicio() {
  config.ocultar();
  mostrar('inicio');
}

// Terminais avulsos (Claude, Codex, Antigravity, PowerShell): sem orquestrador; 'M0' é a grade dos sem missão.
const { REABRIR } = Lado;
const missaoAVista = () => missaoDe(paineis.aVista())?.codigo ?? '';
let avulsoPedido = false; // o próximo que chegar é o que o dono pediu: vai até ele
function pedirAvulso(p: import('../comum/ipc').PedidoAvulso) {
  config.ocultar();
  // lado principal antigo: ou o preload não tem o método, ou tem e ninguém ouve (o estado vem sem versão)
  if (!ponte.abrirAvulso || (ultimo && !ultimo.versao)) return avisar(REABRIR, 8000, 'erro');
  avulsoPedido = true;
  ponte.abrirAvulso(p);
}
function verAvulso(id: string, missao = avulsoDe(id)?.missao) {
  ver(missao || 'M0');
  if (abas.has(id)) return mostrarTerminal(id);
  avisar(`${avulsoDe(id)?.titulo ?? id} já saiu e não tem mais o que mostrar. O × tira ele da lista.`);
}
const botaoNova = Abrir.botaoNova(irAoInicio, pedirAvulso, missaoAVista);
botaoNova.dataset.menuComeco = ''; // o menu da seta alinha com o botão inteiro
document.getElementById('lateral')!.prepend(botaoNova);
mostrar(salvo.frente);

// Depois de trocar de missão ou de estado: lateral, texto de missão fechada e o que volta após recarregar.
function sincronizar() {
  arrumar();
  salvo.missao = paineis.aVista();
  lateral.desenhar(ultimo?.missoes ?? [], salvo.missao, ultimo?.avulsos);
  desenharChamada();
  if (ultimo) {
    inicio.desenhar(ultimo);
    mapa.desenhar(ultimo);
  }
  salvar();
}
function ver(codigo: string) {
  mostrar('', codigo);
  sincronizar();
}

let apagarAviso: ReturnType<typeof setTimeout>;
function avisar(mensagem: string, ms = 8000, tom: 'erro' | '' = '') {
  const el = document.getElementById('aviso')!;
  el.dataset.tom = tom; // 'erro': o que o dono pediu não aconteceu
  el.textContent = mensagem;
  clearTimeout(apagarAviso);
  apagarAviso = setTimeout(() => (el.textContent = ''), ms);
}

// Clique na lateral, no "precisa de você" da barra ou num aviso.
function escolher(codigo: string, id: string | null) {
  querVer = '';
  config.ocultar();
  if (id !== null && ehAvulso(id)) return verAvulso(id);
  const agente = id === null ? null : missaoDe(codigo)?.agentes.find(a => a.id === id);
  if (agente === undefined) return;
  const aba = id === null ? undefined : abas.get(id);
  const acao = decidirClique(agente, aba ? (aba.saiu === null ? 'vivo' : 'saiu') : null);
  if (acao === 'historico')
    return avisar(`${agente!.codigo} é um orquestrador anterior: fica na lista só como histórico.`);
  ver(codigo);
  // quem chama se responde no terminal
  if (agente && vista.conversando() && orquestradorAtual(agente) && comPergunta(missaoDe(codigo)!, agente).precisa)
    return irAoTerminal(agente.id);
  if (aba) {
    mostrarTerminal(id!);
    sincronizar();
  }
  if (acao === 'abrirMissao') pedidos.pedir(codigo, () => ponte.abrirMissao(codigo));
  else if (acao === 'reabrir') pedidos.pedir(id!, () => ponte.reabrir(id!));
}

// O × de um ajudante. Um pedido por vez para cada um: solta com o erro, com o painel saindo ou pelo prazo.
const fechando = new Map<string, ReturnType<typeof setTimeout>>();
const confirmacao = document.getElementById('fechar-ajudante') as HTMLDialogElement;
let aConfirmar = '';
function soltarFechamento(id: string) {
  clearTimeout(fechando.get(id));
  fechando.delete(id);
}
function mandarFechar(id: string) {
  if (fechando.has(id)) return;
  // lado principal antigo não conhece a mensagem: nada responde
  fechando.set(
    id,
    setTimeout(() => {
      fechando.delete(id);
      avisar(REABRIR, 8000, 'erro');
    }, 8000),
  );
  ponte.fechar(id);
}
function confirmarFechar(id: string, nome: string, depois: string) {
  aConfirmar = id;
  confirmacao.querySelector('h2')!.textContent = `Fechar ${nome}?`;
  document.getElementById('fechar-texto')!.textContent = `Ele para onde está. ${depois}`;
  confirmacao.returnValue = ''; // Esc mantém o da vez anterior
  confirmacao.showModal();
}
const fecharAvulso = (id: string) => ponte.fecharAvulso?.(id);
/** O × do painel e o da lateral. */
function pedirFechar(id: string) {
  if (ehAvulso(id)) {
    const v = avulsoDe(id);
    if (v?.vivo) return confirmarFechar(id, v.titulo, 'Um terminal avulso não dá para reabrir.');
    return v && fecharAvulso(id);
  }
  const a = ultimo?.missoes.flatMap(m => m.agentes).find(x => x.id === id);
  if (!a || fechando.has(id)) return;
  if (fechaSemPerguntar(a, vivo(id))) return mandarFechar(id);
  confirmarFechar(id, a.codigo, 'A conversa pode ser reaberta pela lateral.');
}
confirmacao.onclose = () => {
  if (confirmacao.returnValue !== 'fechar') return;
  if (ehAvulso(aConfirmar)) fecharAvulso(aConfirmar);
  else if (abas.has(aConfirmar)) mandarFechar(aConfirmar);
};

ponte.aoErro(mensagem => {
  [...fechando.keys()].forEach(soltarFechamento);
  pedidos.soltarTudo(); // o erro não diz de qual pedido é
  querVer = '';
  avulsoPedido = false;
  inicio.soltar();
  avisar(mensagem, 8000, 'erro');
});

// Ajudante fechado por c-close: painel e terminal somem de vez. Repetir, ou chegar antes da aba, não faz nada.
function remover(id: string) {
  const aba = abas.get(id);
  if (!aba) return;
  abas.delete(id);
  soltarFechamento(id);
  if (confirmacao.open && aConfirmar === id) confirmacao.close();
  if (ativa === aba) ativa = undefined;
  ponte.soltar(id);
  aba.tamanho.disconnect();
  aba.term.dispose();
  paineis.remover(id);
}
function aplicarEstado() {
  // avulso fechado sai do estado: o painel sai junto
  if (ultimo) for (const id of [...abas.keys()]) if (ehAvulso(id) && !avulsoDe(id)) remover(id);
  for (const m of ultimo?.missoes ?? [])
    for (const a of m.agentes) {
      if (a.fechado) remover(a.id);
      else paineis.agente(comPergunta(m, a), m.codigo, m.nome);
    }
}
ponte.aoEstado(e => {
  const primeiro = !ultimo;
  ultimo = e;
  vista.estado(e);
  projeto.textContent = e.projeto;
  projeto.title = e.caminho;
  document.getElementById('versao')!.textContent = e.versao ? `v${e.versao}` : '';
  if (!projeto.isConnected) document.getElementById('projetos')!.prepend(projeto);
  avisos.estado(e.missoes);
  aplicarEstado();
  conferirPedidos();
  const criada = querVer ? missaoChamada(querVer) : undefined;
  const semMissao = paineis.aVista() === 'M0' && e.avulsos?.some(a => !a.missao); // fica onde o dono está
  if (criada) {
    pedidos.soltar(querVer);
    querVer = '';
    mostrar('', criada.codigo);
  } else if (!semMissao && !missaoDe(paineis.aVista()) && e.missoes.length)
    arrumar((e.missoes.find(m => m.atual) ?? e.missoes[0]).codigo);
  // sem missão nem terminal, os painéis não têm o que mostrar
  if (!salvo.frente && !e.missoes.length && !e.avulsos?.length && !abas.size) {
    mostrar('inicio');
    inicioSozinho = true;
  }
  sincronizar();
  if (primeiro && !salvo.frente && !config.avista()) focarMissao(); // antes dele a caixa da conversa está desligada
});

ponte.aoAbrirAba((ID, titulo, numero) => {
  const conhecida = ultimo?.missoes.find(m => m.agentes.some(a => a.id === ID));
  const missao = conhecida?.codigo ?? `M${numero}`;
  const pedida = [pedidos.aba(ID), pedidos.aba(missao)].includes(true);
  remover(ID); // reaberto: o terminal antigo sai antes do novo entrar
  const el = paineis.adicionar(ID, titulo, missao);
  const term = new Terminal({
    ...TERMINAL_BASE,
    fontSize: aparencia.letra,
    theme: TEMAS[aparencia.paleta],
    allowProposedApi: true,
    scrollback: 5000,
    cursorBlink: false,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.open(el);
  ligarCopia(term, el, () => avisar('copiado', 1500));
  const emenda = criarEmenda(term);
  const tamanho = new ResizeObserver(() => ajustar());
  const aba: Aba = { term, emenda, saiu: null, tamanho, ajustar: () => responder() };
  abas.set(ID, aba);

  // Ctrl+V: o xterm.js mandaria ^V cru ao PTY; devolvendo false o navegador faz o colar nativo (evento paste, com
  // bracketed paste). Clipboard so com imagem: manda Alt+V, a tecla do Claude Code no Windows para ler a imagem.
  // Ctrl+Tab (com Shift volta) troca de painel, como no Windows Terminal.
  term.attachCustomKeyEventHandler(e => {
    if (e.ctrlKey && e.key === 'Tab') {
      e.preventDefault();
      if (e.type === 'keydown') paineis.proximo(e.shiftKey ? -1 : 1);
      return false;
    }
    return !(e.ctrlKey && !e.altKey && !e.shiftKey && (e.code === 'KeyV' || e.key === 'v'));
  });
  el.addEventListener(
    'paste',
    e => {
      const dt = e.clipboardData;
      if (dt && !dt.getData('text/plain') && [...dt.items].some(i => i.type.startsWith('image/'))) {
        e.preventDefault();
        e.stopPropagation();
        ponte.escrever(ID, '\x1bv');
      }
    },
    true,
  );
  term.onData(d => ponte.escrever(ID, d));
  term.onBinary(d => ponte.escrever(ID, d));
  ponte.aoDados(ID, d => {
    if (!respondeu) responder();
    void emenda.escrever(d);
  });
  ponte.aoSair(ID, c => {
    aba.saiu = c;
    void emenda.escrever(`\r\n[processo saiu: ${c}]\r\n`);
    paineis.saiu(ID);
    sincronizar(); // na lateral, quem já entregou passa para os encerrados
  });

  // Painel sem layout mede 0x0: so ajusta quando visivel, senao o PTY encolheria para 1 coluna.
  let respondeu = false; // antes disso, na recarga, os painéis ainda estão chegando e a largura é outra a cada um
  let mandado = ''; // o último tamanho pedido ao processo: a reposição muda o terminal sem passar por aqui
  const ajustar = () => {
    if (!el.offsetParent || emenda.repondo()) return; // a reposição ajusta no fim
    const cabe = fit.proposeDimensions();
    if (!cabe || isNaN(cabe.cols) || isNaN(cabe.rows)) return;
    const { cols, rows } = emenda.tamanho();
    const mudou = cabe.cols !== cols || cabe.rows !== rows;
    if (mudou) emenda.redimensionar(cabe.cols, cabe.rows);
    const quer = `${cabe.cols}x${cabe.rows}`;
    if (!respondeu || (!mudou && quer === mandado)) return;
    mandado = quer;
    ponte.redimensionar(ID, cabe.cols, cabe.rows);
  };
  const responder = () => {
    respondeu = true;
    ajustar();
  };
  tamanho.observe(el);
  aplicarEstado();
  // o que o dono pediu para reabrir ganha o foco, se ele ainda está naquela missão; fora da vista nada muda
  if (voltar.delete(ID)) {
    paineis.ativar(ID);
    if (voltarAmpliado.has(ID)) paineis.ampliar(ID);
  }
  if (pedida && paineis.aVista() === missao) mostrarTerminal(ID);
  if (inicioSozinho) mostrar('');
  if (avulsoPedido && ehAvulso(ID)) {
    avulsoPedido = false;
    verAvulso(ID, avulsoDe(ID)?.missao);
  }
  conferirPedidos();
  sincronizar();
  // fora da tela abre em 80x24 (o padrao do xterm) e o ResizeObserver ajusta quando aparecer
  requestAnimationFrame(() => {
    if (abas.get(ID) !== aba) return; // removido ou trocado antes do primeiro quadro
    // atrás da conversa, abre no tamanho que terá na grade: mudar a largura depois repetiria linhas no Claude Code
    if (missao === paineis.aVista() && !vista.comTerminais() && !salvo.frente) vista.medirSemConversa(ajustar);
    else ajustar();
    mandado = `${term.cols}x${term.rows}`;
    ponte.abrir(ID, term.cols, term.rows);
  });
});

// Ctrl+Shift+Enter amplia o painel ativo e volta; Ctrl+Shift+T troca entre a conversa e os terminais; F6 leva o teclado do
// terminal (ou do Início e do Mapa) à lateral e de volta (nas Configurações, do menu ao conteúdo; na conversa, da caixa ao
// painel e à lateral). O Claude Code não usa nenhum dos três. Na captura, para o xterm não os mandar ao processo.
document.addEventListener(
  'keydown',
  e => {
    const ampliar = e.ctrlKey && e.shiftKey && !e.altKey && e.key === 'Enter';
    const trocar = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey;
    const alternar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyT';
    if ((!ampliar && !trocar && !alternar) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (alternar) vista.alternar();
    else if (config.avista()) {
      if (!ampliar) config.alternarFoco();
    } else if (salvo.frente) {
      if (ampliar) return;
      const tela = salvo.frente === 'inicio' ? telaInicio : telaMapa;
      if (tela.contains(document.activeElement)) lateral.focar();
      else focarFrente();
    } else if (vista.conversando()) {
      const noTerminal = ativa?.term.element?.contains(document.activeElement);
      if (ampliar) return noTerminal && paineis.ampliar(ativoId);
      if (!vista.proximoFoco()) lateral.focar();
    } else if (ampliar) paineis.ampliar(ativoId);
    else if (ativa?.term.element?.contains(document.activeElement)) lateral.focar();
    else ativa?.term.focus();
  },
  true,
);

setInterval(pintarTempos, 10000);

// Ganchos do autoteste (lidos pelo main via executeJavaScript), sempre sobre o painel ativo.
Object.assign(window, {
  __app: {
    dump(n = 200) {
      const b = ativa?.term.buffer.active,
        out: string[] = [];
      if (b) for (let i = Math.max(0, b.length - n); i < b.length; i++) out.push(b.getLine(i)!.translateToString(true));
      return out.join('\n');
    },
    info: () => ({ cols: ativa?.term.cols ?? 0, rows: ativa?.term.rows ?? 0, saiu: ativa?.saiu ?? null }),
    cores() {
      // celulas com cor de frente RGB (truecolor) e de paleta no buffer
      const b = ativa!.term.buffer.active,
        k = { rgb: 0, paleta: 0 };
      for (let i = 0; i < b.length; i++) {
        const l = b.getLine(i)!;
        for (let j = 0; j < l.length; j++) {
          const x = l.getCell(j)!;
          if (x.isFgRGB()) k.rgb++;
          else if (x.isFgPalette()) k.paleta++;
        }
      }
      return k;
    },
    focar: () => ativa?.term.focus(),
    colar: (s: string) => ativa?.term.paste(s),
  },
});
