// A caixinha no pé da lateral: o que não abriu, com o motivo e o botão que resolve, e o "Abrindo 1 de 2" da partida. Quem
// sabe o que falhou é o lado principal (main/falhas.ts). Fica na lateral para nunca cobrir um terminal nem tirar linha dele.
// Script comum (sem import), depois de agentes.js, pecas.js e lateral.js.
type FalhaTela = import('../comum/ipc').FalhaTela;
type FalhasTela = import('../comum/ipc').FalhasTela;

/** O nome do que falhou, como a lateral o chama; o que o lado principal mandou serve enquanto o estado não o tem. Pura. */
function nomeFalha(f: { chave: string; nome: string; missao?: string }, e?: import('../comum/ipc').EstadoTela): string {
  const deMissao = f.chave.startsWith('missao:');
  for (const m of e?.missoes ?? []) {
    const a = m.agentes.find(x => (deMissao ? m.codigo === f.missao && orquestradorAtual(x) : x.id === f.chave));
    if (!a) continue;
    // todo projeto tem um O1 por missão: com mais de uma, só o código não diz qual
    const onde = a.papel === 'orquestrador' && e!.missoes.length > 1 ? ` de ${m.nome}` : '';
    return `${a.codigo}, ${nomeAgente(a)}${onde}`;
  }
  return f.nome;
}

const ACOES_FALHA: Record<FalhaTela['acao'], [parado: string, andando: string]> = {
  tentar: ['Tentar de novo', 'Tentando…'],
  'do-zero': ['Começar do zero', 'Abrindo…'],
  orquestrador: ['Ir ao orquestrador', 'Abrindo…'],
};

/** O que a caixinha usa da tela. */
interface TelaFalhas {
  estado(): import('../comum/ipc').EstadoTela | undefined;
  tentar(f: FalhaTela): void;
  fechar(chave: string): void;
  irAoOrquestrador(missao: string): void;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** A caixinha não está à vista: lateral recolhida, ou as Configurações por cima. */
  coberta(): boolean;
  /** O teclado estava num item que saiu, e não há outro. */
  largarFoco(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Falhas = {
  criar(lateral: HTMLElement, tela: TelaFalhas) {
    const { h } = Pecas;
    // o resto atrás do "Mais N": a lateral ainda precisa mostrar as missões
    const aVista = () => (window.innerHeight < 700 ? 1 : 2);
    let agora: FalhasTela = { itens: [], andamento: null };
    let todas = false;
    let desenhado = '';
    const abertos = new Set<string>(); // os itens com o detalhe à vista
    const ditas = new Map<string, number>(); // chave → a última vez anunciada

    const fala = h('p', { class: 'oculto', role: 'status' });
    const caixa = h('div', { class: 'falhas-caixa', id: 'falhas-caixa' });
    const selo = h('button', {
      type: 'button',
      class: 'falhas-selo',
      'aria-controls': 'falhas-caixa',
      onclick: () => abrir(!raiz.hasAttribute('data-aberta')),
    });
    const raiz = h('section', { id: 'falhas', class: 'falhas', 'aria-label': 'O que não abriu' }, selo, caixa);
    raiz.hidden = true;
    lateral.append(raiz, fala);

    /** Com a lateral recolhida, a caixinha só abre por cima quando o dono pede. */
    function abrir(aberta: boolean) {
      raiz.toggleAttribute('data-aberta', aberta);
      selo.setAttribute('aria-expanded', String(aberta));
      if (aberta) caixa.querySelector('button')?.focus();
    }
    raiz.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const chave = (e.target as HTMLElement).closest<HTMLElement>('[data-detalhe]')?.dataset.detalhe;
      if (chave) {
        e.stopPropagation();
        return detalhar(chave);
      }
      if (!raiz.hasAttribute('data-aberta')) return;
      e.stopPropagation();
      abrir(false);
      selo.focus();
    });

    /** Abre ou fecha o detalhe na própria caixa; o teclado fica no botão dele. */
    function detalhar(chave: string) {
      if (!abertos.delete(chave)) abertos.add(chave);
      desenhar();
      [...caixa.querySelectorAll<HTMLElement>('[data-k]')].find(e => e.dataset.k === `detalhes ${chave}`)?.focus();
    }

    function detalhe(f: FalhaTela, nome: string) {
      const copiar = () =>
        void copiarConferido(`${nome}\n${f.motivo}\n${f.detalhe}`).then(copiou =>
          copiou
            ? tela.avisar('copiado', 1500)
            : tela.avisar('Não consegui copiar. Selecione o texto e use Ctrl+C.', 8000, 'erro'),
        );
      return h(
        'div',
        { class: 'falha-aberta', id: `falha-detalhe-${f.chave}`, 'data-detalhe': f.chave },
        h('p', { class: 'p-ajuda falhas-detalhe', tabindex: '0', 'data-k': `texto ${f.chave}` }, f.detalhe),
        Pecas.botao('Copiar', copiar, 'liso', { 'data-k': `copiar ${f.chave}`, 'aria-label': `Copiar: ${nome}` }),
      );
    }

    function item(f: FalhaTela) {
      const nome = nomeFalha(f, tela.estado());
      const [parado, andando] = ACOES_FALHA[f.acao];
      const agir = () => {
        if (f.tentando) return;
        if (f.acao === 'orquestrador') tela.irAoOrquestrador(f.missao);
        else tela.tentar(f);
      };
      return h(
        'li',
        { class: 'falha' },
        h('b', { class: 'falha-nome', title: nome }, nome),
        h(
          'button',
          {
            type: 'button',
            class: 'botao-icone',
            title: 'Fechar o aviso',
            'aria-label': `Fechar o aviso: ${nome}`,
            'data-k': `fechar ${f.chave}`,
            onclick: () => tela.fechar(f.chave),
          },
          Pecas.icone('fechar', 12),
        ),
        h('p', null, f.motivo),
        Pecas.botao(f.tentando ? andando : parado, agir, '', {
          'data-k': `agir ${f.chave}`,
          'aria-label': `${f.tentando ? andando : parado}: ${nome}`,
          'aria-disabled': f.tentando && 'true',
        }),
        f.detalhe &&
          Pecas.botao('Detalhes', () => detalhar(f.chave), 'liso', {
            'data-k': `detalhes ${f.chave}`,
            'aria-label': `Detalhes: ${nome}`,
            'aria-expanded': String(abertos.has(f.chave)),
            'data-detalhe': f.chave,
          }),
        !!f.detalhe && abertos.has(f.chave) && detalhe(f, nome),
      );
    }

    function desenhar() {
      const { itens, andamento } = agora;
      const cabem = aVista();
      const sinal = JSON.stringify([agora, todas, cabem, [...abertos], itens.map(f => nomeFalha(f, tela.estado()))]);
      if (sinal === desenhado) return;
      desenhado = sinal;
      for (const chave of abertos) if (!itens.some(f => f.chave === chave)) abertos.delete(chave);
      const n = itens.length;
      const titulo = n === 1 ? 'Não abriu' : `${n} não abriram`;
      const passo = andamento
        ? `Abrindo ${andamento.feitos + 1} de ${andamento.total}: ${nomeFalha(andamento, tela.estado())}`
        : '';
      const vistos = todas ? itens : itens.slice(0, cabem);
      const tinhaFoco = raiz.contains(document.activeElement);
      const lugar = [...caixa.querySelectorAll('.falha')].findIndex(li => li.contains(document.activeElement));

      raiz.hidden = !n && !andamento;
      if (n <= cabem) todas = false;
      selo.replaceChildren(
        Pecas.icone(n ? 'falhou' : 'abrindo', 12, n ? 'sit-falhou' : 'sit-abrindo'),
        n ? String(n) : '',
      );
      selo.title = n ? titulo : passo;
      selo.setAttribute('aria-label', selo.title);
      redesenhar(caixa, () =>
        caixa.replaceChildren(
          ...(passo ? [h('p', { class: 'falhas-passo' }, Pecas.icone('abrindo', 12), passo)] : []),
          ...(n
            ? [
                h('h2', { class: 'falhas-titulo' }, Pecas.icone('falhou', 12), titulo),
                h('ul', { class: 'falhas-lista' }, vistos.map(item)),
              ]
            : []),
          ...(n > cabem
            ? [
                Pecas.botao(todas ? 'Mostrar menos' : `Mais ${n - cabem}`, mostrarTodas, 'liso', {
                  'data-k': 'mais',
                  'aria-expanded': String(todas),
                }),
              ]
            : []),
        ),
      );
      if (!n) abrir(false);
      if (!tinhaFoco || raiz.contains(document.activeElement)) return;
      // o item com o teclado saiu: vai ao que ficou no lugar dele, ou ao de antes
      const restam = caixa.querySelectorAll('.falha');
      const vizinho = restam[Math.min(Math.max(lugar, 0), restam.length - 1)];
      if (vizinho) vizinho.querySelector<HTMLElement>('.p-botao')!.focus();
      else tela.largarFoco();
    }

    window.addEventListener('resize', desenhar);

    function mostrarTodas() {
      todas = !todas;
      desenhar();
    }

    return {
      /** O nome de um agente pode ter chegado com o estado. */
      desenhar,
      /** A lista nova. true: algo acabou de falhar, e o pedido que o dono fez não está mais a caminho. */
      mostrar(f: FalhasTela): boolean {
        const novas = f.itens.filter(x => x.vez > (ditas.get(x.chave) ?? 0));
        ditas.clear();
        for (const x of f.itens) ditas.set(x.chave, x.vez);
        agora = f;
        desenhar();
        if (!novas.length) return false;
        const nomes = novas.map(x => nomeFalha(x, tela.estado()));
        const dizer = novas[1]
          ? `${novas.length} não abriram: ${nomes.join('; ')}.`
          : `${nomes[0]}: ${novas[0].motivo}`;
        // o recado de avisar() também é lido: um dos dois, para o leitor de tela não repetir
        if (tela.coberta()) tela.avisar(dizer, 8000, 'erro');
        else fala.textContent = dizer;
        return true;
      },
    };
  },
};
