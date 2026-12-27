// As contas da página Times (config-times.ts e time-editor.ts), sem desenho: o formulário e a volta dele, o que se confere
// antes de mandar, onde cai a recusa do servidor, o gasto para abrir e o que uma proposta muda. Quem manda é o servidor
// (nucleo/times.go). Script comum (sem import), antes de time-editor.js.
type TimeTela = import('../comum/times').TimeTela;
type MembroTela = import('../comum/times').MembroTela;

/** No formulário, os caminhos são o texto que se digita, e o id segura o teclado quando a ordem muda. */
interface MembroForm extends Omit<MembroTela, 'muda'> {
  id: number;
  muda: string;
}
interface TimeForm extends Omit<TimeTela, 'membros'> {
  membros: MembroForm[];
}
interface RascunhoTime {
  chave: string; // a do time que se edita, como foi lida; '': novo
  versao: string;
  time: TimeForm;
  antes: string; // o conteúdo quando abriu: diferente, há o que salvar
  projeto: string; // a pasta da página em que começou; '': a Home
  nota?: string[]; // o montado de uma missão: de onde veio e quem ficou de fora
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o time-editor.js e o config-times.js
const TimesRegras = (() => {
  /** Os do servidor (testdata/contrato/regras.json confere). */
  const MAX = {
    ...{ membrosMin: 2, membrosMax: 6, letrasDoMembro: 40, letrasDaParte: 600, caminhos: 10 },
    ...{ letrasDoNome: 60, letrasDoServe: 200, skills: 10 },
  };

  const chaveNome = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const idNovo = (ms: { id: number }[]) => Math.max(0, ...ms.map(m => m.id)) + 1;
  const membroNovo = (id: number): MembroForm => ({
    ...{ id, nome: '', faz: '', cli: 'claude', modelo: 'sonnet', effort: 'high', depois: false },
    ...{ muda: '', skills: [], agente: '', mcps: [] },
  });
  const vazio = (): TimeForm => ({
    ...{ nome: '', serve: '', projeto: '', orquestrador: { modelo: 'opus', effort: 'high' } },
    membros: [membroNovo(1), membroNovo(2)],
  });

  const doTime = (t: TimeTela): TimeForm => ({
    ...t,
    orquestrador: { ...t.orquestrador },
    membros: t.membros.map((m, i) => ({
      ...m,
      id: i + 1,
      muda: m.muda.join(', '),
      skills: [...m.skills],
      mcps: [...m.mcps],
    })),
  });
  const caminhos = (muda: string) =>
    muda
      .split(',')
      .map(c => c.trim())
      .filter(Boolean);
  const paraEnviar = (f: TimeForm): TimeTela => ({
    ...f,
    membros: f.membros.map(m => {
      const { muda, ...resto }: Omit<MembroForm, 'id'> & { id?: number } = { ...m };
      delete resto.id;
      return { ...resto, muda: caminhos(muda) };
    }),
  });
  const conteudo = (f: TimeForm) => JSON.stringify(paraEnviar(f));

  const lugar = (c: string) => c.toLowerCase().replace(/\//g, '\\').replace(/^\.\\/, '').replace(/\\+$/, '');
  const dentro = (a: string, b: string) => a === '.' || a === b || a.startsWith(`${b}\\`);

  /** O que se vê sem perguntar ao servidor, por campo ('faz:2' é do membro de id 2). outros: os nomes dos demais times. */
  function conferir(f: TimeForm, outros: string[]): Map<string, string> {
    const erros = new Map<string, string>();
    if (!chaveNome(f.nome)) erros.set('nome', 'Falta o nome.');
    else if (outros.some(n => chaveNome(n) === chaveNome(f.nome))) erros.set('nome', 'Já há um time com este nome.');
    f.membros.forEach((m, i) => {
      const antes = f.membros.slice(0, i);
      if (!chaveNome(m.nome)) erros.set(`nome:${m.id}`, 'Falta o nome.');
      else if (antes.some(o => chaveNome(o.nome) === chaveNome(m.nome)))
        erros.set(`nome:${m.id}`, 'Já há um membro com este nome.');
      if (!m.faz.trim()) erros.set(`faz:${m.id}`, 'Diga a parte dele.');
      const meus = caminhos(m.muda).map(lugar);
      const outro =
        !m.depois &&
        antes.find(
          o => !o.depois && caminhos(o.muda).some(a => meus.some(b => dentro(lugar(a), b) || dentro(b, lugar(a)))),
        );
      if (outro)
        erros.set(
          `muda:${m.id}`,
          `${outro.nome} já mexe aí, e os dois entram juntos. Separe as pastas ou faça um entrar depois.`,
        );
    });
    if (f.membros.every(m => m.depois)) erros.set(`depois:${f.membros[0]?.id}`, 'Alguém tem de entrar já.');
    return erros;
  }

  /** Onde pôr a recusa do servidor; '': não é de um campo que a tela mostra. */
  function campoDaRecusa(f: TimeForm, campo: string, membro: number): string {
    if (!membro) {
      const daqui: Record<string, string> = {
        ...{ nome: 'nome', serve: 'serve', projeto: 'projeto' },
        ...{ 'orquestrador.modelo': 'orq-modelo', 'orquestrador.effort': 'orq-effort' },
      };
      return daqui[campo] ?? '';
    }
    const m = f.membros[membro - 1];
    const c = campo.startsWith('skills') ? 'skills' : campo; // o Codex recusa skills, agente e mcps juntos
    return m && ['nome', 'faz', 'cli', 'modelo', 'effort', 'muda', 'skills', 'mcps'].includes(c) ? `${c}:${m.id}` : '';
  }

  const cada = (n: number, um: string, muitos: string) => `${n} ${n === 1 ? um : muitos}`;
  /** Em dezenas de milhar: é uma estimativa. */
  const mil = (n: number, tokens: number) => `${Math.round((n * tokens) / 10000) * 10} mil tokens`;
  const noClaude = (ms: { cli: string; depois: boolean }[]) => ms.filter(m => !m.depois && m.cli === 'claude').length;

  /** "3 abrem já, 2 entram depois · cerca de 100 mil tokens para abrir, mais o Codex". */
  function gasto(ms: { cli: string; depois: boolean }[], tokens: number): string {
    const ja = ms.filter(m => !m.depois);
    const claude = noClaude(ms);
    const depois = ms.length - ja.length;
    const quantos = `${cada(ja.length, 'abre', 'abrem')} já${depois ? `, ${cada(depois, 'entra', 'entram')} depois` : ''}`;
    const codex = ja.some(m => m.cli === 'codex');
    if (!tokens || !claude) return codex ? `${quantos} · o gasto do Codex ainda não foi medido` : quantos;
    return `${quantos} · cerca de ${mil(claude, tokens)} para abrir${codex ? ', mais o Codex' : ''}`;
  }

  /** O que a proposta muda no time de hoje, em frases. */
  function mudancas(antes: TimeTela, depois: TimeTela): string[] {
    const frases: string[] = [];
    if (antes.nome !== depois.nome) frases.push(`O nome: de "${antes.nome}" para "${depois.nome}".`);
    if (antes.serve !== depois.serve) frases.push('Para que serve.');
    if (antes.projeto !== depois.projeto) frases.push('Onde ele aparece.');
    if (JSON.stringify(antes.orquestrador) !== JSON.stringify(depois.orquestrador))
      frases.push('O modelo ou o esforço do orquestrador.');
    const nomes: [keyof MembroTela, string][] = [
      ...([
        ['faz', 'a parte'],
        ['cli', 'a IA'],
        ['modelo', 'o modelo'],
        ['effort', 'o esforço'],
        ['depois', 'quando entra'],
        ['muda', 'o que pode mudar'],
        ['skills', 'as skills'],
        ['mcps', 'os MCPs'],
        ['agente', 'o agente'],
      ] as [keyof MembroTela, string][]),
    ];
    const achar = (t: TimeTela, nome: string) => t.membros.find(m => chaveNome(m.nome) === chaveNome(nome));
    for (const m of depois.membros) {
      const era = achar(antes, m.nome);
      if (!era) {
        frases.push(`Entra ${m.nome}.`);
        continue;
      }
      const o = nomes.filter(([k]) => JSON.stringify(era[k]) !== JSON.stringify(m[k])).map(([, n]) => n);
      if (o.length) frases.push(`${m.nome}: muda ${o.join(', ')}.`);
    }
    for (const m of antes.membros) if (!achar(depois, m.nome)) frases.push(`Sai ${m.nome}.`);
    const ordem = (t: TimeTela, outro: TimeTela) =>
      t.membros.filter(m => achar(outro, m.nome)).map(m => chaveNome(m.nome));
    if (ordem(antes, depois).join() !== ordem(depois, antes).join()) frases.push('A ordem em que abrem.');
    return frases;
  }

  /** O rascunho guardado, ou null se não há ou não serve. */
  function lerRascunho(guardado: string | null): RascunhoTime | null {
    try {
      const r = JSON.parse(guardado ?? '') as RascunhoTime;
      const texto = (...v: unknown[]) => v.every(x => typeof x === 'string');
      const t = r.time;
      const bom =
        texto(r.chave, r.versao, r.antes, r.projeto, t.nome, t.serve, t.projeto) &&
        (r.nota === undefined || (Array.isArray(r.nota) && texto(...r.nota))) &&
        texto(t.orquestrador.modelo, t.orquestrador.effort) &&
        t.membros.every(
          m =>
            Number.isInteger(m.id) &&
            texto(m.nome, m.faz, m.cli, m.modelo, m.effort, m.muda, m.agente) &&
            typeof m.depois === 'boolean' &&
            Array.isArray(m.skills) &&
            Array.isArray(m.mcps),
        );
      return bom ? r : null;
    } catch {
      return null;
    }
  }

  return {
    ...{ MAX, chaveNome, idNovo, membroNovo, vazio, doTime, paraEnviar, conteudo },
    ...{ conferir, campoDaRecusa, cada, mil, noClaude, gasto, mudancas, lerRascunho },
  };
})();
