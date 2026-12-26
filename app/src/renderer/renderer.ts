// Liga lateral, paineis e tema aos terminais (terminal.js, um por sessao ConPTY). Script comum (sem import): Lateral,
// Paineis, Avisos, Configuracoes e a aparência vem dos scripts carregados antes deste.
declare const ponte: PonteTela;

const abas = new Map<string, Aba>();
let ativa: Aba | undefined;
let ativoId = '';
let ultimo: EstadoSeparado | undefined; // pode chegar antes da aba de um agente

// O que está na frente e a missão à vista voltam depois que a página recarrega; os painéis, em paineis.ts.
const CHAVE_TELA = 'compasso.tela';
type Frente = '' | 'inicio' | 'mapa'; // '': a missão, como conversa ou terminais (lado.ts)
const salvo: { frente: Frente; missao: string } = {
  ...{ frente: '' as const, missao: '' }, // o guardado pela tela anterior pode não ter todos
  ...JSON.parse(window.sessionStorage.getItem(CHAVE_TELA) ?? '{}'),
};
const salvar = () => window.sessionStorage.setItem(CHAVE_TELA, JSON.stringify(salvo));

const vivo = (id: string) => abas.get(id)?.saiu === null;
const ehAvulso = (id: string) => /^v\d+$/.test(id);
const avulsoDe = (id: string) => ultimo?.avulsos?.find(a => a.id === id);
// Início e Mapa ficam no lugar dos painéis, com a lateral ao lado. Escondidos, os painéis guardam o tamanho.
const telaInicio = document.getElementById('inicio')!;
const telaMapa = document.getElementById('mapa')!;
const botaoMapa = document.getElementById('ver-mapa')!;
let inicioSozinho = false; // o Início abriu por falta do que mostrar: o primeiro terminal toma o lugar dele
const pedirFechar = (id: string) => fechar.pedir(id); // o × do painel e o da lateral
const pedirWorkflows = PedidosWorkflows.criar(ponte);
// o diagnóstico pode levar um minuto
const pedirIaClaude: PedirIaClaude = PedidosNumerados.criar(ponte.iaClaude, ponte.aoIaClaude, 75000);
PerguntaOk.ligar({ pedir: pedirWorkflows, avisar, verPassos: (missao, p) => config.verPergunta(missao, p) });
const paineis = Paineis.criar(
  document.getElementById('paineis')!,
  (id, pedido) => {
    ativa = id === null ? undefined : abas.get(id);
    ativoId = id ?? '';
    lerAvisos();
    desenharChamada();
    // na conversa, um ajudante que chega ou sai não tira o teclado de quem escreve
    if (vista.conversando() ? pedido && ativa : Terminais.levaTeclado(pedido, document.activeElement))
      ativa?.term.focus();
    else if (pedido) conversa.focar();
  },
  salvo.missao,
  document.getElementById('fora')!,
  pedirFechar,
  {
    itens: (id, janela) => emJanela.itens(id, janela, daJanela => opcoes.itens(id, daJanela)),
    voltar: id => void (emJanela.mostrar(id) || opcoes.voltar(id)),
  },
);
const emJanela = EmJanela.criar({ ponte, abas, paineis, estado: () => ultimo, sincronizar: () => sincronizar() });
const opcoes = Opcoes.criar({ ponte, abas, paineis, estado: () => ultimo, avulsoDe, vivo, avisar });
const fechar = Fechar.criar({
  ponte,
  abas,
  paineis,
  estado: () => ultimo,
  ehAvulso,
  avulsoDe,
  vivo,
  avisar,
  largar: aba => {
    if (ativa === aba) ativa = undefined;
  },
});
const fila = Fila.criar({ ponte, estado: () => ultimo, tirar: pedirFechar, avisar });
const lateral = Lateral.criar(
  document.getElementById('lateral')!,
  vivo,
  (codigo, id) => (id === null ? retomarMissao(codigo) : escolher(codigo, id)),
  id => (vista.conversando() && id === orquestradorAVista()?.id ? irAoTerminal(id) : paineis.ampliar(id)),
  pedirFechar,
  m => menuMissao.itens(m),
  trazerMissao,
);
function trazerMissao(codigo: string) {
  MissoesLista.trazer(ponte, codigo, avisar);
}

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

const barra = Barra.criar(document.getElementById('projetos')!, ponte, {
  home: false,
  voltar: () => {
    const destino = destinoDaAba(ultimo?.missoes ?? [], ultimo?.avulsos ?? [], paineis.aVista(), id => abas.has(id));
    if (destino === null) return irAoInicio();
    config.ocultar();
    ver(destino);
  },
  chegou: () => {
    if (config.avista()) return;
    if (salvo.frente) focarFrente();
    else focarMissao();
  },
});
FecharProjeto.ouvir(ponte, barra);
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
  const total = `${p.total} ${p.total > 1 ? 'precisam' : 'precisa'} de você`;
  // o resto do texto cede o lugar ao nome das abas na janela estreita (config.css)
  const resto = novo('span', 'chamada-resto', total.slice(String(p.total).length));
  quantos.append(icone('precisa', 12), String(p.total), resto);
  chamada.replaceChildren(quantos, novo('span', '', `${p.a.codigo}${onde}: ${pergunta}`));
  chamada.title = `${p.total > 1 ? 'Ir para o próximo' : 'Ir para ele'}: ${pergunta}`;
  chamada.setAttribute('aria-label', `${total}. ${chamada.title}`);
}
chamada.onclick = () => {
  const p = aSeguir();
  if (p) escolher(p.missao.codigo, p.a.id);
};

const caixaAvisos = document.getElementById('avisos')!;
const avisos = Avisos.criar(document.getElementById('sino')!, caixaAvisos, v => {
  caixaAvisos.hidePopover();
  if (v.tipo === 'limite' && !v.id) return uso.abrir(); // o do teto é da conta, sem agente
  if (v.tipo === 'config') return config.abrir();
  if (v.tipo === 'cobranca') return config.abrir('cobranca', ConfigCobranca.LIBERAR);
  if (vivo(v.id) || v.pendente) return escolher(v.missao, v.id);
  // ler um aviso não abre processo: reabrir a conversa é o clique no Histórico
  if (!missaoDe(v.missao)) return;
  config.ocultar();
  ver(v.missao);
  if (abas.has(v.id)) mostrarTerminal(v.id);
  if (v.codigo) avisar(`${v.codigo} já está fechado. Para reabrir a conversa, clique nele no Histórico.`);
});
// O que tenta trocar a assinatura: vai ao sino, e o projeto liberado, ao quadro dos limites. Espera a configuração e a leitura.
let configLida: import('../comum/ipc').Config | null | undefined;
let cobrancaLida: CobrancaTela | null = null;
function verCobranca() {
  if (configLida === undefined || !cobrancaLida) return;
  const liberado = projetoLiberado(configLida, cobrancaLida);
  avisos.cobranca(cobrancaLida, liberado);
  uso.projeto(liberado);
}
ponte.aoCobranca?.(c => {
  cobrancaLida = c;
  verCobranca();
});
ponte.aoConfig(c => {
  avisos.config(c);
  uso.config(c);
  configLida = c;
  verCobranca();
  verTetos();
});
const uso = Uso.criar(document.getElementById('uso')!, document.getElementById('uso-quadro')!, {
  atualizar: () => ponte.atualizarUso?.(),
  ajustar: () => config.abrirTetos(),
});
// o teto é da conta e o arquivo de configurações é um só: só a página à vista avisa, senão sairia um por projeto aberto
const verTetos = () => barra.aVista() && (avisos.arquivo(), avisos.uso(usoLido));
ponte.aoUso?.(u => {
  uso.mostrar(u);
  verTetos();
});

// Os botões da janela e o fundo dela são do main: recebem as cores da paleta.
function pintarJanela() {
  const cor = (nome: string) => window.getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
  ponte.coresJanela(cor('--moldura'), cor('--texto-suave')); // --moldura: a barra segue num tom só por trás deles
}
pintarJanela();
function aplicarAparencia() {
  Terminais.vestir(abas);
  paineis.remedir(); // e com outra letra cabe outra quantidade de painéis
  pintarJanela();
}
const config = Configuracoes.criar(
  avista => {
    desenharChamada();
    (alternarLateral as HTMLButtonElement).disabled = avista; // a lateral está coberta
    barra.cobrir(avista);
    if (avista) return;
    if (salvo.frente) return focarFrente();
    lerAvisos();
    focarMissao();
  },
  aplicarAparencia,
  texto => avisar(texto, 8000, 'erro'),
  { pedir: pedirWorkflows, usar: w => usarWorkflow.abrir(w) },
  {
    pedir: pedirIaClaude,
    async levar(p) {
      avulsoPedido = true; // o terminal chega antes da resposta
      const r = await pedirIaClaude(p);
      if (r && 'ok' in r) config.ocultar();
      else avulsoPedido = false;
      return r;
    },
    abrirTerminal: tipo => pedirAvulso({ tipo, modelo: '', effort: '', missao: missaoAVista() }),
  },
);

// A missão à vista tem duas caras: os terminais e a conversa com o orquestrador, com um painel ao lado.
const conversa = Conversa.criar(document.getElementById('conversa')!, ponte, { terminal: irAoTerminal, avisar });
const menuMissao = MenuMissao.criar(ponte, {
  vivo,
  escolher,
  mapa: codigo => {
    mostrar('mapa');
    mapa.desenhar(ultimo!);
    telaMapa.querySelector<HTMLElement>(`[data-k="m:${codigo}"]`)?.focus();
  },
  abrirTerminal: missao => Abrir.janela(pedirAvulso, missao),
  avisar,
  redesenhar: () => sincronizar(),
});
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
  itensMenu: m => menuMissao.itens(m),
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
  emJanela.mostrar(id);
}
/** Da conversa ao terminal do orquestrador, ampliado; encerrado, reabre. */
function irAoTerminal(id: string) {
  if (emJanela.mostrar(id)) return;
  vista.saltar();
  escolher(paineis.aVista(), id);
}

const imagens = Imagens.criar(ponte, abas, avisar);
const pedidos = criarPedidos(); // em lateral.js
let querVer = ''; // nome da missão criada, para ir a ela quando aparecer

// Sem aba viva o pedido continua: a árvore já diz "reaberto" de quem foi reaberto antes, e soltá-lo tiraria o foco da aba
// que ainda vai chegar.
const conferirPedidos = () => ultimo && pedidos.estado(ultimo, id => !vivo(id));

const missaoDe = (codigo: string) => ultimo?.missoes.find(m => m.codigo === codigo);
const usarWorkflow = UsarWorkflow.criar({
  missao: () => missaoDe(paineis.aVista()),
  missaoDe,
  abrirMissao: codigo => pedidos.pedir(codigo, () => ponte.abrirMissao(codigo)),
  ver: codigo => {
    config.ocultar();
    ver(codigo);
  },
  conversa,
  avisar,
});

const inicio = Inicio.criar(telaInicio, {
  criar: (nome, objetivo) => {
    querVer = nome;
    pedidos.pedir(nome, () => ponte.criarMissao(nome, objetivo));
  },
  continuar: codigo => retomarMissao(codigo),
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
/** Também serve ao agente, com a missão dele. */
function verAvulso(id: string, missao = avulsoDe(id)?.missao) {
  ver(missao || 'M0');
  if (abas.has(id)) return mostrarTerminal(id);
  avisar(`${avulsoDe(id)?.titulo ?? id} já saiu e não tem mais o que mostrar. O × tira ele da lista.`);
}
const botaoNova = Abrir.botaoNova(irAoInicio, pedirAvulso, missaoAVista, document.getElementById('mais')!);
botaoNova.dataset.menuComeco = ''; // o menu da seta alinha com o botão inteiro
document.getElementById('lateral')!.prepend(botaoNova);
mostrar(salvo.frente);

// Depois de trocar de missão ou de estado: lateral, texto de missão fechada e o que volta após recarregar.
function sincronizar() {
  arrumar();
  salvo.missao = paineis.aVista();
  desenharChamada();
  if (ultimo) {
    lateral.desenhar(ultimo, salvo.missao);
    historico.desenhar(ultimo.missoes, salvo.missao);
    inicio.desenhar(ultimo);
    mapa.desenhar(ultimo);
  }
  salvar();
}
function ver(codigo: string) {
  mostrar('', codigo);
  sincronizar();
}

/** Mostra a missão e retoma o orquestrador dela, se está fechado: a linha dela na lateral e o "Continuar" do Início. */
function retomarMissao(codigo: string) {
  querVer = '';
  config.ocultar();
  ver(codigo);
  if (missaoFechada(missaoDe(codigo))) pedidos.pedir(codigo, () => ponte.abrirMissao(codigo));
}

// Clique num agente da lateral, no "precisa de você" da barra, num aviso ou no Mapa: a missão, sozinha, só é mostrada.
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
  if (acao === 'fila') return fila.mostrar(id!); // não há terminal: nada muda na tela
  if (acao === 'nao-abriu')
    return avisar(`${agente!.codigo} não chegou a abrir: ${motivoSaida(agente!)}. Não há conversa para reabrir.`);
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

function soltarPedidos() {
  pedidos.soltarTudo(); // o erro não diz de qual pedido é
  querVer = '';
  avulsoPedido = false;
  inicio.soltar();
}
ponte.aoErro((mensagem, projeto) => {
  if (projeto !== undefined) {
    barra.soltar(); // recusa de um pedido da barra: os daqui seguem esperando
    return avisar(mensagem, 8000, 'erro');
  }
  fechar.soltarTodos();
  opcoes.erro(mensagem);
  soltarPedidos();
  if (!MissoesLista.oferecer(mensagem, ultimo?.arquivadas ?? [], trazerMissao)) avisar(mensagem, 8000, 'erro');
});

const falhas = Falhas.criar(document.getElementById('lateral')!, {
  estado: () => ultimo,
  tentar: f => {
    const tentar = () => ponte.tentarFalha?.(f.chave);
    if (f.chave.startsWith('nova:')) querVer = f.chave.slice(5);
    else if (/^avulso:|^v\d/.test(f.chave)) avulsoPedido = true;
    else if (f.chave !== 'servidor') {
      // como o clique na lateral: o terminal que chegar ganha o teclado. Repetir quem segura é o lado principal
      const chave = f.chave.replace(/^missao:/, '');
      pedidos.soltar(chave);
      return pedidos.pedir(chave, tentar);
    }
    tentar();
  },
  fechar: chave => ponte.fecharFalha?.(chave),
  irAoOrquestrador: missao => {
    const orq = missaoDe(missao)?.agentes.find(orquestradorAtual);
    if (orq) escolher(missao, orq.id);
  },
  avisar,
  coberta: () => config.avista() || lateral.recolhida(),
  largarFoco: focarMissao,
});
// depois das falhas: fica no pé de tudo
const historico = Historico.criar(document.getElementById('lateral')!, vivo, escolher);
ponte.aoFalhas?.(f => {
  if (falhas.mostrar(f)) soltarPedidos();
});

function aplicarEstado() {
  // avulso fechado sai do estado: o painel sai junto
  if (ultimo) for (const id of [...abas.keys()]) if (ehAvulso(id) && !avulsoDe(id)) fechar.remover(id);
  for (const m of ultimo?.arquivadas ?? []) for (const a of m.agentes) fechar.remover(a.id);
  for (const m of ultimo?.missoes ?? [])
    for (const a of m.agentes) {
      if (a.fechado) fechar.remover(a.id);
      else paineis.agente(comPergunta(m, a), m.codigo, m.nome);
    }
}
const receberEstado = semCortarClique((cru: import('../comum/ipc').EstadoTela) => {
  const primeiro = !ultimo;
  const e = MissoesLista.separar(cru); // daqui para baixo, as arquivadas não existem para a tela
  const arquivouAVista = !!e.arquivadas?.some(m => m.codigo === paineis.aVista());
  ultimo = e;
  vista.estado(e);
  menuMissao.estado(e);
  barra.projeto(e.projeto, e.caminho);
  document.getElementById('versao')!.textContent = e.versao ? `v${e.versao}` : '';
  avisos.estado(cru.missoes);
  if (primeiro) ponte.lerCobranca?.();
  aplicarEstado();
  conferirPedidos();
  const criada = querVer ? missaoComNome(e.missoes, querVer) : undefined;
  const semMissao = paineis.aVista() === 'M0' && e.avulsos?.some(a => !a.missao); // fica onde o dono está
  if (criada) {
    pedidos.soltar(querVer);
    querVer = '';
    mostrar('', criada.codigo);
  } else if (arquivouAVista) {
    // a próxima aberta; sem nenhuma, o Início
    const proxima = destinoDaAba(e.missoes, e.avulsos ?? [], '', id => abas.has(id));
    if (proxima) arrumar(proxima);
    else mostrar('inicio', '');
  } else if (!semMissao && !missaoDe(paineis.aVista()) && e.missoes.length)
    arrumar((e.missoes.find(m => m.atual) ?? e.missoes[0]).codigo);
  // sem missão nem terminal, os painéis não têm o que mostrar
  if (!salvo.frente && !e.missoes.length && !e.avulsos?.length && !abas.size) {
    mostrar('inicio');
    inicioSozinho = true;
  }
  sincronizar();
  if (primeiro) paineis.repor(e.caminho); // depois de uma recarga, todos os painéis chegam antes do primeiro estado
  fila.atualizar();
  usarWorkflow.tentar();
  falhas.desenhar();
  if (primeiro && !salvo.frente && !config.avista()) focarMissao(); // antes dele a caixa da conversa está desligada
});
ponte.aoEstado(receberEstado);

/** Chegou um terminal; fora: só o lugar dele, porque ele está numa janela própria. */
function chegou(fora: boolean, ID: string, titulo: string, numero: number) {
  ponte.lerCobranca?.(); // os arquivos do projeto podem ter mudado desde o último terminal
  const conhecida = ultimo?.missoes.find(m => m.agentes.some(a => a.id === ID));
  const missao = conhecida?.codigo ?? `M${numero}`;
  const pedida = [pedidos.aba(ID), pedidos.aba(missao)].includes(true);
  // ao ir para uma janela e ao voltar, o lugar na grade é o mesmo
  const mudou = vivo(ID) && (fora || emJanela.tem(ID));
  const repor = opcoes.trocando(ID) ?? (mudou ? paineis.guardarLugar(ID) : undefined);
  fechar.remover(ID); // reaberto: o terminal antigo sai antes do novo entrar
  const el = paineis.adicionar(ID, titulo, missao);
  const abrir = fora
    ? emJanela.criar(ID, el)
    : Terminais.criar(ID, el, { ponte, abas, paineis, avisar, sincronizar, imagens });
  aplicarEstado();
  repor?.();
  if (fora && paineis.ampliados().includes(ID)) paineis.ampliar(ID); // ampliado, o lugar vazio taparia os outros
  // o que o dono pediu para reabrir ganha o foco, se ele ainda está naquela missão; fora da vista nada muda
  if (pedida && paineis.aVista() === missao) mostrarTerminal(ID);
  if (inicioSozinho) mostrar('');
  if (avulsoPedido && ehAvulso(ID)) {
    avulsoPedido = false;
    verAvulso(ID, avulsoDe(ID)?.missao);
  }
  conferirPedidos();
  sincronizar();
  abrir?.(ajustar => {
    // atrás da conversa, abre no tamanho que terá na grade: mudar a largura depois repetiria linhas no Claude Code
    if (missao === paineis.aVista() && !vista.comTerminais() && !salvo.frente) vista.medirSemConversa(ajustar);
    else ajustar();
  });
}
ponte.aoAbrirAba((...a) => chegou(false, ...a));
ponte.aoFora?.((...a) => chegou(true, ...a));
ponte.aoIr?.(id => {
  config.ocultar();
  // só mostra: o clique da lateral (escolher) reabriria quem já encerrou
  verAvulso(id, ultimo?.missoes.find(m => m.agentes.some(a => a.id === id))?.codigo);
});

// Ctrl+Shift+Enter amplia o painel ativo e volta; Ctrl+Shift+F busca nele; Ctrl+Shift+T troca entre a conversa e os terminais; F6 leva o teclado do
// terminal (ou do Início e do Mapa) à lateral e de volta (nas Configurações, do menu ao conteúdo; na conversa, da caixa ao
// painel e à lateral). O Claude Code não usa nenhum deles (o Ctrl+F anda o
// cursor). Na captura, para o xterm não os mandar ao processo.
document.addEventListener(
  'keydown',
  e => {
    const ampliar = e.ctrlKey && e.shiftKey && !e.altKey && e.key === 'Enter';
    const trocar = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey;
    const alternar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyT';
    const buscar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyF';
    if ((!ampliar && !trocar && !alternar && !buscar) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (alternar) vista.alternar();
    else if (buscar) void (emJanela.mostrar(terminalAVista()) || opcoes.buscar(terminalAVista()));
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

setInterval(() => {
  pintarTempos();
  avisos.passarTempo();
  verTetos();
  uso.passarTempo();
  config.passarTempo();
}, 10000);

Terminais.ganchos(() => ativa);
Saida.ouvir(ponte);
