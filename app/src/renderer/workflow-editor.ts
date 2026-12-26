// Criar, copiar e editar um workflow, dentro da página "Workflows" (config-workflows.ts): o formulário ou, para quem quer
// manter o que escreveu à mão no arquivo, o texto dele. O que se digita fica só na tela, guardado num rascunho, até o Salvar;
// quem confere e guarda é o servidor. As contas estão em workflow-editor-regras.ts; um passo, em workflow-editor-passo.ts;
// e as outras partes, em workflow-editor-partes.ts. Script comum (sem import), depois deles.

interface TelaEditor {
  pedir: PedirWorkflows;
  /** Lê de novo e devolve os de agora; null: não deu. */
  reler(): Promise<WorkflowTela[] | null>;
  itens(): WorkflowTela[];
  /** Mostra o editor, que já tem o que editar. */
  mostrar(): void;
  /** O editor está à vista. */
  avista(): boolean;
  /** Diz, fora da página, o que o editor não pode mostrar. */
  avisar(texto: string): void;
  /** Gravado, com este nome. */
  salvou(origem: 'dono' | 'projeto', nome: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-workflows.js
const WorkflowEditor = (() => {
  const CHAVE = 'compasso.workflow.rascunho'; // não se perde na recarga nem ao fechar o app; um por projeto
  const E = EditorRegras;

  function criar(tela: TelaEditor) {
    const { h, botao, cabecalho, campo } = Pecas;
    let r: RascunhoWorkflow | null = null;
    let projeto: string | undefined; // a pasta desta página, '' na Home; sem saber, o rascunho não se lê nem se grava
    let salvando = false;
    let seguir: (() => void) | undefined; // o que o dono ia fazer quando pediu para salvar
    let erros = new Map<string, string>(); // por campo
    let geral = ''; // a recusa que não é de um campo
    let recado: { de: 'passo' | 'pergunta'; texto: string; acao: HTMLElement } | null = null; // o que acabou de sair
    const abertos = new Set<string>(); // os passos abertos
    const mais = new Set<string>(); // os com "Mais opções" aberto

    const sujo = () => !!r && E.mudou(r);
    function guardar() {
      if (projeto === undefined) return;
      const chave = `${CHAVE}|${projeto}`;
      if (r) window.localStorage.setItem(chave, JSON.stringify(r));
      else window.localStorage.removeItem(chave);
    }
    /** O rascunho desta página volta quando se sabe de que projeto ela é. O de antes, vai para onde foi começado. */
    function abrirProjeto(caminho: string) {
      projeto = caminho;
      if (r) return; // começado antes de saber
      const meu = (antigo: string) => E.lerRascunho(antigo)?.projeto === caminho;
      r = E.lerRascunho(TabelaRegras.rascunhoDe(window.localStorage, CHAVE, caminho, meu));
      if (r && r.modo !== 'editar') for (const p of r.form?.passos ?? []) abertos.add(p.id);
      desenhar();
    }
    function limpar() {
      erros = new Map();
      geral = '';
      recado = null;
    }
    function largar() {
      r = null;
      limpar();
      abertos.clear();
      mais.clear();
      guardar();
    }

    // ---------- começar
    type Inicio = Omit<RascunhoWorkflow, 'antes' | 'projeto'>;
    function comecar(inicio: Inicio, foco: string) {
      if (salvando) return tela.avisar(`"${E.titulo(r!)}" ainda está sendo salvo. Espere e tente de novo.`);
      const ir = () => {
        largar();
        r = { ...inicio, projeto: projeto ?? '', antes: '' };
        r.antes = E.conteudo(r);
        if (r.modo === 'novo') abertos.add(r.form!.passos[0].id);
        guardar();
        desenhar();
        tela.mostrar();
        focar(foco);
      };
      if (!sujo()) return ir();
      Pecas.janela('Há um rascunho por salvar', h('p', null, `"${E.titulo(r!)}" ficou sem salvar.`), [
        { texto: 'Continuar o rascunho', fazer: () => void setTimeout(continuar) },
        { texto: 'Descartar e começar outro', classe: 'perigo' as const, fazer: () => void setTimeout(ir) },
      ]);
    }
    const NOVO = { origem: 'dono', nome: '', versao: '', comentarios: false, cortado: false } as const;
    const lido = (w: WorkflowTela) => ({ comentarios: !!w.comentarios, cortado: !!w.cortado });
    const novo = () => comecar({ ...NOVO, modo: 'novo', form: E.vazio() }, 'nome');
    function duplicar(w: WorkflowTela) {
      const form = E.doWorkflow(w);
      form.nome = nomeLivre(w.nome);
      comecar({ ...NOVO, ...lido(w), modo: 'copia', form }, 'nome');
    }
    const nomeLivre = (nome: string) =>
      TabelaRegras.nomeDaCopia(
        nome,
        tela.itens().map(w => w.nome),
        E.MAX.nome,
      );
    const doArquivo = (w: WorkflowTela) => ({
      ...lido(w),
      ...{ modo: 'editar' as const, origem: w.origem as 'dono' | 'projeto', nome: w.nome, versao: w.versao },
    });
    const editar = (w: WorkflowTela) => comecar({ ...doArquivo(w), form: E.doWorkflow(w) }, 'nome');
    const editarTexto = (w: WorkflowTela) => comecar({ ...doArquivo(w), texto: w.texto }, 'texto');

    /** Do formulário para o texto do arquivo, e de volta. O texto é o do arquivo: o que falta salvar não vai junto. */
    function trocarModo() {
      const w = tela.itens().find(x => x.origem === r?.origem && x.nome === r.nome);
      if (!r || salvando || !w) return;
      const paraTexto = !!r.form;
      const ir = () => {
        largar();
        if (paraTexto) editarTexto(w);
        else editar(w);
      };
      if (!sujo()) return ir();
      Pecas.confirmar(
        paraTexto ? 'Editar o texto do arquivo?' : 'Voltar ao formulário?',
        `Ele abre como está gravado. O que você mudou ${paraTexto ? 'no formulário' : 'no texto'} e não salvou se perde.`,
        paraTexto ? 'Abrir o texto' : 'Abrir o formulário',
        () => void setTimeout(ir),
        'Continuar aqui',
      );
    }

    // ---------- mudar
    /** O que se digita: a página não é redesenhada, para o cursor não sair do lugar. */
    function digitou(k: string) {
      recado = null;
      geral = '';
      if (erros.delete(k)) {
        const el = achar(k);
        el?.removeAttribute('aria-invalid');
        el?.closest('.p-campo')?.querySelector('.p-erro')?.remove();
      }
      guardar();
      pintarBarra();
    }
    /** Mudou a lista: redesenha. foco: o data-k de quem recebe o teclado. */
    function trocou(foco: string) {
      geral = '';
      guardar();
      desenhar();
      focar(foco);
    }
    const achar = (k: string) => [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => e.dataset.k === k);
    function focar(k: string) {
      const el = achar(k);
      el?.focus({ preventScroll: true });
      el?.closest('.p-campo, .wf-ed-topo, .wf-ed-grupo')?.scrollIntoView({ block: 'nearest' });
    }
    function novoPasso() {
      const p = E.passoVazio(E.idNovo(r!.form!));
      r!.form!.passos.push(p);
      abertos.add(p.id);
      recado = null;
      trocou(`nome:${p.id}`);
    }
    function novaPergunta() {
      const q = { id: E.idNovo(r!.form!), pergunta: '', padrao: '' };
      r!.form!.perguntas.push(q);
      recado = null;
      trocou(`pergunta:${q.id}`);
    }
    /** Tira da lista, com como voltar atrás. */
    function tirar<T extends { id: string }>(
      de: 'passo' | 'pergunta',
      lista: T[],
      x: T,
      texto: string,
      foco: (vizinho?: T) => string,
    ) {
      const i = lista.indexOf(x);
      const dono = r;
      lista.splice(i, 1);
      for (const k of [...erros.keys()]) if (k.endsWith(`:${x.id}`)) erros.delete(k);
      const voltar = () => {
        if (r !== dono) return;
        lista.splice(i, 0, x);
        recado = null;
        trocou(foco(x));
      };
      recado = { de, texto, acao: botao('Desfazer', voltar, '', { 'data-k': 'destirar' }) };
      trocou(foco(lista[i] ?? lista[i - 1]));
    }
    function tirarPasso(p: PassoForm, i: number) {
      const nome = EditorPasso.nomeDe(p, i);
      const { passos } = r!.form!;
      const ir = () => tirar('passo', passos, p, `Tirei "${nome}".`, v => (v ? `abre:${v.id}` : 'novo-passo'));
      if (!p.parar) return ir();
      Pecas.confirmar(
        `Tirar "${nome}"?`,
        `A pausa dele sai junto, e você deixa de ser consultado ali: "${p.pausa.trim()}"`,
        'Tirar o passo e a pausa',
        () => void setTimeout(ir),
      );
    }

    // ---------- salvar
    async function salvar(depois?: () => void, semComentarios = false) {
      if (!r || salvando) return;
      limpar();
      const { form, texto, modo, origem, nome, versao } = r;
      const faltas = form ? E.faltas(form) : [];
      if (faltas.length) return apontar(faltas);
      if (E.conteudo(r).length > E.MAX_GRAVAR) {
        geral = 'O texto passa do limite de um workflow, que é 64 KB. Ponha o texto longo numa skill.';
        return desenhar();
      }
      if (form && modo === 'editar' && r.comentarios && !semComentarios) return avisarComentarios(depois);
      salvando = true;
      seguir = depois;
      desenhar();
      const alvo = { tipo: 'gravar', origem, nome, versao } as const;
      const resposta = await tela.pedir(form ? { ...alvo, workflow: E.campos(form) } : { ...alvo, texto: texto ?? '' });
      salvando = false;
      if (resposta && 'gravado' in resposta) {
        largar();
        if (seguir) {
          void tela.reler();
          seguir();
        } else tela.salvou(origem, resposta.gravado);
        return;
      }
      const recusa = PedidosWorkflows.recusa(resposta);
      const { mudou, problemas } = resposta && 'erro' in resposta ? resposta : {};
      const avista = tela.avista();
      if (mudou && avista) return mudouPorFora(seguir);
      if (problemas) apontar(problemas);
      else {
        geral = recusa;
        desenhar();
      }
      if (!avista) tela.avisar(`O workflow "${E.titulo(r)}" não foi salvo, e o rascunho está guardado: ${recusa}`);
    }
    /** Cada erro no campo dele, com o passo aberto e o teclado no primeiro. */
    function apontar(ps: ProblemaTela[]) {
      if (r?.form) {
        const { form } = r;
        ({ campos: erros, geral } = E.porCampo(form, ps));
        const ESCONDIDOS = ['area', 'junto', 'para_cada', 'modelo', 'effort', 'skills', 'entrega'];
        for (const k of erros.keys()) {
          const [campo, id] = k.split(':');
          if (!form.passos.some(p => p.id === id)) continue;
          abertos.add(id);
          if (ESCONDIDOS.includes(campo)) mais.add(id);
        }
      } else geral = ps.map(p => `${p.linha ? `Linha ${p.linha}: ` : ''}${p.texto}`).join('\n');
      desenhar();
      const primeiro = [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => erros.has(e.dataset.k!));
      focar(primeiro?.dataset.k ?? (r?.form ? 'salvar' : 'texto'));
    }
    function avisarComentarios(depois?: () => void) {
      Pecas.janela(
        'O arquivo tem comentários escritos à mão',
        h(
          'p',
          null,
          'O formulário escreve o arquivo de novo, sem eles. O de hoje, com os comentários, vai para o histórico.',
        ),
        [
          { texto: 'Editar o texto', fazer: () => void setTimeout(trocarModo) },
          { texto: 'Salvar sem os comentários', fazer: () => void setTimeout(() => void salvar(depois, true)) },
        ],
      );
    }

    // ---------- mudou por fora
    async function mudouPorFora(depois?: () => void) {
      desenhar();
      const itens = await tela.reler();
      if (!r) return;
      const meu = r;
      if (!itens) {
        geral = 'O arquivo mudou por fora, e não consegui ler o de agora. Nada foi salvo. Tente de novo.';
        return desenhar();
      }
      const agora = itens.find(w => w.origem === meu.origem && w.nome.toLowerCase() === meu.nome.toLowerCase());
      EditorPartes.mudouPorFora(meu, agora, nomeLivre(meu.nome), mudanca => {
        Object.assign(meu, mudanca);
        guardar();
        void salvar(depois, true);
      });
    }

    // ---------- desenho
    const pagina = h('div', { class: 'wf-editor' });
    const caixa = (nome: string, k: 'nome' | 'entrega', ajuda: string) => {
      const escrever = (v: string) => {
        r!.form![k] = v;
        digitou(k);
      };
      return campo(nome, EditorPartes.entrada(k, r!.form![k], escrever), { erro: erros.get(k), ajuda });
    };
    const mostrarRecado = (de: 'passo' | 'pergunta') =>
      recado?.de === de && h('div', { class: 'wf-recado', role: 'status' }, h('span', null, recado.texto), recado.acao);

    function pergunta(q: PerguntaForm, i: number): HTMLElement {
      const { perguntas } = r!.form!;
      const foco = (v?: PerguntaForm) => (v ? `pergunta:${v.id}` : 'nova-pergunta');
      return EditorPartes.pergunta(q, i, {
        erro: c => erros.get(`${c}:${q.id}`),
        escrever(c, v) {
          q[c] = v;
          digitou(`${c}:${q.id}`);
        },
        tirar: () => tirar('pergunta', perguntas, q, `Tirei a pergunta ${i + 1}.`, foco),
      });
    }

    function passo(p: PassoForm, i: number): HTMLElement {
      const { passos } = r!.form!;
      const alternar = (quais: Set<string>) => () => {
        if (!quais.delete(p.id)) quais.add(p.id);
        desenhar();
      };
      return EditorPasso.linha(p, i, {
        aberto: abertos.has(p.id),
        mais: mais.has(p.id),
        total: passos.length,
        erro: c => erros.get(`${c}:${p.id}`) ?? '',
        escrever(c, valor, refazer) {
          Object.assign(p, { [c]: valor });
          // o campo que sai da tela com a mudança não fica cobrando
          const saem = c === 'parar' ? ['pausa'] : c === 'quem' ? ['modelo', 'effort', 'para_cada'] : [];
          for (const x of saem) erros.delete(`${x}:${p.id}`);
          digitou(`${c}:${p.id}`);
          if (refazer) return desenhar();
          pagina
            .querySelector(`[data-passo="${p.id}"]`)
            ?.querySelector('.wf-ed-abre')
            ?.replaceChildren(...EditorPasso.resumo(p, passos.indexOf(p)));
        },
        abrir: alternar(abertos),
        abrirMais: alternar(mais),
        mover(para) {
          r!.form!.passos = TabelaRegras.mover(passos, p.id, para);
          recado = null;
          const j = r!.form!.passos.indexOf(p);
          const naPonta = j === (para < 0 ? 0 : passos.length - 1);
          trocou(`${para < 0 !== naPonta ? 'cima' : 'baixo'}:${p.id}`); // o botão da ponta apaga: vai para o outro
        },
        duplicar() {
          const copia = E.duplicarPasso(r!.form!, p.id);
          abertos.add(copia.id);
          recado = null;
          trocou(`nome:${copia.id}`);
        },
        tirar: () => tirarPasso(p, i),
      });
    }

    const formulario = (f: FormWorkflow): FilhoPeca => [
      h(
        'div',
        { class: 'p-caixa wf-ed-form' },
        caixa('Nome', 'nome', 'Como você o chama na conversa com o orquestrador.'),
        caixa('O que você recebe no fim', 'entrega', 'Uma frase. Exemplo: o relatório do mês, conferido.'),
      ),
      EditorPartes.secao(
        'Perguntas antes de começar',
        'O que só você sabe e muda o resultado. O orquestrador faz todas de uma vez.',
        f.perguntas.length > 0 && h('ol', { class: 'wf-ed-lista' }, f.perguntas.map(pergunta)),
        mostrarRecado('pergunta'),
        EditorPartes.acrescentar(
          'Nova pergunta',
          'nova-pergunta',
          novaPergunta,
          f.perguntas.length < E.MAX.perguntas ? '' : `Cabem até ${E.MAX.perguntas} perguntas.`,
        ),
      ),
      EditorPartes.secao(
        'Passos, na ordem',
        'Um só começa quando o anterior está pronto.',
        f.passos.length > 0 && h('ol', { class: 'wf-ed-lista' }, f.passos.map(passo)),
        mostrarRecado('passo'),
        EditorPartes.acrescentar(
          'Novo passo',
          'novo-passo',
          novoPasso,
          f.passos.length < E.MAX.passos ? '' : `Cabem até ${E.MAX.passos} passos.`,
        ),
      ),
    ];
    const caixaDoTexto = (texto: string) =>
      campo(
        'Texto do arquivo',
        h('textarea', {
          'data-k': 'texto',
          class: 'wf-ed-texto',
          rows: 24,
          spellcheck: 'false',
          value: texto,
          oninput: (e: Event) => {
            r!.texto = (e.target as HTMLTextAreaElement).value;
            digitou('texto');
          },
        }),
        { ajuda: 'Fica gravado como você escrever, com os comentários. Ao salvar, o compasso confere.' },
      );

    function titulo(de: RascunhoWorkflow): HTMLElement {
      const daqui = tela.itens().find(w => w.origem === de.origem && w.nome === de.nome);
      const noTexto = de.texto !== undefined;
      const troca = de.modo === 'editar' && daqui && (!noTexto || !daqui.erros.length);
      return cabecalho(
        ...E.cabeca(de),
        troca &&
          botao(
            noTexto ? 'Usar o formulário' : 'Editar o texto',
            trocarModo,
            '',
            { 'data-k': 'modo' },
            noTexto ? 'editar' : 'arquivo',
          ),
      );
    }

    const falhou = h('p', { class: 'p-erro wf-texto', role: 'alert' });
    const situacao = h('p', { role: 'status' });
    const botaoSalvar = botao('Salvar', () => void salvar(), 'forte', { 'data-k': 'salvar' });
    const botaoDescartar = botao(
      'Descartar',
      () =>
        !salvando &&
        Pecas.confirmar(
          'Descartar as mudanças?',
          'O que falta salvar se perde.',
          'Descartar',
          () => void setTimeout(recomecar),
        ),
      'liso',
      { 'data-k': 'descartar' },
    );
    const barra = h(
      'div',
      { class: 'wf-barra' },
      h('div', null, falhou, situacao),
      h('div', { class: 'p-acoes' }, botaoDescartar, botaoSalvar),
    );
    function recomecar() {
      if (!r) return;
      if (r.form) r.form = JSON.parse(r.antes);
      else r.texto = r.antes;
      limpar();
      trocou(r.form ? 'nome' : 'texto');
    }
    const escreverEm = (el: HTMLElement, t: string) => {
      if (el.textContent !== t) el.textContent = t; // o leitor de tela não repete o que não mudou
    };
    function pintarBarra() {
      const n = erros.size;
      const porSalvar = sujo();
      const nada = r?.modo === 'editar' && !porSalvar;
      escreverEm(
        falhou,
        [geral, n && `Não salvou. ${n === 1 ? 'Falta corrigir 1 campo.' : `Falta corrigir ${n} campos.`}`]
          .filter(Boolean)
          .join('\n'),
      );
      escreverEm(
        situacao,
        salvando || falhou.textContent ? '' : nada ? 'Nada mudou ainda.' : 'Ainda não salvo. O rascunho fica guardado.',
      );
      escreverEm(botaoSalvar, salvando ? 'Salvando…' : 'Salvar');
      if (salvando) botaoSalvar.setAttribute('aria-disabled', 'true');
      else botaoSalvar.removeAttribute('aria-disabled');
      botaoSalvar.disabled = nada;
      botaoDescartar.hidden = !porSalvar;
    }
    const corpo = h('div', { class: 'wf-ed-corpo' });
    function desenhar() {
      if (!r) return pagina.replaceChildren();
      const { form, texto } = r;
      redesenhar(pagina, () => {
        corpo.replaceChildren(
          ...h(
            'div',
            null,
            E.perdas(r!).map(t => h('p', { class: 'p-ajuda' }, t)),
            form ? formulario(form) : caixaDoTexto(texto ?? ''),
          ).childNodes,
        );
        corpo.inert = salvando;
        pagina.replaceChildren(titulo(r!), corpo, barra);
        pintarBarra();
      });
    }

    // ---------- sair e voltar
    /** Com algo por salvar, pergunta antes de sair e devolve true; depois da resposta, faz `ir`. */
    function segurar(ir: () => void): boolean {
      if (salvando) {
        // o que está indo já foi pedido: não se pergunta, e quem saiu não é levado de volta quando a resposta chega
        seguir = undefined;
        return false;
      }
      if (!sujo()) {
        largar();
        return false;
      }
      Pecas.janela(
        'Salvar o workflow?',
        h('p', null, `O que você escreveu em "${E.titulo(r!)}" ainda não foi salvo.`),
        [
          { texto: 'Salvar', fazer: () => void setTimeout(() => void salvar(ir)) },
          {
            texto: 'Descartar',
            classe: 'perigo',
            // depois que a janela fechar: ela devolve o foco para onde estava
            fazer: () =>
              void setTimeout(() => {
                largar();
                ir();
              }),
          },
        ],
        { 'data-cancelar': 'Continuar aqui' },
      );
      return true;
    }
    function continuar() {
      if (!r) return;
      desenhar();
      tela.mostrar();
      focar(r.form ? 'nome' : 'texto');
    }
    desenhar();
    return {
      ...{ pagina, novo, duplicar, editar, editarTexto, segurar },
      /** Para a lista: o que ficou sem salvar. descartou: redesenhe. */
      aviso(descartou: () => void): FilhoPeca {
        if (!r || !sujo()) return null;
        if (salvando) return h('p', { class: 'config-estado', role: 'status' }, `Salvando "${E.titulo(r)}"…`);
        return EditorPartes.rascunho(E.titulo(r), continuar, () => {
          largar();
          descartou();
        });
      },
      /** Há o que editar: a página volta depois da recarga. */
      tem: () => !!r,
      titulo: () => (r ? E.cabeca(r)[0] : ''),
      projeto: abrirProjeto,
      desenhar,
    };
  }

  return { criar };
})();
