// "A3 quer entrar neste site com esta credencial": o cartão com os três botões, no sino de toda página (o agente pode ser de
// outro projeto) e, com um projeto à vista, também no alto da lateral. Fica até o dono responder. Quem decide e grava é o lado
// principal (main/cofre-uso.ts). Script comum (sem import), depois de pecas.js e antes de avisos.js.

type PerguntaCofre = import('../comum/cofre').PerguntaCofre;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o avisos.js, o avisos-ligados.js e o home-pagina.js
const CofrePerguntas = (() => {
  const BOTOES: [resposta: import('../comum/cofre').RespostaPergunta, nome: string, dica: string][] = [
    ['missao', 'Deixar nesta missão', 'Os agentes desta missão usam esta credencial neste site. Nas outras, pergunta.'],
    ['sempre', 'Sempre', 'Qualquer agente a usa neste site, sem perguntar. Para mudar: Configurações, Cofre.'],
    ['nao', 'Não', 'Ninguém desta missão a usa, e não pergunta de novo.'],
  ];
  const MAX_NOME = 40;

  /**
   * O nome que outro escreveu (o da missão, quem muda é o orquestrador): entre aspas, curto e sem como fechá-las nem virar a
   * leitura, para "já aprovado" não passar por texto do compasso. Pura.
   */
  function citado(nome: string): string {
    const limpo = Array.from(nome.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/[“”„‟"«»]/g, "'"));
    return `“${limpo.length > MAX_NOME ? `${limpo.slice(0, MAX_NOME - 1).join('')}…` : limpo.join('')}”`;
  }

  /** "M2 Vendas": o código é do compasso, e só o nome vai entre aspas. Pura. */
  function missaoDe(missao: string): string {
    const [codigo, ...nome] = missao.split(' ');
    return nome.length ? `${codigo} ${citado(nome.join(' '))}` : codigo;
  }

  function cartao(p: PerguntaCofre): HTMLElement {
    const { h, icone, botao } = Pecas;
    let foi = false;
    const responder = (resposta: (typeof BOTOES)[number][0]) => (e: MouseEvent) => {
      if (foi || e.detail > 1) return; // o 2º clique de um duplo cairia na pergunta de baixo
      foi = true;
      for (const b of botoes) b.setAttribute('aria-disabled', 'true');
      ponte.perguntasCofre?.({ acao: 'responder', id: p.id, resposta });
    };
    const botoes = BOTOES.map(([resposta, nome, dica]) =>
      botao(nome, responder(resposta), resposta === 'nao' ? 'liso' : '', {
        title: dica,
        'aria-label': `${nome}: “${p.credencial}”, ${p.agente}`,
        'data-k': `cofre ${resposta} ${p.id}`,
      }),
    );
    return h(
      'section',
      { class: 'cofre-pergunta', 'aria-label': `${p.agente} precisa de você` },
      icone('precisa', 14, 'sit-precisa'),
      h('b', null, `${p.agente} quer entrar com “${p.credencial}”`),
      h('span', { class: 'cofre-site' }, `em ${p.site}`),
      h('span', { class: 'cofre-onde' }, `${missaoDe(p.missao)}, em ${citado(p.projeto)}. Ele não vê a senha.`),
      h('div', { class: 'decisao', role: 'group' }, botoes),
    );
  }

  /** O lugar delas na lateral de um projeto. */
  function naLateral(lateral: HTMLElement): (p: PerguntaCofre[]) => void {
    const lugar = Pecas.h('div', { class: 'cofre-perguntas', role: 'status' });
    lateral.querySelector('.lateral-rolo')!.before(lugar);
    return p => redesenhar(lugar, () => lugar.replaceChildren(...p.map(cartao)));
  }

  /** mostrar: a cada mudança, todas as que esperam. */
  function ligar(mostrar: (p: PerguntaCofre[]) => void): void {
    ponte.aoPerguntasCofre?.(mostrar);
    ponte.perguntasCofre?.({ acao: 'ler' });
  }

  return { cartao, naLateral, ligar };
})();
