// A linha aberta da página "Quem faz cada tarefa" (config-tabela.ts): os campos dela. Não guarda nada: cada tecla vai para
// quem chamou. Script comum (sem import), depois de pecas.js e tabela-regras.js; abrir.js só é usado ao desenhar.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-tabela.js
const TabelaLinha = (() => {
  interface Opcoes {
    /** Como está no servidor; undefined: a linha é nova. */
    antes?: LinhaTabela;
    /** O valor do padrão da tabela, que vale no campo vazio. */
    padrao: (campo: string) => string;
    /** A recusa do servidor nesta linha; campo '' se não há. */
    erro: { campo: string; texto: string };
    escrever: (campo: string, valor: unknown) => void;
    /** A marca do teto (config-tabela-teto.ts); null: não aparece. */
    teto?: HTMLElement | null;
  }

  const nomeModelo = (m: string) => Abrir.CLAUDE.modelos.find(([v]) => v && v === m)?.[1] ?? m;
  const nomeEsforco = (e: string) => (e && Abrir.ESFORCO[e]) || e;
  const valor = (e: Event) => (e.target as HTMLInputElement).value;

  /**
   * As opções do servidor. O que a linha usa ou usava e não está entre elas (escrito no arquivo) também entra, para não se
   * perder; vazio é "o do padrão".
   */
  function opcoes(chave: 'modelo' | 'effort', l: LinhaTabela, antes: LinhaTabela | undefined, padrao: string) {
    const nome = chave === 'modelo' ? nomeModelo : nomeEsforco;
    const valores = chave === 'modelo' ? Abrir.CLAUDE.modelos.map(([v]) => v) : Abrir.CLAUDE.efforts;
    const fixas = valores.filter(Boolean);
    const extras = [l, antes ?? l].map(x => x[chave] ?? '').filter(v => !fixas.includes(v));
    return [...new Set([...extras, ...fixas])].map((v): [string, string] => [
      v,
      v ? nome(v) : `Padrão (${nome(padrao)})`,
    ]);
  }

  function formulario(l: LinhaTabela, { antes, padrao, erro, escrever, teto }: Opcoes): HTMLElement {
    const { h, campo, seletor } = Pecas;
    const { MAX } = TabelaRegras;
    const dela = (chave: string) => (erro.campo === chave ? erro.texto : '');
    const k = (chave: string) => ({ 'data-k': `${chave}:${l.id}` });
    const caixa = (nome: string, controle: HTMLElement, chave: string, ajuda = '', opcional = false) =>
      campo(nome, controle, { erro: dela(chave), ajuda, opcional });
    const texto = (nome: string, chave: 'descricao' | 'nao_e', ajuda: string) =>
      caixa(
        nome,
        h('textarea', {
          ...k(chave),
          rows: 2,
          maxlength: MAX.texto,
          value: l[chave],
          // o servidor pede uma linha só: a quebra colada vira espaço
          oninput: (e: Event) => escrever(chave, valor(e).replace(/\s*\n\s*/g, ' ')),
        }),
        chave,
        ajuda,
        true,
      );
    const lista = (nome: string, chave: 'modelo' | 'effort') =>
      caixa(
        nome,
        seletor(opcoes(chave, l, antes, padrao(chave)), l[chave] ?? '', e => escrever(chave, valor(e)), k(chave)),
        chave,
      );
    return h(
      'div',
      { class: 'tabela-form' },
      caixa(
        'Tipo de tarefa',
        h('input', {
          ...k('titulo'),
          type: 'text',
          maxlength: MAX.titulo,
          value: l.titulo,
          oninput: (e: Event) => escrever('titulo', valor(e)),
        }),
        'titulo',
        'O nome que o orquestrador usa para escolher a linha.',
      ),
      h('div', { class: 'tabela-par' }, lista('Modelo', 'modelo'), lista('Esforço', 'effort')),
      teto,
      skills(l.id, l.skills, {
        erro: dela('skills'),
        ajuda: 'Digite o nome e tecle Enter. De plugin, use plugin:nome. Ao salvar, o compasso confere se ela existe.',
        mudar: v => escrever('skills', v),
      }),
      texto('O que é', 'descricao', 'Ajuda o orquestrador a reconhecer a tarefa.'),
      texto('O que não é', 'nao_e', 'O que parece ser daqui, mas é de outra linha.'),
      exemplos(l, dela('exemplos'), escrever),
    );
  }

  function exemplos(l: LinhaTabela, erro: string, escrever: Opcoes['escrever']): HTMLElement {
    const { h } = Pecas;
    const { MAX } = TabelaRegras;
    const campos = Array.from({ length: MAX.exemplos }, (_, i) =>
      h('input', {
        type: 'text',
        'data-k': i ? `exemplo${i}:${l.id}` : `exemplos:${l.id}`,
        maxlength: MAX.texto,
        value: l.exemplos[i] ?? '',
        'aria-label': `Exemplo ${i + 1}`,
        oninput: () => {
          const textos = campos.map(c => c.value);
          while (textos.at(-1) === '') textos.pop(); // o vazio do meio só sai ao salvar, para nenhum mudar de campo
          escrever('exemplos', textos);
        },
      }),
    );
    return h(
      'fieldset',
      { class: 'p-campo tabela-exemplos' },
      h('legend', null, 'Exemplos', h('span', { class: 'p-suave' }, ' (opcional, até 3)')),
      campos,
      erro && h('p', { class: 'p-erro' }, erro),
    );
  }

  /** O campo das skills, também o do passo de um workflow. id: de quem é, para o data-k. */
  function skills(
    id: string,
    tem: string[],
    { erro, ajuda, mudar: avisar }: { erro: string; ajuda: string; mudar: (skills: string[]) => void },
  ): HTMLElement {
    const { h, botaoIcone } = Pecas;
    let atuais = tem;
    const chips = h('div', { class: 'tabela-chips' });
    const mudar = (novas: string[]) => {
      atuais = novas;
      avisar(novas);
      pintar();
    };
    const chip = (s: string) =>
      h(
        'span',
        { class: 'tabela-chip' },
        s,
        botaoIcone('fechar', `Tirar ${s}`, () => {
          mudar(atuais.filter(x => x !== s));
          entrada.focus();
        }),
      );
    const pintar = () => {
      chips.hidden = !atuais.length;
      chips.replaceChildren(...atuais.map(chip));
    };
    const adicionar = () => {
      const novas = TabelaRegras.somarSkills(atuais, entrada.value);
      entrada.value = '';
      if (novas.length > atuais.length) mudar(novas);
    };
    const entrada = h('input', {
      type: 'text',
      'data-k': `skills:${id}`,
      spellcheck: 'false',
      onchange: adicionar, // ao sair do campo também: o nome digitado não se perde no Salvar
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        adicionar();
      },
    });
    pintar();
    const c = Pecas.campo('Skills', entrada, { erro, opcional: true, ajuda });
    entrada.before(chips);
    return c;
  }

  return { nomeModelo, nomeEsforco, opcoes, formulario, skills };
})();
