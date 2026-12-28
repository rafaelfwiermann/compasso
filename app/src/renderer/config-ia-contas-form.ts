// O formulário de "Adicionar conta" (config-ia-contas.ts): os nomes, a caixa de levar e as contas tiradas, que dá para pôr de
// volta. Script comum (sem import), depois de config-ia-levar.js e antes de config-ia-contas.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o config-ia-contas.js e o config-ia-contas-linha.js
const FormContaIa = (() => {
  const MAX_NOME = '40'; // o do servidor (nomeDeFora)

  interface Formulario {
    atual: string;
    nova: string;
    levar: boolean;
  }

  /** O campo do nome de uma conta, aqui e ao renomear. */
  function caixaDeNome(rotulo: string, k: string, valor: string, aoEscrever: (v: string) => void, mais: object) {
    const { h, campo } = Pecas;
    const props = { type: 'text', value: valor, maxlength: MAX_NOME, autocomplete: 'off', 'data-k': k };
    const oninput = (e: Event) => aoEscrever((e.target as HTMLInputElement).value);
    return campo(rotulo, h('input', { ...props, oninput }), mais);
  }

  function criar(l: ListaDeContas) {
    const { h, botao } = Pecas;
    const { espera, comEsc } = CamposIa;
    const { empresa } = l.p.maisContas!;
    let form: Formulario | null = null;

    async function adicionar(ev: Event) {
      ev.preventDefault();
      if (!form || l.andando()) return;
      const primeira = !l.config()?.contas_do_programa?.[l.chave];
      const { atual, nova, levar } = form;
      const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      if (primeira && atual.trim() && igual(atual, nova)) {
        l.recusar('nova', 'As duas precisam de nomes diferentes.');
        return l.focar('conta-nova');
      }
      // o nome da que já se usa vem antes: sem ele, a tela teria duas contas e só uma com nome
      if (
        primeira &&
        (await l.mudar({ fazer: 'renomear', conta: l.chave, nome: atual }, 'conta-adicionar', 'atual')) === null
      )
        return l.focar('conta-atual');
      const pedido = { fazer: 'adicionar' as const, nome: nova, ...(l.levando.sabe() && levar && { levar }) };
      const feito = await l.mudar(pedido, 'conta-adicionar', 'nova');
      if (!feito) return l.focar('conta-nova');
      l.acabou('');
      l.levando.chegou(feito.conta, feito.levado);
      l.reler();
      await l.entrar(feito.conta, true);
    }
    async function voltar(conta: string) {
      if ((await l.mudar({ fazer: 'voltar', conta }, `conta-volta:${conta}`, 'form')) === null) return;
      l.acabou('');
      await l.reler();
      // o logout de quando foi tirada pode não ter pegado: com o login, o terminal só impediria de tirar outra vez
      const situacao = l.lida(conta)?.situacao;
      if (situacao === 'fora') await l.entrar(conta, true);
      else if (situacao === 'assinatura')
        l.acabou(`${l.nome(conta)} voltou, com o login que já tinha.`, `conta-mais:${conta}`);
    }

    function el() {
      const f = form!;
      const primeira = !l.config()?.contas_do_programa?.[l.chave];
      const tiradas = ContasIa.tiradas(l.config(), l.chave);
      const sair = l.desistir(l.varias() ? 'conta-abrir-form' : 'mais');
      return h(
        'form',
        { class: 'conta-form', 'aria-label': 'Adicionar conta', onsubmit: adicionar, onkeydown: comEsc(sair) },
        primeira &&
          caixaDeNome('Nome da conta que você já usa', 'conta-atual', f.atual, v => (f.atual = v), {
            erro: l.recusaDoCampo('atual'),
            ajuda: 'Por exemplo, Empresa.',
          }),
        caixaDeNome(primeira ? 'Nome da conta nova' : 'Nome da conta', 'conta-nova', f.nova, v => (f.nova = v), {
          erro: l.recusaDoCampo('nova'),
          ajuda: 'É o que aparece na tela e nos recibos. Só contas suas: as empresas proíbem emprestar conta.',
        }),
        l.levando.sabe() &&
          LevarDaIa.caixa(
            'conta-levar',
            'Levar o que eu já configurei',
            `${l.p.maisContas!.leva} ${LevarDaIa.SENHA}`,
            f.levar,
            v => (f.levar = v),
          ),
        h(
          'p',
          { class: 'p-ajuda' },
          `Abre um terminal e a página da ${empresa}, no navegador. O compasso não vê a senha. Se a página já estiver com a outra conta, saia dela antes.`,
        ),
        h(
          'div',
          { class: 'p-acoes' },
          botao(
            l.andando() === 'conta-adicionar' ? 'Adicionando…' : 'Adicionar e entrar',
            null,
            'forte',
            {
              type: 'submit',
              'data-k': 'conta-adicionar',
              'aria-disabled': l.andando() === 'conta-adicionar' && 'true',
            },
            'terminal',
          ),
          botao('Cancelar', sair, 'liso', { 'data-k': 'conta-cancelar' }),
        ),
        tiradas.length > 0 &&
          h(
            'div',
            null,
            h('p', { class: 'p-ajuda' }, 'Contas que você tirou. A pasta e as conversas ainda estão aqui:'),
            h(
              'div',
              { class: 'p-acoes' },
              tiradas.map(({ id }) => {
                const k = `conta-volta:${id}`;
                return espera(k, [`Pôr ${l.nome(id)} de volta`, 'Pondo de volta…'], l.andando() === k, () =>
                  voltar(id),
                );
              }),
            ),
          ),
        l.recusa('form'),
      );
    }

    return {
      el,
      aberto: () => !!form,
      abrir: () => void (form = { atual: '', nova: '', levar: true }),
      fechar: () => void (form = null),
    };
  }

  return { criar, caixaDeNome };
})();
