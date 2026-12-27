// A marca "No teto do Claude, abrir no Codex" da página "Quem faz cada tarefa" (config-tabela.ts), numa linha da tabela ou no
// ajudante sem linha: a chave e, ligada, o modelo e o esforço do Codex. Não guarda nada: cada mudança vai para quem chamou.
// Script comum (sem import), depois de config-tabela-linha.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-tabela.js
const TabelaTeto = (() => {
  type Marca = import('../comum/tabela').NoTeto;
  type Modelo = import('../comum/ia-claude').ModeloClaude;
  type ComCodex = Pick<ConfigServidor, 'ajudante_codex' | 'ajudante_codex_no_teto' | 'codex_modelos'>;

  interface Opcoes {
    /** O id da linha; '': o ajudante sem linha. */
    id: string;
    /** A linha ou o padrão da tabela. */
    de: Record<string, unknown>;
    /** A que vale para ela: a marca só diz algo de quem abre no Claude. */
    cli: string;
    erro: string;
    /** foco: o data-k de quem fica com o teclado depois de redesenhar. */
    mudar: (v: Marca | undefined, foco: string) => void;
  }

  /** Só com os ajudantes em Codex ligados; o servidor antigo não tem a marca. */
  const aparece = (c: ComCodex | null) => !!c?.ajudante_codex && c.ajudante_codex_no_teto !== undefined;
  /** O que muda nesta página quando muda na configuração. */
  const usa = (c: ComCodex | null) => JSON.stringify([aparece(c), c?.ajudante_codex_no_teto, c?.codex_modelos?.lista]);

  /** O esforço que fica ao trocar de modelo: o que já estava, se ele aceita; senão o dele. Pura. */
  function esforcoPara(m: Modelo | undefined, atual: string): string {
    const aceita = m?.efforts ?? [];
    return [atual, m?.effort ?? '', 'medium'].find(e => e && aceita.includes(e)) ?? aceita[0] ?? '';
  }
  /** Os que abrem um ajudante: o tirado do menu abre com uma pergunta, e sem esforço não há o que pedir. Pura. */
  const servem = (c: ComCodex | null) => (c?.codex_modelos?.lista ?? []).filter(m => !m.fora && m.efforts?.length);

  function campo(c: ComCodex | null, { id, de, cli, erro, mudar }: Opcoes): HTMLElement | null {
    if (!aparece(c) || cli !== 'claude') return null;
    const { h, chave, seletor } = Pecas;
    const modelos = servem(c);
    const marca = de.no_teto as Marca | undefined;
    const k = (nome: string) => `${nome}:${id}`;
    const valor = (e: Event) => (e.target as HTMLSelectElement).value;
    const marcar = () => {
      const m = modelos.find(x => x.id === c!.codex_modelos!.padrao) ?? modelos[0];
      mudar({ modelo: m.id, effort: esforcoPara(m, '') }, k('no_teto'));
    };
    const liga = chave(
      'No teto do Claude, abrir no Codex',
      !!marca,
      v => (v ? marcar() : mudar(undefined, k('no_teto'))),
      'Quando as 5 horas ou a semana do Claude chegam ao teto, este ajudante abre no Codex, se couber. Sem a marca, ele ' +
        'espera as 5 horas voltarem; a semana não segura ninguém.',
      { 'data-k': k('no_teto'), disabled: !marca && !modelos.length },
    );
    const notas = [
      !modelos.length && 'O compasso ainda não tem a lista de modelos do Codex: atualize em Suas IAs, Codex.',
      marca &&
        !c!.ajudante_codex_no_teto &&
        `Não vale agora: ligue “${ConfigAjudantes.NO_TETO}” em Configurações, Ajudantes.`,
      marca &&
        Array.isArray(de.skills) &&
        de.skills.length > 0 &&
        'Com skills, o ajudante espera mesmo marcado: elas só existem no Claude.',
    ].filter(n => typeof n === 'string');
    const dele = marca && modelos.find(m => m.id === marca.modelo);
    // o que está guardado e saiu da lista continua à vista, em vez de aparecer outro no lugar
    const com = (opcoes: [string, string][], v: string) =>
      opcoes.some(([o]) => o === v) ? opcoes : [[v, v] as [string, string], ...opcoes];
    return h(
      'div',
      { class: 'tabela-teto' },
      liga,
      marca &&
        h(
          'div',
          { class: 'tabela-par' },
          Pecas.campo(
            'Modelo no Codex',
            seletor(
              com(
                modelos.map((m): [string, string] => [m.id, m.nome]),
                marca.modelo,
              ),
              marca.modelo,
              e => {
                const m = modelos.find(x => x.id === valor(e));
                mudar({ modelo: valor(e), effort: esforcoPara(m, marca.effort) }, k('teto-modelo'));
              },
              { 'data-k': k('teto-modelo') },
            ),
          ),
          Pecas.campo(
            'Esforço no Codex',
            seletor(
              com(
                (dele?.efforts ?? []).map((e): [string, string] => [e, TabelaLinha.nomeEsforco(e)]),
                marca.effort,
              ),
              marca.effort,
              e => mudar({ modelo: marca.modelo, effort: valor(e) }, k('teto-effort')),
              { 'data-k': k('teto-effort') },
            ),
          ),
        ),
      erro && h('p', { class: 'p-erro' }, erro),
      notas.map(n => h('p', { class: 'p-ajuda' }, n)),
    );
  }

  return { aparece, usa, esforcoPara, servem, campo };
})();
