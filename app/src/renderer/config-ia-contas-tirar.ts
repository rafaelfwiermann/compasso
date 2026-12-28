// Tirar uma conta (config-ia-contas.ts): a pergunta, na própria linha dela, e o pedido. Script comum (sem import), antes de
// config-ia-contas.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia-contas.js
const TirarContaIa = (() => {
  function criar(l: ListaDeContas) {
    const { h, botao } = Pecas;
    const { espera, comEsc } = CamposIa;
    const { empresa } = l.p.maisContas!;
    let tirando = '';

    async function tirar(conta: string) {
      const antes = l.nome(conta);
      if ((await l.mudar({ fazer: 'tirar', conta }, 'conta-tirar', `tirar:${conta}`)) === null)
        return l.focar('conta-cancelar');
      const saiu = !l.avisou(); // o aviso diz que o login ficou
      l.acabou(
        saiu ? `${antes} saiu do compasso e do login. As conversas ficaram na pasta dela.` : '',
        l.varias() ? 'conta-abrir-form' : 'mais',
      );
      l.reler();
    }

    function pergunta(id: string) {
      const usam = l.quemUsa(id);
      const padrao = ContasIa.padrao(l.config(), l.chave);
      const herda = l.nome(padrao === id ? l.chave : padrao);
      const { pasta } = l.lida(id) ?? {};
      return h(
        'div',
        {
          class: 'conta-inteira ia-confirmar',
          role: 'group',
          'aria-label': `Tirar ${l.nome(id)}?`,
          onkeydown: comEsc(l.desistir(`conta-mais:${id}`)),
        },
        h(
          'div',
          null,
          h('b', null, `Tirar ${l.nome(id)}?`),
          h(
            'ul',
            null,
            h(
              'li',
              null,
              `O compasso sai do login pelo próprio ${l.p.curto}, neste computador. A conta na ${empresa} não muda.`,
            ),
            usam.length > 0 &&
              h(
                'li',
                null,
                `${ContasIa.junto(usam)} ${usam.length > 1 ? 'passam' : 'passa'} para a padrão, ${herda}, na próxima conversa.`,
              ),
            padrao === id && h('li', null, `A padrão volta a ser ${herda}, também nos projetos sem conta escolhida.`),
            h(
              'li',
              null,
              `As conversas ficam ${pasta ? `em ${pasta}` : 'na pasta dela'}, mas só continuam se você puser a conta de volta.`,
            ),
          ),
          l.andando() === 'conta-tirar' &&
            h(
              'p',
              { class: 'p-ajuda', role: 'status' },
              'Vendo se há terminal aberto nela em cada projeto e saindo do login. Pode levar um minuto.',
            ),
          l.recusa(`tirar:${id}`),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          espera('conta-tirar', ['Tirar conta', 'Tirando…'], l.andando() === 'conta-tirar', () => tirar(id), 'perigo'),
          botao('Cancelar', l.desistir(`conta-mais:${id}`), 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    return {
      abrir: (id: string) => void (tirando = id),
      fechar: () => void (tirando = ''),
      bloco: (id: string) => tirando === id && pergunta(id),
    };
  }

  return { criar };
})();
