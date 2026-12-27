// O bloco "Time" da aba Missão (lado.ts): cada membro pelo nome e pela IA, em que pé está, e o "Chamar" ou "Tentar de novo". A
// situação de quem já tem agente é a do agente; o que só o time sabe vem em MissaoTela.time, e quem decide se dá para chamar é o
// servidor. Script comum (sem import), depois de pedidos-numerados.js, marcas.js e pecas.js; os estilos estão em lado-time.css.

type MembroNaMissao = import('../comum/estado').MembroNaMissao;
type PonteTime = Pick<import('../comum/ipc').Ponte, 'chamarMembro' | 'aoMembroChamado'>;

interface LinhaDoMembro {
  visual: Visual; // o desenho
  tom?: Visual; // a cor, quando não é a do desenho
  palavra: string;
  apoio: string;
  botao: '' | 'Chamar' | 'Chamar de novo' | 'Tentar de novo';
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o lado.js
const LadoTime = (() => {
  const frase = (s: string) => s && `${s[0].toUpperCase()}${s.slice(1)}${/[.!?…]$/.test(s) ? '' : '.'}`;
  const comQuem = (m: MembroNaMissao) => `${m.cli === 'codex' ? 'Codex ' : ''}${modeloEsforco(m)}`;

  /** O que a linha de um membro diz. faltam: quem entra já ainda não entregou. Pura. */
  function linhaDoMembro(m: MembroNaMissao, a: AgenteTela | undefined, faltam: boolean): LinhaDoMembro {
    const naoAbriu = { visual: 'nao-abriu' as const, palavra: PALAVRA['nao-abriu'] };
    const denovo = m.chamar ? ('Tentar de novo' as const) : ('' as const);
    if (!a) {
      if (m.falha) return { ...naoAbriu, apoio: frase(m.falha), botao: denovo };
      if (m.abrindo) return { visual: 'abrindo', palavra: PALAVRA.abrindo, apoio: comQuem(m), botao: '' };
      if (!m.depois) return { ...naoAbriu, apoio: 'Não chegou a abrir.', botao: denovo };
      return {
        ...{ visual: 'abrindo', tom: 'encerrado', palavra: 'entra depois' },
        apoio: faltam ? 'Quando os outros entregarem.' : comQuem(m),
        botao: m.chamar ? 'Chamar' : '',
      };
    }
    const v = visual(a);
    const nunca = v === 'nao-abriu' || (v === 'falhou' && !a.aberto);
    const acabou = v === 'nao-abriu' || a.situacao === 'falhou' || a.situacao === 'encerrado';
    const apoio = () => {
      if (m.falha) return frase(m.falha); // a nova tentativa não deu
      if (v === 'nao-abriu') return frase(motivoSaida(a));
      if (nunca || v === 'falhou')
        return `${frase(a.motivo ?? (nunca ? 'O terminal não abriu' : 'Fechou sem entregar'))} Os outros seguem.`;
      if (v === 'fila') return frase(motivoFila(a));
      if (v === 'limite') return frase(textoVolta(a.limite!.volta)) || comQuem(m);
      if (v === 'precisa') return a.pergunta;
      if (v === 'interrompido') return `${INTERROMPIDO} Clique para retomar.`;
      if (v === 'pausado')
        return a.pausado!.falha ? `Não voltou da pausa: ${a.pausado!.falha}` : 'Pausado para poupar memória.';
      return v === 'encerrado' && m.chamar ? 'Fechado sem entregar.' : comQuem(m);
    };
    return {
      visual: nunca ? 'nao-abriu' : v,
      palavra: nunca ? PALAVRA['nao-abriu'] : v === 'fila' ? posicaoFila(a) : PALAVRA[v],
      apoio: apoio(),
      botao: m.chamar && acabou && !a.precisa ? (nunca || v === 'falhou' ? 'Tentar de novo' : 'Chamar de novo') : '',
    };
  }

  function criar(ponte: PonteTime, acoes: { escolher(missao: string, id: string): void; mudou(): void }) {
    const { h, icone, botao } = Pecas;
    const chamar = PedidosNumerados.criar<[string, string], { erro: string }>(
      ponte.chamarMembro && ((n, [missao, membro]) => ponte.chamarMembro!(n, missao, membro)),
      ponte.aoMembroChamado,
      45000,
    );
    const pedindo = new Set<string>(); // o segundo clique não pede de novo
    const recusas = new Map<string, { texto: string; agente?: string }>();

    async function pedir(chave: string, missao: string, m: MembroNaMissao) {
      if (pedindo.has(chave)) return;
      pedindo.add(chave);
      recusas.delete(chave);
      acoes.mudou();
      const texto = PedidosNumerados.recusa(await chamar([missao, m.nome]));
      pedindo.delete(chave);
      if (texto) recusas.set(chave, { texto, agente: m.agente });
      acoes.mudou();
    }

    function linha(missao: MissaoTela, m: MembroNaMissao, faltam: boolean, chave: string) {
      const a = m.agente ? missao.agentes.find(x => x.id === m.agente) : undefined;
      const l = linhaDoMembro(m, a, faltam);
      // com outro agente na parte dele, a recusa de antes já não vale
      if (recusas.get(chave) && recusas.get(chave)!.agente !== m.agente) recusas.delete(chave);
      const miolo = [
        icone(l.visual, 12, `sit-${l.tom ?? l.visual}`),
        h(
          'b',
          null,
          h('span', { class: 'time-ia', title: MARCAS[m.cli].nome }, icone(m.cli, 14)),
          h('span', { class: 'oculto' }, `${MARCAS[m.cli].nome}: `),
          `${m.nome} `,
          a && h('span', { class: 'p-suave' }, a.codigo),
        ),
        h('span', { class: 'time-palavra' }, l.palavra),
        h('span', { class: 'time-apoio' }, l.apoio),
      ];
      const k = `time ${m.nome}`;
      const esperando = pedindo.has(chave);
      const recusa = recusas.get(chave);
      return h(
        'li',
        null,
        a
          ? h(
              'button',
              { type: 'button', class: 'time-ir', 'data-k': k, onclick: () => acoes.escolher(missao.codigo, a.id) },
              miolo,
            )
          : h('div', { class: 'time-ir', 'data-k': k, tabindex: -1 }, miolo),
        l.botao &&
          botao(esperando ? 'Chamando…' : l.botao, () => void pedir(chave, missao.codigo, m), '', {
            'data-k': `${k}:acao`,
            'aria-label': esperando ? `Chamando ${m.nome}` : `${l.botao}: ${m.nome}`,
            'aria-disabled': esperando ? 'true' : null,
          }),
        recusa && h('p', { class: 'p-erro', role: 'alert' }, recusa.texto),
      );
    }

    /** A seção do time desta missão. caminho: o do projeto, para as recusas de um não aparecerem no outro. */
    function montar(m: MissaoTela, caminho: string): HTMLElement {
      const t = m.time!;
      const faltam = t.membros.some(x => !x.depois && m.agentes.find(a => a.id === x.agente)?.situacao !== 'entregou');
      return h(
        'section',
        null,
        h('h2', null, icone('times', 16), t.nome ? `Time: ${t.nome}` : 'Time'),
        t.erro
          ? h('p', { class: 'p-erro' }, t.erro)
          : h(
              'ul',
              { class: 'time-bloco' },
              t.membros.map(x => linha(m, x, faltam, `${caminho}|${m.codigo}|${x.nome}`)),
            ),
      );
    }

    return { montar };
  }

  return { criar, linhaDoMembro };
})();
