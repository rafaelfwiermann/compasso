// A faixa dos que fecharam, no alto dos terminais: "3 terminais desta missão fecharam", com a lista e "Reabrir". Só a
// missão à vista, só quem fechou sem querer (AgenteTela.caiu), e nada reabre sozinho. Script comum (sem import), depois de
// agentes.js e pecas.js; os estilos estão em caidos.css.

/** O que a faixa usa da tela. */
interface TelaCaidos {
  ponte: Pick<import('../comum/ipc').Ponte, 'reabrir' | 'abrirMissao' | 'aoReabertura'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  /** O Reabrir de um só: o mesmo do clique na lateral. */
  um(missao: string, id: string): void;
  /** A faixa sumiu com o teclado nela. */
  largarFoco(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Caidos = (() => {
  const CHAVE = 'compasso.caidos.dispensados';
  const PRAZO = 30000; // o mesmo do pedido ao servidor

  /** Dispensar vale para aquela queda: o que cair de novo tem outra hora, e volta. */
  const chaveDe = (projeto: string, a: AgenteTela) => `${projeto}|${a.id}@${a.caiu}`;

  /** Quem a faixa lista, o orquestrador primeiro. motivos: quem se tentou reabrir e não voltou. Pura. */
  function quem(m: MissaoTela | undefined, dispensado: (a: AgenteTela) => boolean, motivos: Map<string, string>) {
    const vale = (a: AgenteTela) =>
      !a.fechado &&
      !a.anterior &&
      (a.caiu ? !dispensado(a) : motivos.has(a.id) && ['falhou', 'encerrado'].includes(a.situacao));
    const orq = (a: AgenteTela) => Number(a.papel === 'orquestrador');
    return (m?.agentes ?? []).filter(vale).sort((a, b) => orq(b) - orq(a));
  }

  const frase = (n: number) => (n > 1 ? `${n} terminais desta missão fecharam` : '1 terminal desta missão fechou');

  function lerDispensados(): string[] {
    try {
      const lista: unknown = JSON.parse(window.localStorage.getItem(CHAVE) ?? '[]');
      return Array.isArray(lista) ? lista.filter(x => typeof x === 'string') : [];
    } catch {
      return []; // estragado: a faixa volta a mostrar
    }
  }

  function criar(raiz: HTMLElement, { ponte, estado, um, largarFoco }: TelaCaidos) {
    const { h, botao } = Pecas;
    const motivos = new Map<string, string>();
    let fila: string[] = []; // os que o "Reabrir" de todos ainda vai pedir
    let vez: { id: string; aceito: boolean; prazo: ReturnType<typeof setTimeout> } | null = null;
    let aberta = false;
    let vista = '';
    let desenhado = '';
    // fora da faixa: escondida, ela não seria lida em voz alta
    const fala = h('span', { class: 'oculto', role: 'status' });
    raiz.after(fala);

    const achar = (id: string) => {
      for (const m of estado()?.missoes ?? []) {
        const a = m.agentes.find(x => x.id === id);
        if (a) return { a, missao: m.codigo };
      }
      return undefined;
    };

    // ---------- reabrir todos, um por vez
    function proximo(): void {
      clearTimeout(vez?.prazo);
      vez = null;
      const id = fila.shift();
      if (!id) return;
      const achado = achar(id);
      if (!achado?.a.caiu) return proximo(); // já voltou, ou saiu da lista
      // o orquestrador abre pelo caminho da missão, sem fila e sem resposta
      const orq = achado.a.papel === 'orquestrador';
      vez = { id, aceito: orq, prazo: setTimeout(esgotou, PRAZO) };
      if (orq) ponte.abrirMissao(achado.missao);
      else ponte.reabrir(id, true);
    }
    function esgotou() {
      const { id } = vez!;
      if (achar(id)?.a.caiu) motivos.set(id, 'Não respondeu a tempo. Use o Reabrir dele.');
      proximo();
      desenhar(vista);
    }
    /** O da vez já subiu (ou não vai subir): é a vez do próximo. */
    function conferir() {
      for (const id of motivos.keys()) {
        const a = achar(id)?.a;
        if (a && !a.caiu && ['trabalhando', 'entregou', 'travou'].includes(a.situacao)) motivos.delete(id);
      }
      if (!vez?.aceito) return;
      const a = achar(vez.id)?.a;
      if (a && (a.caiu || a.situacao === 'abrindo')) return;
      if (a?.situacao === 'falhou') motivos.set(vez.id, 'Não abriu. O motivo está no pé da lateral.');
      proximo();
      conferir();
    }
    ponte.aoReabertura?.((id, motivo) => {
      if (motivo) motivos.set(id, motivo); // também a resposta que chega depois do prazo
      if (vez?.id !== id) return desenhar(vista);
      if (motivo) proximo();
      else vez.aceito = true;
      desenhar(vista);
    });
    function todos(ids: string[]) {
      for (const id of ids) {
        motivos.delete(id);
        if (id !== vez?.id && !fila.includes(id)) fila.push(id);
      }
      if (!vez) proximo();
      desenhar(vista);
    }

    function dispensar(lista: AgenteTela[]) {
      const projeto = estado()!.caminho;
      const novos = lista.filter(a => a.caiu).map(a => chaveDe(projeto, a));
      window.localStorage.setItem(CHAVE, JSON.stringify([...lerDispensados(), ...novos].slice(-500)));
      for (const a of lista) motivos.delete(a.id);
      fila = fila.filter(id => !lista.some(a => a.id === id)); // dispensado não se reabre
      aberta = false;
      desenhar(vista);
    }

    function item(a: AgenteTela, missao: string) {
      const motivo = motivos.get(a.id);
      return h(
        'li',
        null,
        Pecas.icone(IA_DO_AGENTE, 14),
        h('span', { class: 'codigo' }, a.codigo),
        h('span', { class: 'nome' }, a.task ? nomeAgente(a) : a.papel),
        botao('Reabrir', () => um(missao, a.id), '', { 'data-k': `r ${a.id}`, 'aria-label': `Reabrir ${a.codigo}` }),
        motivo && h('p', { class: 'p-erro' }, motivo),
      );
    }

    /** missao: o código da que está à vista. Igual não redesenha, para não engolir um clique em andamento. */
    function desenhar(missao: string) {
      vista = missao;
      conferir();
      const e = estado();
      const dispensados = new Set(lerDispensados());
      const m = e?.missoes.find(x => x.codigo === missao);
      const lista = quem(m, a => dispensados.has(chaveDe(e!.caminho, a)), motivos);
      const indo = lista.some(a => a.id === vez?.id || fila.includes(a.id));
      const json = JSON.stringify([missao, aberta, indo, lista.map(a => [a.id, a.codigo, a.task, motivos.get(a.id)])]);
      if (json === desenhado) return;
      desenhado = json;
      const tinhaFoco = raiz.contains(document.activeElement);
      const texto = lista.length ? frase(lista.length) : '';
      if (fala.textContent !== texto) fala.textContent = texto;
      raiz.hidden = !lista.length;
      if (!lista.length) {
        raiz.replaceChildren();
        if (tinhaFoco) largarFoco();
        return;
      }
      const reabrir = () => {
        if (!indo) todos(lista.map(a => a.id));
      };
      const alternar = () => {
        aberta = !aberta;
        desenhar(vista);
      };
      redesenhar(raiz, () =>
        raiz.replaceChildren(
          h(
            'div',
            { class: 'caidos-topo' },
            icone('interrompido', 12, 'sit-interrompido'),
            h('p', null, texto),
            botao(indo ? 'Reabrindo…' : 'Reabrir', reabrir, '', { 'data-k': 'todos', 'aria-disabled': indo && 'true' }),
            botao(aberta ? 'Esconder lista' : 'Ver lista', alternar, 'liso', {
              'data-k': 'lista',
              'aria-expanded': String(aberta),
            }),
            botao('Dispensar', () => dispensar(lista), 'liso', {
              'data-k': 'dispensar',
              title: 'Some até outro terminal fechar',
            }),
          ),
          ...(aberta
            ? [
                h(
                  'ul',
                  null,
                  lista.map(a => item(a, missao)),
                ),
              ]
            : []),
        ),
      );
    }

    return { desenhar };
  }

  return { criar, quem, frase };
})();
