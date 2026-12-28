// Mapa do projeto: as missões lado a lado, o orquestrador de cada uma e os ajudantes abaixo dele, com o detalhe ao lado.
// Script comum (sem import), depois de agentes.js e pecas.js; os estilos estão em mapa.css.

interface AvulsoMapa {
  id: string;
  tipo: AvulsoTela['tipo'];
  titulo: string;
  missao: string; // '' = sem missão
  vivo: boolean;
}
type EstadoMapa = import('../comum/ipc').EstadoTela & { avulsos?: AvulsoMapa[] };
interface AcoesMapa {
  /** A tela tem o processo do agente de pé. */
  vivo(id: string): boolean;
  /** id null: só mostrar a missão. */
  ir(missao: string, id: string | null): void;
  irAvulso(id: string, missao: string): void;
}
interface GrupoMapa {
  id: string; // 'm:M1'; 'm:' é o "Sem missão"
  missao: MissaoTela | null;
  orquestrador: AgenteTela | null;
  ajudantes: AgenteTela[];
  avulsos: AvulsoMapa[];
}
interface PosMapa {
  id: string;
  pai: string | null;
  x: number;
  y: number;
}

// tamanhos em px com zoom 1; MAPA_W e MAPA_H valem também no mapa.css
const MAPA_W = 224;
const MAPA_H = 72;
const MAPA_TRONCO = 20; // do tronco de uma coluna até os nós dela
const MAPA_VAO = 12;
const MAPA_NIVEL = 40;
const MAPA_ENTRE = 64; // entre missões

/**
 * O que o mapa mostra, na ordem do estado (nada é reordenado por situação). Escondidos: ajudantes encerrados e avulsos
 * parados; o orquestrador atual e `manter` (o selecionado) ficam.
 */
function gruposMapa(e: EstadoMapa, esconder: boolean, vivo: (id: string) => boolean, manter = '') {
  let escondidos = 0;
  const fica = (id: string, encerrado: boolean) => {
    if (!esconder || !encerrado || id === manter) return true;
    escondidos++;
    return false;
  };
  const avulsos = (e.avulsos ?? []).filter(v => fica(v.id, !v.vivo));
  const grupos: GrupoMapa[] = e.missoes.map(m => {
    const orquestrador = m.agentes.find(orquestradorAtual) ?? null;
    return {
      id: `m:${m.codigo}`,
      missao: m,
      orquestrador,
      ajudantes: m.agentes.filter(a => a.papel === 'ajudante' && fica(a.id, estaEncerrado(a, vivo(a.id)))),
      avulsos: avulsos.filter(v => v.missao === m.codigo),
    };
  });
  const soltos = avulsos.filter(v => !e.missoes.some(m => m.codigo === v.missao));
  if (soltos.length) grupos.push({ id: 'm:', missao: null, orquestrador: null, ajudantes: [], avulsos: soltos });
  return { grupos, escondidos };
}

/** Posição de cada nó e o caminho SVG das ligações. Pura. */
function arrumarMapa(grupos: GrupoMapa[]) {
  const nos: PosMapa[] = [];
  let linhas = '';
  let esquerda = 0;
  let altura = 0;
  const por = (id: string, pai: string | null, x: number, y: number) => {
    nos.push({ id, pai, x, y });
    altura = Math.max(altura, y + MAPA_H);
  };
  // pai embaixo (cx, base) -> uma coluna: desce pelo tronco em x e entra em cada nó pela esquerda
  const coluna = (cx: number, base: number, x: number, ys: number[]) => {
    const tronco = x + MAPA_TRONCO / 2;
    linhas += `M${cx} ${base}V${base + MAPA_NIVEL / 2}H${tronco}V${ys[ys.length - 1] + MAPA_H / 2}`;
    for (const y of ys) linhas += `M${tronco} ${y + MAPA_H / 2}H${x + MAPA_TRONCO}`;
  };
  for (const g of grupos) {
    const n = g.ajudantes.length;
    // até 4 lado a lado; muita gente abre em 6 colunas. Preenche por linha: quem chega não move os outros.
    const colunas = Math.min(n, n > 24 ? 6 : 4);
    const passo = MAPA_TRONCO + MAPA_W + MAPA_VAO;
    const bloco = Math.max(colunas * passo - MAPA_VAO, g.orquestrador ? MAPA_W : 0);
    const larguraAvulsos = g.avulsos.length ? MAPA_TRONCO + MAPA_W : 0;
    const conteudo = bloco + (bloco && larguraAvulsos ? MAPA_VAO : 0) + larguraAvulsos;
    const largura = Math.max(MAPA_W, conteudo);
    const meio = esquerda + largura / 2;
    let x = esquerda + (largura - conteudo) / 2;
    const y1 = MAPA_H + MAPA_NIVEL;
    por(g.id, null, meio - MAPA_W / 2, 0);

    let pai = g.id;
    let cx = meio;
    let base = MAPA_H;
    let topo = y1;
    if (g.orquestrador) {
      pai = g.orquestrador.id;
      cx = x + bloco / 2;
      por(pai, g.id, cx - MAPA_W / 2, y1);
      linhas += `M${meio} ${MAPA_H}V${MAPA_H + MAPA_NIVEL / 2}H${cx}V${y1}`;
      base = y1 + MAPA_H;
      topo = base + MAPA_NIVEL;
    }
    const sobra = bloco - (colunas * passo - MAPA_VAO); // um só ajudante é mais estreito que o orquestrador
    const ys: number[][] = [];
    g.ajudantes.forEach((a, i) => {
      const c = i % colunas;
      const y = topo + Math.floor(i / colunas) * (MAPA_H + MAPA_VAO);
      por(a.id, pai, x + sobra / 2 + c * passo + MAPA_TRONCO, y);
      (ys[c] ??= []).push(y);
    });
    ys.forEach((v, c) => coluna(cx, base, x + sobra / 2 + c * passo, v));

    if (g.avulsos.length) {
      if (bloco) x += bloco + MAPA_VAO;
      const va = g.avulsos.map((v, i) => {
        const y = y1 + i * (MAPA_H + MAPA_VAO);
        por(v.id, g.id, x + MAPA_TRONCO, y);
        return y;
      });
      coluna(meio, MAPA_H, x, va);
    }
    esquerda += largura + MAPA_ENTRE;
  }
  return { nos, linhas, largura: Math.max(0, esquerda - MAPA_ENTRE), altura };
}

/**
 * Para onde a seta leva: esquerda e direita, o irmão anterior e o seguinte; cima, o irmão de cima ou o pai; baixo, o
 * irmão de baixo ou o primeiro filho. Pura.
 */
function vizinhoMapa(nos: PosMapa[], id: string, tecla: string): string | null {
  const de = nos.find(n => n.id === id);
  if (!de) return null;
  const irmaos = nos.filter(n => n.pai === de.pai);
  const i = irmaos.indexOf(de);
  if (tecla === 'ArrowLeft') return irmaos[i - 1]?.id ?? null;
  if (tecla === 'ArrowRight') return irmaos[i + 1]?.id ?? null;
  const naColuna = irmaos.filter(n => n.x === de.x);
  const j = naColuna.indexOf(de);
  if (tecla === 'ArrowUp') return naColuna[j - 1]?.id ?? de.pai;
  if (tecla === 'ArrowDown') return naColuna[j + 1]?.id ?? nos.find(n => n.pai === de.id)?.id ?? null;
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
const Mapa = {
  criar(raiz: HTMLElement, acoes: AcoesMapa) {
    const CHAVE = 'compasso.mapa';
    const ZOOM_MIN = 0.1;
    const ZOOM_MAX = 2;
    const ZOOM_LEGIVEL = 0.75; // a primeira abertura não encolhe mais que isto
    const h = Pecas.h;
    const guardado: { camera?: { x: number; y: number; z: number }; esconder?: boolean; sel?: string } = JSON.parse(
      window.sessionStorage.getItem(CHAVE) ?? '{}',
    );
    let camera = guardado.camera ?? null; // null: ainda não se ajustou à tela
    let esconder = guardado.esconder ?? true;
    let sel = guardado.sel ?? '';
    let estado: EstadoMapa | undefined;
    let grupos: GrupoMapa[] = [];
    let desenho = arrumarMapa([]);
    let desenhado = '';
    let redesenhando = false;

    const titulo = h('h1', { class: 'mapa-titulo' });
    const conta = h('span', { class: 'mapa-fraco' });
    const chave = Pecas.chave('Esconder encerrados', esconder, ligado => {
      esconder = ligado;
      salvar();
      montar();
    });
    const chaveNome = chave.querySelector('label')!;
    const mundo = h('div', { class: 'mapa-mundo' });
    const tela = h(
      'div',
      { class: 'mapa-tela', role: 'group', 'aria-label': 'Árvore. As setas andam entre os nós.' },
      mundo,
    );
    const vazio = h('p', { class: 'mapa-vazio' }, 'Nenhuma missão ainda.');
    const porcento = h('span', { class: 'mapa-porcento', 'aria-live': 'polite' });
    const meio = () => [tela.clientWidth / 2, tela.clientHeight / 2] as const;
    const zoom = h(
      'div',
      { class: 'mapa-zoom' },
      Pecas.botaoIcone('menosZoom', 'Diminuir o zoom', () => aproximar(1 / 1.25, ...meio())),
      porcento,
      Pecas.botaoIcone('maisZoom', 'Aumentar o zoom', () => aproximar(1.25, ...meio())),
      Pecas.botaoIcone('ajustar', 'Ajustar à tela', () => ajustar(ZOOM_MIN)),
    );
    const detalhe = h('aside', { class: 'mapa-detalhe', 'aria-label': 'Detalhes' });
    raiz.classList.add('mapa', 'p-tela');
    raiz.replaceChildren(
      h('header', { class: 'mapa-topo' }, titulo, conta, chave),
      h('div', { class: 'mapa-corpo' }, h('div', { class: 'mapa-area' }, tela, vazio, zoom), detalhe),
    );

    function salvar() {
      window.sessionStorage.setItem(CHAVE, JSON.stringify({ camera, esconder, sel }));
    }

    let parou: ReturnType<typeof setTimeout>;
    function mover() {
      if (!camera) return;
      // camada própria só durante o movimento: sem ela cada quadro repinta os nós; ligada sempre, o texto borra no zoom
      mundo.classList.add('mexendo');
      clearTimeout(parou);
      parou = setTimeout(() => mundo.classList.remove('mexendo'), 250);
      mundo.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})`;
      tela.style.backgroundPosition = `${camera.x}px ${camera.y}px`;
      porcento.textContent = `${Math.round(camera.z * 100)}%`;
      salvar();
    }
    function aproximar(fator: number, px: number, py: number) {
      if (!camera) return;
      const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, camera.z * fator));
      const f = z / camera.z;
      camera = { x: px - (px - camera.x) * f, y: py - (py - camera.y) * f, z };
      mover();
    }
    /** minimo: o menor zoom aceito. Se a árvore não couber nele, a missão atual fica no meio. */
    function ajustar(minimo: number) {
      const [w, alt] = [tela.clientWidth, tela.clientHeight];
      if (!w || !alt || !desenho.nos.length) return;
      const z = Math.max(minimo, Math.min(1, (w - 48) / desenho.largura, (alt - 96) / desenho.altura));
      const atual = desenho.nos.find(n => n.id === grupos.find(g => g.missao?.atual)?.id);
      const cabe = desenho.largura * z <= w - 48;
      const x = cabe || !atual ? (w - desenho.largura * z) / 2 : Math.min(24, w / 2 - (atual.x + MAPA_W / 2) * z);
      camera = { x, y: 24, z };
      mover();
    }
    /** Só para o teclado: traz o nó para dentro da tela. */
    function mostrarNo(id: string) {
      const p = desenho.nos.find(n => n.id === id);
      if (!p || !camera) return;
      const eixo = (ini: number, lado: number, total: number) =>
        ini < 16 ? 16 - ini : ini + lado > total - 16 ? total - 16 - ini - lado : 0;
      camera.x += eixo(camera.x + p.x * camera.z, MAPA_W * camera.z, tela.clientWidth);
      camera.y += eixo(camera.y + p.y * camera.z, MAPA_H * camera.z, tela.clientHeight);
      mover();
    }

    const botaoDe = (id: string) => [...mundo.querySelectorAll('button')].find(b => b.dataset.k === id);
    function selecionar(id: string) {
      if (id === sel) return;
      sel = id;
      salvar();
      marcar();
      desenharDetalhe();
    }
    /** Um nó só entra no Tab: o selecionado, ou o primeiro. */
    function marcar() {
      const botoes = [...mundo.querySelectorAll('button')];
      const atual = botoes.find(b => b.dataset.k === sel);
      for (const b of botoes) {
        b.tabIndex = b === (atual ?? botoes[0]) ? 0 : -1;
        if (b === atual) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      }
    }

    const grupoDe = (id: string) =>
      grupos.find(
        g => g.id === id || g.orquestrador?.id === id || [...g.ajudantes, ...g.avulsos].some(x => x.id === id),
      );
    function abrir(id: string) {
      const g = grupoDe(id);
      if (!g) return;
      const avulso = g.avulsos.find(v => v.id === id);
      if (avulso) {
        if (avulso.vivo) acoes.irAvulso(id, g.missao?.codigo ?? '');
      } else if (g.missao) acoes.ir(g.missao.codigo, id === g.id ? null : id);
    }

    const tempoDe = (desde: string, ha = false) => {
      const el = h('span', { class: 'tempo' });
      if (ha) el.dataset.ha = '1'; // "há 4 min"
      porTempo(el, desde);
      return el;
    };
    const nomeGrupo = (g: GrupoMapa) => g.missao?.nome ?? 'Sem missão';
    function conteudoNo(g: GrupoMapa, id: string): { classe: string; linhas: HTMLElement[][] } {
      const texto = (t: string, classe = '') => h('span', { class: classe }, t);
      if (id === g.id) {
        if (!g.missao)
          return { classe: 'mapa-missao', linhas: [[texto(nomeGrupo(g), 'nome')], [texto('terminais avulsos')]] };
        const r = resumoMissao(g.missao, acoes.vivo);
        const selo = r.selo as '' | 'precisa' | 'falhou';
        return {
          classe: `mapa-missao mapa-${selo || 'normal'}`,
          linhas: [
            [texto(r.codigo, 'codigo'), texto(r.nome, 'nome')],
            [
              texto(g.missao.aberta ? '' : 'fechada'),
              texto(`${r.abertos} ${r.abertos === 1 ? 'aberto' : 'abertos'}`),
              texto(r.naFila ? `${r.naFila} na fila` : ''),
              ...(selo ? [icone(selo, 12, `sit-${selo}`), texto(PALAVRA[selo], `sit-${selo}`)] : []),
            ],
          ],
        };
      }
      const avulso = g.avulsos.find(v => v.id === id);
      if (avulso)
        return {
          classe: `mapa-avulso mapa-${avulso.vivo ? 'normal' : 'encerrado'}`,
          linhas: [
            [Pecas.icone(avulso.tipo, 14), texto(avulso.titulo, 'nome')],
            [texto('avulso'), texto(avulso.vivo ? 'aberto' : PALAVRA.encerrado)],
          ],
        };
      // a pergunta aberta da missão é do orquestrador, mesmo que ele siga trabalhando
      const a = comPergunta(
        g.missao!,
        g.orquestrador?.id === id ? g.orquestrador : g.ajudantes.find(x => x.id === id)!,
      );
      const v = visual(a);
      // parado no limite ou com pergunta aberta, o cartão não tem lugar para o modelo
      const volta = v === 'limite' ? textoVolta(a.limite!.volta) : '';
      const p = a.papel === 'orquestrador' ? perguntasAbertas(g.missao!) : null;
      return {
        classe: `mapa-${a.papel} mapa-${v}`,
        linhas: [
          [
            ...(orquestradorAtual(a) ? [icone('orquestrador', 14, 'agulha')] : []),
            texto(a.codigo, 'codigo'),
            texto(nomeAgente(a), 'nome'),
          ],
          [
            icone(v, 12, `sit-${v}`),
            texto(volta ? `limite: ${volta}` : PALAVRA[v], `sit-${v}`),
            ...(p ? [texto(p.quantas, 'sit-precisa')] : []),
            ...(a.limite ? [] : [texto(p ? '' : a.modelo, 'nome'), tempoDe(a.desde)]),
          ],
        ],
      };
    }

    function falaPergunta(p: MissaoTela['perguntas'][number], m: MissaoTela) {
      const quando = h('span', { class: 'mapa-fraco' });
      porSituacao(quando, p);
      const frente = p.frente && h('b', null, `${p.frente} · `);
      return h('div', { class: 'mapa-fala' }, frente, `${p.texto} `, quando, p.tipo && PerguntaOk.botoes(m, p, 'mapa'));
    }

    function desenharDetalhe() {
      redesenhar(detalhe, () => detalhe.replaceChildren(...conteudoDetalhe()));
    }
    function conteudoDetalhe(): HTMLElement[] {
      const g = grupoDe(sel);
      if (!g)
        return [
          h('p', { class: 'mapa-fraco' }, 'Selecione uma missão ou um agente para ver os detalhes.'),
          h('p', { class: 'mapa-fraco' }, 'Setas andam, Enter abre. Arraste para mover; Ctrl + roda dá zoom.'),
        ];
      const rotulo = (t: string) => h('p', { class: 'mapa-fraco' }, t);
      const tabela = (...pares: [string, string | number | HTMLElement][]) =>
        h(
          'dl',
          { class: 'mapa-tabela' },
          pares.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
        );
      const acao = (texto: string) => Pecas.botao(texto, () => abrir(sel), 'forte', { 'data-k': 'acao' });
      const cabeca = (tipo: string, nome: string) => [rotulo(tipo), h('h2', null, nome)];

      const avulso = g.avulsos.find(v => v.id === sel);
      if (avulso)
        return [
          ...cabeca('Terminal avulso', avulso.titulo),
          tabela(['Situação', avulso.vivo ? 'aberto' : PALAVRA.encerrado], ['Missão', nomeGrupo(g)]),
          ...(avulso.vivo ? [acao('Ir para o painel')] : []),
        ];

      const m = g.missao;
      if (sel === g.id) {
        if (!m) return [...cabeca('Sem missão', 'Terminais fora de missão'), tabela(['Avulsos', g.avulsos.length])];
        const ajudantes = m.agentes.filter(a => a.papel === 'ajudante');
        const irAte = (id: string, texto: string) =>
          Pecas.botao(
            texto,
            () => {
              selecionar(id);
              mostrarNo(id);
              botaoDe(id)?.focus({ preventScroll: true });
            },
            '',
            { 'data-k': `p-${id}` },
          );
        const precisam = m.agentes.filter(a => a.precisa).map(a => irAte(a.id, `${a.codigo} ${nomeAgente(a)}`));
        const p = perguntasAbertas(m);
        if (p?.orq && !p.orq.precisa) precisam.push(irAte(p.orq.id, `${p.orq.codigo}: ${p.quantas}`));
        const { naFila, abertos } = resumoMissao(m, acoes.vivo);
        const { abertas, guardadas } = montarFrentes(m.frentes);
        const frentes = [...abertas, ...guardadas].map(f =>
          h('li', null, `${f.codigo} ${f.nome}: ${f.feitas} de ${f.total} etapas feitas${f.parada ? ' (parada)' : ''}`),
        );
        const interrompidos = ajudantes.filter(a => visual(a) === 'interrompido').length;
        return [
          ...cabeca(`Missão ${m.codigo}${m.aberta ? '' : ', fechada'}`, m.nome),
          tabela(
            ['Abertos', abertos],
            ...(naFila ? [['Na fila', naFila] as [string, number]] : []),
            ['Entregaram', ajudantes.filter(a => visual(a) === 'entregou').length],
            ['Falharam', ajudantes.filter(a => visual(a) === 'falhou').length],
            ...(interrompidos ? [['Interrompidos', interrompidos] as [string, number]] : []),
          ),
          ...(precisam.length ? [h('h3', null, 'Precisam de você'), ...precisam] : []),
          ...(frentes.length ? [h('h3', null, 'Frentes'), h('ul', null, frentes)] : []),
          acao('Abrir a missão'),
        ];
      }

      const a = g.orquestrador?.id === sel ? g.orquestrador : g.ajudantes.find(x => x.id === sel)!;
      const chamando = comPergunta(m!, a); // a fala abaixo é a do próprio agente: as perguntas têm a lista delas
      const v = visual(chamando);
      const anteriores = a.papel === 'orquestrador' ? m!.agentes.filter(x => x.anterior) : [];
      const fala =
        a.precisa && a.pergunta ? ['Pergunta', a.pergunta] : a.resumo ? ['Resumo da entrega', a.resumo] : null;
      const perguntas = a.papel === 'orquestrador' ? m!.perguntas.filter(p => !p.por) : [];
      return [
        ...cabeca(`${a.papel === 'orquestrador' ? 'Orquestrador' : 'Ajudante'} ${a.codigo}`, nomeAgente(a)),
        tabela(
          ['Tarefa', a.task ?? 'sem task'],
          ['Situação', PALAVRA[v]],
          ...(v === 'fila' ? [['Espera', lugarFila(a)] as [string, string]] : []),
          ...(v === 'fila' && a.fila!.porque ? [['Por quê', a.fila!.porque] as [string, string]] : []),
          ...(v === 'nao-abriu' ? [['Motivo', motivoSaida(a)] as [string, string]] : []),
          ...(a.limite
            ? [['Limite', textoVolta(a.limite.volta) || 'não se sabe quando volta'] as [string, string]]
            : [
                ['Desde', chamando.desde ? tempoDe(chamando.desde, true) : 'não se sabe'] as [
                  string,
                  string | HTMLElement,
                ],
              ]),
          ['IA', h('span', { class: 'marca-nome' }, marcaComNome(iaDoAgente(a)))],
          ['Modelo', modeloEsforco(a) || 'não informado'],
          ...(a.escolha ? [['Escolha', a.escolha] as [string, string]] : []),
          ['Missão', nomeGrupo(g)],
        ),
        ...(fala ? [h('h3', null, fala[0]), h('p', { class: 'mapa-fala' }, fala[1])] : []),
        ...(perguntas.length ? [h('h3', null, 'Perguntas abertas'), ...perguntas.map(p => falaPergunta(p, m!))] : []),
        ...(anteriores.length
          ? [h('h3', null, 'Orquestradores anteriores'), rotulo(anteriores.map(x => x.codigo).join(', '))]
          : []),
        // quem nunca abriu não tem painel nem conversa
        ...(v === 'nao-abriu'
          ? []
          : [
              acao(
                v === 'fila'
                  ? 'Ver a espera'
                  : v === 'interrompido'
                    ? 'Retomar'
                    : a.pausado
                      ? 'Ver o painel'
                      : acoes.vivo(a.id)
                        ? 'Ir para o painel'
                        : 'Reabrir a conversa',
              ),
            ]),
      ];
    }

    function montar() {
      // escondido (o dono está nos terminais) não desenha: o ResizeObserver chama de novo quando aparecer
      if (!estado || !raiz.getClientRects().length) return;
      const visto = gruposMapa(estado, esconder, acoes.vivo, sel);
      const vivos = estado.missoes.flatMap(m => m.agentes.map(a => acoes.vivo(a.id)));
      const assinatura = JSON.stringify([estado, esconder, vivos]);
      if (assinatura === desenhado) return;
      desenhado = assinatura;

      grupos = visto.grupos;
      desenho = arrumarMapa(grupos);

      titulo.textContent = `Mapa de ${estado.projeto}`;
      const n = estado.missoes.length;
      conta.textContent = `${n} ${n === 1 ? 'missão' : 'missões'}`;
      const escondidos = gruposMapa(estado, true, acoes.vivo).escondidos;
      chaveNome.textContent = `Esconder encerrados (${escondidos})`;
      vazio.hidden = desenho.nos.length > 0;

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('width', String(desenho.largura));
      svg.setAttribute('height', String(desenho.altura));
      const caminho = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      caminho.setAttribute('d', desenho.linhas);
      svg.append(caminho);

      const botoes = desenho.nos.map(p => {
        const { classe, linhas } = conteudoNo(grupoDe(p.id)!, p.id);
        const b = h(
          'button',
          { type: 'button', class: `mapa-no ${classe}`, 'data-k': p.id },
          linhas.map(l => h('span', { class: 'mapa-linha' }, l)),
        );
        b.style.left = `${p.x}px`;
        b.style.top = `${p.y}px`;
        // o nome do avulso nunca é cortado, e repetido o leitor de tela diria a IA duas vezes
        if (!classe.startsWith('mapa-avulso'))
          b.title = linhas[0]
            .map(x => x.textContent)
            .join(' ')
            .trim();
        const espera = estado!.missoes.flatMap(m => m.agentes).find(a => a.id === p.id && visual(a) === 'fila');
        if (espera) b.title += `\n${lugarFila(espera)}`;
        b.onclick = () => {
          b.focus({ preventScroll: true });
          selecionar(p.id);
        };
        b.onfocus = () => {
          selecionar(p.id);
          if (!redesenhando && b.matches(':focus-visible')) mostrarNo(p.id);
        };
        b.onkeydown = e => {
          if (e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            selecionar(p.id);
            abrir(p.id);
          } else if (e.key.startsWith('Arrow')) {
            e.preventDefault();
            const para = vizinhoMapa(desenho.nos, p.id, e.key);
            if (para) botaoDe(para)?.focus({ preventScroll: true });
          }
        };
        return b;
      });

      redesenhando = true;
      redesenhar(mundo, () => mundo.replaceChildren(svg, ...botoes));
      redesenhando = false;
      marcar();
      desenharDetalhe();
      if (camera) mover();
      else ajustar(ZOOM_LEGIVEL);
    }

    // o foco não pode roubar o clique nem começar seleção de texto: arrastar começa em qualquer lugar
    tela.onmousedown = e => e.preventDefault();
    let arrasto: { px: number; py: number; x: number; y: number; andou: boolean } | null = null;
    tela.onpointerdown = e => {
      if (camera && e.button < 2) arrasto = { px: e.clientX, py: e.clientY, x: camera.x, y: camera.y, andou: false };
    };
    tela.onpointermove = e => {
      if (!arrasto || !camera) return;
      if (!e.buttons) return void (arrasto = null); // soltou fora da janela
      const [dx, dy] = [e.clientX - arrasto.px, e.clientY - arrasto.py];
      if (!arrasto.andou && Math.hypot(dx, dy) < 5) return;
      if (!arrasto.andou) tela.setPointerCapture(e.pointerId); // o clique deixa de ir para o nó
      arrasto.andou = true;
      camera = { ...camera, x: arrasto.x + dx, y: arrasto.y + dy };
      mover();
    };
    tela.onpointerup = tela.onpointercancel = () => (arrasto = null);
    tela.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        if (!camera) return;
        if (e.ctrlKey) {
          const r = tela.getBoundingClientRect();
          return aproximar(Math.exp(-e.deltaY * 0.002), e.clientX - r.left, e.clientY - r.top);
        }
        const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
        camera = { ...camera, x: camera.x - dx, y: camera.y - dy };
        mover();
      },
      { passive: false },
    );
    new ResizeObserver(() => {
      montar();
      if (!camera) ajustar(ZOOM_LEGIVEL);
    }).observe(tela);
    mover();

    return {
      desenhar(e: EstadoMapa) {
        estado = e;
        montar();
      },
    };
  },
};
