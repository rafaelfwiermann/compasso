// O prazo da pergunta do orquestrador: o cartão "Perguntas" da página Orquestrador (config.ts), o que se digita nele e o
// que ele mostra. Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const PrazoPergunta = (() => {
  const AJUSTE = 'Se eu não responder, seguir com a recomendação';
  const TEMPO = 'Tempo para responder';
  const ajustes: [string, string][] = [
    [AJUSTE, 'pergunta prazo sozinho esperar sem resposta'],
    [TEMPO, 'pergunta prazo minutos'],
  ];

  /** O que foi digitado em minutos, em segundos; null: não é um inteiro de 1 a 1440 (o servidor vai até 24 horas). */
  function segundos(minutos: string): number | null {
    const n = Number(minutos);
    return /^\s*\d+\s*$/.test(minutos) && n >= 1 && n <= 1440 ? n * 60 : null;
  }

  /** O que a tela mostra do prazo. null ou sem os campos (servidor antigo): a opção não aparece. */
  function prazo(c: ConfigServidor | null) {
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
  }

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, cartao, chave, linha } = Pecas;
    const ligar = chave(
      AJUSTE,
      false,
      v => gravar({ pergunta_prazo_ligado: v }),
      'Nunca decide sozinho: dinheiro, publicar ou enviar para fora, apagar dado, banco em uso, regra de negócio, ' +
        'senha ou acesso. Desligado, toda pergunta espera você. Vale na hora. Padrão: ligado.',
      { disabled: true },
    );
    ligar.dataset.ajuste = AJUSTE;
    const controle = ligar.querySelector('input')!;
    const minutos = h('input', { type: 'number', min: 1, max: 1440, step: 1, disabled: true });
    const linhaTempo = linha(
      TEMPO,
      'Em minutos, de 1 a 1440. Enquanto você escreve para ele, nada vence. Padrão: 30.',
      minutos,
    );
    linhaTempo.dataset.ajuste = TEMPO;
    const erro = h('p', { class: 'p-erro', role: 'alert' });
    const efeito = h('p', { class: 'p-ajuda', role: 'status' });
    const opcao = cartao('Perguntas', {}, ligar, linhaTempo, erro, efeito);
    minutos.onchange = () => {
      const s = segundos(minutos.value);
      erro.textContent = s === null ? 'Use um número inteiro de minutos, de 1 a 1440 (24 horas).' : '';
      if (s === null) return minutos.setAttribute('aria-invalid', 'true');
      minutos.removeAttribute('aria-invalid');
      gravar({ pergunta_prazo_s: s });
    };

    function pintar(c: ConfigServidor | null) {
      const p = prazo(c);
      // servidor antigo: a opção não faria nada, então não aparece
      opcao.hidden = !p.disponivel;
      controle.disabled = !p.disponivel;
      controle.checked = p.ligado;
      minutos.disabled = !p.ligado;
      efeito.textContent = p.frase;
      if (minutos === document.activeElement) return; // a resposta de outro ajuste não apaga o que se digita aqui
      minutos.value = p.minutos;
      minutos.removeAttribute('aria-invalid');
      erro.textContent = '';
    }
    pintar(null);
    return { opcao, pintar };
  }

  return { ajustes, segundos, prazo, criar };
})();
