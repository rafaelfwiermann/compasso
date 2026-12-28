// Tirar uma conta (config-ia-contas.ts): a pergunta, na própria linha dela, e o pedido. Script comum (sem import), antes de
// config-ia-contas.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia-contas.js
const TirarContaIa = (() => {
  function criar(l: ListaDeContas) {
    const { h, botao } = Pecas;
    const { espera, comEsc } = CamposIa;
    const { empresa } = l.p.maisContas!;
    let tirando = '';
    /** O que a última recusa disse estar aberto: é isto, e só isto, que "Fechar tudo e tirar" fecha. */
    let vistos: import('../comum/contas').AbertoNaConta[] = [];

    async function tirar(conta: string) {
      const antes = l.nome(conta);
      const fechar = vistos.map(({ ws, id, agente }) => ({ ws, id, ...(agente !== undefined && { agente }) }));
      const mudanca = { fazer: 'tirar' as const, conta, ...(fechar.length > 0 && { fechar }) };
      if ((await l.mudar(mudanca, 'conta-tirar', `tirar:${conta}`)) === null) {
        vistos = l.abertos(`tirar:${conta}`);
        l.desenhar();
        return l.focar('conta-cancelar');
      }
      const saiu = !l.avisou(); // o aviso diz que o login ficou
      l.acabou(
        saiu ? `${antes} saiu do compasso e do login. As conversas ficaram na pasta dela.` : '',
        l.varias() ? 'conta-abrir-form' : 'mais',
      );
      l.reler();
    }

    /** Sai da pergunta e leva ao terminal, que pode ser de outro projeto. */
    function irAte({ ws, id }: import('../comum/contas').AbertoNaConta) {
      if (l.andando()) return;
      l.limpar();
      l.desenhar();
      ponte.irProjeto?.(ws, id);
    }

    function lista() {
      return h(
        'div',
        null,
        h('p', { role: 'alert' }, 'Ainda está aberto nesta conta:'),
        h(
          'ul',
          { class: 'conta-abertos' },
          vistos.map(a =>
            h(
              'li',
              null,
              h('span', null, a.semEntrega ? `${a.nome} · ainda não entregou` : a.nome),
              botao('Ir até ele', () => irAte(a), 'liso', {
                'data-k': `conta-ir:${a.ws} ${a.id}`,
                'aria-label': `Ir até ${a.nome}`,
              }),
            ),
          ),
        ),
        h(
          'p',
          { class: 'p-ajuda' },
          '"Fechar tudo e tirar" fecha o que está na lista, e quem estiver trabalhando para no meio. A conversa de cada um fica guardada.',
        ),
      );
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
          vistos.length > 0 && lista(),
          l.andando() === 'conta-tirar' &&
            h(
              'p',
              { class: 'p-ajuda', role: 'status' },
              'Vendo se há terminal aberto nela em cada projeto e saindo do login. Pode levar um minuto.',
            ),
          l.abertos(`tirar:${id}`).length === 0 && l.recusa(`tirar:${id}`),
        ),
        h(
          'div',
          { class: 'p-acoes' },
          espera(
            'conta-tirar',
            [vistos.length > 0 ? 'Fechar tudo e tirar' : 'Tirar conta', 'Tirando…'],
            l.andando() === 'conta-tirar',
            () => tirar(id),
            'perigo',
          ),
          botao('Cancelar', l.desistir(`conta-mais:${id}`), 'liso', { 'data-k': 'conta-cancelar' }),
        ),
      );
    }

    return {
      abrir: (id: string) => void ([tirando, vistos] = [id, []]),
      fechar: () => void ([tirando, vistos] = ['', []]),
      bloco: (id: string) => tirando === id && pergunta(id),
    };
  }

  return { criar };
})();
