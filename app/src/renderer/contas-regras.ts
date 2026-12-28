// As contas a mais do Claude e do Codex, como a tela as lê da configuração: quais há, o nome de cada uma e em qual o projeto ou a
// missão abre. A escolha de verdade é do servidor (escolherConta, em nucleo/contas_escolha.go). Só funções puras. Script comum
// (sem import), antes de uso.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o uso.js, o inicio-contas.js e os config-*.js
const ContasIa = (() => {
  type Ia = import('../comum/ias').ChaveIa;
  type Config = Pick<
    import('../comum/config').Config,
    'contas' | 'contas_do_programa' | 'conta_padrao' | 'conta_do_projeto' | 'varias_contas'
  > | null;
  const COM_CONTAS: readonly Ia[] = ['claude', 'codex'];

  /** O servidor tem contas; o antigo não manda o campo. */
  const sabe = (c: Config, ia: Ia) => COM_CONTAS.includes(ia) && c?.varias_contas !== undefined;
  const outras = (c: Config, ia: Ia, tiradas: boolean) =>
    sabe(c, ia) ? (c?.contas?.[ia] ?? []).filter(x => !!x.tirada === tiradas) : [];
  /** Os ids, a do programa primeiro e sem as tiradas. */
  const lista = (c: Config, ia: Ia): string[] => [ia, ...outras(c, ia, false).map(x => x.id)];
  const varias = (c: Config, ia: Ia) => lista(c, ia).length > 1;
  const ligada = (c: Config, ia: Ia) => c?.varias_contas?.[ia] !== false;
  const nome = (c: Config, ia: Ia, id: string): string =>
    id === ia
      ? c?.contas_do_programa?.[ia] || 'Do programa'
      : c?.contas?.[ia]?.find(x => x.id === id)?.nome || 'Conta sem nome';
  const padrao = (c: Config, ia: Ia): string => c?.conta_padrao?.[ia] || ia;
  /** A que o dono escolheu para o projeto; '': segue a padrão. */
  const escolhida = (c: Config, ia: Ia, caminho: string): string =>
    c?.conta_do_projeto?.[caminho.toLowerCase()]?.[ia] ?? '';
  /** Em que conta abre o que é novo no projeto; caminho '': sem projeto, a padrão. */
  const doProjeto = (c: Config, ia: Ia, caminho: string): string =>
    (ligada(c, ia) && escolhida(c, ia, caminho)) || padrao(c, ia);

  /** "a, b e c". */
  const junto = (itens: string[]) =>
    itens.length < 2 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`;

  /** O que há de errado com o login da conta, e o que fazer; null: nada, ou não se sabe. */
  function problema(
    s: import('../comum/contas').SituacaoDaConta | undefined,
  ): { palavra: string; frase: string } | null {
    if (s?.repetida)
      return {
        palavra: 'repetida',
        frase: 'O login desta conta é o de outra da lista, e é nele que tudo abre. Entre de novo, com a conta certa.',
      };
    return s?.situacao === 'fora' || s?.situacao === 'outra'
      ? { palavra: 'falta entrar', frase: 'Falta entrar nesta conta: nada novo abre com ela.' }
      : null;
  }

  return {
    ...{ junto, problema, sabe, lista, varias, ligada, nome, padrao, escolhida, doProjeto },
    /** As que o dono tirou e pode pôr de volta. */
    tiradas: (c: Config, ia: Ia) => outras(c, ia, true),
    /** Há o que ligar ou desligar: mais de uma conta, ou a opção já desligada. */
    usa: (c: Config, ia: Ia) => varias(c, ia) || (COM_CONTAS.includes(ia) && !ligada(c, ia)),
    /** As missões abertas que seguem noutra conta que não esta, porque a conversa delas começou lá; '' se não há. */
    seguemNoutra(c: Config, missoes: MissaoTela[], ia: 'claude' | 'codex', id: string): string {
      const de = new Map<string, string[]>();
      for (const m of missoes)
        if (m.aberta && m.contas && m.contas[ia] !== id)
          de.set(m.contas[ia], [...(de.get(m.contas[ia]) ?? []), m.codigo]);
      return [...de]
        .map(([conta, ms]) =>
          ms.length > 1
            ? `As ${junto(ms)} seguem na ${nome(c, ia, conta)}, onde a conversa delas começou.`
            : `A ${ms[0]} segue na ${nome(c, ia, conta)}, onde a conversa dela começou.`,
        )
        .join(' ');
    },
  };
})();
