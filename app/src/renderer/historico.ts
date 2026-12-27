// O Histórico, preso no pé da lateral: as frentes paradas e concluídas e os agentes encerrados, por missão, com busca. São
// centenas e só crescem: nada se desenha com ele fechado, e cada missão mostra um tanto por vez. Script comum (sem import),
// depois de menu-missao.js; os estilos estão em historico.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Historico = (() => {
  const POR_VEZ = 30; // encerrados de cada missão

  /** Sem acento nem maiúscula: "pagina" acha "Página". */
  const simples = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  /**
   * O que aparece, a missão à vista na frente e o encerrado mais novo primeiro. A busca quer todas as palavras, no código,
   * no nome, na missão, na situação, no modelo ou nas etapas. Missão sem nada não aparece. Pura.
   */
  function montar(missoes: MissaoTela[], vista: string, vivo: (id: string) => boolean, busca = '') {
    const palavras = simples(busca).split(/\s+/).filter(Boolean);
    const acha = (...textos: string[]) => {
      const t = simples(textos.join(' '));
      return palavras.every(p => t.includes(p));
    };
    return [...missoes]
      .sort((a, b) => Number(b.codigo === vista) - Number(a.codigo === vista))
      .map(m => ({
        missao: m,
        frentes: montarFrentes(m.frentes ?? []).guardadas.filter(f =>
          acha(m.nome, f.codigo, f.nome, situacaoFrente(f), ...f.etapas.map(e => e.nome)),
        ),
        encerrados: m.agentes
          .filter(a => !orquestradorAtual(a) && estaEncerrado(a, vivo(a.id)))
          .filter(a => acha(m.nome, a.codigo, a.task ?? '', nomeAgente(a), PALAVRA[visual(a)], modeloEsforco(a)))
          .reverse(),
      }))
      .filter(g => g.frentes.length || g.encerrados.length);
  }

  /** aoEscolher: o clique num encerrado, o mesmo da lateral (reabre a conversa, ou diz por que não dá). */
  function criar(
    lateral: HTMLElement,
    vivo: (id: string) => boolean,
    aoEscolher: (missao: string, id: string) => void,
  ) {
    const { h } = Pecas;
    let ultima: [MissaoTela[], string] = [[], ''];
    let desenhado = '';
    const abertas = new Set<string>(); // frentes com as etapas à mostra
    const quantos = new Map<string, number>(); // missão → encerrados à mostra; sem ela, POR_VEZ

    const campo = h('input', {
      type: 'search',
      placeholder: 'Buscar',
      'aria-label': 'Buscar no histórico',
      autofocus: true,
      oninput: () => {
        quantos.clear();
        desenhar(...ultima);
        lista.scrollTop = 0;
      },
    });
    const achados = h('p', { class: 'oculto', role: 'status' });
    const lista = h('div', { class: 'historico-lista' });
    const quadro = h(
      'section',
      { id: 'historico', class: 'p-tela historico', popover: 'auto', 'aria-label': 'Histórico' },
      h('div', { class: 'historico-topo' }, h('h2', null, 'Histórico'), campo, achados),
      lista,
    );
    const botao = h(
      'button',
      { type: 'button', class: 'historico-botao', title: 'Histórico', popovertarget: 'historico' },
      Pecas.icone('historico', 14),
      h('span', { class: 'nome' }, 'Histórico'),
    );
    lateral.append(botao, quadro);

    const aberto = () => quadro.matches(':popover-open');

    function linhaFrente(f: FrenteContada, m: MissaoTela) {
      const chave = `${m.codigo} ${f.codigo}`;
      const linha = MenuMissao.frente(f, m);
      if (!f.etapas.length) return linha;
      const abre = abertas.has(chave);
      return h(
        'div',
        { class: 'lado-frente guardada' },
        h(
          'button',
          {
            type: 'button',
            class: 'historico-frente',
            'data-k': `f ${chave}`,
            'aria-expanded': String(abre),
            onclick: () => {
              if (!abertas.delete(chave)) abertas.add(chave);
              desenhar(...ultima);
            },
          },
          Pecas.icone('seta', 12, 'seta'),
          linha.firstElementChild,
        ),
        abre && MenuMissao.etapas(f, m),
      );
    }

    function linhaAgente(a: AgenteTela, m: MissaoTela) {
      const v = visual(a);
      const quando = h('span', { class: 'tempo' });
      if (v !== 'nao-abriu') porTempo(quando, a.desde); // quem nunca abriu não tem há quanto tempo
      return h(
        'button',
        {
          type: 'button',
          class: 'historico-agente',
          title: dicaAgente(a),
          'data-k': `a ${a.id}`,
          onclick: () => {
            quadro.hidePopover(); // antes: ele devolve o teclado ao botão, e o clique o leva ao terminal
            aoEscolher(m.codigo, a.id);
          },
        },
        Pecas.icone(iaDoAgente(a), 14),
        h('span', { class: 'codigo' }, a.codigo),
        h('span', { class: 'nome' }, nomeAgente(a)),
        icone(v, 12, `sit-${v}`),
        h('span', { class: 'oculto' }, PALAVRA[v]),
        quando,
      );
    }

    function blocoMissao({ missao: m, frentes, encerrados }: ReturnType<typeof montar>[number]) {
      const n = quantos.get(m.codigo) ?? POR_VEZ;
      const resto = encerrados.length - n;
      const mais = () => {
        quantos.set(m.codigo, n + POR_VEZ);
        desenhar(...ultima);
        focar(`a ${encerrados[n].id}`); // o primeiro dos novos
      };
      const parte = (nome: string, conta: number) =>
        h('h4', { class: 'rotulo' }, `${nome} `, h('span', { class: 'quantos' }, String(conta)));
      return h(
        'section',
        null,
        h('h3', { title: m.codigo }, m.nome),
        frentes.length > 0 && parte('Frentes paradas e concluídas', frentes.length),
        frentes.map(f => linhaFrente(f, m)),
        encerrados.length > 0 && parte('Encerrados', encerrados.length),
        encerrados.slice(0, n).map(a => linhaAgente(a, m)),
        resto > 0 &&
          Pecas.botao(`Mostrar mais ${Math.min(resto, POR_VEZ)} de ${resto}`, mais, 'liso', {
            'data-k': `mais ${m.codigo}`,
          }),
      );
    }

    const focar = (chave: string) =>
      [...lista.querySelectorAll<HTMLElement>('[data-k]')].find(b => b.dataset.k === chave)?.focus();

    function desenhar(missoes: MissaoTela[], vista: string) {
      ultima = [missoes, vista];
      if (!aberto()) return;
      const grupos = montar(missoes, vista, vivo, campo.value);
      const json = JSON.stringify([grupos, [...abertas], [...quantos]]);
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      const total = grupos.reduce((n, g) => n + g.frentes.length + g.encerrados.length, 0);
      const busca = campo.value.trim();
      achados.textContent = busca ? `${total} ${total === 1 ? 'achado' : 'achados'}` : '';
      const nada = busca
        ? `Nada com "${busca}".`
        : 'Nada aqui ainda. Frente parada ou concluída e agente encerrado vêm para cá.';
      const rolagem = lista.scrollTop;
      redesenhar(lista, () =>
        lista.replaceChildren(...(total ? grupos.map(blocoMissao) : [h('p', { class: 'historico-nada' }, nada)])),
      );
      lista.scrollTop = rolagem;
    }

    quadro.addEventListener('toggle', () => {
      if (aberto()) return desenhar(...ultima);
      lista.replaceChildren(); // fechado não pesa na página
      desenhado = campo.value = achados.textContent = '';
      quantos.clear();
    });
    quadro.addEventListener('keydown', e => {
      const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!passo || e.ctrlKey || e.altKey || e.metaKey) return;
      const itens = [campo, ...lista.querySelectorAll('button')];
      itens[itens.indexOf(document.activeElement as HTMLButtonElement) + passo]?.focus();
      e.preventDefault();
    });

    return { desenhar };
  }

  return { criar, montar };
})();
