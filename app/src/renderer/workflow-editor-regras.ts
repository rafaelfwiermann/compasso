// As contas do formulário de workflow (workflow-editor.ts), sem desenho: o que se edita, o que vai ao servidor, onde fica cada
// erro que ele devolve e o rascunho guardado. Script comum (sem import), depois de tabela-regras.js e workflow-regras.js.
type ProblemaTela = import('../comum/workflows').ProblemaTela;

interface PassoForm extends Omit<PassoTela, 'pronto'> {
  id: string; // só da tela: o foco e o erro seguem o passo quando ele muda de lugar
  pronto: string; // um por linha
  parar: boolean; // a pausa está ligada, mesmo com a pergunta em branco
}
interface PerguntaForm {
  id: string;
  pergunta: string;
  padrao: string;
}
interface FormWorkflow {
  nome: string;
  entrega: string;
  perguntas: PerguntaForm[];
  passos: PassoForm[];
}
/** O que está sendo escrito e ainda não foi salvo. Tem form ou texto, um dos dois. */
interface RascunhoWorkflow {
  modo: 'novo' | 'copia' | 'editar';
  projeto: string; // a pasta aberta quando ele começou: o do projeto só se salva nela
  origem: 'dono' | 'projeto';
  nome: string; // o que se leu; '' no novo e na cópia
  versao: string;
  comentarios: boolean; // o arquivo lido tem comentário escrito à mão
  cortado: boolean; // idem, algo que a tela não mostra
  form?: FormWorkflow;
  texto?: string;
  antes: string; // o form (em JSON) ou o texto, como começou
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts do editor
const EditorRegras = (() => {
  /** Os que o servidor confere (nucleo/workflow.go); é ele quem recusa. */
  const MAX = { passos: 12, perguntas: 5, nome: 60, nomePasso: 80 };
  const MAX_GRAVAR = 200000; // MAX_GRAVAR do comum/workflows.ts; o teste confere
  const PAUSA = 'Posso seguir?';

  function idNovo(f: Pick<FormWorkflow, 'passos' | 'perguntas'>): string {
    return String(Math.max(0, ...[...f.passos, ...f.perguntas].map(x => Number(x.id) || 0)) + 1);
  }
  const passoVazio = (id: string): PassoForm => ({
    ...{ id, nome: '', faz: '', pronto: '', quem: '', parar: false, pausa: '', area: 'analise', junto: false },
    ...{ para_cada: '', modelo: '', effort: '', skills: [], entrega: '' },
  });
  const vazio = (): FormWorkflow => ({ nome: '', entrega: '', perguntas: [], passos: [passoVazio('1')] });

  function doWorkflow(w: CamposWorkflow): FormWorkflow {
    const f: FormWorkflow = { nome: w.nome, entrega: w.entrega, perguntas: [], passos: [] };
    for (const q of w.perguntas) f.perguntas.push({ id: idNovo(f), pergunta: q.pergunta, padrao: q.padrao });
    for (const p of w.passos)
      f.passos.push({
        ...p,
        id: idNovo(f),
        quem: p.quem === 'orquestrador' ? p.quem : '', // vazio e ajudante são o mesmo
        pronto: p.pronto.join('\n'),
        parar: !!p.pausa,
      });
    return f;
  }

  /** Como vai ao servidor. O orquestrador não tem modelo, esforço nem "um para cada", e o primeiro passo não tem anterior. */
  const campos = (f: FormWorkflow): CamposWorkflow => ({
    nome: f.nome,
    entrega: f.entrega,
    perguntas: f.perguntas.map(({ pergunta, padrao }) => ({ pergunta, padrao })),
    passos: f.passos.map((p, i) => ({
      ...{ nome: p.nome, area: p.area, quem: p.quem, skills: p.skills, faz: p.faz, entrega: p.entrega },
      ...(p.quem === 'orquestrador'
        ? { para_cada: '', modelo: '', effort: '' }
        : { para_cada: p.para_cada, modelo: p.modelo, effort: p.effort }),
      junto: i > 0 && p.junto,
      pronto: p.pronto
        .split('\n')
        .map(t => t.trim())
        .filter(Boolean),
      pausa: p.parar ? p.pausa : '',
    })),
  });

  /** O que o servidor não teria como ver: sem a pergunta, a pausa ligada sumiria calada. */
  const faltas = (f: FormWorkflow): ProblemaTela[] =>
    f.passos.flatMap((p, i) =>
      p.parar && !p.pausa.trim()
        ? [
            {
              ...{ linha: 0, pergunta: 0, passo: i + 1, campo: 'pausa' },
              texto: 'escreva a pergunta que você vai ler, ou desligue "Parar e me perguntar"',
            },
          ]
        : [],
    );

  const frase = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1).replace(/\.$/, '')}.`;
  /** Cada erro no campo dele ("faz:3", pelo id do passo). geral: os que não são de um campo que a tela mostra. */
  function porCampo(f: FormWorkflow, ps: ProblemaTela[]): { campos: Map<string, string>; geral: string } {
    const saida = new Map<string, string>();
    const geral: string[] = [];
    const CAMPOS = Object.keys(passoVazio(''));
    for (const p of ps) {
      const campo = p.campo ?? '';
      const passo = p.passo ? f.passos[p.passo - 1] : undefined;
      const pergunta = p.pergunta ? f.perguntas[p.pergunta - 1] : undefined;
      const k =
        passo && CAMPOS.includes(campo)
          ? `${campo}:${passo.id}`
          : pergunta && (campo === 'pergunta' || campo === 'padrao')
            ? `${campo}:${pergunta.id}`
            : !p.passo && !p.pergunta && (campo === 'nome' || campo === 'entrega')
              ? campo
              : '';
      if (k) saida.set(k, [saida.get(k), frase(p.texto)].filter(Boolean).join(' '));
      else geral.push(p.passo || p.pergunta ? frase(WorkflowRegras.problema({ ...p, linha: 0 })) : frase(p.texto));
    }
    return { campos: saida, geral: geral.join(' ') };
  }

  /** A cópia entra logo depois, com outro nome. */
  function duplicarPasso(f: FormWorkflow, id: string): PassoForm {
    const i = f.passos.findIndex(p => p.id === id);
    const nomes = f.passos.map(p => p.nome);
    const de = f.passos[i];
    const nome = de.nome.trim() && TabelaRegras.nomeDaCopia(de.nome, nomes, MAX.nomePasso);
    const copia = { ...de, id: idNovo(f), nome, skills: [...de.skills] };
    f.passos.splice(i + 1, 0, copia);
    return copia;
  }

  /** O que há em "Mais opções", para se ver sem abrir. */
  function resumoMais(p: PassoForm, i: number): string {
    const doAjudante = p.quem !== 'orquestrador';
    return [
      WorkflowRegras.AREAS[p.area] ?? p.area,
      i > 0 && p.junto && 'junto com o anterior',
      doAjudante && p.para_cada.trim() && `um ajudante para ${p.para_cada.trim()}`,
      doAjudante && modeloEsforco(p),
      p.skills.length > 0 && `skills: ${p.skills.join(', ')}`,
      p.entrega.trim() && 'com entrega',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** Troca o nome no texto do arquivo; o comentário ao lado dele fica. */
  const comNome = (texto: string, nome: string) =>
    texto.replace(/^nome:[^\n]*?(\s+#[^\n]*)?$/m, (_, nota = '') => `nome: ${JSON.stringify(nome)}${nota}`);

  /** O rascunho como um workflow novo em "Seus". Quem já tinha trocado o nome fica com o que escreveu. */
  function comoCopia(r: RascunhoWorkflow, nomeLivre: string): Partial<RascunhoWorkflow> {
    const copia = { modo: 'copia', origem: 'dono', nome: '', versao: '' } as const;
    if (!r.form) return { ...copia, texto: comNome(r.texto ?? '', nomeLivre) };
    const trocou = r.form.nome.trim().toLowerCase() !== r.nome.toLowerCase();
    return { ...copia, form: { ...r.form, nome: trocou ? r.form.nome : nomeLivre } };
  }

  /** O alto da página: o título e a frase. */
  const cabeca = ({ modo, nome, origem }: RascunhoWorkflow): [titulo: string, frase: string] =>
    modo === 'novo'
      ? ['Novo workflow', 'Fica em "Seus" e vale em todos os projetos.']
      : modo === 'copia'
        ? ['Nova cópia', 'Fica em "Seus". O original continua como está.']
        : [
            `Editar "${nome}"`,
            `${origem === 'projeto' ? 'O arquivo fica na pasta do projeto. ' : ''}Vale na próxima vez que ele for usado; o que já está andando não muda.`,
          ];

  /** O que se perde ao salvar daqui, dito antes. */
  const perdas = ({ modo, form, comentarios, cortado }: RascunhoWorkflow): string[] => [
    ...(form && comentarios
      ? [
          modo === 'copia'
            ? 'O original tem comentários escritos à mão. Eles não vão para a cópia.'
            : 'O arquivo tem comentários escritos à mão, e o formulário não os guarda. Para mantê-los, use "Editar o texto".',
        ]
      : []),
    ...(cortado
      ? [
          'O arquivo tem letras invisíveis ou texto comprido demais, que esta tela não mostra. Se você salvar, isso sai.',
        ]
      : []),
  ];

  const conteudo = (r: RascunhoWorkflow) => (r.form ? JSON.stringify(r.form) : (r.texto ?? ''));
  const mudou = (r: RascunhoWorkflow) => conteudo(r) !== r.antes;
  /** Como se chama o rascunho para o dono. */
  const titulo = (r: RascunhoWorkflow) => r.form?.nome.trim() || r.nome || 'sem nome';

  /** O rascunho guardado, ou null se não há ou não serve. */
  function lerRascunho(guardado: string | null): RascunhoWorkflow | null {
    const textos = (o: object, chaves: string[]) =>
      chaves.every(k => typeof (o as Record<string, unknown>)[k] === 'string');
    const passo = (p: PassoForm) =>
      textos(
        p,
        Object.keys(passoVazio('')).filter(k => !['junto', 'parar', 'skills'].includes(k)),
      ) &&
      typeof p.junto === 'boolean' &&
      typeof p.parar === 'boolean' &&
      Array.isArray(p.skills) &&
      p.skills.every(s => typeof s === 'string');
    const form = (f: FormWorkflow) =>
      textos(f, ['nome', 'entrega']) &&
      f.perguntas.every(q => textos(q, ['id', 'pergunta', 'padrao'])) &&
      f.passos.every(passo);
    try {
      const r = JSON.parse(guardado ?? 'null') as RascunhoWorkflow | null;
      const bom =
        r &&
        textos(r, ['projeto', 'nome', 'versao', 'antes']) &&
        ['novo', 'copia', 'editar'].includes(r.modo) &&
        ['dono', 'projeto'].includes(r.origem) &&
        (r.form ? form(r.form) : typeof r.texto === 'string');
      return bom ? r : null;
    } catch {
      return null; // estragado
    }
  }

  return {
    ...{ MAX, MAX_GRAVAR, PAUSA, idNovo, passoVazio, vazio, doWorkflow, campos, faltas, porCampo, duplicarPasso },
    ...{ resumoMais, comNome, comoCopia, cabeca, perdas, conteudo, mudou, titulo, lerRascunho },
  };
})();
