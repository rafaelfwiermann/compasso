// O prazo da pergunta do orquestrador, nas Configurações (config.ts): o que se digita e o que a tela mostra. Script comum
// (sem import), antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const PrazoPergunta = {
  /** O que foi digitado em minutos, em segundos; null: não é um inteiro de 1 a 1440 (o servidor vai até 24 horas). */
  segundos(minutos: string): number | null {
    const n = Number(minutos);
    return /^\s*\d+\s*$/.test(minutos) && n >= 1 && n <= 1440 ? n * 60 : null;
  },

  /** O que a tela mostra do prazo. null ou sem os campos (servidor antigo): controles desligados. */
  prazo(c: ConfigServidor | null) {
    const { pergunta_prazo_ligado: ligado, pergunta_prazo_s: s = 30 * 60 } = c ?? {};
    const disponivel = ligado !== undefined;
    const min = Math.floor(s / 60);
    const tempo = [min && `${min} ${min > 1 ? 'minutos' : 'minuto'}`, s % 60 && `${s % 60} segundos`]
      .filter(Boolean)
      .join(' e ');
    return {
      disponivel,
      ligado: !!ligado,
      minutos: disponivel ? String(Math.round((s / 60) * 100) / 100) : '',
      frase: !disponivel
        ? ''
        : ligado
          ? `Sem resposta sua em ${tempo}, o orquestrador segue com a opção que ele recomendou. ` +
            'Pausas de workflow, o que só você decide e pergunta sem recomendação continuam esperando.'
          : 'A pergunta fica esperando a sua resposta, sem prazo.',
    };
  },
};
