// A linha de uma chave de serviço de fora (o Jev e o ditado): colar, gravar, testar, trocar e apagar. A chave sai do campo no
// mesmo instante em que vai, e não é guardada em lugar nenhum daqui. Script comum (sem import), depois de pecas.js e antes de
// quem usa (config-decisor.js e config-ditado.js).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são os outros scripts
const LinhaChave = (() => {
  type Pedido = 'gravar' | 'apagar' | 'testar';
  /** O que voltou de um pedido; ok: deu certo, e o estado novo chega por mudou(). */
  type Voltou = { pedido: string } & ({ erro: string } | { teste: { ok: boolean; motivo: string } } | { ok: unknown });
  interface Servico {
    nome: string;
    tem_chave: boolean;
    /** Há uma chave gravada, e ela não abre neste computador. */
    erro?: string;
  }
  interface Opcoes {
    id: string;
    /** De onde vem e para onde vai, e o que o Testar faz. */
    guarda: string;
    testar: string;
    /** chave: só no 'gravar'. */
    pedir(pedido: Pedido, chave: string): void;
    /** Quanto esperar o lado principal antes de soltar os botões. */
    prazoMs?: number;
  }

  const SEM_NADA = 'Nada respondeu: feche e abra o compasso.';
  const maiuscula = (s: string) => s && s[0].toUpperCase() + s.slice(1);

  /** Só troca o que mudou: o leitor de tela não repete o que já disse. */
  const escrever = (el: HTMLElement, texto: string) => {
    if (el.textContent !== texto) el.textContent = texto;
  };
  const ocupar = (b: HTMLElement, ocupado: boolean, texto: string) => {
    escrever(b, texto);
    if (ocupado) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  };

  function criar({ id, guarda, testar: sobreOTeste, pedir: mandar, prazoMs = 20000 }: Opcoes) {
    const { h, botao, etiqueta } = Pecas;
    let s: Servico = { nome: id, tem_chave: false };
    let ocupado: '' | Pedido = '';
    let trocando = false;
    let apagando = false;
    let erro = '';
    let certo = '';
    let prazo: ReturnType<typeof setTimeout>;

    function pedir(tipo: Pedido, valor = '') {
      ocupado = tipo;
      erro = certo = '';
      // lado principal que não responde: os botões voltam
      prazo = setTimeout(() => receber({ pedido: tipo, erro: SEM_NADA }), prazoMs);
      mandar(tipo, valor);
      desenhar();
    }
    const campo = h('input', {
      type: 'password',
      autocomplete: 'new-password', // o navegador não preenche sozinho
      spellcheck: 'false',
      maxlength: '4096',
      placeholder: 'Cole a chave aqui',
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          gravarChave();
        }
      },
    });
    function gravarChave() {
      if (ocupado) return;
      const valor = campo.value;
      campo.value = ''; // sai da tela agora, dê certo ou não
      if (valor.trim()) return pedir('gravar', valor);
      erro = 'Cole a chave no campo antes de gravar.';
      certo = '';
      desenhar();
      campo.focus();
    }
    /** Sai de "Trocar" ou da pergunta de apagar, e devolve o teclado a quem abriu. */
    function desistir() {
      const volta = apagando ? apagar : trocar;
      trocando = apagando = false;
      campo.value = '';
      erro = '';
      desenhar();
      volta.focus();
    }

    const gravarBotao = botao('Gravar', gravarChave);
    const cancelar = botao('Cancelar', desistir, 'liso');
    const testar = botao('Testar', () => !ocupado && pedir('testar'));
    const trocar = botao('Trocar', () => {
      if (ocupado) return;
      trocando = true;
      erro = certo = '';
      desenhar();
      campo.focus();
    });
    const apagar = botao('Apagar', () => {
      if (ocupado) return;
      apagando = true;
      erro = certo = '';
      desenhar();
      nao.focus();
    });
    const pergunta = h('span', null, 'Apagar a chave?');
    const nao = botao('Cancelar', desistir, 'liso');
    const sim = botao('Apagar a chave', () => !ocupado && pedir('apagar'), 'perigo');

    const selo = h('span');
    const nome = h('span', { id: `chave-${id}` });
    const sobreTestar = h('p', { class: 'p-ajuda' }, sobreOTeste);
    const falha = h('p', { class: 'p-erro', role: 'alert' });
    const bom = h('p', { class: 'p-ajuda', role: 'status' });
    const controle = h(
      'div',
      {
        class: 'p-controle',
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape' || ocupado || !(trocando || apagando)) return;
          e.preventDefault();
          e.stopPropagation(); // o Esc é só desta linha
          desistir();
        },
      },
      campo,
      gravarBotao,
      cancelar,
      testar,
      trocar,
      apagar,
      pergunta,
      nao,
      sim,
    );
    const el = h(
      'div',
      { class: 'p-linha chave-linha', 'data-servico': id },
      h(
        'div',
        { class: 'p-texto' },
        h('div', { class: 'p-titulo' }, nome, selo),
        h('p', { class: 'p-ajuda' }, guarda),
        sobreTestar,
        falha,
        bom,
      ),
      controle,
    );

    function desenhar() {
      const tem = s.tem_chave;
      const fechada = !tem && !!s.erro; // há uma gravada, e ela não abre
      const escrevendo = !tem || trocando;
      escrever(nome, s.nome);
      const marca = tem ? 'chave gravada' : fechada ? 'não abre' : '';
      if (selo.textContent !== marca) selo.replaceChildren(marca ? etiqueta(marca, tem ? 'ok' : 'erro') : '');
      campo.setAttribute('aria-label', `Chave do ${s.nome}`);
      campo.hidden = gravarBotao.hidden = !escrevendo || apagando;
      cancelar.hidden = !trocando;
      testar.hidden = trocar.hidden = sobreTestar.hidden = !tem || trocando || apagando;
      apagar.hidden = !(tem || fechada) || trocando || apagando;
      pergunta.hidden = nao.hidden = sim.hidden = !apagando;
      ocupar(gravarBotao, ocupado === 'gravar', ocupado === 'gravar' ? 'Gravando…' : 'Gravar');
      ocupar(testar, ocupado === 'testar', ocupado === 'testar' ? 'Testando…' : 'Testar');
      ocupar(sim, ocupado === 'apagar', ocupado === 'apagar' ? 'Apagando…' : 'Apagar a chave');
      // o que se apertou diz a quem: pode haver mais de uma linha com os mesmos botões
      for (const b of [gravarBotao, testar, trocar, apagar]) b.setAttribute('aria-describedby', `chave-${id}`);
      escrever(falha, erro || (fechada ? `${maiuscula(s.erro!)}.` : ''));
      escrever(bom, certo);
    }

    function receber(r: Voltou) {
      clearTimeout(prazo);
      ocupado = '';
      const tinha = el.contains(document.activeElement); // o botão que some leva o teclado junto
      if ('erro' in r) erro = r.erro;
      else if ('teste' in r) {
        if (r.teste.ok) certo = 'A chave funcionou.';
        else erro = `O teste falhou: ${r.teste.motivo.replace(/\.$/, '')}.`;
      } else {
        trocando = apagando = false;
        certo = r.pedido === 'gravar' ? 'Chave gravada. Use Testar para conferir.' : 'Chave apagada.';
      }
      desenhar();
      if (!tinha) return;
      if ('erro' in r && r.pedido === 'gravar') campo.focus();
      else if (r.pedido === 'gravar') testar.focus();
      else if (r.pedido === 'apagar' && !('erro' in r)) campo.focus();
    }

    return {
      el,
      receber,
      mudou(novo: Servico) {
        s = novo;
        desenhar();
      },
      /** Ao abrir as Configurações de novo: o que ficou pela metade não volta. */
      limpar() {
        campo.value = '';
        if (ocupado) return;
        trocando = apagando = false;
        erro = certo = '';
        desenhar();
      },
    };
  }

  return { criar, escrever };
})();
