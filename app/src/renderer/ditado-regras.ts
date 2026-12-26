// As decisões do ditado, sem tela, microfone nem relógio (test/ditado.test.ts): o que a tecla faz, quando a gravação para, o
// que vale a pena enviar, o que fazer com o texto e com cada falha. Quem as usa é o ditado.ts. Script comum (sem import).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o ditado.js
const DitadoRegras = (() => {
  const MIN_MS = 500;
  const SILENCIO = 0.01; // o pico de quem fala passa de 0,1; o de um microfone parado fica abaixo disto
  const AVISO_MS = 270000;
  const FIM_MS = 300000;

  /** 0:07. */
  const relogio = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  /** A tecla desceu. segurada: já estava embaixo, e é só a repetição dela. */
  const aoApertar = (segurada: boolean, gravando: boolean): '' | 'comecar' | 'terminar' =>
    segurada ? '' : gravando ? 'terminar' : 'comecar';

  /** A tecla subiu ou a janela perdeu o foco: só quem grava segurando termina. */
  const aoSoltar = (gravacao: { segurando: boolean } | null) => !!gravacao?.segurando;

  /** O que a duração pede: o aviso, perto do fim, e o fim. */
  const aoPassar = (ms: number): '' | 'avisar' | 'terminar' =>
    ms >= FIM_MS ? 'terminar' : ms >= AVISO_MS ? 'avisar' : '';

  /** Vale enviar? Toque sem querer e silêncio, não: no silêncio o Whisper inventa frases. */
  const vale = (ms: number, pico: number) => ms >= MIN_MS && pico >= SILENCIO;

  /** Chegou o texto. vivo: o destino é o mesmo de quando a gravação começou. pergunta: há um diálogo aberto nele. */
  const aoTexto = (vivo: boolean, pergunta: boolean): 'colar' | 'segurar' | 'sumiu' =>
    !vivo ? 'sumiu' : pergunta ? 'segurar' : 'colar';

  const SEM_VOLTA = ['gasto', 'grande', 'audio', 'vocabulario', 'desligada'];
  const NOS_AJUSTES = ['sem_chave', 'chave', 'recusada', 'vocabulario', 'desligada'];
  /** O que a faixa oferece em cada caso do servidor; caso que esta tela não conhece deixa tentar de novo. */
  const aoFalhar = (caso: string) => ({ tentar: !SEM_VOLTA.includes(caso), ajustes: NOS_AJUSTES.includes(caso) });

  /** O que se ditou, com espaço dos dois lados, para emendar no que já está escrito e no que vier. */
  const emendar = (antes: string, texto: string) => `${/\S$/.test(antes) ? ' ' : ''}${texto} `;

  return { relogio, aoApertar, aoSoltar, aoPassar, vale, aoTexto, aoFalhar, emendar, AVISO_MS, FIM_MS };
})();
