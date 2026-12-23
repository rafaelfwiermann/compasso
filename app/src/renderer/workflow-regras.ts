// As contas dos workflows na tela, sem desenhar nada: em que grupo cada um fica, o que muda numa proposta e o texto do
// pedido ao orquestrador. Script comum (sem import), depois de agentes.js.
type WorkflowTela = import('../comum/workflows').WorkflowTela;
type PassoTela = import('../comum/workflows').PassoTela;
type CamposWorkflow = import('../comum/workflows').CamposWorkflow;

/** Uma diferença entre o que vale e o que foi proposto. seguranca: o dono perde uma pausa. */
interface MudancaWorkflow {
  onde: string;
  antes?: string;
  agora?: string;
  seguranca?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts dos workflows
const WorkflowRegras = (() => {
  const MAX_PEDIDO = 20000;
  const MAX_RESPOSTA = 2000; // MAX_RESPOSTA do comum/workflows.ts; o teste confere
  const AREAS: Record<string, string> = {
    analise: 'Análise',
    banco: 'Banco',
    codigo: 'Código',
    tela: 'Tela',
    conferencia: 'Conferência',
    registro: 'Registro',
  };
  const ONDE = { dono: 'Seus', projeto: 'Do projeto', compasso: 'Do compasso' };
  const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

  /** A lista da página, na ordem. O com erro sai do grupo dele e vai para o fim. */
  function grupos(itens: WorkflowTela[]) {
    const bons = itens.filter(w => !w.erros.length);
    const de = (origem: WorkflowTela['origem']) => bons.filter(w => w.origem === origem);
    return {
      dono: de('dono'),
      projeto: de('projeto'),
      compasso: de('compasso'),
      comErro: itens.filter(w => w.erros.length > 0),
    };
  }

  /** "3 passos · 1 pausa · 1 pergunta no começo" */
  function resumo(w: WorkflowTela): string {
    const pausas = w.passos.filter(p => p.pausa).length;
    return [
      conta(w.passos.length, 'passo', 'passos'),
      pausas ? conta(pausas, 'pausa para o seu ok', 'pausas para o seu ok') : 'sem pausa',
      w.perguntas.length > 0 && conta(w.perguntas.length, 'pergunta no começo', 'perguntas no começo'),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** "Passo 2: não achei a skill..." */
  function problema(p: import('../comum/workflows').ProblemaTela): string {
    const onde = [
      p.passo && `passo ${p.passo}`,
      p.pergunta && `pergunta ${p.pergunta}`,
      p.linha && `linha ${p.linha} do arquivo`,
    ].filter(Boolean);
    const t = [...onde.slice(0, 1), p.texto].join(': ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function quemFaz(p: PassoTela): string {
    if (p.quem === 'orquestrador') return 'O orquestrador';
    const modelo = modeloEsforco(p);
    return [
      p.para_cada ? `Um ajudante para ${p.para_cada}` : 'Um ajudante',
      modelo || 'o orquestrador escolhe o modelo',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** Os passos em blocos: os que andam ao mesmo tempo ficam no mesmo. n é o número do passo, desde o 1. */
  function blocos(passos: PassoTela[]): { n: number; p: PassoTela }[][] {
    const saida: { n: number; p: PassoTela }[][] = [];
    for (const [i, p] of passos.entries())
      if (p.junto && saida.length) saida[saida.length - 1].push({ n: i + 1, p });
      else saida.push([{ n: i + 1, p }]);
    return saida;
  }

  const CAMPOS: [string, (p: PassoTela) => string][] = [
    ['o que faz', p => p.faz],
    ['quem faz', quemFaz],
    ['área', p => AREAS[p.area] ?? p.area],
    ['ao mesmo tempo que o anterior', p => (p.junto ? 'sim' : 'não')],
    ['entrega', p => p.entrega],
    ['pronto quando', p => p.pronto.join('; ')],
    ['skills', p => p.skills.join(', ')],
    ['pausa', p => p.pausa],
  ];

  /** O que a proposta muda no que vale hoje. Os passos se casam pelo nome, que não se repete. */
  function mudancas(antes: CamposWorkflow, agora: CamposWorkflow): MudancaWorkflow[] {
    const chave = (p: PassoTela) => p.nome.trim().toLowerCase();
    const velhos = new Map(antes.passos.map(p => [chave(p), p]));
    const novos = new Set(agora.passos.map(chave));
    const saida: MudancaWorkflow[] = [];
    const comparar = (onde: string, a: string, b: string, seguranca = false) => {
      if (a !== b) saida.push({ onde, antes: a || 'nada', agora: b || 'nada', ...(seguranca && { seguranca }) });
    };
    const perguntas = (w: CamposWorkflow) =>
      w.perguntas.map(q => (q.padrao ? `${q.pergunta} (padrão: ${q.padrao})` : q.pergunta)).join(' · ');
    comparar('O que você recebe', antes.entrega, agora.entrega);
    comparar('Perguntas', perguntas(antes), perguntas(agora));
    for (const p of antes.passos)
      if (!novos.has(chave(p)))
        saida.push({
          onde: p.pausa ? `Saiu o passo "${p.nome}", com a pausa dele` : `Saiu o passo "${p.nome}"`,
          ...(p.pausa && { antes: p.pausa, agora: 'nada', seguranca: true }),
        });
    for (const p of agora.passos) {
      const velho = velhos.get(chave(p));
      if (!velho) saida.push({ onde: `Passo novo: "${p.nome}"` });
      else
        for (const [nome, ler] of CAMPOS)
          comparar(`"${p.nome}", ${nome}`, ler(velho), ler(p), nome === 'pausa' && !!velho.pausa && !p.pausa);
    }
    const ficam = (ps: PassoTela[], tem: (k: string) => boolean) => ps.map(chave).filter(tem).join('\n');
    if (ficam(antes.passos, k => novos.has(k)) !== ficam(agora.passos, k => velhos.has(k)))
      saida.push({ onde: 'A ordem dos passos mudou' });
    return saida.sort((a, b) => Number(!!b.seguranca) - Number(!!a.seguranca));
  }

  /**
   * O pedido que vai ao orquestrador como fala do dono. Do workflow, só o nome: o resto pode ser texto de fora, e a
   * resposta vai pelo número da pergunta.
   */
  function pedido(w: Pick<WorkflowTela, 'nome'>, quer: string, respostas: string[]): string {
    const linhas = respostas.map((r, i) => `${i + 1}. ${r.trim().replace(/\s+/g, ' ') || 'sem resposta minha'}`);
    return [
      `Use o workflow "${w.nome.replace(/\s+/g, ' ')}".`,
      quer.trim() && `O que eu quero: ${quer.trim()}`,
      respostas.some(r => r.trim()) && `Respostas às perguntas dele, na ordem:\n${linhas.join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** A pergunta do primeiro uso é deste workflow? O servidor antigo não diz o nome, e ele sai do começo do texto dela. */
  const doPrimeiroUso = (p: { texto: string; workflow?: string }, w: WorkflowTela) =>
    w.novo &&
    (p.workflow !== undefined
      ? p.workflow === w.nome
      : p.texto.startsWith(`Usar o workflow ${JSON.stringify(w.nome)}, que veio com a pasta do projeto`));

  return {
    MAX_PEDIDO,
    MAX_RESPOSTA,
    AREAS,
    ONDE,
    grupos,
    resumo,
    problema,
    quemFaz,
    blocos,
    mudancas,
    pedido,
    doPrimeiroUso,
  };
})();
