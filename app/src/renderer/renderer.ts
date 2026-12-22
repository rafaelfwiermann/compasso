// Liga lateral, paineis e tema aos terminais: um xterm.js por sessao ConPTY. Script comum (sem import): xterm e addons
// vem por <script> UMD; Lateral, Paineis, Avisos, Configuracoes e a aparência, dos scripts carregados antes deste.
declare const Terminal: typeof import('@xterm/xterm').Terminal;
declare const FitAddon: typeof import('@xterm/addon-fit');
declare const Unicode11Addon: typeof import('@xterm/addon-unicode11');
declare const ponte: import('../comum/ipc').Ponte;

interface Aba {
  term: import('@xterm/xterm').Terminal;
  saiu: number | null;
  tamanho: ResizeObserver;
  ajustar: () => void;
}
const abas = new Map<string, Aba>();
let ativa: Aba | undefined;
let ativoId = '';
let ultimo: import('../comum/ipc').EstadoTela | undefined; // pode chegar antes da aba de um agente

// A missão à vista, o ativo de cada uma e o ampliado voltam depois que a página recarrega.
const CHAVE_TELA = 'compasso.tela';
const salvo: { missao: string; ativos: Record<string, string>; ampliados: string[] } = {
  ...{ missao: '', ativos: {}, ampliados: [] }, // o guardado pela tela anterior pode não ter todos
  ...JSON.parse(window.sessionStorage.getItem(CHAVE_TELA) ?? '{}'),
};
const voltar = new Set(Object.values(salvo.ativos)); // ids que voltam a ser o ativo quando a aba deles chegar
const voltarAmpliado = new Set(salvo.ampliados);
const salvar = () => window.sessionStorage.setItem(CHAVE_TELA, JSON.stringify(salvo));

const vivo = (id: string) => abas.get(id)?.saiu === null;
const paineis = Paineis.criar(
  document.getElementById('paineis')!,
  id => {
    ativa = id === null ? undefined : abas.get(id);
    ativoId = id ?? '';
    lateral.selecionar(ativoId);
    if (!config.avista()) avisos.lerAgente(ativoId); // com as Configurações na frente o dono não o viu
    desenharChamada();
    if (id !== null) salvo.ativos[paineis.aVista()] = id;
    salvo.ampliados = paineis.ampliados();
    salvar();
    ativa?.term.focus();
  },
  salvo.missao,
  document.getElementById('fora')!,
  pedirFechar,
);
const dialogo = document.getElementById('nova-missao') as HTMLDialogElement;
const lateral = Lateral.criar(
  document.getElementById('lateral')!,
  vivo,
  escolher,
  id => paineis.ampliar(id),
  botao => {
    dialogo.querySelector('form')!.reset();
    dialogo.showModal();
    // junto do "+", sem passar da borda de baixo
    const r = botao.getBoundingClientRect();
    dialogo.style.left = `${r.left}px`;
    dialogo.style.top = `${Math.max(0, Math.min(r.bottom + 4, window.innerHeight - dialogo.offsetHeight - 8))}px`;
  },
  () => config.abrir(),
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
  ativa?.term.focus();
};

// Por enquanto ha uma aba so: a do projeto aberto.
const projeto = novo('button', 'projeto');
projeto.type = 'button';
projeto.setAttribute('aria-current', 'page');
projeto.onclick = () => {
  config.ocultar();
  ativa?.term.focus();
};

// "Precisa de você" na barra: quantos esperam e a pergunta do próximo, que é para onde o clique vai.
const chamada = document.getElementById('chamada')!;
const aSeguir = () => proximoQuePrecisa(ultimo?.missoes ?? [], ativoId);
function desenharChamada() {
  const p = aSeguir();
  chamada.hidden = !p;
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
  if (abas.has(v.id)) paineis.mostrar(v.id);
  avisar(`${v.codigo} já está fechado. Para reabrir a conversa, clique nele na lateral.`);
});

// Os botões da janela e o fundo dela são do main: recebem as cores da paleta.
function pintarJanela() {
  const css = window.getComputedStyle(document.documentElement);
  const cor = (nome: string) => css.getPropertyValue(nome).trim();
  ponte.coresJanela(cor('--fundo'), cor('--texto-suave'));
}
pintarJanela();
function aplicarAparencia() {
  for (const aba of abas.values()) {
    aba.term.options.theme = TEMAS[aparencia.paleta];
    aba.term.options.fontSize = aparencia.letra;
    aba.ajustar(); // a letra muda sem o painel mudar de tamanho: o ResizeObserver não avisa
  }
  pintarJanela();
}
const config = Configuracoes.criar(avista => {
  (alternarLateral as HTMLButtonElement).disabled = avista; // a lateral está coberta
  if (avista) return projeto.removeAttribute('aria-current');
  projeto.setAttribute('aria-current', 'page');
  avisos.lerAgente(ativoId);
  ativa?.term.focus();
}, aplicarAparencia);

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

// Depois de trocar de missão ou de estado: lateral, texto de missão fechada e o que volta após recarregar.
function sincronizar() {
  salvo.missao = paineis.aVista();
  lateral.desenhar(ultimo?.missoes ?? [], salvo.missao);
  desenharChamada();
  document.getElementById('vazio')!.hidden = missaoDe(salvo.missao)?.aberta !== false;
  salvar();
}
function ver(codigo: string) {
  paineis.ver(codigo);
  sincronizar();
}

let apagarAviso: ReturnType<typeof setTimeout>;
function avisar(mensagem: string, ms = 8000) {
  const el = document.getElementById('aviso')!;
  el.textContent = mensagem;
  clearTimeout(apagarAviso);
  apagarAviso = setTimeout(() => (el.textContent = ''), ms);
}

// Clique na lateral, no "precisa de você" da barra ou num aviso.
function escolher(codigo: string, id: string | null) {
  querVer = '';
  config.ocultar();
  const agente = id === null ? null : missaoDe(codigo)?.agentes.find(a => a.id === id);
  if (agente === undefined) return;
  const aba = id === null ? undefined : abas.get(id);
  const acao = decidirClique(agente, aba ? (aba.saiu === null ? 'vivo' : 'saiu') : null);
  if (acao === 'historico')
    return avisar(`${agente!.codigo} é um orquestrador anterior: fica na lista só como histórico.`);
  ver(codigo);
  if (aba) {
    paineis.mostrar(id!);
    sincronizar();
  }
  if (acao === 'abrirMissao') pedidos.pedir(codigo, () => ponte.abrirMissao(codigo));
  else if (acao === 'reabrir') pedidos.pedir(id!, () => ponte.reabrir(id!));
}

dialogo.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => dialogo.close();
dialogo.onclose = () => ativa?.term.focus();
dialogo.querySelector('textarea')!.onkeydown = e => {
  // Enter confirma também no objetivo; Shift+Enter quebra a linha
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  dialogo.querySelector('form')!.requestSubmit();
};
dialogo.querySelector('form')!.onsubmit = () => {
  const nome = dialogo.querySelector('input')!.value.trim().replace(/\s+/g, ' ');
  const existente = missaoChamada(nome);
  config.ocultar();
  // nome que já existe só leva até ela: criar de novo abriria um segundo orquestrador na missão aberta
  if (existente) {
    ver(existente.codigo);
    if (!existente.aberta) pedidos.pedir(existente.codigo, () => ponte.abrirMissao(existente.codigo));
    return;
  }
  querVer = nome;
  pedidos.pedir(nome, () => ponte.criarMissao(nome, dialogo.querySelector('textarea')!.value));
};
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
      avisar('Nada aconteceu: feche e abra o compasso para usar este botão.');
    }, 8000),
  );
  ponte.fechar(id);
}
function pedirFechar(id: string) {
  const a = ultimo?.missoes.flatMap(m => m.agentes).find(x => x.id === id);
  if (!a || fechando.has(id)) return;
  if (fechaSemPerguntar(a, vivo(id))) return mandarFechar(id);
  aConfirmar = id;
  confirmacao.querySelector('h2')!.textContent = `Fechar ${a.codigo}?`;
  confirmacao.returnValue = ''; // Esc mantém o da vez anterior
  confirmacao.showModal();
}
confirmacao.onclose = () => {
  if (confirmacao.returnValue === 'fechar' && abas.has(aConfirmar)) mandarFechar(aConfirmar);
};

ponte.aoErro(mensagem => {
  [...fechando.keys()].forEach(soltarFechamento);
  pedidos.soltarTudo(); // o erro não diz de qual pedido é
  querVer = '';
  avisar(mensagem);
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
  for (const m of ultimo?.missoes ?? [])
    for (const a of m.agentes) {
      if (a.fechado) remover(a.id);
      else paineis.agente(a, m.codigo, m.nome);
    }
}
ponte.aoEstado(e => {
  ultimo = e;
  projeto.textContent = e.projeto;
  projeto.title = e.caminho;
  if (!projeto.isConnected) document.getElementById('projetos')!.prepend(projeto);
  avisos.estado(e.missoes);
  aplicarEstado();
  conferirPedidos();
  const criada = querVer ? missaoChamada(querVer) : undefined;
  if (criada) {
    pedidos.soltar(querVer);
    querVer = '';
    paineis.ver(criada.codigo);
  } else if (!missaoDe(paineis.aVista()) && e.missoes.length)
    paineis.ver((e.missoes.find(m => m.atual) ?? e.missoes[0]).codigo);
  sincronizar();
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
  const tamanho = new ResizeObserver(() => ajustar());
  const aba: Aba = { term, saiu: null, tamanho, ajustar: () => ajustar() };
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
  ponte.aoDados(ID, d => term.write(d));
  ponte.aoSair(ID, c => {
    aba.saiu = c;
    term.write(`\r\n[processo saiu: ${c}]\r\n`);
    paineis.saiu(ID);
    sincronizar(); // na lateral, quem já entregou passa para os encerrados
  });

  // Painel sem layout mede 0x0: so ajusta quando visivel, senao o PTY encolheria para 1 coluna.
  let aberto = false;
  const ajustar = () => {
    if (!el.offsetParent) return;
    const c = term.cols,
      r = term.rows;
    fit.fit();
    if (aberto && (c !== term.cols || r !== term.rows)) ponte.redimensionar(ID, term.cols, term.rows);
  };
  tamanho.observe(el);
  aplicarEstado();
  // o que o dono pediu para reabrir ganha o foco, se ele ainda está naquela missão; fora da vista nada muda
  if (voltar.delete(ID)) {
    paineis.ativar(ID);
    if (voltarAmpliado.has(ID)) paineis.ampliar(ID);
  }
  if (pedida && paineis.aVista() === missao) paineis.mostrar(ID);
  conferirPedidos();
  sincronizar();
  // fora da tela abre em 80x24 (o padrao do xterm) e o ResizeObserver ajusta quando aparecer
  requestAnimationFrame(() => {
    if (abas.get(ID) !== aba) return; // removido ou trocado antes do primeiro quadro
    ajustar();
    aberto = true;
    ponte.abrir(ID, term.cols, term.rows);
  });
});

// Ctrl+Shift+Enter amplia o painel ativo e volta; F6 leva o teclado do terminal à lateral e de volta (nas
// Configurações, do menu delas ao conteúdo). O Claude Code não
// usa nenhum dos dois. Na captura, para o xterm não os mandar ao processo.
document.addEventListener(
  'keydown',
  e => {
    const ampliar = e.ctrlKey && e.shiftKey && !e.altKey && e.key === 'Enter';
    const trocar = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if ((!ampliar && !trocar) || dialogo.open || confirmacao.open) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (config.avista()) {
      if (!ampliar) config.alternarFoco();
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
