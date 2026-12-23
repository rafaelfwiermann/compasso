// Lateral: quem precisa do dono, as missões e os agentes da que está à vista. Script comum (sem import), depois de
// agentes.js; os estilos estão em lateral.css.

/**
 * O que o clique na lateral faz. a: null na linha da missao. painel: o processo do painel que a tela tem para o agente
 * (null: nao ha painel). 'fila': ainda não abriu, mostrar o que ele espera. 'nao-abriu': não há conversa, só dizer. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function decidirClique(
  a: AgenteTela | null,
  painel: 'vivo' | 'saiu' | null,
): 'missao' | 'focar' | 'abrirMissao' | 'reabrir' | 'historico' | 'fila' | 'nao-abriu' {
  if (!a) return 'missao';
  if (a.anterior) return 'historico';
  if (a.fila && a.situacao === 'abrindo') return 'fila';
  if (a.naoAbriu) return 'nao-abriu';
  if (painel === 'vivo' && a.situacao !== 'encerrado') return 'focar';
  // sem painel e rodando: ainda vai abrir, ou roda fora do app
  if (painel === null && (a.situacao === 'abrindo' || a.situacao === 'trabalhando')) return 'missao';
  return a.papel === 'orquestrador' ? 'abrirMissao' : 'reabrir';
}

/**
 * Pedidos de abertura sem resposta: repetir o clique não manda outro. A chave é o id do ajudante, o código da missão
 * (orquestrador) ou o nome da missão nova.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function criarPedidos(prazoMs = 30000) {
  const pendentes = new Map<string, { prazo: ReturnType<typeof setTimeout>; comAba: boolean }>();
  const soltar = (chave: string) => {
    clearTimeout(pendentes.get(chave)?.prazo);
    pendentes.delete(chave);
  };
  return {
    pedir(chave: string, mandar: () => void) {
      if (pendentes.has(chave)) return;
      // shortcut: agente que cai antes de a árvore o mostrar de pé só libera o clique por tempo
      pendentes.set(chave, { prazo: setTimeout(() => pendentes.delete(chave), prazoMs), comAba: false });
      mandar();
    },
    soltar,
    soltarTudo: () => [...pendentes.keys()].forEach(soltar),
    /** A aba chegou: true só na primeira de um pedido. Não solta, a árvore ainda pode mostrar o agente fechado. */
    aba(chave: string): boolean {
      const p = pendentes.get(chave);
      if (!p || p.comAba) return false;
      return (p.comAba = true);
    },
    /** Solta o que a árvore já mostra de pé. saiu: o painel que a tela tem para o id é de um processo acabado. */
    estado(e: import('../comum/ipc').EstadoTela, saiu: (id: string) => boolean) {
      for (const m of e.missoes) {
        const orq = m.agentes.find(a => a.papel === 'orquestrador' && !a.anterior);
        if (m.aberta && !(orq && saiu(orq.id))) soltar(m.codigo);
        // reaberto: a situação pode seguir sendo a da task ('entregou', 'travou')
        for (const a of m.agentes)
          if ((a.reaberto || a.situacao === 'abrindo' || a.situacao === 'trabalhando') && !saiu(a.id)) soltar(a.id);
      }
    },
  };
}

/** Ícone e cor de cada situação de etapa; os traços são os dos agentes. 'conferir' é a vez do orquestrador. */
const ETAPAS: Record<EtapaTela['situacao'], [Traco, string]> = {
  'a fazer': ['abrindo', 'sit-abrindo'],
  andando: ['trabalhando', 'sit-trabalhando'],
  travou: ['falhou', 'sit-falhou'],
  'esperando você': ['precisa', 'sit-precisa'],
  conferir: ['orquestrador', 'sit-trabalhando'],
  feita: ['entregou', 'sit-entregou'],
  cancelada: ['encerrado', 'sit-encerrado'],
};
/** Etapas em que o clique vai ao painel de quem está nela. */
const VAI: EtapaTela['situacao'][] = ['andando', 'travou', 'esperando você'];

const Lateral = {
  /**
   * aoEscolher recebe o código da missão e o id do agente clicado (null: a própria missão; 'M0': sem missão);
   * aoAmpliar, o do duplo clique; aoFechar, o × de um avulso. vivo: a tela tem o processo do agente de pé.
   */
  criar(
    raiz: HTMLElement,
    vivo: (id: string) => boolean,
    aoEscolher: (missao: string, id: string | null) => void,
    aoAmpliar: (id: string) => void,
    aoFechar: (id: string) => void,
  ) {
    const CHAVE = 'compasso.lateral.recolhida';
    let recolhida = window.localStorage.getItem(CHAVE) === '1';
    let encerradosAbertos = false;
    // frentes (e o grupo das guardadas) abertas: voltam depois da recarga
    const CHAVE_FRENTES = 'compasso.lateral.frentes';
    const abertas = new Set<string>(JSON.parse(window.sessionStorage.getItem(CHAVE_FRENTES) ?? '[]'));
    let selecionado = '';
    let desenhado = '';
    let ultima: Parameters<typeof desenhar> | undefined;
    raiz.classList.add('lateral');
    raiz.classList.toggle('recolhida', recolhida);
    const rolo = raiz.appendChild(novo('div', 'lateral-rolo'));

    function botao(classe: string, chave: string, ...filhos: HTMLElement[]) {
      const b = novo('button', classe);
      b.type = 'button';
      b.dataset.k = chave;
      b.append(...filhos);
      return b;
    }

    function codigoDe(a: AgenteTela) {
      const el = novo('span', 'codigo', a.codigo);
      if (orquestradorAtual(a)) el.prepend(icone('orquestrador', 14, 'agulha'));
      return el;
    }

    function linhaAgente(a: AgenteTela, missao: string, em = '', extra = '') {
      const v = visual(a);
      // na fila, o lugar fica onde fica o tempo: a linha a menos conta na lateral estreita
      const palavra = v === 'nao-abriu' ? PALAVRA[v] : ''; // quem nunca abriu não tem há quanto tempo
      const quando = novo('span', 'tempo', v === 'fila' ? posicaoFila(a) : palavra);
      // parado no limite, a hora da volta fica onde fica o tempo
      if (a.limite?.volta) porVolta(quando, a.limite.volta);
      else if (v !== 'fila' && !palavra) porTempo(quando, a.desde);
      const b = botao(
        `agente ${extra}`,
        a.id,
        icone(v, 14, `sit-${v}`),
        novo('span', 'oculto', `${PALAVRA[v]} `),
        codigoDe(a),
        quando,
        novo('span', 'nome', nomeAgente(a)),
      );
      if (em) b.append(novo('span', 'nome em', `em ${em}`));
      if (v === 'fila') b.append(linhaEspera(a));
      if (v === 'limite') {
        const espera = b.appendChild(novo('span', 'espera', PALAVRA.limite));
        espera.setAttribute('aria-hidden', 'true'); // o leitor de tela já a disse, antes do código
      }
      if (a.precisa && a.pergunta) b.append(novo('span', 'pergunta', a.pergunta));
      b.dataset.id = a.id;
      b.dataset.missao = missao;
      b.title = [a.task ?? a.papel, a.modelo, a.anterior && 'histórico'].filter(Boolean).join(', ');
      if (a.precisa && a.pergunta) b.title += `\n${a.pergunta}`; // o cartão corta em 5 linhas
      if (v === 'fila') b.title += `\n${lugarFila(a)}`;
      if (v === 'nao-abriu') b.title += `\n${PALAVRA[v]}: ${motivoSaida(a)}`;
      if (a.limite) b.title += `\n${situacaoAgente(a)}`;
      return b;
    }

    /** O motivo; quem passou do tempo do aviso diz também há quanto, ainda sem amarelo. */
    function linhaEspera(a: AgenteTela) {
      const el = novo('span', 'espera', motivoFila(a));
      if (!a.fila!.demorou) return el;
      const ha = novo('span', '');
      ha.dataset.ha = '1';
      porTempo(ha, a.desde);
      el.append(' ', ha);
      return el;
    }

    /** Terminal avulso: clicar mostra o painel; o × fecha. */
    function linhaAvulso(v: AvulsoTela, missao: string) {
      const b = botao(
        'agente avulso',
        v.id,
        Pecas.icone(v.tipo, 14),
        novo('span', 'codigo', v.id.toUpperCase()),
        novo('span', 'tempo', v.vivo ? '' : 'saiu'),
        novo('span', 'nome', v.titulo),
      );
      // igual ao texto do botão: diferente, o leitor de tela diria a IA duas vezes
      b.title = [v.id.toUpperCase(), !v.vivo && 'saiu', v.titulo].filter(Boolean).join(' ');
      b.dataset.id = v.id;
      b.dataset.missao = missao;
      const x = botao('botao-icone avulso-fechar', `x ${v.id}`, icone('fechar', 12));
      x.title = `Fechar ${v.titulo}`;
      x.setAttribute('aria-label', x.title);
      x.dataset.fechar = v.id;
      const caixa = novo('div', v.vivo ? 'avulso-linha' : 'avulso-linha saiu');
      caixa.append(b, x);
      return caixa;
    }

    function linhaPerguntas(p: NonNullable<ReturnType<typeof perguntasAbertas>>, em: string) {
      const b = botao(
        'agente perguntas',
        `p ${p.missao}`,
        icone('precisa', 14, 'sit-precisa'),
        novo('span', 'oculto', `${PALAVRA.precisa} `),
        p.orq ? codigoDe(p.orq) : novo('span', 'codigo', p.missao),
      );
      juntarPerguntas(b, p);
      if (em) b.append(novo('span', 'nome em', `em ${em}`));
      if (p.orq) b.dataset.id = p.orq.id;
      b.dataset.missao = p.missao;
      b.title = p.texto;
      return b;
    }

    function juntarPerguntas(b: HTMLElement, p: NonNullable<ReturnType<typeof perguntasAbertas>>) {
      b.append(novo('span', 'nome', p.quantas));
      if (!p.vence) return;
      const quando = novo('span', 'nome');
      porPrazo(quando, p.vence);
      b.append(quando);
    }

    function dobra(classe: string, chave: string, nome: string, quantos: string, selo: '' | 'precisa' | 'falhou' = '') {
      const b = botao(classe, chave, icone('seta', 12, 'seta'), novo('span', 'nome', nome));
      if (selo) b.append(icone(selo, 12, `sit-${selo}`));
      const n = novo('span', 'quantos', quantos);
      n.setAttribute('aria-hidden', 'true');
      b.append(n);
      b.dataset.abre = chave;
      b.setAttribute('aria-expanded', String(abertas.has(chave)));
      return b;
    }

    function linhaEtapa(e: EtapaTela, m: MissaoTela) {
      const [traco, cor] = ETAPAS[e.situacao];
      const quem = VAI.includes(e.situacao) ? m.agentes.find(a => a.id === e.agente) : undefined;
      const linha = quem ? botao('etapa', `e ${m.codigo} ${e.codigo}`) : novo('div', 'etapa');
      linha.append(
        icone(traco, 12, cor),
        novo('span', 'oculto', `${e.situacao}: `),
        novo('span', 'etapa-nome', e.nome),
      );
      linha.title = `${e.codigo} ${e.nome}: ${e.situacao}`;
      if (quem) {
        linha.append(novo('span', 'codigo', quem.codigo));
        linha.dataset.id = quem.id;
        linha.dataset.missao = m.codigo;
      }
      const item = novo('li', e.situacao === 'cancelada' ? 'cancelada' : '');
      item.append(linha);
      return item;
    }

    function linhaFrente(f: ReturnType<typeof montarFrentes>['abertas'][number], m: MissaoTela) {
      const chave = `f ${m.codigo} ${f.codigo}`;
      const b = dobra('frente', chave, f.nome, `${f.feitas}/${f.total}`, f.selo);
      const frase = [
        `${f.feitas} de ${f.total} etapas feitas`,
        f.selo === 'precisa' && 'precisa de você',
        f.selo === 'falhou' && 'travou',
        f.parada && 'parada',
      ]
        .filter(Boolean)
        .join(', ');
      b.append(novo('span', 'oculto', `, ${frase}`));
      b.title = `${f.codigo} ${f.nome}: ${frase}`;
      if (!abertas.has(chave)) return [b];
      const etapas = novo('ol', 'etapas');
      etapas.append(...f.etapas.map(e => linhaEtapa(e, m)));
      return [b, etapas];
    }

    function blocoFrentes(v: ReturnType<typeof montarFrentes>, m: MissaoTela) {
      const caixa = novo('div', 'frentes');
      caixa.append(novo('h2', 'rotulo', 'Frentes'), ...v.abertas.flatMap(f => linhaFrente(f, m)));
      const n = v.guardadas.length;
      if (!n) return caixa;
      const paradas = v.guardadas.filter(f => f.parada && !f.concluida).length;
      const nome = !paradas ? 'Concluídas' : paradas === n ? 'Paradas' : 'Paradas e feitas';
      const chave = `g ${m.codigo}`;
      const b = dobra('frente guardadas', chave, nome, String(n));
      b.append(novo('span', 'oculto', `, ${n}`));
      caixa.append(b);
      if (abertas.has(chave)) {
        const dentro = caixa.appendChild(novo('div', 'guardadas-lista'));
        dentro.append(...v.guardadas.flatMap(f => linhaFrente(f, m)));
      }
      return caixa;
    }

    function linhaMissao(m: ReturnType<typeof resumoMissao>, naVista: boolean) {
      const bandeira = icone('bandeira', 14, 'bandeira');
      if (m.selo) bandeira.append(novo('span', `selo ${m.selo}`, m.selo === 'precisa' ? '?' : '×'));
      const quantos = novo('span', 'quantos', m.naFila ? `${m.abertos} · ${m.naFila} na fila` : String(m.abertos));
      const b = botao('missao', `m${m.codigo}`, bandeira, novo('span', 'nome', m.nome), quantos);
      bandeira.setAttribute('aria-hidden', 'true');
      quantos.setAttribute('aria-hidden', 'true');
      b.append(novo('span', 'oculto', `, ${m.frase}`));
      b.dataset.missao = m.codigo;
      b.title = `${m.codigo} ${m.nome}: ${m.frase}`;
      if (naVista) b.setAttribute('aria-current', 'true');
      return b;
    }

    function encerrados(lista: AgenteTela[], missao: string) {
      const b = botao(
        'encerrados',
        'encerrados',
        icone('seta', 12),
        novo('span', 'nome', 'Encerrados'),
        novo('span', 'quantos', String(lista.length)),
      );
      b.title = 'Clicar num encerrado reabre a conversa';
      b.setAttribute('aria-expanded', String(encerradosAbertos));
      return [b, ...(encerradosAbertos ? lista.map(a => linhaAgente(a, missao, '', 'fim')) : [])];
    }

    function marcar() {
      for (const b of rolo.querySelectorAll<HTMLElement>('.agente:not(.perguntas)'))
        if (b.dataset.id === selecionado) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
    }

    /** Redesenha se algo mudou: igual não redesenha, para não engolir um clique em andamento. */
    function desenhar(missoes: MissaoTela[], vista: string, avulsos: AvulsoTela[] = []) {
      ultima = [missoes, vista, avulsos];
      const v = montarLateral(missoes, vista, vivo);
      const json = JSON.stringify([v, vista, encerradosAbertos, [...abertas], avulsos]);
      if (json === desenhado) return;
      desenhado = json;
      const rolagem = rolo.scrollTop;
      redesenhar(rolo, () => {
        rolo.replaceChildren();
        if (v.precisam.length || v.perguntas.length) {
          const caixa = rolo.appendChild(novo('div', 'precisam'));
          caixa.append(novo('h2', 'rotulo', 'Precisa de você'));
          caixa.append(...v.perguntas.map(p => linhaPerguntas(p, p.em)));
          caixa.append(
            ...v.precisam.map(p => {
              const b = linhaAgente(p.a, p.missao, p.em);
              if (p.perguntas) juntarPerguntas(b, p.perguntas);
              return b;
            }),
          );
        }
        if (v.missoes.length) {
          const secao = rolo.appendChild(novo('div', 'secao'));
          secao.append(novo('h2', 'rotulo', v.missoes.length > 1 ? 'Missões' : 'Missão'));
        }
        for (const m of v.missoes) {
          rolo.append(linhaMissao(m, m.codigo === vista));
          if (m.codigo !== vista) continue;
          const ramo = rolo.appendChild(novo('div', 'ramo'));
          ramo.append(...v.agentes.map(a => linhaAgente(a, vista)));
          ramo.append(...avulsos.filter(a => a.missao === vista).map(a => linhaAvulso(a, vista)));
          if (v.frentes.abertas.length || v.frentes.guardadas.length)
            ramo.append(
              blocoFrentes(
                v.frentes,
                missoes.find(x => x.codigo === vista)!,
              ),
            );
          if (v.encerrados.length) ramo.append(...encerrados(v.encerrados, vista));
        }
        const soltos = avulsos.filter(a => !a.missao);
        if (soltos.length) {
          const linha = botao(
            'missao sem-missao',
            'mM0',
            Pecas.icone('terminal', 14),
            novo('span', 'nome', 'Sem missão'),
            novo('span', 'quantos', String(soltos.length)),
          );
          linha.dataset.missao = 'M0';
          if (vista === 'M0') linha.setAttribute('aria-current', 'true');
          rolo.append(linha);
          if (vista === 'M0') {
            const ramo = rolo.appendChild(novo('div', 'ramo'));
            ramo.append(...soltos.map(a => linhaAvulso(a, 'M0')));
          }
        }
        marcar();
      });
      rolo.scrollTop = rolagem;
    }

    rolo.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const { k, id, missao, abre, fechar } = b.dataset;
      if (fechar !== undefined) {
        if (e.detail < 2) aoFechar(fechar); // o 2º de um duplo clique cairia no × do de baixo
      } else if (k === 'encerrados') {
        encerradosAbertos = !encerradosAbertos;
        desenhar(...ultima!);
      } else if (abre !== undefined) {
        if (!abertas.delete(abre)) abertas.add(abre);
        window.sessionStorage.setItem(CHAVE_FRENTES, JSON.stringify([...abertas]));
        desenhar(...ultima!);
      }
      // detail 2 = duplo clique; o evento dblclick se perderia se o primeiro clique redesenhasse a lista
      else if (id !== undefined && e.detail === 2) aoAmpliar(id);
      else if (missao !== undefined) aoEscolher(missao, id ?? null);
    });
    rolo.addEventListener('keydown', e => {
      const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!passo || e.ctrlKey || e.altKey || e.metaKey) return;
      const itens = [...rolo.querySelectorAll('button')].filter(b => b.offsetParent);
      itens[itens.indexOf(document.activeElement as HTMLButtonElement) + passo]?.focus();
      e.preventDefault();
    });

    return {
      desenhar,
      /** Destaca o agente cujo painel esta em foco. */
      selecionar(id: string) {
        selecionado = id;
        marcar();
      },
      /** Leva o teclado para a lista. */
      focar() {
        (rolo.querySelector<HTMLElement>('.agente[aria-current]') ?? rolo.querySelector('button'))?.focus();
      },
      recolhida: () => recolhida,
      /** Recolhe ou abre a lateral. */
      alternar() {
        recolhida = !recolhida;
        window.localStorage.setItem(CHAVE, recolhida ? '1' : '0');
        raiz.classList.toggle('recolhida', recolhida);
      },
    };
  },
};
Object.assign(window, { Lateral });
