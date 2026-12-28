// A janela própria de um terminal: um painel só, com o cabeçalho, o menu "⋯" e "Trazer de volta". São as peças da tela do
// projeto; quem leva o terminal de uma página para a outra é o main/janelas.ts. Script comum (sem import), o último da página.
(() => {
  const abas = new Map<string, Aba>();
  Object.assign(window, { abas }); // é por ele que main/recarga.ts repõe a saída
  let ID = '';
  let ultimo: EstadoDaTela | undefined;
  const vivo = (id: string) => abas.get(id)?.saiu === null;
  const focar = () => abas.get(ID)?.term.focus();
  const trazer = () => ponte.terminalJanela?.(ID, 'trazer');

  const paineis = Paineis.criar(
    document.getElementById('paineis')!,
    (_id, pedido) => void (Terminais.levaTeclado(pedido, document.activeElement) && focar()),
    '',
    undefined,
    undefined,
    {
      itens: id => opcoes.itens(id, [{ texto: 'Trazer de volta', icone: 'voltar', fazer: trazer }]),
      voltar: focar,
    },
  );
  const avulsoDe = (id: string) => ultimo?.avulsos?.find(a => a.id === id);
  // o mesmo ditado da grade, só para este terminal
  const noTerminal = { abas, paineis, estado: () => ultimo, coberta: () => false };
  const onde = () => DestinosDitado.terminal(ID, noTerminal);
  const irAosAjustes = () => ponte.abrirAjustesVoz?.();
  const ditado = Ditado.criar({ ponte, avisar, onde, irAosAjustes, mudou() {} });
  const ditar = () => DestinosDitado.itens(ditado, onde(), focar);
  const gravando = (id: string) => ditado.gravandoEm(DestinosDitado.terminal(id, noTerminal));
  const pausa = Pausa.criar({ ponte, abas, paineis, estado: () => ultimo, gravando, semLugares: true });
  const perguntas = PerguntasPainel.criar({ abas, paineis, avisar, mostrar: id => paineis.mostrar(id) });
  const noMenu = { ponte, abas, paineis, estado: () => ultimo, avulsoDe, vivo, avisar, ditar, pausa, perguntas };
  const opcoes = Opcoes.criar(noMenu);
  const imagens = Imagens.criar(ponte, abas, avisar);

  /** O cabeçalho e o nome da janela, que é o da barra de tarefas. */
  function situar() {
    for (const m of ultimo?.missoes ?? [])
      for (const a of m.agentes) {
        if (a.id !== ID || !abas.has(ID)) continue;
        paineis.agente(comPergunta(m, a), m.codigo, m.nome);
        paineis.ver(m.codigo);
        document.title = `${a.codigo} ${a.task ? nomeAgente(a) : m.nome}`;
      }
  }

  ponte.aoAbrirAba((id, titulo, numero) => {
    if (abas.size) return ponte.reorganizarTela(); // recomeçou ou reabriu: a página nova recebe o terminal novo
    ID = id;
    document.title = titulo;
    const el = paineis.adicionar(id, titulo, `M${numero}`);
    const saiu = () => {
      paineis.saiu(id);
      paineis.mostrar(id); // na grade ele daria o lugar a outro; aqui, o que ele disse por último continua à vista
      perguntas.conferir();
    };
    const doPainel = { proximo: focar, saiu };
    const abrir = Terminais.criar(id, el, { ponte, abas, paineis: doPainel, avisar, sincronizar() {}, imagens });
    const linha = paineis.quadro(id)!.querySelector('.quadro-linha')!;
    linha.append(Pecas.botao('Trazer de volta', trazer, '', {}, 'voltar'));
    situar();
    abrir(ajustar => ajustar());
    focar();
  });
  ponte.aoEstado(e => {
    if (!ultimo) ponte.lerConfig(); // antes do primeiro estado a resposta se perderia, como em lado.ts
    ultimo = e;
    situar();
    pausa.estado(e);
    perguntas.conferir();
  });
  ponte.aoErro(mensagem => {
    if (opcoes.erro(mensagem)) avisar(mensagem, 8000, 'erro'); // os outros são da tela do projeto, que também os mostra
  });
  ponte.aoF5(() => {
    if (!document.querySelector('dialog[open]')) ponte.reorganizarTela();
  });

  pintarJanela(ponte);
  // a paleta e a letra se escolhem nas Configurações, na outra janela
  window.addEventListener('storage', e => {
    if (e.key !== CHAVE_PALETA && e.key !== CHAVE_LETRA) return;
    const guardado = (k: string) => window.localStorage.getItem(k);
    Object.assign(aparencia, lerAparencia(guardado(CHAVE_PALETA), guardado(CHAVE_LETRA)));
    document.documentElement.dataset.cores = aparencia.paleta;
    Terminais.vestir(abas);
    pintarJanela(ponte);
  });

  document.addEventListener(
    'keydown',
    e => {
      const buscar = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyF';
      const trocar = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey;
      if ((!buscar && !trocar) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation(); // o programa de dentro não a recebe
      if (e.repeat) return;
      if (buscar) return opcoes.buscar(ID);
      const naPlaca = !!document.activeElement?.closest('.pausa-placa, .pergunta-placa');
      const noTerminal = naPlaca || abas.get(ID)?.term.element?.contains(document.activeElement);
      if (noTerminal) document.querySelector<HTMLElement>('.quadro-linha .opcoes')?.focus();
      else focar();
    },
    true,
  );
  setInterval(pintarTempos, 10000);
})();
