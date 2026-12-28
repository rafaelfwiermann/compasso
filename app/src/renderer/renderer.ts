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
const trazerMissao = (codigo: string) => MissoesLista.trazer(ponte, codigo, avisar);
const pedirWorkflows = PedidosWorkflows.criar(ponte);
const pedirTimes = PedidosTimes.criar(ponte);
const pedirComeco = PedidosTimes.comecar(ponte);
// o diagnóstico pode levar um minuto
const pedirIaClaude: PedirIaClaude = PedidosNumerados.criar(ponte.iaClaude, ponte.aoIaClaude, 75000);
PerguntaOk.ligar({
  ...{ pedir: pedirWorkflows, avisar, verPassos: (missao, p) => config.verPergunta(missao, p) },
  deixar: (missao, texto) => conversa.deixar(missao, texto, ''),
});
const paineis = Paineis.criar(
  document.getElementById('paineis')!,
  (id, pedido) => {
    ativa = id === null ? undefined : abas.get(id);
    ativoId = id ?? '';
    lerAvisos();
    desenharChamada();
    if (pedido && id) arquivos.descobrir(id);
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
const citados = (id: string) => arquivos.citados(id);
const ditar = (id: string) => ditado.itens(id);
const gravando = (id: string) => ditado.gravando(id);
const pausa = Pausa.criar({ ponte, abas, paineis, estado: () => ultimo, gravando });
const daTela = { abas, paineis, avisar, avulsoDe, ver, estado: () => ultimo, config: () => config };
const { perguntas, informacoes } = NoLugarLigado.ligar({ ...daTela, vista: () => vista, arquivos: () => arquivos });
const opcoes = Opcoes.criar({
  ...{ ponte, abas, paineis, avulsoDe, vivo, avisar, citados, ditar, pausa, perguntas },
  estado: () => ultimo,
});
const fechar = Fechar.criar({
  ponte,
  abas,
  paineis,
  estado: () => ultimo,
  ehAvulso,
  avulsoDe,
  ...{ vivo, avisar, perguntas, naFila: (id: string) => fila.perguntar(id) },
  largar: aba => {
    if (ativa === aba) ativa = undefined;
  },
});
const fila = Fila.criar({ ponte, abas, paineis, estado: () => ultimo, fechar, avisar });
const lateral = Lateral.criar(
  document.getElementById('lateral')!,
  vivo,
  (codigo, id) => (id === null ? retomarMissao(codigo) : escolher(codigo, id)),
  id => (vista.conversando() && id === orquestradorAVista()?.id ? irAoTerminal(id) : paineis.ampliar(id)),
  pedirFechar,
  m => menuMissao.itens(m),
  trazerMissao,
  m => menuMissao.itensTime(m),
);

const { barra, alternarLateral } = BarraDeCima.ligar({
  ponte,
  abas,
  paineis,
  lateral,
  botaoMapa,
  estado: () => ultimo,
  frente: () => salvo.frente,
  config: () => config,
  irAoInicio,
  ver,
  mostrar,
  focarFrente,
  focarMissao,
});

// O terminal em que o dono está; sem nenhum (outra tela, ou a conversa sem a aba Agentes), a fila começa do primeiro.
const terminalAVista = () => (salvo.frente || config.avista() || !vista.comTerminais() ? '' : ativoId);
const aSeguir = () => proximoQuePrecisa(ultimo?.missoes ?? [], terminalAVista());
const desenharChamada = Chamada.criar({
  aSeguir,
  paineis,
  coberto: id => config.avista() || arquivos.cobre(id),
  ir: escolher,
});
const arquivos = Arquivos.criar({
  ponte,
  abas,
  paineis,
  avisar,
  ativo: () => ativoId,
  focar: focarMissao,
  mudou: desenharChamada,
  listou: () => ladoArquivos.mudou(),
});

const { avisos, uso, verTetos } = AvisosLigados.ligar({
  ponte,
  abas,
  barra,
  vivo,
  escolher,
  ver,
  mostrarTerminal,
  avisar,
  missaoDe: codigo => missaoDe(codigo),
  config: () => config,
});

const config = ConfiguracoesLigadas.ligar({
  ponte,
  abas,
  paineis,
  barra,
  arquivos,
  alternarLateral,
  frente: () => salvo.frente,
  desenharChamada,
  focarFrente,
  focarMissao,
  lerAvisos,
  avisar,
  pedirWorkflows,
  dosTimes: { pedir: pedirTimes, usar: i => usarTime(i.chave) },
  usarWorkflow: (w, fechar) => usarWorkflow.formulario(w, fechar),
  pedirIaClaude,
  esperarAvulso: esperar => (avulsoPedido = esperar),
  abrirTerminal: tipo => pedirAvulso({ tipo, modelo: '', effort: '', missao: missaoAVista() }),
});

// A missão à vista tem duas caras: os terminais e a conversa com o orquestrador, com um painel ao lado.
const conversa = Conversa.criar(document.getElementById('conversa')!, ponte, {
  terminal: irAoTerminal,
  avisar,
  chegou: () => ladoArquivos.mudou(),
});
const menuMissao = MenuMissao.criar(ponte, {
  ...{ vivo, ver, informacoes, lugar: lateral.lugar, aVista: paineis.aVista },
  mapa: codigo => {
    mostrar('mapa');
    mapa.desenhar(ultimo!);
    telaMapa.querySelector<HTMLElement>(`[data-k="m:${codigo}"]`)?.focus();
  },
  abrirTerminal: missao => Abrir.naMissao(pedirAvulso, missao),
  guardarTime: missao => config.guardarTime(missao),
  avisar,
  redesenhar: () => sincronizar(),
});
const ladoArquivos: ReturnType<typeof LadoArquivos.criar> = LadoArquivos.criar(
  document.getElementById('lado-arquivos')!,
  { arquivos, conversa, projeto: () => ultimo?.caminho ?? '', contar: () => vista.contar() },
);
const ladoCodigo = LadoCodigo.criar(document.getElementById('lado-codigo')!, {
  ponte,
  abrir: caminho => arquivos.abrir(caminho),
  contar: () => vista.contar(),
});
const vista: ReturnType<typeof Lado.criar> = Lado.criar(ponte, conversa, paineis, {
  paginas: { arquivos: ladoArquivos, codigo: ladoCodigo },
  vivo,
  mudou: foco => {
    arrumar();
    lerAvisos();
    desenharChamada();
    if (foco) arquivos.sair();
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
  arquivos.descobrir(id);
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

const ditado = DestinosDitado.projeto({
  ...{ ponte, abas, paineis, vista, conversa, avisar },
  ...{ estado: () => ultimo, ativo: () => ativoId },
  coberta: () => !!salvo.frente || config.avista(),
  irAosAjustes: () => config.abrir('ditado'),
});

const imagens = Imagens.criar(ponte, abas, avisar);
const pedidos = criarPedidos(); // em lateral.js
let querVer = ''; // nome da missão criada, para ir a ela quando aparecer
let querOrq = ''; // código dela: os membros de um time chegam antes do orquestrador, e é com ele que o dono fala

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

const contasDoInicio = InicioContas.criar(ia => config.abrir(`ias/${ia}`, ContasDosProjetos.TITULO), pedirIaClaude);
ponte.aoConfig(c => contasDoInicio.config(c));
const inicio = Inicio.criar(telaInicio, {
  trazer: trazerMissao,
  contas: contasDoInicio.bloco,
  criar: (nome, objetivo) => {
    querVer = nome;
    pedidos.pedir(nome, () => ponte.criarMissao(nome, objetivo));
  },
  async criarComTime(nome, objetivo, time) {
    querVer = nome;
    const r = await pedirComeco(nome, objetivo, time);
    if ((!r || 'erro' in r) && querVer === nome) querVer = '';
    return r;
  },
  times: { pedir: pedirTimes, sabe: !!ponte.criarMissaoTime, editar: chave => config.editarTime(chave) },
  avisar: mensagem => avisar(mensagem, 10000, 'erro'),
  continuar: codigo => retomarMissao(codigo),
  abrirTerminais: ancora => Pecas.menu(ancora, Abrir.naMissao(pedirAvulso, missaoAVista())),
  mapa: () => mostrar('mapa'),
  vivo,
});
const mapa = Mapa.criar(telaMapa, { vivo, ir: escolher, irAvulso: verAvulso });

/** Só troca o que está na frente; nada abre nem fecha. */
function mostrar(frente: Frente, codigo = paineis.aVista()) {
  inicioSozinho = false;
  if (frente || codigo !== paineis.aVista()) arquivos.sair();
  salvo.frente = frente;
  telaInicio.hidden = frente !== 'inicio';
  telaMapa.hidden = frente !== 'mapa';
  arrumar(codigo);
  verContas();
  botaoMapa.setAttribute('aria-pressed', String(frente === 'mapa'));
  desenharChamada();
  salvar();
  if (frente) return focarFrente();
  if (config.avista()) return;
  lerAvisos();
  focarMissao();
}
/** A barra dos limites fala das contas da missão à vista; no Início, das do projeto. */
function verContas() {
  if (ultimo) uso.lugar(ultimo.caminho, salvo.frente === 'inicio' ? undefined : missaoDe(paineis.aVista())?.contas);
}
function focarFrente() {
  if (salvo.frente === 'inicio') inicio.focar();
  else telaMapa.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
}
/** O "Usar" da página Times, desta página ou da Home. */
function usarTime(chave: string) {
  irAoInicio();
  inicio.usarTime(chave);
}
const timeDaHome = UsarTime.noProjeto(usarTime);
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
/** "Arquivos", no menu do "+": leva aonde eles aparecem. Sem missão na tela, é a lista da lateral. */
function verArquivos() {
  config.ocultar();
  if (!missaoAVista()) {
    if (!arquivos.focarLista())
      avisar(
        'Nenhum arquivo aberto. Ctrl+clique num caminho no terminal, ou arraste um arquivo para o compasso.',
        8000,
      );
    return;
  }
  if (salvo.frente) mostrar('');
  vista.verArquivos();
  // em janela estreita o navegador fica no lugar do painel ao lado
  if (document.getElementById('lado')!.offsetWidth) return;
  navegador.fechar();
  vista.verArquivos();
}
const botaoNova = Abrir.botaoNova(irAoInicio, pedirAvulso, missaoAVista, document.getElementById('mais')!, () => ({
  arquivos: { texto: 'Arquivos', icone: 'arquivo', fazer: verArquivos },
  navegador: navegador.itemMenu(),
}));
botaoNova.dataset.menuComeco = ''; // o menu da seta alinha com o botão inteiro
document.getElementById('lateral')!.prepend(botaoNova);
mostrar(salvo.frente);

// Depois de trocar de missão ou de estado: lateral, texto de missão fechada e o que volta após recarregar.
function sincronizar() {
  arrumar();
  perguntas.conferir();
  ditado.mudou();
  salvo.missao = paineis.aVista();
  verContas();
  desenharChamada();
  if (ultimo) {
    lateral.desenhar(ultimo, salvo.missao);
    historico.desenhar(ultimo.missoes, salvo.missao);
    inicio.desenhar(ultimo);
    contasDoInicio.estado(ultimo);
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
  querVer = querOrq = '';
  config.ocultar();
  ver(codigo);
  if (missaoFechada(missaoDe(codigo))) pedidos.pedir(codigo, () => ponte.abrirMissao(codigo));
}

// Clique num agente da lateral, no "precisa de você" da barra, num aviso ou no Mapa: a missão, sozinha, só é mostrada.
function escolher(codigo: string, id: string | null) {
  querVer = querOrq = '';
  config.ocultar();
  if (id !== null && ehAvulso(id)) return verAvulso(id);
  const agente = id === null ? null : missaoDe(codigo)?.agentes.find(a => a.id === id);
  if (agente === undefined) return;
  if (id) fila.lugar(id); // quem espera na fila ganha um lugar na grade antes de o dono ir até ele
  const aba = id === null ? undefined : abas.get(id);
  const acao = decidirClique(agente, aba && !aba.semTerminal ? (aba.saiu === null ? 'vivo' : 'saiu') : null);
  if (acao === 'historico')
    return avisar(`${agente!.codigo} é um orquestrador anterior: fica na lista só como histórico.`);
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

/** O terminal do orquestrador da missão que acabou de nascer, assim que ele chega. */
function irAoOrquestrador() {
  const orq = missaoDe(querOrq)?.agentes.find(orquestradorAtual);
  if (!orq || !abas.has(orq.id)) return;
  const aqui = paineis.aVista() === querOrq && !salvo.frente && !config.avista();
  querOrq = '';
  if (aqui) mostrarTerminal(orq.id);
}

function soltarPedidos() {
  pedidos.soltarTudo(); // o erro não diz de qual pedido é
  querVer = '';
  avulsoPedido = false;
  inicio.soltar();
}
const falhas = FalhasLigadas.ligar({
  ponte,
  barra,
  fechar,
  opcoes,
  lateral,
  pedidos,
  estado: () => ultimo,
  config: () => config,
  missaoDe,
  escolher,
  avisar,
  focarMissao,
  soltarPedidos,
  verCriada: nome => (querVer = nome),
  esperarAvulso: () => (avulsoPedido = true),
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
  arquivos.projeto(e.caminho ?? '');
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
    querOrq = criada.codigo;
  } else if (arquivouAVista) {
    // a próxima aberta; sem nenhuma, o Início
    const proxima = destinoDaAba(e.missoes, e.avulsos ?? [], '', id => abas.has(id));
    if (proxima) arrumar(proxima);
    else mostrar('inicio', '');
  } else if (!semMissao && !missaoDe(paineis.aVista()) && e.missoes.length)
    arrumar((e.missoes.find(m => m.atual) ?? e.missoes[0]).codigo);
  pausa.estado(e); // depois de a missão à vista estar escolhida: o lugar de um pausado não a escolhe
  // sem missão nem terminal, os painéis não têm o que mostrar
  if (!salvo.frente && !e.missoes.length && !e.avulsos?.length && !abas.size) {
    mostrar('inicio');
    inicioSozinho = true;
  }
  sincronizar();
  if (primeiro) paineis.repor(e.caminho); // depois de uma recarga, todos os painéis chegam antes do primeiro estado
  fila.atualizar();
  usarWorkflow.tentar();
  irAoOrquestrador();
  falhas.desenhar();
  if (primeiro) timeDaHome(e.caminho ?? '');
  if (primeiro && !salvo.frente && !config.avista()) focarMissao(); // antes dele a caixa da conversa está desligada
});
ponte.aoEstado(receberEstado);
// "Ir até ele", ao tirar uma conta
ponte.aoTerminal?.(id => escolher(ultimo?.missoes.find(m => m.agentes.some(a => a.id === id))?.codigo ?? '', id));

Chegada.ligar({
  ponte,
  abas,
  paineis,
  emJanela,
  opcoes,
  fechar,
  pedidos,
  vista,
  imagens,
  arquivos,
  estado: () => ultimo,
  config: () => config,
  frente: () => salvo.frente,
  vivo,
  avisar,
  sincronizar,
  aplicarEstado,
  mostrarTerminal,
  verAvulso,
  conferirPedidos,
  /** O que só o terminal que chegou pode resolver: o Início aberto sozinho e o avulso que o dono pediu. */
  depois: ID => {
    if (inicioSozinho) mostrar('');
    irAoOrquestrador();
    if (avulsoPedido && ehAvulso(ID)) {
      avulsoPedido = false;
      verAvulso(ID, avulsoDe(ID)?.missao);
    }
  },
});

const navegador = NavegadorTela.criar({
  ponte,
  botao: document.getElementById('ver-navegador')!,
  mostrar: () => {
    config.ocultar();
    if (salvo.frente === 'mapa') mostrar(''); // o Mapa usa a largura toda
  },
  focarMissao: () => (salvo.frente ? focarFrente() : focarMissao()),
});

Atalhos.ligar({
  navegador,
  vista,
  paineis,
  lateral,
  emJanela,
  opcoes,
  config,
  telaInicio,
  telaMapa,
  frente: () => salvo.frente,
  ativa: () => ativa,
  ativoId: () => ativoId,
  terminalAVista,
  focarFrente,
});

setInterval(() => {
  pintarTempos();
  avisos.passarTempo();
  verTetos();
  uso.passarTempo();
  config.passarTempo();
}, 10000);

Terminais.ganchos(() => ativa);
Saida.ouvir(ponte);
