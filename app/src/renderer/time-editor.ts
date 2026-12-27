// Criar, copiar e editar um time, dentro da página "Times" (config-times.ts). O que se digita fica só na tela, guardado num
// rascunho por projeto, até o Salvar: sair ou recarregar não o perde, e por isso nada pergunta ao sair. Quem confere e guarda
// é o servidor. As contas estão em times-regras.ts. Script comum (sem import), depois dele; abrir.js só é usado ao desenhar.

type ListaTimes = import('../comum/times').ListaTimes;
type ItemTime = import('../comum/times').ItemTime;

interface TelaEditorTime {
  pedir: PedirTimes;
  lista(): ListaTimes | null;
  reler(): Promise<unknown>;
  /** Mostra o editor, que já tem o que editar. */
  mostrar(): void;
  /** O editor está à vista. */
  avista(): boolean;
  /** Diz, fora da página, o que o editor não pode mostrar. */
  avisar(texto: string): void;
  salvou(nome: string): void;
  /** Jogou fora o que não estava salvo: volta à lista, com como desfazer. */
  descartou(nome: string, desfazer: () => void): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-times.js
const TimeEditor = (() => {
  const CHAVE = 'compasso.time.rascunho';
  const R = TimesRegras;
  const pastaDe = (p: string) =>
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? p;
  const frase = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1).replace(/\.$/, '')}.`;
  function criar(tela: TelaEditorTime) {
    const { h, icone, botao, cabecalho, campo } = Pecas;
    let r: RascunhoTime | null = null;
    let projeto: string | undefined; // a pasta desta página, '' na Home; sem saber, o rascunho não se lê nem se grava
    let salvando = false;
    let erros = new Map<string, string>(); // por campo
    let geral = ''; // a recusa que não é de um campo
    let fora = false; // o arquivo mudou por fora: o dono decide na própria página
    let chegou = false; // os erros vieram com o time montado, antes de qualquer Salvar
    let recado: { texto: string; acao: HTMLElement } | null = null; // o que acabou de sair
    const abertos = new Set<number>(); // os membros abertos
    const mais = new Set<number>(); // os com "Mais opções" aberto

    const sujo = () => !!r && R.conteudo(r.time) !== r.antes;
    const nomeDe = () => r!.time.nome.trim() || 'sem nome';
    function guardar() {
      if (projeto === undefined) return;
      const chave = `${CHAVE}|${projeto}`;
      if (r) window.localStorage.setItem(chave, JSON.stringify(r));
      else window.localStorage.removeItem(chave);
    }
    function abrirProjeto(caminho: string) {
      projeto = caminho;
      if (r) return; // começado antes de saber
      r = R.lerRascunho(window.localStorage.getItem(`${CHAVE}|${caminho}`));
      if (r && !r.chave) for (const m of r.time.membros) abertos.add(m.id);
      desenhar();
    }
    function limpar() {
      erros = new Map();
      geral = '';
      fora = false;
      chegou = false;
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
    /** Devolve se abriu o pedido; antes '' já nasce como rascunho por salvar. */
    function comecar(chave: string, versao: string, time: TimeForm, antes = R.conteudo(time)): boolean {
      if (salvando) {
        tela.avisar(`"${nomeDe()}" ainda está sendo salvo. Espere e tente de novo.`);
        return false;
      }
      // um rascunho por vez: o de antes não some sem o dono mandar
      if (sujo() && !(chave && chave === r!.chave)) {
        continuar();
        geral = 'Este ainda não foi salvo. Salve ou descarte antes de abrir outro.';
        pintarBarra();
        return false;
      }
      if (!sujo()) {
        largar();
        r = { chave, versao, time, antes, projeto: projeto ?? '' };
        if (!chave) abertos.add(time.membros[0].id);
        guardar();
      }
      continuar();
      return true;
    }
    function continuar() {
      desenhar();
      tela.mostrar();
      focar('nome');
    }
    const nomes = () => tela.lista()?.itens.map(i => i.time.nome) ?? [];
    const novo = () => comecar('', '', R.vazio());
    const editar = (i: ItemTime) => comecar(i.chave, i.versao, R.doTime(i.time));
    const exemplo = (t: TimeTela) => comecar('', '', R.doTime(t));
    const duplicar = (t: TimeTela) =>
      comecar('', '', { ...R.doTime(t), nome: TabelaRegras.nomeDaCopia(t.nome, nomes(), R.MAX.letrasDoNome) });

    /** O que o servidor montou de uma missão: o nome não toma o de um salvo, e cada aviso vai no campo dele. */
    function deMissao({ time, notas, avisos }: import('../comum/times').TimeDaMissao) {
      const t = R.doTime(time);
      const usados = nomes();
      if (usados.some(n => R.chaveNome(n) === R.chaveNome(t.nome)))
        t.nome = TabelaRegras.nomeDaCopia(t.nome, usados, R.MAX.letrasDoNome);
      if (!comecar('', '', t, '')) return;
      limpar();
      erros = R.conferir(t, usados);
      const semCampo: string[] = [];
      for (const a of avisos) {
        const k = R.campoDaRecusa(t, a.campo, a.membro);
        if (k) erros.set(k, frase(a.msg));
        else semCampo.push(`${t.membros[a.membro - 1]?.nome ?? 'Time'}: ${frase(a.msg)}`);
      }
      r!.nota = [...notas, ...semCampo];
      if (t.membros.length < R.MAX.membrosMin)
        r!.nota.push(`Um time tem pelo menos ${R.MAX.membrosMin}: acrescente mais um antes de salvar.`);
      guardar();
      chegou = true;
      if (erros.size) return apontar();
      desenhar();
      focar('nome');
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
    /** Mudou o que aparece: redesenha. foco: o data-k de quem recebe o teclado. */
    function trocou(foco: string, ...consertados: string[]) {
      geral = '';
      for (const k of consertados) erros.delete(k);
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
    function novoMembro() {
      const m = R.membroNovo(R.idNovo(r!.time.membros));
      r!.time.membros.push(m);
      abertos.add(m.id);
      recado = null;
      trocou(`nome:${m.id}`);
    }
    function mover(m: MembroForm, para: 1 | -1) {
      const ms = r!.time.membros;
      const i = ms.indexOf(m);
      [ms[i], ms[i + para]] = [ms[i + para], ms[i]];
      recado = null;
      const naPonta = i + para === (para < 0 ? 0 : ms.length - 1);
      trocou(`${para < 0 !== naPonta ? 'cima' : 'baixo'}:${m.id}`); // o botão da ponta apaga: vai para o outro
    }
    function tirar(m: MembroForm, nome: string) {
      const ms = r!.time.membros;
      const i = ms.indexOf(m);
      const dono = r;
      ms.splice(i, 1);
      for (const k of [...erros.keys()]) if (k.endsWith(`:${m.id}`)) erros.delete(k);
      const voltar = () => {
        if (r !== dono) return;
        ms.splice(i, 0, m);
        recado = null;
        trocou(`abre:${m.id}`);
      };
      recado = { texto: `Tirei ${nome}.`, acao: botao('Desfazer', voltar, '', { 'data-k': 'destirar' }) };
      trocou('destirar');
    }

    // ---------- salvar
    async function salvar() {
      if (!r || salvando) return;
      limpar();
      const { chave, versao, time } = r;
      erros = R.conferir(
        time,
        (tela.lista()?.itens ?? []).filter(i => i.chave !== chave).map(i => i.time.nome),
      );
      if (erros.size) return apontar();
      salvando = true;
      desenhar();
      const resposta = await tela.pedir({ tipo: 'gravar', chave, versao, time: R.paraEnviar(time) });
      salvando = false;
      if (resposta && 'gravado' in resposta) {
        const nome = nomeDe();
        largar();
        return tela.salvou(nome);
      }
      const recusa = !resposta ? 'Nada respondeu: feche e abra o compasso.' : 'erro' in resposta ? resposta.erro : '';
      if (resposta && 'erro' in resposta && resposta.mudou) {
        await tela.reler();
        fora = true;
        desenhar();
        focar('por-cima');
      } else {
        const { campo: c, membro = 0 } = resposta && 'erro' in resposta ? resposta : {};
        const k = c ? R.campoDaRecusa(time, c, membro) : '';
        if (k) erros.set(k, frase(recusa));
        else geral = membro ? `Membro ${membro}: ${recusa}` : recusa;
        apontar();
      }
      if (!tela.avista()) tela.avisar(`O time "${nomeDe()}" não foi salvo, e o rascunho está guardado: ${recusa}`);
    }
    /** Cada erro no campo dele, com o membro aberto e o teclado no primeiro. */
    function apontar() {
      for (const k of erros.keys()) {
        const [c, id] = k.split(':');
        if (!id) continue;
        abertos.add(Number(id));
        if (['muda', 'skills', 'mcps'].includes(c)) mais.add(Number(id));
      }
      desenhar();
      const primeiro = [...pagina.querySelectorAll<HTMLElement>('[data-k]')].find(e => erros.has(e.dataset.k!));
      focar(primeiro?.dataset.k ?? 'salvar');
    }

    // ---------- mudou por fora
    function porFora(): HTMLElement {
      const agora = tela.lista()?.itens.find(i => i.chave === r!.chave);
      const gravar = (mudanca: Partial<RascunhoTime>) => () => {
        Object.assign(r!, mudanca);
        guardar();
        void salvar();
      };
      const comoNovo = () => {
        const usados = nomes();
        if (usados.some(n => R.chaveNome(n) === R.chaveNome(r!.time.nome)))
          r!.time.nome = TabelaRegras.nomeDaCopia(r!.time.nome, usados, R.MAX.letrasDoNome);
        gravar({ chave: '', versao: '' })();
      };
      const muda = agora ? R.mudancas(agora.time, R.paraEnviar(r!.time)) : [];
      return h(
        'div',
        { class: 'wf-decidir', role: 'alert' },
        h('b', null, icone('precisa', 16), agora ? 'Este time mudou por fora' : 'Este time não está mais aqui'),
        h(
          'p',
          null,
          agora
            ? 'Nada foi salvo. Se você gravar por cima, o de lá vai para o histórico, e isto muda nele:'
            : 'Ele foi apagado ou trocou de nome enquanto você editava. Nada foi salvo.',
        ),
        muda.map(t => h('p', { class: 'wf-texto' }, t)),
        h(
          'div',
          { class: 'wf-acoes' },
          agora && botao('Gravar por cima', gravar({ versao: agora.versao }), '', { 'data-k': 'por-cima' }),
          botao(agora ? 'Salvar como cópia' : 'Salvar como novo', comoNovo, '', {
            'data-k': agora ? 'copia' : 'por-cima',
          }),
        ),
      );
    }

    // ---------- o que vai na página
    const acoes = { lista: () => tela.lista(), erro: (k: string) => erros.get(k), digitou, trocou };
    function alternar(quais: Set<number>, id: number) {
      if (!quais.delete(id)) quais.add(id);
      desenhar();
    }
    const membro = (m: MembroForm, i: number) =>
      TimeMembro.linha(m, i, {
        ...acoes,
        aberto: abertos.has(m.id),
        mais: mais.has(m.id),
        total: r!.time.membros.length,
        abrir: () => alternar(abertos, m.id),
        abrirMais: () => alternar(mais, m.id),
        mover: para => mover(m, para),
        tirar: nome => tirar(m, nome),
      });
    const caixa = (k: 'nome' | 'serve', max: number) =>
      h('input', {
        type: 'text',
        'data-k': k,
        maxlength: max,
        value: r!.time[k],
        oninput: (e: Event) => {
          r!.time[k] = (e.target as HTMLInputElement).value;
          digitou(k);
        },
      });
    const escreverEm = (el: HTMLElement, t: string) => {
      if (el.textContent !== t) el.textContent = t; // o leitor de tela não repete o que não mudou
    };
    function ondeAparece(t: TimeForm): [string, string][] {
      const aqui = tela.lista()?.projeto ?? '';
      const eAqui = !!aqui && t.projeto.toLowerCase() === aqui.toLowerCase();
      return [
        ['', 'Todos os projetos'],
        ...(aqui ? [[eAqui ? t.projeto : aqui, `Só neste projeto (${pastaDe(aqui)})`] as [string, string]] : []),
        ...(t.projeto && !eAqui ? [[t.projeto, `Só em ${pastaDe(t.projeto)}`] as [string, string]] : []),
      ];
    }
    function formularioDoTime(t: TimeForm): FilhoPeca {
      const l = tela.lista();
      const noClaude = R.noClaude(t.membros);
      const gasta =
        l?.tokens && noClaude
          ? ` Cada vez que o time abre, gasta cerca de ${R.mil(noClaude, l.tokens)} do Claude.`
          : '';
      const codex = t.membros.some(m => !m.depois && m.cli === 'codex')
        ? ' O gasto do Codex ainda não foi medido.'
        : '';
      return [
        r!.nota &&
          h(
            'div',
            { class: 'p-caixa', role: 'status' },
            r!.nota.map(x => h('p', { class: 'wf-texto' }, x)),
          ),
        h(
          'div',
          { class: 'p-caixa wf-ed-form' },
          campo('Nome', caixa('nome', R.MAX.letrasDoNome), {
            erro: erros.get('nome'),
            ajuda: 'Como você o escolhe ao começar e o chama na conversa.',
          }),
          campo('Para que serve', caixa('serve', R.MAX.letrasDoServe), { erro: erros.get('serve'), opcional: true }),
          TimeMembro.lista(acoes, 'Aparece em', 'projeto', ondeAparece(t), t.projeto, v => (t.projeto = v)),
        ),
        EditorPartes.secao(
          'Orquestrador',
          'Junta as respostas, chama quem entra depois e fala com você. É sempre o Claude Code.',
          h(
            'div',
            { class: 'tabela-par' },
            TimeMembro.modeloEsforco(acoes, 'claude', t.orquestrador, 'orq-modelo', 'orq-effort'),
          ),
        ),
        EditorPartes.secao(
          'Membros',
          `De ${R.MAX.membrosMin} a ${R.MAX.membrosMax}. Com o computador apertado, eles abrem nesta ordem.${gasta}${codex}`,
          h('ol', { class: 'wf-ed-lista' }, t.membros.map(membro)),
          recado && h('div', { class: 'wf-recado', role: 'status' }, h('span', null, recado.texto), recado.acao),
          EditorPartes.acrescentar(
            'Novo membro',
            'novo-membro',
            novoMembro,
            t.membros.length < R.MAX.membrosMax ? '' : `Cabem até ${R.MAX.membrosMax} membros.`,
          ),
        ),
      ];
    }

    const falhou = h('p', { class: 'p-erro wf-texto', role: 'alert' });
    const situacao = h('p', { role: 'status' });
    const botaoSalvar = botao('Salvar', () => void salvar(), 'forte', { 'data-k': 'salvar' });
    function descartar() {
      if (!r || salvando) return;
      const [meu, nome] = [r, nomeDe()];
      largar();
      tela.descartou(nome, () => {
        if (sujo()) return;
        r = meu;
        guardar();
        continuar();
      });
    }
    const botaoDescartar = botao('Descartar', descartar, 'liso', { 'data-k': 'descartar' });
    const barra = h(
      'div',
      { class: 'wf-barra' },
      h('div', null, falhou, situacao),
      h('div', { class: 'p-acoes' }, botaoDescartar, botaoSalvar),
    );
    function pintarBarra() {
      const n = erros.size;
      const nada = !!r?.chave && !sujo();
      escreverEm(
        falhou,
        [geral, n && `${chegou ? '' : 'Não salvou. '}Falta corrigir ${R.cada(n, 'campo', 'campos')}.`]
          .filter(Boolean)
          .join('\n'),
      );
      // curta: em 800 de largura a barra não pode cobrir o campo
      escreverEm(situacao, salvando || falhou.textContent ? '' : nada ? 'Nada mudou ainda.' : 'Ainda não salvo.');
      escreverEm(botaoSalvar, salvando ? 'Salvando…' : 'Salvar');
      if (salvando) botaoSalvar.setAttribute('aria-disabled', 'true');
      else botaoSalvar.removeAttribute('aria-disabled');
      botaoSalvar.disabled = nada;
      botaoDescartar.hidden = !sujo();
    }
    const titulo = () => (r?.chave ? 'Editar o time' : 'Novo time');
    const pagina = h('div', { class: 'wf-editor' });
    const corpo = h('div', { class: 'wf-ed-corpo' });
    function desenhar() {
      if (!r) return pagina.replaceChildren();
      const { time } = r;
      redesenhar(pagina, () => {
        corpo.replaceChildren(...h('div', null, fora && porFora(), formularioDoTime(time)).childNodes);
        corpo.inert = salvando;
        pagina.replaceChildren(cabecalho(titulo(), ''), corpo, barra);
        pintarBarra();
      });
    }

    return {
      ...{ pagina, novo, editar, exemplo, duplicar, deMissao, continuar, largar, desenhar },
      projeto: abrirProjeto,
      /** Há o que editar: a página volta depois da recarga. */
      tem: () => !!r,
      /** O nome do que está aberto, para o caminho no alto. */
      nome: () => (r ? r.time.nome.trim() || titulo() : ''),
      /** O nome do que ficou sem salvar; '': nada. */
      rascunho: () => (sujo() ? nomeDe() : ''),
      salvando: () => salvando,
    };
  }

  return { criar };
})();
