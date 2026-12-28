// O lugar de cada missão na lista: fixada no topo (aparência, guardada aqui, por projeto) ou arquivada (fora da lista, até o
// dono trazer de volta), e o arquivar com "Desfazer". Script comum (sem import), depois de agentes.js, pecas.js,
// lateral-lugar.js e lateral.js; os estilos estão em lateral.css.

/** O estado como a tela o usa: em missoes, só as que aparecem. */
type EstadoSeparado = import('../comum/ipc').EstadoTela & { arquivadas?: MissaoTela[] };
type PonteArquivar = Pick<import('../comum/ipc').Ponte, 'arquivarMissao'>;
type Avisar = (mensagem: string, ms?: number, tom?: 'erro') => void;

/** O que o arquivar usa da tela. */
interface TelaArquivar {
  ponte: PonteArquivar;
  lugar: ReturnType<typeof LateralLugar.criar>;
  /** A tela tem o processo do agente de pé. */
  vivo(id: string): boolean;
  estado(): EstadoSeparado | undefined;
  /** Mostra a missão: a que estava à vista volta a ela no "Desfazer". */
  ver(missao: string): void;
  aVista(): string;
  avisar: Avisar;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const MissoesLista = (() => {
  const CHAVE = 'compasso.missoes.fixadas';

  /**
   * Tira de missoes as arquivadas. A que tem terminal avulso (arquivada pela linha de comando, que não os conhece) fica até
   * ele fechar: escondida, ele sumiria junto. Pura.
   */
  function separar(e: import('../comum/ipc').EstadoTela): EstadoSeparado {
    const fica = (m: MissaoTela) => !m.arquivada || !!e.avulsos?.some(a => a.missao === m.codigo);
    return { ...e, missoes: e.missoes.filter(fica), arquivadas: e.missoes.filter(m => !fica(m)) };
  }

  /** "<pasta do projeto>|M1", na ordem em que foram fixadas. Guardado estragado: nenhuma. */
  const fixadas = () => lerChaves(window.localStorage.getItem(CHAVE));
  const fixada = (caminho: string, codigo: string) => fixadas().has(`${caminho}|${codigo}`);
  function fixar(caminho: string, codigo: string) {
    const todas = fixadas(); // lidas agora: outra janela pode ter mudado as dela
    const chave = `${caminho}|${codigo}`;
    if (!todas.delete(chave)) todas.add(chave);
    window.localStorage.setItem(CHAVE, JSON.stringify([...todas]));
  }
  /** As fixadas primeiro; o resto como veio. A fixada que sumiu ou foi arquivada não deixa buraco. */
  function ordenar<T extends { codigo: string }>(missoes: T[], caminho: string): T[] {
    const ordem = [...fixadas()];
    const lugar = (m: T) => {
      const i = ordem.indexOf(`${caminho}|${m.codigo}`);
      return i < 0 ? ordem.length : i;
    };
    return [...missoes].sort((a, b) => lugar(a) - lugar(b));
  }

  /**
   * Arquiva na hora e deixa o "Desfazer" no lugar da linha. Com o orquestrador aberto, pergunta antes, na linha, dizendo o
   * que fecha.
   */
  function arquivamento(tela: TelaArquivar) {
    interface Em {
      codigo: string;
      nome: string;
      fase: 'pergunta' | 'indo' | 'feito' | 'voltando';
      /** O orquestrador aberto de que se avisou. */
      orq?: string;
      naFrente: boolean;
      volta: HTMLElement | null;
    }
    let em: Em | undefined;
    const aberto = (codigo: string) =>
      tela
        .estado()
        ?.missoes.find(m => m.codigo === codigo)
        ?.agentes.find(a => orquestradorAtual(a) && tela.vivo(a.id))?.codigo;

    function largar() {
      if (!em) return;
      const { codigo } = em;
      em = undefined;
      tela.lugar.nota(codigo, null);
    }
    /** A nota tirada pelo dono: o teclado volta para onde estava; se aquilo sumiu, à lista. */
    function desistir() {
      const { volta, codigo } = em!;
      largar();
      volta?.focus();
      if (document.activeElement !== volta) tela.lugar.focar(codigo);
    }
    function anotar(codigo: string, texto: string, ...botoes: HTMLButtonElement[]) {
      const { h } = Pecas;
      const id = `lateral-nota-${codigo}`;
      for (const b of botoes) b.setAttribute('aria-describedby', id);
      const el = h(
        'div',
        {
          class: 'lateral-nota p-tela',
          onkeydown: (e: KeyboardEvent) => {
            e.stopPropagation(); // as setas da lista não são daqui
            if (e.key !== 'Escape') return;
            e.preventDefault();
            desistir();
          },
        },
        h('p', { id, role: 'status' }, texto),
        h('div', null, botoes),
      );
      tela.lugar.nota(codigo, el);
    }
    const chave = (texto: string) => ({ 'data-k': `nota ${texto}` });

    function mandar() {
      em!.fase = 'indo';
      tela.avisar(`Arquivando ${em!.nome}…`, 3000);
      tela.ponte.arquivarMissao!(em!.codigo, true);
    }
    function perguntar() {
      const ficar = Pecas.botao('Manter na lista', desistir, '', chave('ficar'));
      const ir = () => {
        tirarPergunta();
        mandar();
      };
      const agir = Pecas.botao('Arquivar', ir, '', chave('agir'));
      const texto = `Arquivar ${em!.nome}? O ${em!.orq} está aberto e será fechado. A conversa fica guardada.`;
      anotar(em!.codigo, texto, ficar, agir);
      ficar.focus();
    }
    /** Só tira o que está à vista: o pedido segue. */
    function tirarPergunta() {
      tela.lugar.nota(em!.codigo, null);
      tela.lugar.focar(em!.codigo);
    }
    function oferecerDesfazer() {
      const desfazer = Pecas.botao(
        'Desfazer',
        () => {
          if (em?.fase !== 'feito') return;
          em.fase = 'voltando';
          trazer(tela.ponte, em.codigo, tela.avisar);
        },
        '',
        chave('desfazer'),
      );
      const x = Pecas.botaoIcone('fechar', 'Fechar o aviso', desistir, chave('fechar'));
      anotar(em!.codigo, `Arquivei ${em!.nome}.`, desfazer, x);
      // depois do resto do estado novo: sem outra missão, o Início leva o teclado para ele
      queueMicrotask(() => desfazer.focus());
    }

    return {
      /** O servidor não conhece os terminais avulsos: por eles, quem recusa é a tela. */
      pedir(m: MissaoTela, avulsos: AvulsoTela[] = []) {
        const dela = avulsos.filter(a => a.missao === m.codigo).map(a => a.titulo);
        if (dela.length)
          return tela.avisar(
            `Não dá para arquivar a ${m.codigo}: feche antes ${dela.join(', ')} (o × na lateral) e arquive de novo.`,
            8000,
            'erro',
          );
        const volta = document.activeElement as HTMLElement | null;
        largar();
        const naFrente = tela.aVista() === m.codigo;
        em = { codigo: m.codigo, nome: m.nome, fase: 'pergunta', orq: aberto(m.codigo), naFrente, volta };
        if (em.orq) perguntar();
        else mandar();
      },
      /** A cada estado, antes de a lateral se desenhar com ele. */
      estado(e: EstadoSeparado) {
        if (!em) return;
        const { codigo, fase } = em;
        const naLista = e.missoes.some(m => m.codigo === codigo);
        if (fase === 'pergunta') {
          if (naLista && aberto(codigo) === em.orq) return;
          largar();
          tela.avisar(`A situação da ${codigo} mudou: nada foi arquivado.`);
        } else if (fase === 'indo') {
          if (naLista) return;
          em.fase = 'feito';
          oferecerDesfazer();
        } else if (naLista) {
          // voltou, pelo "Desfazer" daqui ou por outro caminho
          const { naFrente } = em;
          const minha = fase === 'voltando';
          largar();
          if (!minha) return;
          if (naFrente) tela.ver(codigo);
          queueMicrotask(() => tela.lugar.focar(codigo));
        }
      },
      /** O servidor recusou um pedido: ele não diz qual. */
      erro() {
        if (em?.fase === 'indo') em = undefined;
        else if (em?.fase === 'voltando') em.fase = 'feito';
      },
    };
  }
  function trazer(ponte: PonteArquivar, codigo: string, avisar: Avisar) {
    if (!ponte.arquivarMissao) return avisar(Lado.REABRIR, 8000, 'erro');
    ponte.arquivarMissao(codigo, false);
  }
  /** A seção "Arquivadas" do fim da lateral: recolhida, só diz quantas são. */
  function secao(
    missoes: MissaoTela[],
    aberta: boolean,
    alternar: () => void,
    voltar: (codigo: string) => void,
    itens: (m: MissaoTela) => ItemMenu[] = () => [],
  ) {
    const { h, botao, icone } = Pecas;
    const titulo = h(
      'button',
      {
        type: 'button',
        class: 'arquivadas-titulo',
        'data-k': 'arquivadas',
        'aria-expanded': String(aberta),
        onclick: alternar,
      },
      icone('seta', 12),
      h('span', null, 'Arquivadas '),
      h('span', { class: 'quantos' }, String(missoes.length)),
    );
    function mais(m: MissaoTela) {
      const doMenu = itens(m);
      if (!doMenu.length) return false;
      const b: HTMLButtonElement = h(
        'button',
        {
          type: 'button',
          class: 'p-botao-icone',
          'data-k': `mais:${m.codigo}`,
          title: 'Mais ações',
          'aria-label': `Mais ações de ${m.nome}`,
          'aria-haspopup': 'menu',
          onclick: () => Pecas.menu(b, doMenu),
        },
        h('span', { 'aria-hidden': 'true' }, '⋯'),
      );
      return b;
    }
    const linha = (m: MissaoTela) =>
      h(
        'li',
        null,
        h('span', { class: 'nome', title: `${m.codigo} ${m.nome}` }, m.nome),
        mais(m),
        // a mesma chave da linha da missão: trazida de volta, o teclado vai para ela
        botao('Trazer de volta', e => e.detail < 2 && voltar(m.codigo), 'liso', {
          'data-k': `m${m.codigo}`,
          'aria-label': `Trazer de volta ${m.nome}`,
        }),
      );
    return h('div', { class: 'arquivadas' }, titulo, aberta && h('ul', null, missoes.map(linha)));
  }

  return { separar, fixada, fixadas, fixar, ordenar, arquivamento, trazer, secao };
})();
