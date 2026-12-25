// A página da Home (home.html): liga a lista de projetos, a barra, os limites das contas e as Configurações. Aqui não há
// projeto nem terminal. Script comum (sem import), o último da página.
(() => {
  const el = (id: string) => document.getElementById(id)!;
  const SEM_PROJETO = 'Abra um projeto primeiro: o terminal abre dentro dele.';

  el('mais').append(Pecas.icone('mais', 16));
  el('ver-config').append(Pecas.icone('engrenagem', 16));

  const home = Home.criar(el('home'), ponte);
  const barra = Barra.criar(el('projetos'), ponte, {
    home: true,
    voltar: () => config.ocultar(),
    chegou: () => config.avista() || home.focar(),
  });
  FecharProjeto.ouvir(ponte, barra);
  Saida.ouvir(ponte);

  // os botões da janela são do lado principal, e recebem as cores da paleta
  function pintarJanela() {
    const cor = (nome: string) => window.getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
    ponte.coresJanela(cor('--moldura'), cor('--texto-suave'));
  }
  pintarJanela();

  ConfigCobranca.categoria.oculta = true; // quase toda ela é do projeto aberto, e aqui não há um
  const pedirIaClaude: PedirIaClaude = PedidosNumerados.criar(ponte.iaClaude, ponte.aoIaClaude, 75000);
  const config = Configuracoes.criar(
    avista => {
      barra.cobrir(avista);
      if (!avista) home.focar();
    },
    pintarJanela,
    texto => avisar(texto, 8000, 'erro'),
    {
      pedir: PedidosWorkflows.criar(ponte),
      usar: () => avisar('Abra um projeto primeiro: o workflow roda numa missão dele.', 8000, 'erro'),
    },
    {
      pedir: pedirIaClaude,
      levar: async p => ({ pedido: p.tipo, erro: SEM_PROJETO, campo: '' }),
      abrirTerminal: () => avisar(SEM_PROJETO, 8000, 'erro'),
    },
  );
  config.semProjeto();
  el('ver-config').onclick = () => config.abrir();

  const uso = Uso.criar(el('uso'), el('uso-quadro'), {
    atualizar: () => ponte.atualizarUso?.(),
    ajustar: () => config.abrir('ias/claude', CamposIa.TETO),
  });
  // o aviso do teto sai uma vez só, na página à vista (renderer.ts); aqui, o sino só aparece quando há um
  const avisos = Avisos.criar(el('sino'), el('avisos'), v => {
    el('avisos').hidePopover();
    if (v.tipo === 'config') config.abrir();
    else uso.abrir();
  });
  avisos.estado([]);
  const mostrarSino = () => (el('sino').hidden = !el('avisos').querySelector('.aviso'));
  const verTetos = () => {
    if (!barra.aVista()) return;
    avisos.arquivo();
    avisos.uso(usoLido);
    mostrarSino();
  };
  ponte.aoUso?.(u => {
    uso.mostrar(u);
    verTetos();
  });
  ponte.aoConfig(c => {
    uso.config(c);
    avisos.config(c);
    verTetos();
    mostrarSino(); // fora da vista, um aviso pode ter saído
  });
  // com a lista vem a certeza de que o servidor já responde
  let primeira = true;
  ponte.aoProjetos?.(() => {
    if (primeira) ponte.lerConfig();
    primeira = false;
  });

  // sem terminal, reorganizar é só carregar a página de novo; uma pergunta aberta se perderia
  ponte.aoF5?.(() => {
    if (!document.querySelector('dialog[open]')) ponte.reorganizarTela?.();
  });
  ponte.aoErro((mensagem, projeto) => {
    if (projeto === undefined || config.avista()) avisar(mensagem, 8000, 'erro');
    if (projeto === undefined) return;
    barra.soltar();
    home.recusar(mensagem, projeto);
  });

  setInterval(() => {
    pintarTempos();
    home.passarTempo();
    verTetos();
    uso.passarTempo();
    config.passarTempo();
  }, 10000);
})();
