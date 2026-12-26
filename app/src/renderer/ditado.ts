// O ditado: a tecla (ou o microfone da tela) grava, o servidor transcreve e o texto entra no lugar em que o dono estava quando
// começou, sem nunca dar Enter. Uma gravação por vez em todo o app (gravador.ts); a que já virou texto ou falhou espera na
// faixa dela sem travar as outras. O áudio e o texto só existem na memória, até entrar, ser copiado ou descartado. As decisões
// estão em ditado-regras.ts; os destinos, em ditado-destinos.ts. Script comum (sem import), depois deles.

/** Onde o texto entra. Fixado quando a gravação começa. */
interface DestinoDitado {
  chave: string;
  nome: string; // "A12"
  /** Onde a faixa fica; null: ele não está à vista. */
  lugar(): HTMLElement | null;
  /** É o mesmo de quando começou: não fechou nem recomeçou. */
  vivo(): boolean;
  /** Há um diálogo aberto nele: o texto colado sumiria ou responderia o que não devia. */
  pergunta(): boolean;
  colar(texto: string): void;
  focar(): void;
}
interface TelaDitado {
  ponte: Pick<import('../comum/ipc').Ponte, 'aoConfig' | 'falar' | 'aoFalar'>;
  /** Onde o dono está; null: nada ali recebe texto. */
  onde(): DestinoDitado | null;
  /** Configurações, Ditado. */
  irAosAjustes(): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** Ligou, desligou, começou ou terminou de gravar: os botões de microfone acompanham. */
  mudou(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js e o janela-terminal.js
const Ditado = (() => {
  const PASSO_MS = 100;
  const PRAZO_MS = 50000; // o lado principal responde em até 45 s; o antigo nunca responde
  const RECADO_MS = 5000;
  const R = DitadoRegras;

  interface Sessao {
    destino: DestinoDitado;
    segurando: boolean;
    faixa: ReturnType<typeof FaixaDitado.criar>;
    gravacao: Gravacao | null; // null também enquanto o microfone abre
    fala: import('../comum/voz').Fala | null;
    texto: string;
    pedido: number; // o da transcrição em curso; 0: nenhuma
    transcrevendo: boolean;
    prazo: number;
    libera: number; // quando dá para tentar de novo
    some: number; // o recado que some sozinho
  }

  function criar({ ponte, onde, irAosAjustes, avisar, mudou }: TelaDitado) {
    let config: import('../comum/ipc').Config | null = null;
    const sessoes = new Set<Sessao>();
    let gravando: Sessao | null = null; // inclui a que ainda abre o microfone
    let ultimo = 0;
    let relogio: ReturnType<typeof setInterval> | undefined;
    const presas = new Set<string>(); // teclas que são do ditado até subirem: a repetição delas também não passa

    const ligado = () => config?.voz_servico === 'groq';
    const tecla = () => config?.voz_tecla ?? 'F9';
    const coberta = () => !!document.querySelector('dialog[open], :popover-open');

    // ---------- a situação de cada uma

    function mostrar(s: Sessao, ...a: Parameters<Sessao['faixa']['mostrar']>) {
      const comTeclado = s.faixa.el.contains(document.activeElement);
      s.faixa.mostrar(...a);
      // o botão apertado sumiu e levaria o teclado junto
      if (comTeclado && !s.faixa.el.contains(document.activeElement) && s.destino.vivo()) s.destino.focar();
    }
    function encerrar(s: Sessao) {
      if (!sessoes.delete(s)) return;
      if (gravando === s) gravando = null;
      s.gravacao?.cancelar();
      if (s.pedido) ponte.falar?.(s.pedido, null);
      s.fala = s.gravacao = null;
      s.texto = '';
      const comTeclado = s.faixa.el.contains(document.activeElement);
      s.faixa.el.remove();
      if (comTeclado && s.destino.vivo()) s.destino.focar();
      if (!sessoes.size) {
        clearInterval(relogio);
        relogio = undefined;
      }
      mudou();
    }
    function nada(s: Sessao, dica = '') {
      s.fala = null;
      s.transcrevendo = false;
      s.some = Date.now() + RECADO_MS;
      mostrar(s, `Não ouvi nada.${dica}`, {});
    }
    /** caso: os do servidor (nucleo/voz.go) e os daqui. Só com áudio guardado há o que tentar de novo. */
    function falhou(s: Sessao, caso: string, motivo: string, esperaS = 0) {
      s.transcrevendo = false;
      s.pedido = 0;
      const { tentar, ajustes } = R.aoFalhar(caso);
      if (!tentar) s.fala = null;
      s.libera = Date.now() + esperaS * 1000;
      const botoes: BotaoFaixa[] = [];
      if (s.fala) botoes.push({ texto: 'Tentar de novo', fazer: () => Date.now() >= s.libera && transcrever(s) });
      if (ajustes) botoes.push({ texto: 'Abrir Configurações', fazer: irAosAjustes });
      mostrar(s, motivo, { erro: true, botoes });
    }
    function guardar(s: Sessao, sumiu: boolean) {
      const copiar = async () => {
        if (!(await copiarConferido(s.texto)))
          return avisar('Não copiei: o Windows não liberou a área de transferência.', 8000, 'erro');
        avisar('copiado', 1500);
        encerrar(s);
      };
      const assim = () => (s.destino.vivo() ? colar(s) : guardar(s, true));
      s.libera = sumiu ? Infinity : 0; // já disse que sumiu
      mostrar(s, sumiu ? `${s.destino.nome} fechou ou recomeçou. Não colei:` : 'Há uma pergunta aberta. Não colei:', {
        falado: s.texto,
        botoes: [
          ...(sumiu ? [] : [{ texto: 'Colar assim mesmo', fazer: assim }]),
          { texto: 'Copiar', fazer: () => void copiar() },
        ],
      });
    }
    function colar(s: Sessao) {
      s.destino.colar(s.texto);
      encerrar(s);
    }

    // ---------- gravar

    async function comecar(destino: DestinoDitado, segurando: boolean) {
      const antiga = [...sessoes].find(s => s.destino.chave === destino.chave);
      if (antiga?.fala || antiga?.texto || antiga?.transcrevendo)
        return avisar(
          antiga.transcrevendo
            ? 'Espere: a fala anterior ainda está virando texto.'
            : 'A fala anterior ainda está na faixa: use, tente de novo ou descarte antes de gravar outra.',
        );
      if (antiga) encerrar(antiga);
      const s: Sessao = {
        ...{ destino, segurando, gravacao: null, fala: null, texto: '', pedido: 0, transcrevendo: false },
        ...{ prazo: 0, libera: 0, some: Infinity },
        faixa: FaixaDitado.criar(destino.nome, () => encerrar(s)),
      };
      sessoes.add(s);
      gravando = s;
      mostrar(s, 'Abrindo o microfone…', { vivo: true });
      s.faixa.por(destino.lugar());
      relogio ??= setInterval(passar, PASSO_MS);
      mudou();
      try {
        const g = await Gravador.abrir(() => gravando === s && void terminar(s));
        if (gravando !== s) return g.cancelar(); // soltou ou cancelou enquanto abria
        s.gravacao = g;
        mostrar(s, 'Gravando', {
          ...{ gravando: true, vivo: true },
          botoes: segurando ? [] : [{ texto: 'Terminar', fazer: () => void terminar(s) }],
        });
      } catch (e) {
        if (gravando !== s) return;
        gravando = null;
        const { name } = e as Error;
        falhou(
          s,
          name,
          name === 'EmUso'
            ? 'Já há uma gravação em outra parte do compasso. Termine aquela antes.'
            : ConfigAudio.porque(name, 'gravar', 'grave de novo'),
        );
        mudou();
      }
    }

    async function terminar(s: Sessao) {
      gravando = null;
      const g = s.gravacao;
      s.gravacao = null;
      mudou();
      const segure = s.segurando ? ` Segure a tecla ${tecla()} enquanto fala.` : '';
      if (!g) return nada(s, segure);
      s.transcrevendo = true;
      s.prazo = Date.now() + PRAZO_MS;
      mostrar(s, 'Transcrevendo…', { vivo: true });
      const { audio, ms, pico } = await g.parar();
      if (!sessoes.has(s)) return; // cancelada
      if (!R.vale(ms, pico)) return nada(s, ms < 1000 ? segure : '');
      s.fala = { audio, ms };
      transcrever(s);
    }

    function transcrever(s: Sessao) {
      s.transcrevendo = true;
      s.prazo = Date.now() + PRAZO_MS;
      s.pedido = ultimo = Math.max(Date.now(), ultimo + 1); // não se repete, nem depois da recarga da tela
      mostrar(s, 'Transcrevendo…', { vivo: true });
      ponte.falar?.(s.pedido, s.fala);
    }

    ponte.aoFalar?.((n, r) => {
      const s = [...sessoes].find(x => x.pedido === n);
      if (!s) return;
      s.pedido = 0;
      if ('caso' in r) return r.caso === 'nada' ? nada(s) : falhou(s, r.caso, r.motivo, r.espera_s);
      s.fala = null;
      s.transcrevendo = false;
      s.texto = r.texto;
      const fazer = R.aoTexto(s.destino.vivo(), s.destino.pergunta());
      if (fazer === 'colar') colar(s);
      else guardar(s, fazer === 'sumiu');
    });

    /** O único relógio, só com alguma faixa à vista. */
    function passar() {
      const agora = Date.now();
      for (const s of [...sessoes]) {
        s.faixa.por(s.destino.lugar());
        if (s.gravacao) {
          const ms = s.gravacao.ms();
          const passo = R.aoPassar(ms);
          s.faixa.gravando(
            R.relogio(ms),
            s.gravacao.nivel(),
            passo ? `Gravando, e termina em ${R.relogio(R.FIM_MS)}` : 'Gravando',
          );
          if (passo === 'terminar') void terminar(s);
        } else if (s.transcrevendo) {
          if (agora < s.prazo) continue;
          if (s.pedido) ponte.falar?.(s.pedido, null);
          falhou(s, 'servidor', 'O compasso não respondeu. Tente de novo; se não der, feche e abra o compasso.');
        } else if (s.texto) {
          if (s.libera !== Infinity && !s.destino.vivo()) guardar(s, true);
        } else if (s.fala) {
          const falta = Math.ceil((s.libera - agora) / 1000);
          s.faixa.esperar(falta > 0 ? `Tentar de novo em ${R.relogio(falta * 1000)}` : 'Tentar de novo');
        } else if (agora >= s.some) encerrar(s);
      }
    }

    // ---------- a tecla: antes do terminal, para nada dela chegar ao programa

    function prender(e: KeyboardEvent) {
      e.preventDefault();
      e.stopImmediatePropagation();
      presas.add(e.key);
    }
    window.addEventListener(
      'keydown',
      e => {
        if (presas.has(e.key)) return prender(e);
        if (e.key === 'Escape') {
          if (coberta()) return; // o Esc é da janela ou do menu à frente
          // o de quem transcreve só vale no destino dela: noutro terminal, o Esc é do agente
          const aqui = !gravando && sessoes.size ? onde()?.chave : '';
          const s = gravando ?? [...sessoes].find(x => x.transcrevendo && x.destino.chave === aqui);
          if (!s) return;
          prender(e);
          return encerrar(s);
        }
        if (!ligado() || e.key !== tecla() || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
        prender(e);
        const acao = R.aoApertar(e.repeat, !!gravando);
        if (acao === 'terminar') return void terminar(gravando!);
        const destino = acao && !coberta() ? onde() : null;
        if (destino) void comecar(destino, config?.voz_modo !== 'alternar');
      },
      true,
    );
    window.addEventListener(
      'keyup',
      e => {
        if (!presas.delete(e.key)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key !== 'Escape' && R.aoSoltar(gravando)) void terminar(gravando!);
      },
      true,
    );
    // o soltar não chegaria aqui
    window.addEventListener('blur', () => {
      presas.clear();
      if (R.aoSoltar(gravando)) void terminar(gravando!);
    });

    ponte.aoConfig(c => {
      config = c;
      mudou();
    });

    return {
      ligado,
      tecla,
      gravandoEm: (destino: DestinoDitado | null) => !!destino && gravando?.destino.chave === destino.chave,
      /** O microfone da tela: começa ou termina, sem segurar nada. */
      alternar(destino: DestinoDitado | null) {
        if (!destino || !ligado()) return;
        if (!gravando) return void comecar(destino, false);
        if (gravando.destino.chave === destino.chave) return void terminar(gravando);
        avisar(`Termine antes a gravação para ${gravando.destino.nome}.`);
      },
    };
  }

  return { criar };
})();
