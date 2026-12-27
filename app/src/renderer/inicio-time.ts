// "Quem faz", no Início (inicio.ts): o time com que a missão nova começa, quem vem, o gasto e o que muda só desta vez. O time
// salvo não muda por aqui, e quem confere se ele pode abrir é o servidor. Sem time que valha no projeto, nada aparece. Script
// comum (sem import), antes de inicio.js e depois de times-regras.js e time-editor-membro.js; os estilos estão em inicio-time.css.

/** Um membro com o que o dono mudou só desta vez. */
type MembroNoInicio = Pick<MembroTela, 'nome' | 'faz' | 'cli' | 'modelo' | 'effort' | 'depois'> & { vem: boolean };
interface TimeEscolhido {
  chave: string;
  versao: string;
  nome: string;
  orquestrador: { modelo: string; effort: string };
  membros: MembroNoInicio[];
}

interface AcoesInicioTime {
  pedir: PedirTimes;
  /** A tela sabe começar com um time: preload antigo não sabe. */
  sabe: boolean;
  /** Mudou o escolhido ou o que impede: o botão "Começar" acompanha. */
  mudou(): void;
  editar(chave: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o inicio.js
const InicioTime = (() => {
  const CHAVE = 'compasso.inicio.time'; // volta depois da recarga
  const R = TimesRegras;
  const ORQ = 'orq';

  const doItem = ({ chave, versao, time: t }: ItemTime): TimeEscolhido => ({
    ...{ chave, versao, nome: t.nome, orquestrador: { ...t.orquestrador } },
    membros: t.membros.map(({ nome, faz, cli, modelo, effort, depois }) => ({
      ...{ nome, faz, cli, modelo, effort, depois, vem: true },
    })),
  });
  const igual = (a: TimeEscolhido, b: TimeEscolhido) => JSON.stringify(a) === JSON.stringify(b);

  interface Guardado {
    escolha: TimeEscolhido | null;
    aberto: boolean; // a lista de quem vem
    mudando: string; // de quem os campos estão abertos
    mexido: boolean; // há mudança só desta vez
  }
  /** O guardado, ou nada escolhido se ele não serve. Pura. */
  function lerGuardado(texto: string | null): Guardado {
    try {
      const g = JSON.parse(texto ?? '') as Guardado;
      const e = g.escolha;
      const textos = (...v: unknown[]) => v.every(x => typeof x === 'string');
      const bom =
        !e ||
        (textos(e.chave, e.versao, e.nome, e.orquestrador.modelo, e.orquestrador.effort) &&
          e.membros.every(
            m =>
              textos(m.nome, m.faz, m.cli, m.modelo, m.effort) &&
              typeof m.vem === 'boolean' &&
              typeof m.depois === 'boolean',
          ));
      if (bom) return { escolha: e ?? null, aberto: !!g.aberto, mudando: String(g.mudando ?? ''), mexido: !!g.mexido };
    } catch {
      /* nada guardado */
    }
    return { escolha: null, aberto: false, mudando: '', mexido: false };
  }

  /** Por que ele não pode abrir assim; '': pode. Pura. */
  function impede(e: TimeEscolhido, desligadas: Record<string, string>): string {
    const vem = e.membros.filter(m => m.vem);
    if (desligadas.claude) return `O orquestrador é sempre o Claude Code. ${desligadas.claude}`;
    if (vem.length < R.MAX.membrosMin) return `Um time precisa de pelo menos ${R.MAX.membrosMin} membros.`;
    if (vem.every(m => m.depois)) return 'Alguém tem de entrar já.';
    const semModelo = vem.find(m => !m.modelo && !desligadas[m.cli]);
    if (semModelo) return `Escolha o modelo de ${semModelo.nome}.`;
    const ruim = vem.find(m => desligadas[m.cli]);
    return ruim ? `${ruim.nome} não pode abrir assim. Troque a IA dele ou deixe-o de fora.` : '';
  }

  function criar(tela: AcoesInicioTime) {
    const { h, icone, botao, etiqueta } = Pecas;
    const g = lerGuardado(window.sessionStorage.getItem(CHAVE));
    let lista: ListaTimes | null = null;
    let leitura = 0; // só a última vale
    let querido = ''; // o do "Usar", até a leitura chegar
    let recado = ''; // o que houve com o escolhido
    let falha = ''; // a lista não veio
    let recusa: { membro: string; texto: string } | null = null;

    const quem = h('label', { class: 'time-quem' });
    const bloco = h('div', { class: 'time-inicio' });
    const guardar = () => window.sessionStorage.setItem(CHAVE, JSON.stringify(g));
    const oferece = () => (tela.sabe && lista?.comeca ? lista.itens.filter(i => i.aqui && !i.erro) : []);
    const salvo = () => oferece().find(i => i.chave === g.escolha?.chave);
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

    function escolher(e: TimeEscolhido | null) {
      Object.assign(g, { escolha: e, aberto: false, mudando: '', mexido: false });
      recusa = null;
      recado = '';
    }
    function mudou() {
      guardar();
      desenhar();
      tela.mudou();
    }

    // ---------- a lista
    async function ler() {
      const vez = ++leitura;
      const r = await tela.pedir({ tipo: 'ler' });
      if (vez !== leitura) return;
      const antes = JSON.stringify([lista, falha]);
      falha = r && 'erro' in r ? r.erro : '';
      if (!r) lista = null;
      else if ('lista' in r) lista = r.lista;
      if (!falha) acertar();
      else if (querido) recado = `Não consegui ler os times. ${falha}`;
      if (JSON.stringify([lista, falha]) !== antes || querido) mudou();
      querido = '';
    }
    /** O escolhido pode ter mudado ou sumido desde que se leu. */
    function acertar() {
      if (querido) {
        const i = oferece().find(x => x.chave === querido);
        escolher(i ? doItem(i) : null);
        if (!i) recado = 'Esse time não vale mais neste projeto. Escolha outro ou deixe o orquestrador decidir.';
        return;
      }
      const e = g.escolha;
      if (!e) return;
      if (!tela.sabe || !lista?.comeca) {
        escolher(null);
        recado = 'O compasso não respondeu sobre os times. Sem um, quem decide é o orquestrador.';
        return;
      }
      const i = salvo();
      if (i?.versao === e.versao) return;
      const { mexido } = g;
      escolher(i ? doItem(i) : null);
      recado = i
        ? `O time "${i.time.nome}" foi mudado. Confira quem vem${mexido ? ': o que você trocou só desta vez saiu' : ''}.`
        : `O time "${e.nome}" não vale mais neste projeto. Escolha outro ou deixe o orquestrador decidir.`;
    }

    // ---------- o que se desenha
    function desenharQuem() {
      const itens = oferece().map((i): [string, string] => [i.chave, `Time: ${i.time.nome}`]);
      const e = g.escolha;
      if (e && !itens.some(([k]) => k === e.chave)) itens.push([e.chave, `Time: ${e.nome}`]); // a lista ainda não veio
      quem.hidden = !itens.length;
      if (quem.hidden) return quem.replaceChildren();
      const trocar = (ev: Event) => {
        const chave = (ev.target as HTMLSelectElement).value;
        const i = oferece().find(x => x.chave === chave);
        escolher(i ? doItem(i) : null);
        mudou();
      };
      quem.replaceChildren(
        h('span', null, 'Quem faz'),
        Pecas.seletor([['', 'O orquestrador decide'], ...itens], e?.chave ?? '', trocar, { 'data-k': 'quem-faz' }),
      );
    }

    function campos(x: TimeEscolhido['orquestrador'] | MembroNoInicio, k: string) {
      const a = {
        erro: () => undefined,
        trocou() {
          g.mexido = true;
          recusa = null;
          mudou();
        },
      };
      return h(
        'div',
        { class: 'tabela-par' },
        'cli' in x
          ? TimeMembro.comQuem(a, x, k)
          : TimeMembro.modeloEsforco(a, 'claude', x, `modelo:${k}`, `effort:${k}`),
      );
    }
    function mudar(k: string, nome: string, desligado = false) {
      const aberto = g.mudando === k;
      const alternar = () => {
        g.mudando = aberto ? '' : k;
        mudou();
      };
      return botao(aberto ? 'Fechar' : 'Mudar', alternar, 'liso', {
        'data-k': `mudar:${k}`,
        'aria-label': `${aberto ? 'Fechar as mudanças de' : 'Mudar'} ${nome}${aberto ? '' : ' só desta vez'}`,
        'aria-expanded': String(aberto),
        disabled: desligado,
      });
    }
    const com = (cli: string, x: { modelo: string; effort: string }) =>
      h('span', { class: 'time-com' }, icone(cli as 'claude', 14), x.modelo ? TimeMembro.com(cli, x) : 'sem modelo');

    const linhaOrquestrador = (e: TimeEscolhido) =>
      h(
        'li',
        null,
        h(
          'div',
          { class: 'time-linha' },
          icone('orquestrador', 16, 'agulha'),
          h('div', { class: 'time-nome' }, 'Orquestrador'),
          com('claude', e.orquestrador),
          mudar(ORQ, 'o orquestrador'),
          h('p', { class: 'time-faz' }, 'Junta as respostas e fala com você. É sempre o Claude Code.'),
          g.mudando === ORQ && campos(e.orquestrador, ORQ),
        ),
      );
    function linhaMembro(m: MembroNoInicio, i: number) {
      const k = String(i);
      const erro = recusa?.membro === m.nome ? recusa.texto : m.vem && lista?.desligadas[m.cli];
      const trocar = (ev: Event) => {
        m.vem = (ev.target as HTMLInputElement).checked;
        if (!m.vem && g.mudando === k) g.mudando = '';
        g.mexido = true;
        recusa = null;
        mudou();
      };
      return h(
        'li',
        { class: !m.vem && 'time-fora' },
        h(
          'div',
          { class: 'time-linha p-chave' },
          h('input', {
            ...{ type: 'checkbox', role: 'switch', id: `time-vem-${k}`, 'data-k': `vem:${k}`, checked: m.vem },
            ...{ 'aria-describedby': `time-faz-${k}`, onchange: trocar },
          }),
          h(
            'label',
            { for: `time-vem-${k}` },
            m.nome,
            m.vem ? m.depois && etiqueta('entra depois') : etiqueta('não vem'),
          ),
          com(m.cli, m),
          mudar(k, m.nome, !m.vem),
          h('p', { class: 'time-faz', id: `time-faz-${k}` }, m.faz),
          erro && h('p', { class: 'p-erro', role: 'alert' }, erro),
          g.mudando === k && campos(m, k),
        ),
      );
    }
    const resumo = (vem: MembroNoInicio[]) =>
      h(
        'div',
        { class: 'time-membros' },
        vem.map(m =>
          h(
            'span',
            { class: m.depois && 'p-suave', title: `${m.faz}\n${TimeMembro.com(m.cli, m)}` },
            icone(m.cli as 'claude', 14),
            m.nome,
            m.depois && h('span', { class: 'oculto' }, ', entra depois'),
          ),
        ),
      );

    function pe(e: TimeEscolhido, l: ListaTimes, vem: MembroNoInicio[]) {
      const noClaude = R.noClaude(vem);
      const porque = impede(e, l.desligadas);
      const doSalvo = salvo();
      const voltar = () => {
        const { aberto } = g;
        escolher(doItem(doSalvo!));
        g.aberto = aberto;
        mudou();
        bloco.querySelector<HTMLElement>('[data-k="detalhe"]')?.focus();
      };
      return h(
        'div',
        { class: 'time-pe' },
        h(
          'div',
          null,
          h('p', { role: 'status' }, `${R.gasto(vem, l.tokens)}.`),
          l.espera &&
            noClaude > 0 &&
            h(
              'p',
              { class: 'p-ajuda' },
              `${cap(l.espera)}. ${noClaude === 1 ? 'O membro em Claude espera' : `Os ${noClaude} membros em Claude esperam`} na fila.`,
            ),
          porque && h('p', { class: 'p-erro' }, porque),
          recusa && !recusa.membro && h('p', { class: 'p-erro', role: 'alert' }, recusa.texto),
        ),
        doSalvo &&
          !igual(doItem(doSalvo), e) &&
          h(
            'div',
            { class: 'p-acoes' },
            h('span', { class: 'p-ajuda' }, 'Mudou só para desta vez.'),
            botao('Voltar ao time', voltar, '', { 'data-k': 'voltar-time' }),
          ),
      );
    }
    function placa(e: TimeEscolhido, l: ListaTimes) {
      const vem = e.membros.filter(m => m.vem);
      // com o que resolver, a lista já vem aberta
      const preso = vem.some(m => l.desligadas[m.cli]) || !!recusa?.membro;
      const aberto = g.aberto || preso;
      const alternar = () => {
        Object.assign(g, { aberto: !aberto, mudando: '' });
        mudou();
      };
      return h(
        'section',
        { class: 'time-placa', 'aria-label': `Quem vem do time ${e.nome}` },
        h(
          'div',
          { class: 'time-topo' },
          aberto ? h('p', { class: 'p-ajuda' }, salvo()?.time.serve || 'Quem vem desta vez.') : resumo(vem),
          h(
            'div',
            { class: 'p-acoes' },
            !preso &&
              botao(aberto ? 'Recolher' : 'Mudar só desta vez', alternar, 'liso', {
                ...{ 'data-k': 'detalhe', 'aria-expanded': String(aberto) },
              }),
            botao('Editar o time', () => tela.editar(e.chave), 'liso', { 'data-k': 'editar-time' }),
          ),
        ),
        aberto && h('ul', { class: 'time-lista' }, linhaOrquestrador(e), e.membros.map(linhaMembro)),
        pe(e, l, vem),
      );
    }
    function desenhar() {
      redesenhar(quem, desenharQuem);
      const e = g.escolha;
      const filhos = [
        recado && h('p', { class: 'p-ajuda', role: 'status' }, recado),
        e && lista && placa(e, lista),
        e && !lista && !falha && h('p', { class: 'p-ajuda', role: 'status' }, 'Lendo o time…'),
        e &&
          !lista &&
          falha &&
          h(
            'div',
            { class: 'time-falha' },
            h('p', { class: 'p-erro', role: 'alert' }, `Não consegui ler os times. ${falha}`),
            botao('Tentar de novo', () => void ler(), '', { 'data-k': 'tentar-times' }),
          ),
      ].filter((x): x is HTMLElement => !!x);
      bloco.hidden = !filhos.length;
      redesenhar(bloco, () => bloco.replaceChildren(...filhos));
    }

    desenhar();
    return {
      quem,
      bloco,
      ler,
      /** O "Usar" da página Times. */
      usar(chave: string) {
        querido = chave;
        return ler();
      },
      /** Há um time escolhido que ainda não pode ir. */
      preso: () => !!g.escolha && (!lista || !!impede(g.escolha, lista.desligadas)),
      /** O que vai ao servidor; null: o orquestrador decide. */
      pedido(): TimeDesta | null {
        const e = g.escolha;
        return (
          e && {
            ...{ chave: e.chave, versao: e.versao, orquestrador: e.orquestrador },
            membros: e.membros
              .filter(m => m.vem)
              .map(({ nome, cli, modelo, effort, depois }) => ({ ...{ nome, cli, modelo, effort, depois } })),
          }
        );
      },
      /** O servidor disse não: nada nasceu, e o escolhido continua. */
      recusar(r: { erro: string; membro: string; mudou: boolean }) {
        const i = g.escolha?.membros.findIndex(m => m.nome === r.membro) ?? -1;
        const texto = cap(r.erro.replace(/[. ]+$/, ''));
        recusa =
          i < 0
            ? { membro: '', texto: `${texto}.` }
            : { membro: r.membro, texto: `${texto}. Mude-o só desta vez, deixe-o de fora ou edite o time.` };
        mudou();
        if (i >= 0) bloco.querySelector<HTMLElement>(`[data-k="mudar:${i}"]`)?.focus();
        if (r.mudou) void ler();
      },
      /** O pedido mudou: a recusa era do anterior. */
      esquecerRecusa() {
        if (!recusa && !recado) return;
        recusa = null;
        recado = '';
        desenhar();
      },
      /** A missão nasceu. */
      limpar() {
        if (!g.escolha) return;
        escolher(null);
        mudou();
      },
    };
  }

  return { criar, impede, lerGuardado };
})();
