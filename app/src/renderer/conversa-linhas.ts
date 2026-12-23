// Cada linha da conversa (conversa.ts): quais são, a partir dos itens que chegam, e como cada uma aparece. Script comum
// (sem import), depois de marcacao.js e conversa-caixa.js; os estilos estão em conversa.css.
type AcaoFeita = { id: string; nome: string; resumo: string; erro: boolean; espera: boolean };
/** Uma linha da lista. cabeca: leva o nome de quem fala e a hora. */
type LinhaConversa =
  | { k: string; tipo: 'fala'; item: ItemConversa; cabeca: boolean }
  | { k: string; tipo: 'acoes'; em: string; acoes: AcaoFeita[]; cabeca: boolean }
  | { k: string; tipo: 'nota'; item: ItemConversa }
  | { k: string; tipo: 'envio'; envio: Envio };

/** O que uma linha pede a quem a mostra. */
interface AcoesLinha {
  terminal(rotulo: string, k: string): HTMLElement;
  copiar(texto: string): void;
  tirar(envio: Envio): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a conversa.js
const LinhasDaConversa = (() => {
  const { contar, numeroLinhas, emPartes, juntarPartes, frase } = CaixaDaConversa;
  const chaveItem = (i: ItemConversa) => `${i.tipo}:${i.id}`;

  /** "mcp__compasso__c-delegate" → "c-delegate" */
  const nomeAcao = (nome: string) => nome.replace(/^mcp__.+?__/, '') || 'ação';

  /** As linhas da lista: ações seguidas viram uma só, e o que ainda espera fica no fim. Pura. */
  function montarLinhas(itens: ItemConversa[], envios: Envio[] = []): LinhaConversa[] {
    const linhas: LinhaConversa[] = [];
    const fim = new Map(itens.filter(i => i.tipo === 'uso-fim').map(i => [i.id, i]));
    let falando = ''; // de quem é o trecho: o nome só aparece quando muda
    for (const i of itens) {
      const k = chaveItem(i);
      if (i.tipo === 'uso-fim' || i.tipo === 'fila') continue;
      if (i.tipo === 'uso') {
        const acao = {
          id: i.id,
          nome: nomeAcao(i.nome ?? ''),
          resumo: i.resumo ?? '',
          erro: !!fim.get(i.id)?.erro,
          espera: !!fim.get(i.id)?.espera,
        };
        const ultima = linhas[linhas.length - 1];
        if (ultima?.tipo === 'acoes') ultima.acoes.push(acao);
        else linhas.push({ k, tipo: 'acoes', em: i.em, acoes: [acao], cabeca: falando !== 'orquestrador' });
        falando = 'orquestrador';
      } else if (i.tipo === 'dono') {
        linhas.push({ k, tipo: 'fala', item: i, cabeca: true });
        falando = 'dono';
      } else if (i.tipo === 'resposta') {
        linhas.push({ k, tipo: 'fala', item: i, cabeca: falando !== 'orquestrador' });
        falando = 'orquestrador';
      } else {
        linhas.push({ k, tipo: 'nota', item: i });
        falando = '';
      }
    }
    for (const i of itens) if (i.tipo === 'fila') linhas.push({ k: chaveItem(i), tipo: 'fala', item: i, cabeca: true });
    return [...linhas, ...envios.map(e => ({ k: `envio:${e.n}`, tipo: 'envio' as const, envio: e }))];
  }

  const HORA = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const DIA = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  /** "17:10"; de outro dia, "21/12 17:10"; '' se não se sabe. */
  function hora(em: string | number, agora = Date.now()): string {
    const d = new Date(em);
    if (em === '' || Number.isNaN(d.getTime())) return '';
    const dia = DIA.format(d);
    return dia === DIA.format(agora) ? HORA.format(d) : `${dia} ${HORA.format(d)}`;
  }

  // ---------- como aparecem ----------

  /** Desenha as linhas de uma conversa. abertos: o que o dono abriu continua aberto quando a linha se refaz. */
  function criar(acoes: AcoesLinha, abertos: Set<string>) {
    const { h, botao } = Pecas;
    /** Um título que abre e fecha; o conteúdo só é criado ao abrir. */
    function abreFecha(k: string, titulo: FilhoPeca, montar: () => FilhoPeca) {
      const el = h(
        'details',
        { class: 'conversa-abre', open: abertos.has(k) },
        h('summary', { 'data-k': k }, Pecas.icone('seta', 14), titulo),
      );
      const encher = () => {
        if (el.childNodes.length < 2) el.append(h('div', { class: 'conversa-dentro' }, montar()));
      };
      if (el.open) encher();
      el.ontoggle = () => {
        if (el.open) {
          abertos.add(k);
          encher();
        } else abertos.delete(k);
      };
      return el;
    }

    const cabeca = (dono: boolean, em: string | number) =>
      h(
        'div',
        { class: 'conversa-cabeca' },
        !dono && Pecas.icone('orquestrador', 14),
        h('b', null, dono ? 'Você' : 'Orquestrador'),
        h('span', { class: 'conversa-tempo' }, hora(em)),
      );

    /** O texto do dono como ele escreveu, com cada colado fechado no lugar da marca. */
    const textoDono = (k: string, partes: ParteEnvio[]) =>
      partes.map((p, i) =>
        p.colado
          ? abreFecha(`${k}:colado:${i}`, `Texto colado (${numeroLinhas(p.texto)})`, () => h('pre', null, p.texto))
          : p.texto.trim() && h('p', null, p.texto.trim()),
      );

    function fala(l: Extract<LinhaConversa, { tipo: 'fala' }>) {
      const { item } = l;
      const dono = item.tipo !== 'resposta';
      const quem = dono ? 'Você' : 'Orquestrador';
      const props = {
        class: `conversa-fala ${dono ? 'dono' : 'orq'}`,
        'aria-label': `${quem} ${hora(item.em)}`.trim(),
      };
      if (!dono)
        return h(
          'article',
          props,
          l.cabeca && cabeca(false, item.em),
          item.erro ? h('p', { class: 'p-erro' }, item.texto) : Marcacao.montar(item.texto ?? ''),
        );
      const colados = new Map((item.colado ?? []).map((t, i) => [i + 1, t]));
      return h(
        'article',
        props,
        cabeca(true, item.em),
        h(
          'div',
          { class: 'conversa-balao' },
          textoDono(l.k, emPartes(item.texto ?? '', colados)),
          item.imagens ? h('p', { class: 'p-suave' }, contar(item.imagens, 'imagem', 'imagens')) : null,
        ),
        item.tipo === 'fila' && h('div', { class: 'conversa-situacao' }, frase('na-fila', '')),
      );
    }

    function linhaAcoes(l: Extract<LinhaConversa, { tipo: 'acoes' }>) {
      const falhas = l.acoes.filter(a => a.erro).length;
      const esperas = l.acoes.filter(a => a.espera).length;
      const nomes = [...new Set(l.acoes.map(a => a.nome))];
      return h(
        'div',
        { class: 'conversa-acoes' },
        l.cabeca && cabeca(false, l.em),
        abreFecha(
          l.k,
          [
            h('span', null, contar(l.acoes.length, 'ação', 'ações')),
            h('span', { class: 'conversa-fraco nome' }, nomes.slice(0, 3).join(', ') + (nomes.length > 3 ? '…' : '')),
            falhas > 0 && h('span', { class: 'conversa-falha' }, contar(falhas, 'falhou', 'falharam')),
            esperas > 0 &&
              h('span', { class: 'conversa-fraco' }, contar(esperas, 'ainda não feita', 'ainda não feitas')),
          ],
          () =>
            h(
              'ul',
              null,
              l.acoes.map(a =>
                h(
                  'li',
                  null,
                  h('b', null, a.nome),
                  ' ',
                  a.resumo,
                  a.erro && h('span', { class: 'conversa-falha' }, ' falhou'),
                  a.espera && h('span', { class: 'conversa-fraco' }, ' ainda não feita'),
                ),
              ),
            ),
        ),
      );
    }

    function nota({ k, item }: Extract<LinhaConversa, { tipo: 'nota' }>) {
      if (item.tipo === 'resumo' && item.texto)
        return h(
          'div',
          { class: 'conversa-nota' },
          abreFecha(k, 'Conversa resumida para continuar', () => Marcacao.montar(item.texto!)),
        );
      const comando =
        item.nome === '!'
          ? `Comando do Windows: ${item.texto ?? ''}`
          : `Comando ${item.nome ?? ''} ${item.texto ?? ''}`;
      const textos: Partial<Record<ItemConversa['tipo'], string>> = {
        aviso: `${{ peer: 'Outra sessão', compasso: 'Aviso do compasso' }[item.nome ?? ''] ?? 'Aviso'}: ${item.resumo ?? ''}`,
        resumo: 'Conversa resumida para continuar',
        interrompida: 'Trabalho interrompido',
        'nova-sessao': 'Nova sessão',
        comando,
      };
      // tipo que esta tela não conhece: o que veio nele
      const t = (textos[item.tipo] ?? item.resumo ?? item.texto ?? '').trim();
      return h(
        'div',
        { class: 'conversa-nota' },
        h('span', { class: 'nome', title: t }, t),
        h('span', { class: 'conversa-tempo' }, hora(item.em)),
      );
    }

    function linhaEnvio({ k, envio: e }: Extract<LinhaConversa, { tipo: 'envio' }>) {
      const parado = !['', 'enviada', 'na-fila'].includes(e.situacao);
      const f = frase(e.situacao, e.motivo);
      return h(
        'article',
        { class: 'conversa-fala dono', 'aria-label': `Você ${hora(e.em)}` },
        cabeca(true, e.em),
        h('div', { class: 'conversa-balao' }, textoDono(k, e.partes)),
        f && h('div', { class: parado ? 'conversa-situacao p-erro' : 'conversa-situacao' }, f),
        parado &&
          h(
            'div',
            { class: 'conversa-botoes' },
            acoes.terminal('Ver no terminal', `${k}:ver`),
            botao('Copiar', () => acoes.copiar(juntarPartes(e.partes)), '', { 'data-k': `${k}:copiar` }),
            botao('Tirar daqui', () => acoes.tirar(e), 'liso', { 'data-k': `${k}:tirar` }),
          ),
      );
    }
    return (l: LinhaConversa): HTMLElement =>
      l.tipo === 'fala' ? fala(l) : l.tipo === 'acoes' ? linhaAcoes(l) : l.tipo === 'nota' ? nota(l) : linhaEnvio(l);
  }

  return { chaveItem, montarLinhas, hora, criar };
})();
