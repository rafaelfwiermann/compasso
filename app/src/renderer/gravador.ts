// Uma gravação do ditado: abre o microfone, mede, dá o bipe e devolve o áudio, que só existe na memória. O microfone fecha em
// todos os caminhos: ao terminar, ao cancelar e quando algo falha no meio. Script comum (sem import), depois de
// config-audio.js.

interface Gravacao {
  /** Há quanto tempo grava. */
  ms(): number;
  /** O pico de agora, de 0 a 1. */
  nivel(): number;
  /** Fecha o microfone e entrega. pico: o maior da gravação. */
  parar(): Promise<{ audio: Uint8Array; ms: number; pico: number }>;
  /** Fecha o microfone e joga fora. */
  cancelar(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o ditado.js
const Gravador = (() => {
  const TRAVA = 'compasso.ditado';
  const TRAVA_MS = 800; // o bastante para a gravação cancelada nesta página, ainda abrindo, largar a vez
  const SURDO_MS = 300; // o bipe de começar entra no microfone, e não é fala
  const AMOSTRAS = 8192; // 0,17 s: entre uma medida e a outra (ditado.ts) nada fica sem medir

  /** Uma gravação por vez em todas as páginas do app. A trava é do navegador: página que cai ou recarrega a solta. */
  const travar = () =>
    new Promise<() => void>((ok, erro) => {
      navigator.locks
        .request(TRAVA, { signal: AbortSignal.timeout(TRAVA_MS) }, () => new Promise<void>(soltar => ok(soltar)))
        .catch(() => erro(Object.assign(new Error(TRAVA), { name: 'EmUso' })));
    });

  async function bipe(audio: AudioContext, hz: number) {
    if (!ConfigAudio.bipeLigado()) return;
    await ConfigAudio.noAltoFalante(audio).catch(() => {}); // não aceitou o escolhido: toca no padrão
    if (audio.state === 'closed') return; // cancelada enquanto isso
    const volume = audio.createGain();
    const agora = audio.currentTime;
    // sobe e desce em rampa: cortado, o som estala
    volume.gain.setValueAtTime(0, agora);
    volume.gain.linearRampToValueAtTime(0.1, agora + 0.01);
    volume.gain.linearRampToValueAtTime(0, agora + 0.1);
    const nota = audio.createOscillator();
    nota.frequency.value = hz;
    nota.connect(volume).connect(audio.destination);
    nota.start(agora);
    nota.stop(agora + 0.1);
  }

  /** aoCair: o microfone foi desligado no meio. Erro: o do navegador, ou EmUso. */
  async function abrir(aoCair: () => void): Promise<Gravacao> {
    const soltar = await travar();
    let som: MediaStream | undefined;
    try {
      som = await ConfigAudio.abrirMicrofone();
      return gravar(som, soltar, aoCair);
    } catch (e) {
      if (som) ConfigAudio.calar(som);
      soltar();
      throw e;
    }
  }

  function gravar(som: MediaStream, soltar: () => void, aoCair: () => void): Gravacao {
    const gravador = new MediaRecorder(som, ConfigAudio.FORMATO);
    const pedacos: Blob[] = [];
    gravador.ondataavailable = e => void pedacos.push(e.data);
    const acabou = new Promise<void>(ok => (gravador.onstop = () => ok()));
    const audio = new AudioContext();
    const medir = ConfigAudio.medidor(audio, som, AMOSTRAS);
    for (const faixa of som.getTracks()) faixa.onended = aoCair;
    gravador.start();
    const comeco = performance.now();
    const ms = () => Math.round(performance.now() - comeco);
    let pico = 0;
    const nivel = () => {
      const agora = medir();
      if (ms() > SURDO_MS) pico = Math.max(pico, agora);
      return agora;
    };
    const fechar = () => {
      if (gravador.state !== 'inactive') gravador.stop();
      ConfigAudio.calar(som);
      soltar();
    };
    bipe(audio, 880).catch(() => {}); // sem o bipe, a faixa na tela já avisa
    return {
      ms,
      nivel,
      async parar() {
        const durou = ms();
        nivel(); // o fim da fala, desde a última medida
        fechar();
        await acabou;
        bipe(audio, 587).catch(() => {});
        setTimeout(() => void audio.close(), 600); // o tempo do bipe
        return { audio: new Uint8Array(await new Blob(pedacos).arrayBuffer()), ms: durou, pico };
      },
      cancelar() {
        fechar();
        void audio.close();
      },
    };
  }

  return { abrir };
})();
