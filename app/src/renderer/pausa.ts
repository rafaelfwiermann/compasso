// Pausar e continuar na tela: a placa do pausado, no lugar dele na grade (com ou sem terminal), o item do "⋯" com a memória
// e o motivo, e o que o lado principal responde (main/pausa.ts). Script comum (sem import), depois de agentes.js, pecas.js
// e paineis.js; os estilos estão em pausa.css.

type RespostaPausa = import('../comum/pausa').RespostaPausa;

/** O que a pausa usa da tela. */
interface TelaPausa {
  ponte: Pick<import('../comum/ipc').Ponte, 'pausa' | 'aoPausa'>;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro' | 'pausado' | 'adicionar' | 'agente'>;
  estado(): import('../comum/ipc').EstadoTela | undefined;
  /** A janela própria de um terminal não cria o painel de quem não tem terminal. */
  semLugares?: boolean;
  /** Há um ditado sendo gravado para este terminal. */
  gravando(id: string): boolean;
}

/** O que a placa diz; desde: entra no meio da frase ("há 4 min"), e anda sozinho. */
interface Placa {
  antes: string;
  desde?: string;
  depois?: string;
  erro?: boolean;
  botao?: 'Continuar' | 'Tentar de novo' | 'Voltando…' | 'fechar';
}

/** "350 MB", "1,4 GB"; '' se não se sabe. Pura. */
const emMemoria = (bytes: number) =>
  !bytes
    ? ''
    : bytes < 1000 * 1048576
      ? `${Math.round(bytes / 1048576)} MB`
      : `${(bytes / 1073741824).toFixed(1).replace('.', ',')} GB`;

/** O que a placa do agente mostra; null: não há placa. abrindo: o painel pausado está sendo aberto de novo. Pura. */
function placaDoPausado(
  a: AgenteTela | undefined,
  o: { pedindo?: 'pausar' | 'continuar'; recusa?: string; falha?: string; abrindo?: boolean; liberou?: string },
): Placa | null {
  if (o.pedindo === 'pausar') return { antes: 'Pausando… O que você digitar agora fica guardado.' };
  if (a?.pausado) {
    const indo = o.pedindo === 'continuar';
    const falha = !indo && (a.pausado.falha || o.falha);
    const n = a.pausado.avisos ?? 0;
    const esperam = n ? ` ${n === 1 ? '1 aviso espera' : `${n} avisos esperam`} por ele.` : '';
    const botao = indo ? 'Voltando…' : falha ? 'Tentar de novo' : 'Continuar';
    if (falha)
      return { antes: `Não voltou: ${falha.replace(/\.$/, '')}. A conversa continua guardada.`, erro: true, botao };
    const entregou = a.situacao === 'entregou';
    // na placa, e não num recado, que cobriria o "Continuar" do terminal do canto
    const liberou = o.liberou ? ` Liberou cerca de ${o.liberou}.` : '';
    return {
      antes: entregou ? 'Já entregou. Pausado ' : 'Pausado ',
      desde: a.pausado.desde,
      depois: `${entregou ? ', com a conversa guardada.' : '. A conversa está guardada.'}${liberou}${esperam}`,
      botao,
    };
  }
  if (o.abrindo) return { antes: 'Abrindo de novo na mesma conversa…' };
  return o.recusa ? { antes: `Não pausei: ${o.recusa}`, erro: true, botao: 'fechar' } : null;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js e o janela-terminal.js
const Pausa = {
  criar({ ponte, abas, paineis, estado, semLugares, gravando }: TelaPausa) {
    const pedindo = new Map<string, 'pausar' | 'continuar'>();
    const recusas = new Map<string, { texto: string; prazo: ReturnType<typeof setTimeout> }>();
    const falhas = new Map<string, string>(); // a volta que o servidor recusou na hora
    const liberou = new Map<string, string>(); // a memória que a pausa devolveu, para a placa
    const menu = new Map<string, HTMLButtonElement>(); // o item do menu aberto, à espera da resposta
    const agente = (id: string) =>
      estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(a => a.id === id);

    function pintar(id: string): void {
      const quadro = paineis.quadro(id);
      if (!quadro) return;
      const a = agente(id);
      let el = quadro.querySelector<HTMLElement>(':scope > .pausa-placa');
      const p = placaDoPausado(a, {
        pedindo: pedindo.get(id),
        recusa: recusas.get(id)?.texto,
        falha: falhas.get(id),
        liberou: liberou.get(id),
        abrindo: !!abas.get(id)?.pausado && a?.situacao === 'abrindo',
      });
      const comFoco = !!el?.contains(document.activeElement);
      if (!p) {
        el?.remove();
        if (comFoco) abas.get(id)?.term.focus();
        return;
      }
      el ??= quadro.appendChild(Pecas.h('div', { class: 'pausa-placa' }));
      const chave = JSON.stringify(p);
      if (el.dataset.chave === chave) return; // igual não redesenha: o leitor de tela repetiria
      el.dataset.chave = chave;
      // com o pausado na placa, o teclado dele é o botão (o focusin abaixo), também o que já estava no terminal
      const parou = !!a?.pausado && !el.hasAttribute('data-parado') && quadro.contains(document.activeElement);
      el.toggleAttribute('data-parado', !!a?.pausado);
      const tempo = p.desde ? Pecas.h('span', { class: 'tempo', 'data-ha': '1' }) : null;
      const texto = Pecas.h(
        'span',
        { role: p.erro ? 'alert' : 'status', class: p.erro ? 'p-erro' : null },
        p.antes,
        tempo,
        p.depois,
      );
      if (tempo) porTempo(tempo, p.desde!);
      const botao =
        p.botao === 'fechar'
          ? Pecas.botaoIcone('fechar', 'Fechar o aviso', () => esquecer(id))
          : p.botao &&
            Pecas.botao(
              p.botao,
              () => continuar(id),
              '',
              { 'aria-disabled': p.botao === 'Voltando…' ? 'true' : null },
              'usar',
            );
      el.replaceChildren(texto, ...(botao ? [botao] : []));
      if (comFoco || parou) el.querySelector('button')?.focus();
    }

    function esquecer(id: string): void {
      clearTimeout(recusas.get(id)?.prazo);
      recusas.delete(id);
      pintar(id);
    }

    function continuar(id: string): void {
      if (pedindo.has(id)) return;
      falhas.delete(id);
      liberou.delete(id);
      pedindo.set(id, 'continuar');
      pintar(id);
      ponte.pausa?.(id, 'continuar');
    }

    function pausar(id: string): void {
      if (pedindo.has(id)) return;
      esquecer(id);
      pedindo.set(id, 'pausar');
      pintar(id);
      ponte.pausa?.(id, 'pausar');
    }

    /** O pausado que não tem terminal (o app reabriu com ele assim) ganha um lugar, só com a placa. */
    function criarLugar(a: AgenteTela, m: MissaoTela): void {
      const corpo = paineis.adicionar(a.id, `${a.codigo} ${nomeAgente(a)}`, m.codigo);
      corpo.tabIndex = -1;
      const term = { element: corpo, options: {}, focus: () => corpo.focus(), dispose() {}, scrollToBottom() {} };
      const aba = {
        term,
        saiu: 0,
        pausado: true,
        semTerminal: true,
        tamanho: new ResizeObserver(() => {}),
        ajustar() {},
      };
      abas.set(a.id, aba as Partial<Record<keyof Aba, unknown>> as Aba);
      paineis.agente(comPergunta(m, a), m.codigo, m.nome);
    }

    function marcarPausado(id: string): void {
      const aba = abas.get(id);
      if (aba) aba.pausado = true;
      paineis.pausado(id);
    }

    function respondeuVer(b: HTMLButtonElement, r: RespostaPausa): void {
      // Codex, Antigravity e quem roda fora do app: o item não se aplica
      if (r.codigo === 'outra-ia' || r.codigo === 'fora-do-app') {
        if (document.activeElement === b) (b.previousElementSibling as HTMLElement | null)?.focus();
        return b.remove();
      }
      b.querySelector('.p-menu-nota')!.textContent = emMemoria(r.memoria);
      if (r.motivo) impedir(b, r.motivo);
    }

    /** O item fica, apagado, com o motivo embaixo: o teclado ainda chega nele para ler. */
    function impedir(b: HTMLButtonElement, motivo: string): void {
      b.setAttribute('aria-disabled', 'true');
      b.append(Pecas.h('span', { class: 'p-menu-motivo' }, motivo));
      b.dispatchEvent(new Event('p-menu-mudou', { bubbles: true })); // cresceu: o menu se reposiciona
    }

    ponte.aoPausa?.((id, r) => {
      if (r.acao === 'ver') {
        const b = menu.get(id);
        if (b?.isConnected) respondeuVer(b, r);
        return;
      }
      pedindo.delete(id);
      if (r.acao === 'continuar') {
        if (r.motivo) falhas.set(id, r.motivo);
        else pedindo.set(id, 'continuar'); // "Voltando…" até a árvore dizer
      } else if (r.motivo) recusas.set(id, { texto: r.motivo, prazo: setTimeout(() => esquecer(id), 12000) });
      else {
        marcarPausado(id);
        liberou.set(id, emMemoria(r.memoria));
      }
      pintar(id);
    });

    // o terminal do pausado não recebe tecla: quem o foca (clique, F6, lateral) cai no botão da placa
    document.addEventListener('focusin', e => {
      const alvo = e.target as Element;
      if (alvo.closest?.('.em-janela')) return; // o lugar de quem está noutra janela tem botões próprios
      const corpo = alvo.closest?.('.quadro-corpo');
      corpo?.parentElement?.querySelector<HTMLElement>(':scope > .pausa-placa[data-parado] button')?.focus();
    });

    return {
      /** A cada estado novo, depois de a missão à vista estar escolhida. */
      estado(e: import('../comum/ipc').EstadoTela): void {
        for (const m of e.missoes)
          for (const a of m.agentes) {
            if (a.fechado || a.anterior) continue; // quem fecha tira o painel; o substituído é só histórico
            if (a.pausado && !abas.has(a.id) && !semLugares) criarLugar(a, m);
            if (a.pausado) marcarPausado(a.id);
            else falhas.delete(a.id);
            // voltou a abrir, ou voltou e não conseguiu: o "Voltando…" acabou
            if ((!a.pausado || a.pausado.falha) && pedindo.get(a.id) === 'continuar') pedindo.delete(a.id);
            pintar(a.id);
          }
      },
      /** Os itens do "⋯" do terminal. vivo: o processo está de pé. */
      itens(id: string, vivo: boolean): ItemMenu[] {
        const a = agente(id);
        if (!a || !ponte.pausa || !estado()?.pausa || a.anterior) return [];
        if (a.pausado)
          return [
            {
              texto: 'Continuar',
              icone: 'usar',
              dica: 'Abre a IA de novo na mesma conversa.',
              fazer: () => continuar(id),
            },
          ];
        if (!vivo || pedindo.has(id)) return [];
        return [
          {
            texto: 'Pausar para poupar memória',
            icone: 'pausado',
            nota: () => document.createTextNode('medindo…'),
            dica: 'Fecha a IA e libera a memória. A conversa fica guardada.',
            fazer: () => pausar(id),
            aoDesenhar(b) {
              menu.set(id, b);
              if (!gravando(id)) return ponte.pausa!(id, 'ver');
              b.querySelector('.p-menu-nota')!.textContent = '';
              impedir(b, 'Há um ditado sendo gravado para este terminal: termine antes.');
            },
          },
        ];
      },
    };
  },
};
