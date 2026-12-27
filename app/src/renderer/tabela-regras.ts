// As contas da página "Quem faz cada tarefa" (config-tabela.ts), sem desenho: o que mudou, juntar com o que outra janela
// salvou, em que linha e campo o servidor achou o erro, e os exemplos. Script comum (sem import), antes de config-tabela.js.
type Tabela = import('../comum/tabela').Tabela;
type LinhaTabela = import('../comum/tabela').LinhaTabela;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-tabela.js
const TabelaRegras = (() => {
  /** Os que o servidor confere (nucleo/tabela.go); é ele quem recusa. */
  const MAX = { linhas: 30, titulo: 60, texto: 200, exemplos: 3 };
  const NOVA = 'nova:'; // id provisório: o servidor não aceita ":", então não se confunde com um dele
  /** Os campos que a tela mostra, como ela os chama e como o erro do servidor os chama. */
  const CAMPOS: { chave: string; nome: string; servidor: string }[] = [
    { chave: 'titulo', nome: 'nome', servidor: 'título' },
    { chave: 'descricao', nome: 'o que é', servidor: 'descrição' },
    { chave: 'nao_e', nome: 'o que não é', servidor: 'não é' },
    { chave: 'exemplos', nome: 'exemplos', servidor: 'exemplos' },
    { chave: 'modelo', nome: 'modelo', servidor: 'modelo' },
    { chave: 'effort', nome: 'esforço', servidor: 'effort' },
    { chave: 'skills', nome: 'skills', servidor: 'skills' },
    { chave: 'no_teto', nome: 'no teto do Claude', servidor: 'no teto' },
  ];
  const SEM_LINHA = 'Ajudante sem linha';
  const NO_ARQUIVO = 'Isso não aparece aqui: mude no arquivo quem-faz.json.';

  const frase = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1).replace(/\.$/, '')}.`;
  const nomeLinha = (l: LinhaTabela) => l.titulo.trim() || 'sem nome';
  const achar = (t: Tabela, id: string) => t.linhas.find(l => l.id === id);

  /** Os campos da tela que diferem entre as duas; campo ausente é igual a vazio. */
  const igual = (a: Record<string, unknown>, b: Record<string, unknown>, chave: string) =>
    JSON.stringify(a[chave] ?? '') === JSON.stringify(b[chave] ?? '');
  const camposMudados = (a: LinhaTabela, b: LinhaTabela) => CAMPOS.filter(c => !igual(a, b, c.chave)).map(c => c.nome);

  /** A ordem das linhas que estão nas duas. */
  const ordemComum = (t: Tabela, outra: Tabela) => t.linhas.filter(l => achar(outra, l.id)).map(l => l.id);
  /** Do padrão da tabela, a tela só muda a marca do teto. */
  const mudouPadrao = (de: Tabela, para: Tabela) => !igual(de.padrao, para.padrao, 'no_teto');
  const trocouOrdem = (base: Tabela, atual: Tabela) =>
    ordemComum(base, atual).join() !== ordemComum(atual, base).join();

  /** O que falta salvar, em frases; vazia: nada. */
  function mudancas(base: Tabela, atual: Tabela): string[] {
    const frases = atual.linhas.flatMap(l => {
      const antes = achar(base, l.id);
      if (!antes) return [`${nomeLinha(l)} (nova)`];
      const campos = camposMudados(antes, l);
      return campos.length ? [`${nomeLinha(antes)} (${campos.join(', ')})`] : [];
    });
    for (const l of base.linhas) if (!achar(atual, l.id)) frases.push(`${nomeLinha(l)} (apagada)`);
    if (trocouOrdem(base, atual)) frases.push('ordem das linhas');
    if (mudouPadrao(base, atual)) frases.push(`${SEM_LINHA} (no teto do Claude)`);
    return frases;
  }

  /**
   * As minhas mudanças por cima da tabela que outra janela salvou, campo a campo: o que eu mudei fica meu, e o resto é o dela,
   * inclusive o que a tela não mostra. A linha que eu apaguei e ela mudou volta. choques: os nomes das linhas em que os dois
   * mexeram, para o dono conferir.
   */
  function juntar(base: Tabela, minha: Tabela, outra: Tabela): { tabela: Tabela; choques: string[] } {
    const choques: string[] = [];
    const mudou = (de: LinhaTabela | undefined, para: LinhaTabela) => !de || camposMudados(de, para).length > 0;
    const linhas = outra.linhas.flatMap(dela => {
      const antes = achar(base, dela.id);
      const eu = achar(minha, dela.id);
      const outraMexeu = mudou(antes, dela);
      if (!eu) {
        if (!outraMexeu) return []; // só eu mexi: apaguei
        if (antes) choques.push(nomeLinha(dela));
        return [dela];
      }
      if (!mudou(antes, eu)) return [dela];
      if (outraMexeu && camposMudados(dela, eu).length) choques.push(nomeLinha(eu));
      const meus = CAMPOS.filter(c => !antes || !igual(antes, eu, c.chave)).map(c => [c.chave, eu[c.chave]]);
      return [{ ...dela, ...Object.fromEntries(meus) }];
    });
    for (const eu of minha.linhas) {
      if (achar(outra, eu.id)) continue;
      const antes = achar(base, eu.id);
      if (!mudou(antes, eu)) continue; // a outra apagou, e eu não mexi nela
      if (antes) choques.push(nomeLinha(eu));
      linhas.push(eu);
    }
    if (trocouOrdem(base, minha)) {
      const lugar = (l: LinhaTabela) => {
        const i = minha.linhas.findIndex(m => m.id === l.id);
        return i < 0 ? minha.linhas.length : i;
      };
      linhas.sort((a, b) => lugar(a) - lugar(b));
    }
    let { padrao } = outra;
    if (mudouPadrao(base, minha)) {
      if (mudouPadrao(base, outra) && mudouPadrao(minha, outra)) choques.push(SEM_LINHA);
      padrao = { ...padrao, no_teto: minha.padrao.no_teto };
    }
    return { tabela: { ...outra, padrao, linhas }, choques };
  }

  /** Como vai ao servidor: sem sobra de espaço, sem exemplo vazio e sem o id provisório. */
  const paraEnviar = (t: Tabela): Extract<import('../comum/tabela').PedidoTabela, { tipo: 'salvar' }>['tabela'] => ({
    ...t,
    linhas: t.linhas.map(({ id, ...l }) => ({
      ...l,
      ...(!id.startsWith(NOVA) && { id }),
      titulo: l.titulo.trim(),
      descricao: l.descricao.trim(),
      nao_e: l.nao_e.trim(),
      exemplos: l.exemplos.map(x => x.trim()).filter(Boolean),
    })),
  });

  const SKILL_DA_LINHA = /^a skill (\S+) \(linha\) não está/;
  const semSkill = (nome: string) => `A skill ${nome} não está neste computador.`;

  /** Onde pôr a recusa do servidor. id '': não é de uma linha. campo '': não é de um campo que a tela mostra. */
  function lerErro(erro: string, t: Tabela): { id: string; campo: string; texto: string } {
    const resto = (inicio: string) => (erro.startsWith(inicio) ? erro.slice(inicio.length) : null);
    const noTeto = resto('padrão: no teto: ');
    if (noTeto !== null) return { id: '', campo: '', texto: `${SEM_LINHA}, no teto do Claude: ${frase(noTeto)}` };
    if (resto('padrão: ') !== null) return { id: '', campo: '', texto: `${frase(erro)} ${NO_ARQUIVO}` };
    for (const [i, l] of t.linhas.entries()) {
      const titulo = l.titulo.trim();
      const dela = resto(`linha ${i + 1}${titulo && ` (${titulo})`}: `);
      if (dela === null) continue;
      const c = CAMPOS.find(x => dela.startsWith(`${x.servidor}: `));
      if (!c) return { id: l.id, campo: '', texto: `${frase(dela)} ${NO_ARQUIVO}` };
      const texto = dela.slice(c.servidor.length + 2);
      const skill = /^a skill (\S+) não está nesta máquina$/.exec(texto);
      return {
        id: l.id,
        campo: c.chave,
        texto: skill ? `${semSkill(skill[1])} Confira o nome, tire-a ou instale-a.` : frase(texto),
      };
    }
    return { id: '', campo: '', texto: frase(erro) };
  }

  /** Os avisos do servidor sobre a linha, com o que fazer. O da skill que já saiu da linha na tela não aparece mais. */
  const avisosDaLinha = (l: LinhaTabela, avisos: string[] = []) =>
    avisos.filter(a => !SKILL_DA_LINHA.test(a) || l.skills.includes(SKILL_DA_LINHA.exec(a)![1])).map(textoAviso);
  function textoAviso(aviso: string): string {
    const m = /^a skill (\S+) \((linha|padrão)\) não está nesta máquina/.exec(aviso);
    if (!m) return frase(aviso);
    const fazer = m[2] === 'linha' ? 'Tire-a da linha' : 'Tire-a do padrão, no arquivo quem-faz.json,';
    return `${semSkill(m[1])} O ajudante abre sem ela, mas a tabela não pode ser salva assim. ${fazer} ou instale-a de novo.`;
  }

  function idNovo(linhas: LinhaTabela[]): string {
    const usados = linhas.filter(l => l.id.startsWith(NOVA)).map(l => Number(l.id.slice(NOVA.length)) || 0);
    return `${NOVA}${Math.max(0, ...usados) + 1}`;
  }
  const linhaNova = (linhas: LinhaTabela[]): LinhaTabela => ({
    id: idNovo(linhas),
    titulo: '',
    descricao: '',
    nao_e: '',
    exemplos: [],
    modelo: 'sonnet',
    effort: 'medium',
    skills: [],
  });

  /** Um nome que ainda não existe, dentro do limite de letras (o servidor recusa repetido). */
  function nomeDaCopia(de: string, usados: string[], max: number): string {
    const nomes = usados.map(u => u.trim().toLowerCase());
    let nome = '';
    for (let n = 1; !nome || nomes.includes(nome.toLowerCase()); n++) {
      const fim = n === 1 ? ' (cópia)' : ` (cópia ${n})`;
      nome = `${de.trim().slice(0, max - fim.length)}${fim}`.trim();
    }
    return nome;
  }

  /** A cópia entra logo depois. */
  function duplicar(linhas: LinhaTabela[], id: string): LinhaTabela[] {
    const i = linhas.findIndex(l => l.id === id);
    const nomes = linhas.map(l => l.titulo);
    const titulo = nomeDaCopia(linhas[i].titulo, nomes, MAX.titulo);
    return [...linhas.slice(0, i + 1), { ...linhas[i], id: idNovo(linhas), titulo }, ...linhas.slice(i + 1)];
  }

  function mover<T extends { id: string }>(linhas: T[], id: string, passo: 1 | -1): T[] {
    const i = linhas.findIndex(l => l.id === id);
    const novas = [...linhas];
    if (novas[i + passo]) [novas[i], novas[i + passo]] = [novas[i + passo], novas[i]];
    return novas;
  }

  /** O que se digita no campo: um nome ou vários, com ou sem o "/" de quando se chama a skill. */
  const somarSkills = (tem: string[], digitado: string) => [
    ...new Set([
      ...tem,
      ...digitado
        .split(/[\s,]+/)
        .map(s => s.replace(/^\//, ''))
        .filter(Boolean),
    ]),
  ];

  /** Três linhas para começar. Só preenchem a tela: quem salva é o dono. */
  function exemplos(linhas: LinhaTabela[]): LinhaTabela[] {
    const prontas: Partial<LinhaTabela>[] = [
      {
        titulo: 'Procurar e listar',
        descricao: 'Acha o que já existe no projeto e devolve a lista.',
        nao_e: 'Julgar, recomendar ou pesquisar na internet.',
        exemplos: ['Onde este texto aparece?', 'Quais telas usam este botão?'],
        modelo: 'haiku',
        effort: 'low',
      },
      {
        titulo: 'Mudança com caminho pronto',
        descricao: 'O pedido já diz onde mexer e como deve ficar, mesmo em vários pontos.',
        nao_e: 'Descobrir a causa de um erro ou criar uma regra nova.',
        exemplos: ['Trocar o título da página', 'Mudar a cor das linhas da lista'],
        modelo: 'sonnet',
        effort: 'medium',
      },
      {
        titulo: 'Construir ou consertar',
        descricao: 'Peça nova, com regras próprias, ou erro que ainda não se sabe de onde vem.',
        nao_e: 'Troca simples, já descrita no pedido.',
        exemplos: ['Criar o filtro por data', 'O total sai errado: descobrir por quê'],
        modelo: 'sonnet',
        effort: 'high',
      },
    ];
    return prontas.reduce<LinhaTabela[]>((l, p) => [...l, { ...linhaNova(l), ...p }], linhas);
  }

  /** "hoje às 14h32", "20/12 às 9h05". */
  function quando(iso: string, agora = Date.now()): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'data desconhecida';
    const dois = (n: number) => String(n).padStart(2, '0');
    const dia =
      d.toDateString() === new Date(agora).toDateString() ? 'hoje' : `${dois(d.getDate())}/${dois(d.getMonth() + 1)}`;
    return `${dia} às ${d.getHours()}h${dois(d.getMinutes())}`;
  }
  const quantasLinhas = (n: number) => (n === 0 ? 'vazia' : n === 1 ? '1 linha' : `${n} linhas`);

  /** O rascunho guardado, ou null se não há ou não serve. */
  function lerRascunho(guardado: string | null): { base: Tabela; atual: Tabela } | null {
    const lista = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
    const boa = (t: Tabela) =>
      Number.isInteger(t.versao) &&
      typeof t.padrao === 'object' &&
      t.linhas.every(
        l =>
          [l.id, l.titulo, l.descricao, l.nao_e].every(x => typeof x === 'string') &&
          lista(l.exemplos) &&
          lista(l.skills),
      );
    try {
      const r = JSON.parse(guardado ?? 'null');
      return r && boa(r.base) && boa(r.atual) ? { base: r.base, atual: r.atual } : null;
    } catch {
      return null; // estragado: vale o do servidor
    }
  }

  /**
   * O rascunho guardado deste projeto ('' na Home): cada um é uma página, e todas dividem o armazenamento. O da chave
   * única, de antes, muda para a dele uma vez só, se `meu` o aceitar.
   */
  function rascunhoDe(onde: Storage, chave: string, projeto: string, meu: (antigo: string) => boolean): string | null {
    const nova = `${chave}|${projeto}`;
    const antigo = onde.getItem(chave);
    if (antigo !== null && onde.getItem(nova) === null && meu(antigo)) {
      onde.setItem(nova, antigo);
      onde.removeItem(chave);
    }
    return onde.getItem(nova);
  }

  return {
    rascunhoDe,
    MAX,
    nomeLinha,
    camposMudados,
    mudancas,
    juntar,
    paraEnviar,
    lerErro,
    avisosDaLinha,
    linhaNova,
    nomeDaCopia,
    duplicar,
    mover,
    somarSkills,
    exemplos,
    quando,
    quantasLinhas,
    lerRascunho,
  };
})();
