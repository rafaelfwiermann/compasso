// Um membro no editor de time (time-editor.ts): a linha dele, que abre e fecha, e os campos, com os três de modelo que o
// orquestrador também usa. Não guarda nada: quem muda é o editor. Script comum (sem import), depois de
// config-tabela-linha.js e times-regras.js; abrir.js só é usado ao desenhar.

interface AcoesMembro {
  lista(): ListaTimes | null;
  erro(k: string): string | undefined;
  aberto: boolean;
  mais: boolean; // "Mais opções" aberto
  total: number; // quantos membros há
  /** O que se digita: a página não é redesenhada. */
  digitou(k: string): void;
  /** Mudou o que aparece: redesenha, com o teclado em foco. */
  trocou(foco: string, ...consertados: string[]): void;
  abrir(): void;
  abrirMais(): void;
  mover(para: 1 | -1): void;
  tirar(nome: string): void;
}

type ComQuem = Pick<MembroForm, 'cli' | 'modelo' | 'effort' | 'depois'>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o time-editor.js e o inicio-time.js
const TimeMembro = (() => {
  const R = TimesRegras;
  const valor = (e: Event) => (e.target as HTMLInputElement).value;
  const umaLinha = (s: string) => s.replace(/\s*\n\s*/g, ' '); // o servidor pede uma linha só: a quebra colada vira espaço
  /** O valor que veio do arquivo e não está na lista também entra, para não se perder. */
  const comAtual = (lista: [string, string][], atual: string): [string, string][] =>
    lista.some(([v]) => v === atual) ? lista : [...lista, [atual, atual || 'Escolha']];

  const nomeModelo = (cli: string, m: string) =>
    Abrir.modelosDe(cli as 'claude').find(([v]) => v === m)?.[1] ?? TabelaLinha.nomeModelo(m);
  /** "Sonnet, esforço alto". */
  const com = (cli: string, x: { modelo: string; effort: string }) =>
    `${nomeModelo(cli, x.modelo)}, esforço ${TabelaLinha.nomeEsforco(x.effort)}`;
  /** O esforço que fica ao trocar de modelo: o mesmo, se ele aceita. */
  function esforcoPara(cli: string, modelo: string, atual: string) {
    const aceita = Abrir.esforcos(cli as 'claude', modelo);
    return [atual, 'high', aceita[0]].find(e => e && aceita.includes(e)) ?? atual;
  }

  const entrada = (a: AcoesMembro, k: string, atual: string, max: number, escrever: (v: string) => void, linhas = 1) =>
    Pecas.h(linhas > 1 ? 'textarea' : 'input', {
      ...(linhas > 1 ? { rows: linhas } : { type: 'text' }),
      'data-k': k,
      maxlength: max,
      value: atual,
      // pelo Tab, o navegador só garante a linha do cursor, e o resto da caixa ficaria atrás da barra do pé
      onfocus: (e: Event) => (e.target as HTMLElement).scrollIntoView({ block: 'nearest' }),
      oninput: (e: Event) => {
        escrever(umaLinha(valor(e)));
        a.digitou(k);
      },
    });
  const lista = (
    a: Pick<AcoesMembro, 'erro' | 'trocou'>,
    nome: string,
    k: string,
    opcoes: [string, string][],
    atual: string,
    escolheu: (v: string) => void,
  ) =>
    Pecas.campo(
      nome,
      Pecas.seletor(comAtual(opcoes, atual), atual, e => (escolheu(valor(e)), a.trocou(k, k)), { 'data-k': k }),
      { erro: a.erro(k) },
    );
  const esforcos = (cli: string, modelo: string): [string, string][] =>
    Abrir.esforcos(cli as 'claude', modelo).map(e => [e, TabelaLinha.nomeEsforco(e)]);
  const modeloEsforco = (
    a: Pick<AcoesMembro, 'erro' | 'trocou'>,
    cli: string,
    x: { modelo: string; effort: string },
    km: string,
    ke: string,
  ) => [
    lista(a, 'Modelo', km, Abrir.modelosDe(cli as 'claude'), x.modelo, v => {
      x.modelo = v;
      x.effort = esforcoPara(cli, v, x.effort);
    }),
    lista(a, 'Esforço', ke, esforcos(cli, x.modelo), x.effort, v => (x.effort = v)),
  ];

  /** Skills e MCPs: só o que a máquina tem, escolhido pelo nome. */
  function escolhidos(a: AcoesMembro, m: MembroForm, c: 'skills' | 'mcps', rotulo: string, ajuda: string) {
    const { h, campo, botaoIcone } = Pecas;
    const k = `${c}:${m.id}`;
    const tem = a.lista()?.[c] ?? [];
    const livres = tem.filter(o => !m[c].includes(o));
    const aviso = h('p', { class: 'p-erro', role: 'alert' }, a.erro(k));
    aviso.hidden = !a.erro(k);
    const somar = (e: Event) => {
      const el = e.target as HTMLInputElement;
      const digitado = el.value.trim().replace(/^\//, '').toLowerCase();
      const achado = tem.find(o => o.toLowerCase() === digitado);
      if (!digitado) return;
      if (!achado) {
        aviso.textContent = `Não há "${el.value.trim()}" nesta máquina. Escolha um da lista.`;
        aviso.hidden = false;
        return;
      }
      el.value = '';
      if (!m[c].includes(achado)) m[c] = [...m[c], achado];
      a.trocou(k, k);
    };
    const caixa = h('input', {
      type: 'text',
      'data-k': k,
      list: `time-${c}-${m.id}`,
      spellcheck: 'false',
      placeholder: tem.length ? 'Comece a escrever o nome' : 'Não há nenhum nesta máquina',
      onchange: somar,
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        somar(e);
      },
    });
    const el = campo(rotulo, caixa, { ajuda, opcional: true });
    const chips = m[c].map(s =>
      h(
        'span',
        { class: 'tabela-chip' },
        s,
        botaoIcone('fechar', `Tirar ${s}`, () => {
          m[c] = m[c].filter(x => x !== s);
          a.trocou(k, k);
        }),
      ),
    );
    if (chips.length) caixa.before(h('div', { class: 'tabela-chips' }, chips));
    caixa.after(
      h(
        'datalist',
        { id: `time-${c}-${m.id}` },
        livres.map(o => h('option', { value: o })),
      ),
      aviso,
    );
    return el;
  }

  function trocarIa(m: ComQuem, cli: string) {
    const modelo = Abrir.padrao(cli as 'claude');
    Object.assign(m, { cli, modelo, effort: esforcoPara(cli, modelo, m.effort) });
    if (cli !== 'claude' && 'skills' in m) Object.assign(m, { skills: [], mcps: [], agente: '' });
  }
  /** A IA, o modelo, o esforço e quando entra. É também o "só desta vez" do Início. */
  const comQuem = (a: Pick<AcoesMembro, 'erro' | 'trocou'>, m: ComQuem, id: string | number) => [
    lista(
      a,
      'IA',
      `cli:${id}`,
      [
        ['claude', 'Claude Code'],
        ['codex', 'Codex'],
      ],
      m.cli,
      v => trocarIa(m, v),
    ),
    modeloEsforco(a, m.cli, m, `modelo:${id}`, `effort:${id}`),
    lista(
      a,
      'Quando entra',
      `depois:${id}`,
      [
        ['', 'Já, com os outros'],
        ['depois', 'Depois, quando chamado'],
      ],
      m.depois ? 'depois' : '',
      v => (m.depois = !!v),
    ),
  ];

  function opcoes(a: AcoesMembro, m: MembroForm): HTMLElement {
    const { h, campo } = Pecas;
    const k = `muda:${m.id}`;
    return h(
      'div',
      { class: 'wf-ed-form' },
      campo(
        'O que ele pode mudar',
        entrada(a, k, m.muda, 2000, v => (m.muda = v)),
        {
          erro: a.erro(k),
          opcional: true,
          ajuda:
            'Pastas ou arquivos do projeto, separados por vírgula. Em branco, ele só lê. É uma instrução a ele, não uma trava.',
        },
      ),
      m.cli === 'claude'
        ? [
            escolhidos(a, m, 'skills', 'Skills', 'Escolha o nome e tecle Enter.'),
            escolhidos(a, m, 'mcps', 'MCPs a mais', 'O compasso, a memória e os do projeto já vão.'),
          ]
        : h('p', { class: 'p-ajuda' }, 'Skills e MCPs são do Claude Code. O Codex abre com os que você tem nele.'),
    );
  }

  function maisOpcoes(a: AcoesMembro, m: MembroForm): HTMLElement {
    const { h, icone } = Pecas;
    const resumo = [
      m.muda.trim() ? `muda ${m.muda.trim()}` : 'só lê',
      m.skills.length && R.cada(m.skills.length, 'skill', 'skills'),
      m.mcps.length && R.cada(m.mcps.length, 'MCP', 'MCPs'),
    ]
      .filter(Boolean)
      .join(' · ');
    return h(
      'div',
      { class: 'wf-ed-grupo' },
      h(
        'button',
        {
          type: 'button',
          class: 'wf-ed-abre',
          'data-k': `mais:${m.id}`,
          'aria-expanded': String(a.mais),
          onclick: a.abrirMais,
        },
        icone('seta', 12),
        h(
          'span',
          { class: 'wf-ed-nome' },
          h('b', null, 'Mais opções'),
          !a.mais && h('span', { class: 'p-ajuda' }, resumo),
        ),
      ),
      a.mais && opcoes(a, m),
    );
  }

  function formulario(a: AcoesMembro, m: MembroForm): HTMLElement {
    const { h, campo } = Pecas;
    const k = (c: string) => `${c}:${m.id}`;
    return h(
      'div',
      { class: 'wf-ed-form' },
      campo(
        'Nome',
        entrada(a, k('nome'), m.nome, R.MAX.letrasDoMembro, v => (m.nome = v)),
        { erro: a.erro(k('nome')) },
      ),
      campo(
        'A parte dele',
        entrada(a, k('faz'), m.faz, R.MAX.letrasDaParte, v => (m.faz = v), 2),
        {
          erro: a.erro(k('faz')),
          ajuda: 'Vale sempre. O pedido de cada vez você escreve ao começar.',
        },
      ),
      h('div', { class: 'tabela-par' }, comQuem(a, m, m.id)),
      maisOpcoes(a, m),
    );
  }

  function linha(m: MembroForm, i: number, a: AcoesMembro): HTMLElement {
    const { h, icone, botaoIcone, etiqueta } = Pecas;
    const nome = m.nome.trim() || `membro ${i + 1}`;
    const desligada = a.lista()?.desligadas[m.cli];
    const seta = (para: 1 | -1, pode: boolean) =>
      botaoIcone(para < 0 ? 'cima' : 'baixo', `${para < 0 ? 'Subir' : 'Descer'} ${nome}`, () => a.mover(para), {
        'data-k': `${para < 0 ? 'cima' : 'baixo'}:${m.id}`,
        disabled: !pode,
      });
    return h(
      'li',
      { class: 'p-caixa wf-ed-passo' },
      h(
        'div',
        { class: 'wf-ed-topo' },
        h(
          'button',
          {
            type: 'button',
            class: 'wf-ed-abre',
            'data-k': `abre:${m.id}`,
            'aria-expanded': String(a.aberto),
            onclick: a.abrir,
          },
          icone('seta', 12),
          h(
            'span',
            { class: 'wf-ed-nome' },
            icone(m.cli as 'claude', 14),
            h('b', null, m.nome.trim() || 'sem nome'),
            h('span', { class: 'p-ajuda' }, com(m.cli, m)),
            m.depois && etiqueta('entra depois'),
          ),
        ),
        seta(-1, i > 0),
        seta(1, i < a.total - 1),
        botaoIcone('fechar', `Tirar ${nome}`, () => a.tirar(nome), {
          'data-k': `tirar:${m.id}`,
          disabled: a.total <= R.MAX.membrosMin,
        }),
      ),
      desligada && h('p', { class: 'p-erro time-desligada' }, desligada),
      a.aberto && formulario(a, m),
    );
  }

  return { linha, com, comQuem, modeloEsforco, lista };
})();
