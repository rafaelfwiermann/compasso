// Os limites das contas na barra de cima: um botão com quanto já se usou de cada IA e o quadro que ele abre. As contas (o
// tempo até renovar, a janela mais apertada, perto ou no teto) são funções puras, que o aviso do sino também usa. Script
// comum (sem import), depois de pecas.js e contas-regras.js e antes de avisos-limite.js; os estilos estão em uso.css.

type UsoTela = import('../comum/uso').UsoTela;
type UsoIa = import('../comum/uso').UsoIa;
type JanelaUso = import('../comum/uso').JanelaUso;

type NivelUso = 'livre' | 'perto' | 'teto';
type TetosUso = Pick<UsoTela, 'teto5h' | 'tetoSemana'>;
type ResumoUso = NonNullable<ReturnType<typeof resumoUso>>;

const PERTO_DO_TETO = 10; // pontos
const PALAVRA_USO: Record<NivelUso, string> = { livre: 'livre', perto: 'perto do teto', teto: 'no teto' };

/** "4d", "36h", "50min"; inteiro: "4d 11h", "1h 21min". '' se não se sabe ou se já renovou. */
function tempoAteRenovar(volta: string, agora: number, inteiro = false): string {
  const min = Math.ceil((Date.parse(volta) - agora) / 60000);
  if (!(min > 0)) return '';
  const h = Math.floor(min / 60);
  if (!h) return `${min}min`;
  if (!inteiro) return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
  const [maior, resto] = h < 24 ? [`${h}h`, [min % 60, 'min']] : [`${Math.floor(h / 24)}d`, [h % 24, 'h']];
  return resto[0] ? `${maior} ${resto.join('')}` : maior;
}

const tetoDaJanela = (j: JanelaUso, t: TetosUso) => (j.nome === '5 horas' ? t.teto5h : t.tetoSemana);
const nivelUso = (usado: number, teto: number): NivelUso =>
  usado >= teto ? 'teto' : usado >= teto - PERTO_DO_TETO ? 'perto' : 'livre';
const porcento = (usado: number) => `${Math.floor(usado)}%`; // para baixo: "90%" só quando chegou lá
/** "da semana", "das 5 horas", "de 3 dias". */
const daJanela = (nome: string) =>
  nome === 'semana' ? 'da semana' : nome === '5 horas' ? 'das 5 horas' : `de ${nome}`;

const cincoHorasPrimeiro = (a: JanelaUso, b: JanelaUso) => Number(b.nome === '5 horas') - Number(a.nome === '5 horas');

/**
 * As janelas que contam para a barra e para o aviso: as da conta toda, a de 5 horas primeiro. O limite de um modelo só fica
 * no quadro, menos na IA que não tem outro (o Antigravity): aí vale o grupo mais usado de cada duração.
 */
function janelasDaConta(todas: JanelaUso[]): JanelaUso[] {
  const daConta = todas.filter(j => !j.grupo);
  const conta = new Map<string, JanelaUso>();
  for (const j of daConta.length ? daConta : todas)
    if (j.usado > (conta.get(j.nome)?.usado ?? -1)) conta.set(j.nome, j);
  return [...conta.values()].sort(cincoHorasPrimeiro);
}

/** A que tem menos folga até o teto. */
function maisApertada(janelas: JanelaUso[], tetos: TetosUso): JanelaUso | null {
  const folga = (j: JanelaUso) => tetoDaJanela(j, tetos) - j.usado;
  return janelas.length ? janelas.reduce((a, b) => (folga(b) < folga(a) ? b : a)) : null;
}

/** Uma IA como a barra e o quadro a mostram; null: não está neste computador. nomeConta: só na que tem mais de uma. Pura. */
function resumoUso(ia: UsoIa & { nomeConta?: string }, uso: TetosUso, agora: number) {
  if (ia.ausente) return null;
  // os dela; o lado principal antigo só manda um par, que valia para as três
  const tetos: TetosUso = { teto5h: ia.teto5h ?? uso.teto5h, tetoSemana: ia.tetoSemana ?? uso.tetoSemana };
  // a que já renovou tem o número de antes; o servidor também a tira, mas só avisa quando lê de novo
  const janelas = ia.janelas.filter(j => !j.volta || Date.parse(j.volta) > agora);
  const conta = janelasDaConta(janelas);
  const apertada = maisApertada(conta, tetos);
  const vale = !!apertada && !ia.velha && janelas.length === ia.janelas.length;
  const nivel = vale ? nivelUso(apertada.usado, tetoDaJanela(apertada, tetos)) : 'livre';
  return {
    ...{ ia: ia.ia, quando: ia.quando, usoPago: ia.usoPago, janelas, conta, apertada, nivel, tetos },
    ...(ia.nomeConta && { nomeConta: ia.nomeConta, idConta: ia.conta ?? ia.ia }),
    vale, // false: sem leitura, ou número velho
    palavra: vale ? PALAVRA_USO[nivel] : 'sem leitura',
    motivo: vale
      ? ''
      : ia.semLeitura ||
        (janelas.length < ia.janelas.length ? 'O limite renovou. Lendo de novo em breve' : 'falta ler de novo'),
  };
}

/** Quais limites de cada IA o dono quer na barra; sem a escolha (servidor antigo), os da conta toda. */
type EscolhaBarra = Pick<
  import('../comum/ipc').Config,
  | `${UsoIa['ia']}_barra_${'5h' | 'semana'}`
  | 'claude_barra_fable'
  | ('contas' | 'contas_do_programa' | 'conta_padrao' | 'conta_do_projeto' | 'varias_contas')
> | null;

/**
 * Os limites com uma conta só por IA: a que `qual` diz, com o nome dela. Na IA de uma conta nada muda. As outras contas só
 * aparecem na página da IA. Pura.
 */
function usoNasContas<U extends UsoTela | null>(u: U, c: EscolhaBarra, qual: (ia: UsoIa['ia']) => string): U {
  if (!u?.contas) return u;
  const ias = u.ias.map(linha => {
    if (!ContasIa.varias(c, linha.ia)) return linha;
    const id = qual(linha.ia);
    const dela = u.contas!.find(x => x.ia === linha.ia && (x.conta ?? x.ia) === id);
    // a de uma conta tirada: ninguém a lê mais
    const sem = { ...linha, conta: id, janelas: [], quando: '', velha: true, semLeitura: 'Sem leitura' };
    return { ...(dela ?? sem), nomeConta: ContasIa.nome(c, linha.ia, id) };
  });
  return { ...u, ias };
}

/**
 * O resumo só com o que a barra mostra: esconder um limite tira a barrinha, o tempo e a cor dele. O quadro e o aviso do teto
 * seguem com todos. Pura.
 */
function resumoDaBarra(r: ResumoUso, c: EscolhaBarra): ResumoUso {
  if (c?.[`${r.ia}_barra_5h`] === undefined) return r;
  const daDuracao = (j: JanelaUso) =>
    j.nome === '5 horas' ? c[`${r.ia}_barra_5h`] : j.nome !== 'semana' || c[`${r.ia}_barra_semana`];
  const quer = (j: JanelaUso) =>
    r.ia === 'claude' && j.grupo ? j.grupo === 'Fable' && c.claude_barra_fable : r.conta.includes(j) && daDuracao(j);
  const conta = r.janelas.filter(quer).sort(cincoHorasPrimeiro);
  const apertada = maisApertada(conta, r.tetos);
  const nivel = r.vale && apertada ? nivelUso(apertada.usado, tetoDaJanela(apertada, r.tetos)) : 'livre';
  return { ...r, conta, apertada, nivel, palavra: r.vale ? PALAVRA_USO[nivel] : r.palavra };
}

/** O que a barra mostra; null: nada (desligado, servidor antigo ou nenhuma IA instalada). Pura. */
function usoNaBarra(u: UsoTela | null, agora: number): ResumoUso[] | null {
  const ias = u?.ligado ? u.ias.flatMap(ia => resumoUso(ia, u, agora) ?? []) : [];
  return ias.length ? ias : null;
}

/** O que o menu de abrir mostra ao lado de uma IA: a janela mais perto do teto; null: sem leitura. Pura. */
function usoDaIa(u: UsoTela | null, ia: string | undefined, agora: number) {
  const r = usoNaBarra(u, agora)?.find(r => r.ia === ia && r.vale);
  if (!r) return null;
  const { usado, volta } = r.apertada!;
  return { resumo: r, usado, falta: tempoAteRenovar(volta, agora) };
}

const enchimentoUso = (usado: number) => {
  const el = Pecas.h('i', { class: usado > 0 && 'tem' });
  el.style.width = `${usado}%`;
  return el;
};

let usoLido: UsoTela | null = null; // o último, nas contas do projeto, que é onde o menu abre; ele se monta a qualquer hora

function pintarNoMenu(el: HTMLElement, agora: number) {
  const { h } = Pecas;
  const d = usoDaIa(usoLido, el.dataset.uso, agora);
  el.className = `uso-menu ${d?.resumo.nivel ?? ''}`;
  el.title = d ? fraseUso(d.resumo, agora) : '';
  if (!d) return el.replaceChildren();
  el.replaceChildren(
    h('span', { class: 'uso-barras' }, h('span', null, enchimentoUso(d.usado))),
    h('b', null, porcento(d.usado), h('span', { class: 'oculto' }, ` usado, ${d.resumo.palavra}`)),
    h('span', { class: 'uso-falta' }, d.falta && [h('span', { class: 'oculto' }, ', renova em '), d.falta]),
  );
}

/** A nota de uma IA no menu de abrir; leitura nova troca só o miolo dela, sem mexer no menu nem no foco. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o abrir.js
function usoNoMenu(ia: string): HTMLElement {
  const el = Pecas.h('span', { 'data-uso': ia });
  pintarNoMenu(el, Date.now());
  return el;
}

/** A IA numa frase, para o título e o leitor de tela. */
function fraseUso(r: ResumoUso, agora: number): string {
  if (r.nomeConta) return `${fraseUso({ ...r, nomeConta: undefined }, agora)}, conta ${r.nomeConta}`;
  const nome = MARCAS[r.ia].nome;
  // a frase que já diz o nome da IA vai sozinha, para não repetir
  if (!r.vale) return r.motivo.includes(nome) ? r.motivo : `${nome}: ${r.motivo}`;
  if (!r.apertada) return `${nome}: nenhum limite escolhido para a barra`;
  const volta = tempoAteRenovar(r.apertada.volta, agora);
  const usos = r.conta.map(j => `${porcento(j.usado)} ${daJanela(j.nome)}${j.grupo && ` do ${j.grupo}`}`).join(' e ');
  return `${nome}: ${r.palavra}, usou ${usos}${volta && `, renova em ${volta}`}`;
}

/** Uma janela: o nome, quanto falta para renovar, a situação e a porcentagem, sobre a parte já usada. */
function linhaUso(j: JanelaUso, r: ResumoUso, agora: number): HTMLElement {
  const { h, icone } = Pecas;
  const teto = tetoDaJanela(j, r.tetos);
  const nivel = r.vale ? nivelUso(j.usado, teto) : 'livre';
  const volta = tempoAteRenovar(j.volta, agora, true);
  const marca = h('i', { class: 'uso-teto' });
  marca.style.left = `${teto}%`;
  return h(
    'li',
    { class: nivel, title: `Teto: ${teto}%` },
    enchimentoUso(j.usado),
    teto < 100 && marca,
    h('span', { class: 'nome' }, j.nome[0].toUpperCase() + j.nome.slice(1), j.grupo && ` · ${j.grupo}`),
    volta &&
      h('span', { class: 'uso-volta' }, icone('renova', 12), h('span', { class: 'oculto' }, 'renova em '), volta),
    h('span', { class: 'uso-palavra' }, nivel !== 'livre' && PALAVRA_USO[nivel]),
    h('b', null, porcento(j.usado), h('span', { class: 'oculto' }, ` usado, teto de ${teto}%`)),
  );
}

/** Os limites de uma IA por extenso, para o quadro da barra e para a página dela nas Configurações. */
function corpoUso(r: ResumoUso, agora: number) {
  const { h } = Pecas;
  const ha = r.quando && tempo(r.quando, agora);
  const antes = r.janelas.length && ha && ha !== 'agora' ? ` Os números são de ${ha} atrás.` : '';
  // "Sem leitura" já está ao lado do nome
  const motivo = r.motivo && r.motivo !== 'Sem leitura' ? `${r.motivo[0].toUpperCase()}${r.motivo.slice(1)}.` : '';
  const frase = r.motivo ? `${motivo}${antes}`.trim() : '';
  return [
    frase && h('p', null, frase),
    r.janelas.length > 0 &&
      h(
        'ul',
        null,
        r.janelas.map(j => linhaUso(j, r, agora)),
      ),
    r.usoPago && h('p', null, 'Uso extra pago ligado.'),
  ];
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
const Uso = {
  criar(botao: HTMLElement, quadro: HTMLElement, acoes: { atualizar(): void; ajustar(): void }) {
    const { h, icone, botaoIcone } = Pecas;
    let uso: UsoTela | null = null;
    let escolha: EscolhaBarra = null;
    let caminho = ''; // o projeto desta página; '' na Home
    let daMissao: MissaoTela['contas']; // as da missão à vista
    let pedindo = false; // o clique em atualizar ainda não teve resposta
    let liberado = false; // o projeto aberto usa o que os arquivos dele mandam, e não a assinatura
    let semNovidade = 0; // até quando dizer que não havia o que ler
    let desenhado = '';

    const recado = h('span', { role: 'status' });
    const ha = h('span', { 'data-ha': '1' });
    const lido = h('span', { class: 'tempo' }, 'lido ', ha);
    const atualizar = botaoIcone('atualizar', 'Atualizar os limites', () => {
      if (pedindo || uso?.lendo) return;
      pedindo = true;
      pintar();
      acoes.atualizar();
    });
    const lista = h('div', { class: 'uso-lista' });
    const doProjeto = (ia: UsoIa['ia']) => ContasIa.doProjeto(escolha, ia, caminho);
    const naTela = () => usoNasContas(uso, escolha, ia => (ia !== 'antigravity' && daMissao?.[ia]) || doProjeto(ia));
    const ajustar = Pecas.botao(
      'Ajustar tetos',
      () => {
        quadro.hidePopover();
        acoes.ajustar();
      },
      'liso',
    );
    quadro.append(
      h('header', null, h('h2', null, 'Limites das contas'), recado, lido, atualizar),
      lista,
      h('footer', null, h('span', null, '% usado'), h('span', null, icone('renova', 12), 'renova em'), ajustar),
    );
    quadro.addEventListener('toggle', e => {
      // abrir já pede a leitura nova. Sem marcar "pedindo": o servidor segura a de menos de 30 s, e isso não é recado
      if ((e as ToggleEvent).newState === 'open' && !pedindo && !uso?.lendo) acoes.atualizar();
      // clique fora, num lugar sem foco: ele volta ao botão, como no Pecas.menu
      const solto = !document.activeElement || document.activeElement === document.body;
      if ((e as ToggleEvent).newState === 'closed' && solto && !botao.hidden) botao.focus({ preventScroll: true });
    });

    function naBarra(r: ResumoUso, agora: number) {
      return h(
        'span',
        { class: `uso-ia ${r.nivel} ${r.vale ? '' : 'apagada'}`, title: fraseUso(r, agora) },
        icone(r.ia, 14),
        r.nomeConta && h('span', { class: 'uso-nome' }, r.nomeConta),
        r.conta.length > 0 &&
          h(
            'span',
            { class: 'uso-barras' },
            r.conta.map(j => h('span', null, enchimentoUso(j.usado))),
          ),
        h('span', { class: 'uso-tempo' }, r.apertada ? tempoAteRenovar(r.apertada.volta, agora) : '–'),
      );
    }

    function noQuadro(r: ResumoUso, agora: number) {
      return h(
        'section',
        { class: r.vale ? r.nivel : 'apagada' },
        h(
          'h3',
          null,
          ...[icone(r.ia, 20), MARCAS[r.ia].nome, r.nomeConta ? Pecas.etiqueta(r.nomeConta) : ''],
          h('span', { class: 'uso-situacao' }, r.palavra),
        ),
        corpoUso(r, agora),
        liberado &&
          r.ia === 'claude' &&
          h(
            'p',
            null,
            'Projeto liberado: aqui o Claude segue os arquivos dele, e o gasto pode ficar fora destes números.',
          ),
      );
    }

    function pintar(agora = Date.now()) {
      usoLido = usoNasContas(uso, escolha, doProjeto);
      const ias = usoNaBarra(naTela(), agora);
      for (const el of document.querySelectorAll<HTMLElement>('[data-uso]')) pintarNoMenu(el, agora);
      botao.hidden = !ias;
      if (!uso || !ias) {
        if (quadro.matches(':popover-open')) quadro.hidePopover();
        return;
      }
      const rotulo = ias.some(r => r.nomeConta) ? 'Ver em Suas IAs' : 'Ajustar tetos';
      if (ajustar.textContent !== rotulo) ajustar.textContent = rotulo;
      const lendo = pedindo || uso.lendo;
      atualizar.setAttribute('aria-disabled', String(lendo));
      const dizer = lendo ? 'lendo…' : agora < semNovidade ? 'nada novo para ler agora' : '';
      if (recado.textContent !== dizer) recado.textContent = dizer;
      const quando = ias.map(r => r.quando).sort((a, b) => (Date.parse(b) || 0) - (Date.parse(a) || 0))[0];
      lido.hidden = !!dizer || !quando;
      porTempo(ha, quando);
      // o tempo anda sozinho: só redesenha quando algum texto mudou
      const daBarra = ias.map(r => resumoDaBarra(r, escolha));
      const nos = [daBarra.map(r => naBarra(r, agora)), ias.map(r => noQuadro(r, agora))];
      const novoDesenho = JSON.stringify([ias, daBarra, ...nos.map(l => l.map(n => n.textContent))]);
      if (novoDesenho === desenhado) return;
      desenhado = novoDesenho;
      botao.replaceChildren(...nos[0]);
      botao.setAttribute('aria-label', `Limites das contas. ${daBarra.map(r => fraseUso(r, agora)).join('. ')}`);
      lista.replaceChildren(...nos[1]);
    }

    return {
      mostrar(novo: UsoTela | null) {
        semNovidade = pedindo && novo && !novo.lendo ? Date.now() + 6000 : 0;
        pedindo = false;
        uso = novo;
        pintar();
      },
      projeto(sim: boolean) {
        liberado = sim;
        pintar();
      },
      /** Quais limites aparecem na barra. */
      config(c: EscolhaBarra) {
        escolha = c;
        pintar();
      },
      /** O projeto da página e as contas da missão à vista: é delas que a barra fala. */
      lugar(projeto: string, contas: MissaoTela['contas']) {
        if (projeto === caminho && JSON.stringify(contas) === JSON.stringify(daMissao)) return;
        [caminho, daMissao] = [projeto, contas];
        pintar();
      },
      /** Os limites como a barra os mostra, uma conta por IA. */
      naTela,
      passarTempo: () => pintar(),
      abrir() {
        if (!botao.hidden) quadro.showPopover();
      },
    };
  },
};
