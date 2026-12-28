// Quem espera para abrir: no lugar do terminal dele, na grade, por que espera e o que o dono pode fazer. Nada abre por
// cima; quando ele abre, chegada.ts põe o terminal no mesmo lugar. Script comum (sem import), depois de agentes.js, pecas.js,
// terminal.js, lado.js e fechar.js; os estilos estão em paineis.css.

/** O que o lugar de quem espera usa da tela. */
interface TelaFila {
  ponte: Pick<import('../comum/ipc').Ponte, 'abrirAgora'>;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'adicionar' | 'agente'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  /** Larga o lugar e pede para tirar da fila. */
  fechar: Pick<ReturnType<typeof Fechar.criar>, 'remover' | 'mandarFechar'>;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Fila = {
  criar({ ponte, abas, paineis, estado, fechar, avisar }: TelaFila) {
    /** O que o abre sozinho e o que o "Abrir agora" faz, pelo motivo. */
    const EXPLICA = new Map([
      [
        'desligado',
        'Ele ainda não começou e abre sozinho quando você ligar o Claude de novo: Configurações, Suas IAs, Claude Code.',
      ],
      [
        'limite',
        'Ele ainda não começou e abre sozinho quando as 5 horas do Claude voltarem. "Abrir agora" não espera: ele ' +
          'abre no Claude e pode parar no meio se o limite acabar.',
      ],
      [
        'limite_codex',
        'Ele ainda não começou e abre sozinho quando couber no limite do Codex. "Abrir agora" não espera: ele pode ' +
          'parar no meio se o limite acabar.',
      ],
      [
        'codex',
        'Ele ainda não começou e abre sozinho quando o Codex puder. "Abrir agora" não espera, mas ele não abre se o ' +
          'Codex recusar.',
      ],
    ]);

    interface Lugar {
      /** O que está em abas enquanto é este lugar que está na grade; o terminal dele entra com outro. */
      aba: Aba;
      codigo: string;
      atualizar(a: AgenteTela): void;
      perguntar(): void;
    }
    const lugares = new Map<string, Lugar>();
    const achar = (id: string) => {
      for (const m of estado()?.missoes ?? []) for (const a of m.agentes) if (a.id === id) return { m, a };
      return undefined;
    };

    function largar(id: string) {
      lugares.delete(id);
      fechar.remover(id);
    }

    function criar(m: MissaoTela, a: AgenteTela) {
      const { h, botao } = Pecas;
      const { id, codigo } = a;
      const corpo = paineis.adicionar(id, `${codigo} ${nomeAgente(a)}`, m.codigo);
      const nome = h('p', null);
      const frase = h('p', { id: `fila-espera-${id}` });
      const explica = h('p', { class: 'p-suave' });
      const pergunta = h('p', { id: `fila-tirar-${id}` }, `Tirar ${codigo} da fila? Ele ainda não começou.`);
      const abrir = botao(
        'Abrir agora',
        () => {
          if (!ponte.abrirAgora) return avisar(Lado.REABRIR, 8000, 'erro');
          ponte.abrirAgora(id);
          avisar(`Abrindo ${codigo}…`, 3000); // a lateral só muda quando a árvore voltar
        },
        '',
        { 'aria-describedby': frase.id },
      );
      const tirar = botao('Tirar da fila', () => perguntar(), '', { 'aria-describedby': frase.id });
      const esconder = botao('Esconder', () => largar(id), 'liso', { title: 'Ele continua na fila' });
      const manter = botao('Manter na fila', () => voltar(), '', { 'aria-describedby': pergunta.id });
      const confirmar = botao(
        'Tirar da fila',
        () => {
          fechar.mandarFechar(id);
          avisar(`Tirando ${codigo} da fila…`, 3000);
        },
        'perigo',
      );
      const espera = [nome, frase, explica, h('div', null, abrir, tirar, esconder)];
      const certeza = [pergunta, h('div', null, manter, confirmar)];
      const el = h(
        'div',
        {
          class: 'na-fila p-tela',
          tabindex: '-1',
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || pergunta.hidden) return;
            e.preventDefault();
            voltar();
          },
        },
        h('p', null, h('b', null, `${codigo} na fila`)),
        ...espera,
        ...certeza,
      );
      const trocar = (perguntando: boolean) => {
        for (const x of espera) x.hidden = perguntando;
        for (const x of certeza) x.hidden = !perguntando;
      };
      function perguntar() {
        trocar(true);
        manter.focus();
      }
      function voltar() {
        trocar(false);
        tirar.focus();
      }
      trocar(false);
      corpo.append(el);
      const focar = () => {
        if (!el.contains(document.activeElement)) (!pergunta.hidden ? manter : !abrir.hidden ? abrir : tirar).focus();
      };

      const lugar: Lugar = {
        aba: Terminais.semTerminal(abas, id, el, focar),
        codigo,
        perguntar,
        atualizar(a) {
          const naFila = visual(a) === 'fila';
          const comFoco = el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
          if (!naFila && !pergunta.hidden) {
            trocar(false);
            avisar(`${codigo} já saiu da fila: nada foi feito.`);
          }
          nome.textContent = nomeAgente(a);
          if (naFila) {
            const porque = a.fila!.porque;
            explica.textContent =
              (porque ? `Motivo: ${porque}. ` : '') +
              (EXPLICA.get(a.fila!.motivo) ??
                'Ele ainda não começou e abre sozinho quando chegar a vez. "Abrir agora" não espera, mesmo com o ' +
                  'computador apertado.');
            const ha = h('span', { 'data-ha': '1' });
            porTempo(ha, a.desde);
            frase.replaceChildren(`${lugarFila(a)} · `, ha);
          } else {
            frase.textContent = 'Saiu da fila e está abrindo…';
            explica.textContent = '';
          }
          // com o Claude desligado, o servidor recusa abrir
          abrir.hidden = !pergunta.hidden || !naFila || a.fila!.motivo === 'desligado';
          tirar.hidden = !pergunta.hidden || !naFila;
          // o botão que sumiu levaria o teclado junto, e o terminal dele não o receberia
          if (comFoco?.closest('[hidden]')) el.focus();
        },
      };
      lugares.set(id, lugar);
      lugar.atualizar(a);
      paineis.agente(comPergunta(m, a), m.codigo, m.nome);
    }

    return {
      /** Dá a quem espera um lugar na grade, se ainda não tem; levar o dono até ele é do clique (renderer.ts). */
      lugar(id: string) {
        const achado = achar(id);
        if (!achado || visual(achado.a) !== 'fila') return;
        const tem = lugares.get(id);
        if (!tem || abas.get(id) !== tem.aba) criar(achado.m, achado.a);
      },
      /** O × do cabeçalho do lugar: ele mesmo pergunta. */
      perguntar: (id: string) => lugares.get(id)?.perguntar(),
      /** Chegou estado novo: o lugar e o motivo acompanham; quem saiu da fila sem abrir leva o lugar junto. */
      atualizar() {
        for (const [id, lugar] of lugares) {
          if (abas.has(id) && abas.get(id) !== lugar.aba) {
            lugares.delete(id); // o terminal dele chegou
            continue;
          }
          const a = achar(id)?.a;
          if (a && !a.fechado && ['fila', 'abrindo', 'trabalhando'].includes(visual(a))) lugar.atualizar(a);
          else {
            largar(id);
            avisar(`${lugar.codigo} saiu da fila.`, 3000);
          }
        }
      },
    };
  },
};
