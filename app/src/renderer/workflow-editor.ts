// Criar, copiar e editar um workflow, dentro da página "Workflows" (config-workflows.ts): o formulário ou, para quem quer
// manter o que escreveu à mão no arquivo, o texto dele. O que se digita fica só na tela, guardado num rascunho, até o Salvar:
// sair ou recarregar não o perde, e por isso nada pergunta ao sair. Quem confere e guarda é o servidor. As contas estão em
// workflow-editor-regras.ts; um passo, em workflow-editor-passo.ts; e as outras partes, em workflow-editor-partes.ts. Script
// comum (sem import), depois deles e de pergunta-ok.js.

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
  /** Jogou fora o que não estava salvo: volta à lista, com como desfazer. */
  descartou(nome: string, desfazer: () => void): void;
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
    let erros = new Map<string, string>(); // por campo
    let geral = ''; // a recusa que não é de um campo
    let decisao: HTMLElement | null = null; // o que não tem volta, perguntado na barra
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
      abrirPassos();
      desenhar();
    }
    /** O que ainda não existe volta com os passos à vista. */
    function abrirPassos() {
      if (r && r.modo !== 'editar') for (const p of r.form?.passos ?? []) abertos.add(p.id);
    }
    function limpar() {
      erros = new Map();
      geral = '';
      decisao = null;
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
    function comecar(inicio: Inicio) {
      if (salvando) return tela.avisar(`"${E.titulo(r!)}" ainda está sendo salvo. Espere e tente de novo.`);
      // um rascunho por vez: o de antes não some sem o dono mandar
      if (sujo()) {
        const mesmo =
          !!inicio.nome && inicio.nome === r!.nome && inicio.origem === r!.origem && !inicio.form === !r!.form;
        if (!mesmo) {
          decisao = null;
          geral = `"${E.titulo(r!)}" ainda não foi salvo. Salve ou descarte antes de abrir outro.`;
        }
        return continuar();
      }
      largar();
      r = { ...inicio, projeto: projeto ?? '', antes: '' };
      r.antes = E.conteudo(r);
      if (r.modo === 'novo') abertos.add(r.form!.passos[0].id);
      guardar();
      continuar();
    }
    const NOVO = { origem: 'dono', nome: '', versao: '', comentarios: false, cortado: false } as const;
    const lido = (w: WorkflowTela) => ({ comentarios: !!w.comentarios, cortado: !!w.cortado });
    const novo = () => comecar({ ...NOVO, modo: 'novo', form: E.vazio() });
    function duplicar(w: WorkflowTela) {
      const form = E.doWorkflow(w);
      form.nome = nomeLivre(w.nome);
      comecar({ ...NOVO, ...lido(w), modo: 'copia', form });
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
    const editar = (w: WorkflowTela) => comecar({ ...doArquivo(w), form: E.doWorkflow(w) });
    const editarTexto = (w: WorkflowTela) => comecar({ ...doArquivo(w), texto: w.texto });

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
      const [abre, perde] = paraTexto ? ['o texto', 'no formulário'] : ['o formulário', 'no texto'];
      perguntar(
        'modo',
        `Abrir ${abre} como está gravado? O que você mudou ${perde} e não salvou se perde.`,
        [{ texto: `Abrir ${abre}`, classe: 'perigo', fazer: ir }],
        'Continuar aqui',
      );
    }
    /** Na barra, com o teclado em ficar. Mudou algo no meio, a pergunta sai. volta: quem recebe o teclado ao desistir. */
    function perguntar(volta: string, frase: string, acoes: AcaoJanela[], ficar: string, corpo?: HTMLElement) {
      const desistir = () => {
        decisao = null;
        pintarBarra();
        focar(volta);
      };
      decisao = PerguntaOk.decidir(frase, acoes, desistir, ficar, corpo);
      pintarBarra();
      focar('pergunta-nao');
    }

    // ---------- mudar
    /** O que se digita: a página não é redesenhada, para o cursor não sair do lugar. */
    function digitou(k: string) {
      recado = null;
      geral = '';
      decisao = null;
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
      decisao = null;
      guardar();
      desenhar();
      focar(foco);
    }
    const achar = (k: string) => [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => e.dataset.k === k);
    function focar(k: string) {
      const el = achar(k);
      el?.focus({ preventScroll: true });
      el?.closest('.p-campo, .wf-ed-topo, .wf-ed-grupo, .wf-recado')?.scrollIntoView({ block: 'nearest' });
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
    /** Tira da lista, com como voltar atrás. foco: quem recebe o teclado se voltar. */
    function tirar<T extends { id: string }>(de: 'passo' | 'pergunta', lista: T[], x: T, texto: string, foco: string) {
      const i = lista.indexOf(x);
      const dono = r;
      lista.splice(i, 1);
      for (const k of [...erros.keys()]) if (k.endsWith(`:${x.id}`)) erros.delete(k);
      const voltar = () => {
        if (r !== dono) return;
        lista.splice(i, 0, x);
        recado = null;
        trocou(foco);
      };
      recado = { de, texto, acao: botao('Desfazer', voltar, '', { 'data-k': 'destirar' }) };
      trocou('destirar');
    }
    function tirarPasso(p: PassoForm, i: number) {
      const texto = `Tirei "${EditorPasso.nomeDe(p, i)}"${p.parar ? ' e a pausa dele' : ''}.`;
      tirar('passo', r!.form!.passos, p, texto, `abre:${p.id}`);
    }

    // ---------- salvar
    async function salvar(semComentarios = false) {
      if (!r || salvando) return;
      limpar();
      const { form, texto, modo, origem, nome, versao } = r;
      const faltas = form ? E.faltas(form) : [];
      if (faltas.length) return apontar(faltas);
      if (E.conteudo(r).length > E.MAX_GRAVAR) {
        geral = 'O texto passa do limite de um workflow, que é 64 KB. Ponha o texto longo numa skill.';
        return desenhar();
      }
      if (form && modo === 'editar' && r.comentarios && !semComentarios) return avisarComentarios();
      salvando = true;
      desenhar();
      const alvo = { tipo: 'gravar', origem, nome, versao } as const;
      const resposta = await tela.pedir(form ? { ...alvo, workflow: E.campos(form) } : { ...alvo, texto: texto ?? '' });
      salvando = false;
      if (resposta && 'gravado' in resposta) {
        largar();
        return tela.salvou(origem, resposta.gravado);
      }
      const recusa = PedidosWorkflows.recusa(resposta);
      const { mudou, problemas } = resposta && 'erro' in resposta ? resposta : {};
      const meu = r;
      if (mudou) await mudouPorFora(meu);
      else if (problemas) apontar(problemas);
      else {
        geral = recusa;
        desenhar();
      }
      // descartado enquanto se lia o arquivo: não há mais rascunho de que falar
      if (r === meu && !tela.avista())
        tela.avisar(`O workflow "${E.titulo(meu)}" não foi salvo, e o rascunho está guardado: ${recusa}`);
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
    const avisarComentarios = () =>
      perguntar(
        'salvar',
        'O arquivo tem comentários escritos à mão, e o formulário não os guarda. O de hoje, com eles, vai para o ' +
          'histórico. Para mantê-los, use "Editar o texto", no alto.',
        [{ texto: 'Salvar sem os comentários', fazer: () => void salvar(true) }],
        'Continuar editando',
      );

    // ---------- mudou por fora
    async function mudouPorFora(meu: RascunhoWorkflow) {
      desenhar();
      const itens = await tela.reler();
      if (r !== meu) return; // descartado enquanto lia
      if (!itens) {
        geral = 'O arquivo mudou por fora, e não consegui ler o de agora. Nada foi salvo. Tente de novo.';
        return desenhar();
      }
      const agora = itens.find(w => w.origem === meu.origem && w.nome.toLowerCase() === meu.nome.toLowerCase());
      const gravar = (texto: string, mudanca: Partial<RascunhoWorkflow>) => ({
        texto,
        fazer() {
          Object.assign(meu, mudanca);
          guardar();
          void salvar(true);
        },
      });
      if (!agora)
        return perguntar(
          'salvar',
          `"${meu.nome}" foi apagado ou trocou de nome enquanto você editava. Nada foi salvo ainda.`,
          [gravar('Salvar como novo', { modo: 'novo', origem: 'dono', nome: '', versao: '' })],
          'Continuar editando',
        );
      const comentarios = !!agora.comentarios;
      const perde = meu.form && comentarios ? ', e os comentários escritos à mão nele saem' : '';
      perguntar(
        'salvar',
        `Este workflow mudou por fora, e nada foi salvo ainda. Se você gravar por cima, o de lá vai para o histórico${perde}.`,
        [
          gravar('Salvar como cópia', EditorRegras.comoCopia(meu, nomeLivre(meu.nome))),
          gravar('Gravar por cima', { nome: agora.nome, versao: agora.versao, comentarios }),
        ],
        'Continuar editando',
        EditorPartes.diferencas(meu, agora),
      );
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
      return EditorPartes.pergunta(q, i, {
        erro: c => erros.get(`${c}:${q.id}`),
        escrever(c, v) {
          q[c] = v;
          digitou(`${c}:${q.id}`);
        },
        tirar: () => tirar('pergunta', perguntas, q, `Tirei a pergunta ${i + 1}.`, `pergunta:${q.id}`),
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
    /** Vale na hora, da barra ou da lista. */
    function descartar() {
      if (!r || salvando) return;
      const meu = r;
      largar();
      tela.descartou(E.titulo(meu), () => {
        if (salvando || sujo()) return;
        r = meu;
        abrirPassos();
        guardar();
        continuar();
      });
    }
    const botaoDescartar = botao('Descartar', descartar, 'liso', { 'data-k': 'descartar' });
    const daBarra = [h('div', null, falhou, situacao), h('div', { class: 'p-acoes' }, botaoDescartar, botaoSalvar)];
    const barra = h('div', { class: 'wf-barra' }, daBarra);
    const escreverEm = (el: HTMLElement, t: string) => {
      if (el.textContent !== t) el.textContent = t; // o leitor de tela não repete o que não mudou
    };
    function pintarBarra() {
      const naBarra = decisao ? [decisao] : daBarra;
      if (barra.children[0] !== naBarra[0]) barra.replaceChildren(...naBarra);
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

    // ---------- voltar
    function continuar() {
      if (!r) return;
      desenhar();
      tela.mostrar();
      focar(r.form ? 'nome' : 'texto');
    }
    desenhar();
    return {
      ...{ pagina, novo, duplicar, editar, editarTexto },
      /** Para a lista: o que ficou sem salvar. */
      aviso(): FilhoPeca {
        if (!r || !sujo()) return null;
        if (salvando) return h('p', { class: 'config-estado', role: 'status' }, `Salvando "${E.titulo(r)}"…`);
        return EditorPartes.rascunho(E.titulo(r), continuar, descartar);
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
