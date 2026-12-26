// A seção Áudio das Configurações: o microfone e o alto-falante deste computador (guardados na tela, não no servidor) e o
// teste, que grava até 5 s, mostra o nível e toca de volta. O microfone só abre no teste; o áudio fica só na memória. Script
// comum (sem import), depois de pecas.js e antes de config.js. O ditado (gravador.ts) usa daqui o microfone, o medidor e o
// alto-falante.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js e o gravador.js
const ConfigAudio = (() => {
  const MICROFONE = 'compasso.voz.microfone';
  const ALTO_FALANTE = 'compasso.voz.alto-falante';
  const BIPE = 'compasso.voz.bipe'; // '0': desligado
  const FORMATO = { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 };
  const PADRAO = 'Padrão do Windows';
  const TESTE_MS = 5000;
  const NIVEL_MS = 80;

  type Tipo = 'audioinput' | 'audiooutput';
  interface Aparelho {
    id: string;
    nome: string;
  }

  const categoria: CategoriaConfig = {
    id: 'audio',
    grupo: 'Voz',
    nome: 'Áudio',
    curta: 'microfone e alto-falante',
    icone: 'fones',
    frase: 'O microfone e o alto-falante que o compasso usa. A escolha vale só neste computador.',
    ajustes: [
      ['Microfone', 'mic entrada voz aparelho'],
      ['Alto-falante', 'caixa de som fone saida aparelho'],
      ['Bipe do ditado', 'toque aviso comecar terminar gravar'],
      ['Testar o som', 'gravar ouvir nivel teste'],
    ],
  };

  /** Os ligados, sem os dois apelidos que o Windows dá ao padrão. Pura. */
  function ligados(lista: { kind: string; deviceId: string; label: string }[], tipo: Tipo): Aparelho[] {
    return lista
      .filter(d => d.kind === tipo && !['', 'default', 'communications'].includes(d.deviceId))
      .map((d, i) => ({ id: d.deviceId, nome: d.label || `Aparelho ${i + 1}` }));
  }

  /** Qual usar: o guardado, pelo id ou, se o Windows o trocou, pelo nome. sumiu: o nome do que não está ligado. Pura. */
  function escolhido(lista: Aparelho[], guardado: Aparelho | null): { id: string; sumiu: string } {
    if (!guardado) return { id: '', sumiu: '' };
    const a = lista.find(x => x.id === guardado.id) ?? lista.find(x => x.nome === guardado.nome);
    return a ? { id: a.id, sumiu: '' } : { id: '', sumiu: guardado.nome };
  }

  /** O que está no localStorage; estragado é como não ter escolhido. Pura. */
  function lido(texto: string | null): Aparelho | null {
    try {
      const v = JSON.parse(texto ?? '') as Partial<Aparelho> | null;
      return typeof v?.id === 'string' && v.id ? { id: v.id, nome: String(v.nome ?? '') } : null;
    } catch {
      return null;
    }
  }

  const LIBERE = 'Configurações do Windows > Privacidade e segurança > Microfone';
  /** Por que não gravou, pelo nome do erro do navegador, e o que fazer. Pura. */
  function porque(erro: string, fazer = 'testar o som', denovo = 'teste de novo'): string {
    if (erro === 'NotAllowedError' || erro === 'SecurityError')
      return (
        `O Windows não deixou o compasso usar o microfone. Libere em ${LIBERE}: ligue o acesso ao microfone e ` +
        '“Permitir que aplicativos da área de trabalho acessem o microfone”.'
      );
    if (erro === 'NotReadableError')
      return `Não consegui abrir o microfone: outro programa pode estar usando, ou o Windows bloqueou. Confira em ${LIBERE}.`;
    if (erro === 'NotFoundError' || erro === 'OverconstrainedError')
      return `Nenhum microfone ligado. Conecte um e ${denovo}.`;
    return `Não consegui ${fazer}. Confira os aparelhos e ${denovo}.`;
  }

  const guardado = (chave: string) => lido(window.localStorage.getItem(chave));
  const calar = (som: MediaStream) => som.getTracks().forEach(t => t.stop());

  /** Abre o microfone escolhido ou, se ele não está ligado, o padrão. Quem chama para as faixas ao terminar. */
  async function abrirMicrofone(): Promise<MediaStream> {
    const lista = ligados(await navigator.mediaDevices.enumerateDevices(), 'audioinput');
    const { id } = escolhido(lista, guardado(MICROFONE));
    return navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, ...(id && { deviceId: { exact: id } }) },
    });
  }

  /** O som passa a tocar no alto-falante escolhido; erro se o Windows não o aceita, e aí toca no padrão. */
  async function noAltoFalante(audio: AudioContext): Promise<void> {
    const lista = ligados(await navigator.mediaDevices.enumerateDevices(), 'audiooutput');
    const { id } = escolhido(lista, guardado(ALTO_FALANTE));
    // '' é o padrão
    await (audio as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(id);
  }

  /** Mede o microfone: a função devolvida diz o pico das últimas amostras, de 0 a 1. */
  function medidor(audio: AudioContext, som: MediaStream, amostrasPorVez?: number): () => number {
    const analise = audio.createAnalyser();
    if (amostrasPorVez) analise.fftSize = amostrasPorVez;
    audio.createMediaStreamSource(som).connect(analise);
    const amostras = new Float32Array(analise.fftSize);
    return () => {
      analise.getFloatTimeDomainData(amostras);
      return amostras.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    };
  }

  /** A barrinha do nível. */
  function barraNivel() {
    const barra = Pecas.h('span');
    const el = Pecas.h(
      'div',
      { class: 'audio-nivel', role: 'meter', 'aria-label': 'Nível do microfone', 'aria-valuemin': '0' },
      barra,
    );
    el.setAttribute('aria-valuemax', '100');
    /** pico: o do medidor. */
    function marcar(pico: number) {
      const volume = Math.min(1, Math.sqrt(pico)); // raiz: a fala fica bem abaixo do teto, e a barra mal se mexeria
      barra.style.transform = `scaleX(${volume})`;
      el.setAttribute('aria-valuenow', String(Math.round(volume * 100)));
    }
    return { el, marcar };
  }

  const bipeLigado = () => window.localStorage.getItem(BIPE) !== '0';

  function criar() {
    const { h, botao, cartao, linha, seletor } = Pecas;
    let visto = false; // só depois de abrir as Configurações há o que listar
    let fase: '' | 'abrindo' | 'gravando' | 'tocando' = '';
    let vez = 0; // o que chega de um teste já encerrado é descartado
    const soltar: (() => void)[] = []; // o que o teste em curso abriu
    let ouvir = () => {}; // termina a gravação antes dos 5 s

    function aparelho(tipo: Tipo, chave: string, nome: string, frase: string) {
      const lista = seletor([['', PADRAO]], '', () => {
        parar();
        const opcao = ([...lista.children] as HTMLOptionElement[]).find(o => o.value === lista.value);
        if (lista.value)
          window.localStorage.setItem(chave, JSON.stringify({ id: lista.value, nome: opcao?.textContent ?? '' }));
        else window.localStorage.removeItem(chave);
        aviso.textContent = '';
      });
      const aviso = h('p', { class: 'p-ajuda', role: 'status' });
      const el = linha(nome, frase, lista);
      el.dataset.ajuste = nome;
      el.querySelector('.p-texto')!.append(aviso);
      function listar(todos: MediaDeviceInfo[]) {
        const itens = ligados(todos, tipo);
        const { id, sumiu } = escolhido(itens, guardado(chave));
        lista.replaceChildren(
          h('option', { value: '' }, PADRAO),
          ...itens.map(a => h('option', { value: a.id }, a.nome)),
        );
        lista.value = id;
        LinhaChave.escrever(aviso, sumiu ? `“${sumiu}” não está ligado: usando o ${PADRAO}.` : '');
      }
      return { el, listar };
    }
    const microfone = aparelho('audioinput', MICROFONE, 'Microfone', 'Por onde o compasso ouve você.');
    const altoFalante = aparelho('audiooutput', ALTO_FALANTE, 'Alto-falante', 'Onde tocam o teste e o bipe do ditado.');

    async function listar() {
      if (!visto) return;
      try {
        const todos = await navigator.mediaDevices.enumerateDevices();
        microfone.listar(todos);
        altoFalante.listar(todos);
      } catch {
        falha.textContent = 'Não consegui listar os aparelhos. Feche e abra as Configurações.';
      }
    }

    const botaoTeste = botao('Testar', () => void testar());
    const { el: nivel, marcar } = barraNivel();
    const estado = h('p', { class: 'p-ajuda', role: 'status' });
    const falha = h('p', { class: 'p-erro', role: 'alert' });
    const linhaTeste = linha(
      'Testar o som',
      'Grava até 5 segundos e toca de volta no alto-falante escolhido. Nada é enviado nem guardado.',
      botaoTeste,
    );
    linhaTeste.dataset.ajuste = 'Testar o som';

    const bipe = Pecas.chave(
      'Bipe do ditado',
      bipeLigado(),
      sim => (sim ? window.localStorage.removeItem(BIPE) : window.localStorage.setItem(BIPE, '0')),
      'Um toque curto quando a gravação começa e quando termina. Desligado, só a faixa na tela avisa.',
    );
    bipe.dataset.ajuste = 'Bipe do ditado';

    function desenhar() {
      botaoTeste.textContent = { '': 'Testar', abrindo: 'Abrindo…', gravando: 'Ouvir', tocando: 'Parar' }[fase];
      if (fase === 'abrindo') botaoTeste.setAttribute('aria-disabled', 'true');
      else botaoTeste.removeAttribute('aria-disabled');
      nivel.hidden = fase !== 'gravando';
      LinhaChave.escrever(
        estado,
        fase === 'gravando' ? 'Gravando: fale agora. “Ouvir” termina antes.' : fase === 'tocando' ? 'Tocando…' : '',
      );
    }

    /** Encerra o teste: microfone, som e relógios. */
    function parar() {
      vez++;
      for (const f of soltar.splice(0)) f();
      fase = '';
      marcar(0);
      desenhar();
    }
    function falhou(mensagem: string) {
      parar();
      falha.textContent = mensagem;
    }

    async function testar() {
      if (fase === 'abrindo') return;
      if (fase === 'gravando') return ouvir();
      if (fase === 'tocando') return parar();
      const minha = ++vez;
      falha.textContent = '';
      fase = 'abrindo';
      desenhar();
      try {
        const som = await abrirMicrofone();
        if (minha !== vez) return calar(som); // fechou enquanto abria
        gravar(som, minha);
      } catch (e) {
        if (minha === vez) falhou(porque((e as Error).name));
      }
    }

    function gravar(som: MediaStream, minha: number) {
      soltar.push(() => calar(som));
      const audio = new AudioContext();
      soltar.push(() => void audio.close());
      const pico = medidor(audio, som);
      const medir = setInterval(() => marcar(pico()), NIVEL_MS);
      const pedacos: Blob[] = [];
      const gravador = new MediaRecorder(som, FORMATO);
      gravador.ondataavailable = e => void pedacos.push(e.data);
      const prazo = setTimeout(() => ouvir(), TESTE_MS);
      soltar.push(() => {
        clearInterval(medir);
        clearTimeout(prazo);
        if (gravador.state !== 'inactive') gravador.stop();
      });
      ouvir = () => {
        if (minha === vez && gravador.state !== 'inactive') gravador.stop();
      };
      gravador.onstop = () => {
        if (minha !== vez) return;
        clearInterval(medir);
        clearTimeout(prazo);
        calar(som); // o microfone fecha antes de tocar
        void tocar(audio, new Blob(pedacos), minha).catch(() => {
          if (minha === vez) falhou('Não gravou nada que dê para ouvir. Confira o microfone e teste de novo.');
        });
      };
      for (const faixa of som.getTracks())
        faixa.onended = () => {
          if (minha === vez) falhou('O microfone foi desligado no meio do teste.');
        };
      gravador.start();
      fase = 'gravando';
      desenhar();
    }

    async function tocar(audio: AudioContext, gravado: Blob, minha: number) {
      fase = 'tocando';
      marcar(0);
      desenhar();
      await noAltoFalante(audio).catch(() => {
        falha.textContent = `Não consegui tocar no alto-falante escolhido: tocando no ${PADRAO}.`;
      });
      const fonte = audio.createBufferSource();
      fonte.buffer = await audio.decodeAudioData(await gravado.arrayBuffer());
      if (minha !== vez) return;
      fonte.connect(audio.destination);
      fonte.onended = () => {
        if (minha === vez) parar();
      };
      fonte.start();
    }

    // o aparelho ligado ou desligado com a página aberta
    navigator.mediaDevices?.addEventListener('devicechange', () => void listar());
    desenhar();

    return {
      pagina: [
        cartao('Aparelhos', {}, microfone.el, altoFalante.el, bipe),
        cartao('Teste', {}, linhaTeste, h('div', { class: 'audio-teste' }, nivel, estado, falha)),
      ],
      ler() {
        visto = true;
        falha.textContent = '';
        void listar();
      },
      parar,
    };
  }

  return {
    ...{ categoria, criar, ligados, escolhido, lido, porque, calar, FORMATO },
    ...{ abrirMicrofone, noAltoFalante, medidor, barraNivel, bipeLigado },
  };
})();
