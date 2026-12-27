// O lugar de cada missão na lista: fixada no topo (aparência, guardada aqui, por projeto) ou arquivada (fora da lista, até o
// dono trazer de volta). Script comum (sem import), depois de agentes.js, pecas.js e lateral.js; os estilos estão em
// lateral.css.

/** O estado como a tela o usa: em missoes, só as que aparecem. */
type EstadoSeparado = import('../comum/ipc').EstadoTela & { arquivadas?: MissaoTela[] };
type PonteArquivar = Pick<import('../comum/ipc').Ponte, 'arquivarMissao'>;
type Avisar = (mensagem: string, ms?: number, tom?: 'erro') => void;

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

  /** Arquiva depois de confirmar. O servidor não conhece os terminais avulsos: por eles, quem recusa é a tela. */
  function arquivar(ponte: PonteArquivar, m: MissaoTela, avulsos: AvulsoTela[] = [], avisar: Avisar) {
    const dela = avulsos.filter(a => a.missao === m.codigo).map(a => a.titulo);
    if (dela.length)
      return avisar(
        `Não dá para arquivar a ${m.codigo}: feche antes ${dela.join(', ')} (o × na lateral) e arquive de novo.`,
        8000,
        'erro',
      );
    const frase = 'Ela sai da lista. Nada é apagado, e você pode trazer de volta.';
    Pecas.janela(`Arquivar ${m.nome}?`, Pecas.h('p', null, frase), [
      { texto: 'Arquivar', fazer: () => ponte.arquivarMissao!(m.codigo, true) },
    ]);
  }
  function trazer(ponte: PonteArquivar, codigo: string, avisar: Avisar) {
    if (!ponte.arquivarMissao) return avisar(Lado.REABRIR, 8000, 'erro');
    ponte.arquivarMissao(codigo, false);
  }
  /** Missão nova com o nome de uma arquivada: a frase do servidor e o caminho de volta. false: a recusa é outra. */
  function oferecer(mensagem: string, arquivadas: MissaoTela[], voltar: (codigo: string) => void): boolean {
    const m = arquivadas.find(x => mensagem.includes(`${x.codigo} está arquivada`));
    if (!m) return false;
    Pecas.janela(m.nome, Pecas.h('p', null, mensagem), [{ texto: 'Trazer de volta', fazer: () => voltar(m.codigo) }]);
    return true;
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

  return { separar, fixada, fixadas, fixar, ordenar, arquivar, trazer, oferecer, secao };
})();
