// O painel do navegador, à direita: abas, barra de endereço e o lugar da página do site. A página é uma view do lado principal
// (main/navegador.ts), por cima desta tela; aqui se diz onde ela fica, e quando algo do compasso está na frente ela some.
// Script comum (sem import), depois de pecas.js, pergunta-ok.js e aviso.js; os estilos estão em navegador.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const NavegadorTela = (() => {
  type Estado = import('../comum/navegador').EstadoNavegador;
  type Pedido = import('../comum/navegador').PedidoNavegador;
  type Lugar = import('../comum/navegador').LugarNavegador;
  type Caixa = { left: number; top: number; right: number; bottom: number };

  const CHAVE = 'compasso.navegador'; // sessionStorage: '1' aberto, '2' ampliado; volta depois do F5
  const CHAVE_LARGURA = 'compasso.navegador.largura';
  const LARGURA = { min: 280, sobra: 360, passo: 32 }; // sobra: o que a missão ao lado não perde
  /** O que o compasso abre por cima; a página do site sairia na frente. */
  const COBREM = '[popover]:popover-open, #config:not([hidden]), #leitor:not([hidden]), .faixa-ditado';

  /** A escolhida (null: quase metade), sem tomar o lugar de quem está ao lado. Pura. */
  function larguraDe(escolhida: number | null, disponivel: number, sobra = LARGURA.sobra): number {
    const max = Math.max(LARGURA.min, disponivel - sobra);
    return Math.round(Math.min(max, Math.max(LARGURA.min, escolhida ?? disponivel * 0.45)));
  }

  /** Onde a página pode aparecer: null se algo está por cima; o recado que some só encurta o pé dela. Pura. */
  function lugarLivre(pagina: Caixa, cobertas: Caixa[], recado?: Caixa): Lugar | null {
    const cruza = (c: Caixa) =>
      c.right > pagina.left && c.left < pagina.right && c.bottom > pagina.top && c.top < pagina.bottom;
    if (cobertas.some(cruza)) return null;
    const pe = recado && cruza(recado) ? recado.top : pagina.bottom;
    const [x, y] = [Math.round(pagina.left), Math.round(pagina.top)];
    const [width, height] = [Math.round(pagina.right) - x, Math.round(pe) - y];
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  }

  interface Tela {
    ponte: PonteTela;
    /** O botão da barra. */
    botao: HTMLElement;
    /** Antes de abrir: sai do Mapa e das Configurações. */
    mostrar(): void;
    focarMissao(): void;
  }

  function criar(o: Tela) {
    const { h, icone, botaoIcone } = Pecas;
    const secao = document.getElementById('navegador')!;
    const mandar = (p: Pedido) => o.ponte.navegador?.(p);
    let estado: Estado | undefined;
    let ligado = true;
    let enviado = '';
    let desenhado = '';
    let mostrado = ''; // o endereço que a barra mostra, para não apagar o que o dono está digitando
    let daAba = 0;
    let mandado = false; // o Enter já foi, e a resposta ainda não chegou
    let recusa = '';
    let limpando = false; // a pergunta de limpar os dados está na faixa

    const borda = h('div', {
      class: 'nav-borda',
      role: 'separator',
      tabindex: '0',
      'aria-orientation': 'vertical',
      'aria-label': 'Largura do navegador',
      title: 'Arraste para mudar a largura. Dois cliques (ou Enter) voltam ao padrão.',
    });
    const abas = h('div', { class: 'nav-abas', role: 'tablist', 'aria-label': 'Abas do navegador' });
    const nova = botaoIcone('mais', 'Nova aba', () => {
      mandar({ acao: 'aba-nova' });
      campo.focus();
    });
    const ampliar = botaoIcone('ampliar', 'Ampliar o navegador', () => ampliado(!estaAmpliado()));
    const xis = botaoIcone('fechar', 'Fechar o navegador', () => fechar());
    const voltar = botaoIcone('volta', 'Voltar', () => mandar({ acao: 'voltar' }));
    const avancar = botaoIcone('seta', 'Avançar', () => mandar({ acao: 'avancar' }));
    const recarregar = botaoIcone('atualizar', 'Recarregar', () =>
      mandar({ acao: atual()?.carregando ? 'parar' : 'recarregar' }),
    );
    const campo = h('input', {
      type: 'text',
      class: 'nav-endereco',
      placeholder: 'Endereço do site',
      'aria-label': 'Endereço',
      spellcheck: 'false',
      autocomplete: 'off',
      onfocus: () => campo.select(),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') campo.value = mostrado;
        if (e.key !== 'Enter') return;
        mandado = true;
        recusa = '';
        mandar({ acao: 'ir', texto: campo.value });
      },
    });
    const entrar = h(
      'button',
      {
        type: 'button',
        class: 'p-botao liso nav-entrar',
        title: 'Levar o teclado à página (F6). F6 de novo volta ao endereço.',
        'aria-label': 'Levar o teclado à página (F6)',
        onclick: () => mandar({ acao: 'entrar' }),
      },
      h('kbd', null, 'F6'),
    );
    const mais = botaoIcone(
      'ajustes',
      'Mais ações do navegador',
      () =>
        Pecas.menu(mais, [
          { titulo: `Zoom: ${estado?.zoom ?? 100}%` },
          { texto: 'Aumentar', fazer: () => mandar({ acao: 'zoom', passo: 1 }) },
          { texto: 'Diminuir', fazer: () => mandar({ acao: 'zoom', passo: -1 }) },
          { texto: 'Voltar a 100%', fazer: () => mandar({ acao: 'zoom', passo: 0 }) },
          'divisa',
          { texto: 'Abrir no navegador do Windows', icone: 'novaJanela', fazer: () => mandar({ acao: 'externo' }) },
          { texto: 'Limpar dados deste navegador', fazer: () => perguntarLimpar(true) },
        ]),
      { 'aria-haspopup': 'menu' },
    );
    const linha = h('div', { class: 'nav-linha' }, voltar, avancar, recarregar, campo, entrar, mais);
    const recados = h('div', { class: 'nav-recados', role: 'status' });
    const pagina = h('div', { class: 'nav-pagina' });
    const topo = h('div', { class: 'nav-topo' }, abas, nova, ampliar, xis);
    // vendo a aba de um agente, o que é da página do dono sai da frente
    const agentes = NavegadorAgentesTela.criar(
      o.ponte,
      o.botao,
      () => {
        secao.classList.toggle('vendo-agente', agentes.vendo());
        desenhado = '';
        if (estado && aberto()) desenhar(estado);
        agendar();
      },
      o.focarMissao,
    );
    const quadro = h('div', { class: 'nav-quadro' }, topo, agentes.faixa, linha, recados, pagina);
    secao.replaceChildren(borda, quadro);

    /** A pergunta entra ou sai da faixa. Ao entrar, o teclado vai a "Cancelar"; ao sair, volta ao botão do menu. */
    function perguntarLimpar(sim: boolean) {
      limpando = sim;
      redesenhar(recados, desenharRecados);
      if (sim) recados.querySelector<HTMLElement>('[data-k="pergunta-nao"]')?.focus();
      else mais.focus();
    }
    const daLimpeza = () =>
      PerguntaOk.confirmar(
        'Limpar dados deste navegador? Os cookies, os logins e os dados que os sites guardaram neste projeto são ' +
          'apagados. As abas continuam.',
        'Limpar',
        () => {
          mandar({ acao: 'limpar' });
          perguntarLimpar(false);
        },
        () => perguntarLimpar(false),
      );

    const atual = () => estado?.abas.find(a => a.id === estado!.ativa);
    const aberto = () => !secao.hidden;
    const estaAmpliado = () => secao.classList.contains('ampliado');
    const dentro = () => secao.contains(document.activeElement);
    const nomeDaAba = (a: Estado['abas'][number]) => a.titulo || a.url.replace(/^https?:\/\//, '') || 'Nova aba';

    // ---------- tamanho
    const corpo = document.getElementById('corpo')!;
    const lateral = document.getElementById('lateral')!;
    const guardada = () => Number(window.localStorage.getItem(CHAVE_LARGURA)) || null;
    const conversa = document.getElementById('conversa')!;
    const lado = document.getElementById('lado')!;
    const disponivel = () => corpo.clientWidth - lateral.offsetWidth;
    // na conversa, o painel ao lado dela também fica: a sobra é a dos dois
    const sobra = () => LARGURA.sobra + (conversa.hidden ? 0 : lado.offsetWidth);
    const cabe = (px: number | null) => larguraDe(px, disponivel(), sobra());
    function medir(px = guardada()) {
      const largura = cabe(px);
      secao.style.width = `${largura}px`;
      quadro.style.left = estaAmpliado() ? `${lateral.offsetWidth}px` : '';
      borda.setAttribute('aria-valuenow', String(largura));
      borda.setAttribute('aria-valuemin', String(LARGURA.min));
      borda.setAttribute('aria-valuemax', String(cabe(Infinity)));
      return largura;
    }
    /** px: a largura que fica; null: a padrão. */
    function valer(px: number | null) {
      if (px === null) window.localStorage.removeItem(CHAVE_LARGURA);
      else window.localStorage.setItem(CHAVE_LARGURA, String(cabe(px)));
      medir();
    }
    let arrasto: number | null = null; // a largura que o arraste pede; os terminais só mudam ao soltar
    function soltar(vale: boolean) {
      if (arrasto === null) return;
      const px = arrasto;
      arrasto = null;
      borda.style.transform = '';
      secao.classList.remove('arrastando');
      if (vale) valer(px);
      conferir();
    }
    borda.addEventListener('pointerdown', e => {
      if (e.button) return;
      borda.setPointerCapture(e.pointerId);
      arrasto = secao.offsetWidth;
      secao.classList.add('arrastando');
      conferir(); // por cima da view o ponteiro iria para o site
    });
    borda.addEventListener('pointermove', e => {
      if (arrasto === null) return;
      const direita = secao.getBoundingClientRect().right;
      arrasto = cabe(direita - e.clientX);
      borda.style.transform = `translateX(${secao.offsetWidth - arrasto}px)`;
    });
    borda.addEventListener('pointerup', () => soltar(true));
    borda.addEventListener('pointercancel', () => soltar(false));
    borda.addEventListener('dblclick', () => valer(null));
    borda.addEventListener('keydown', e => {
      const agora = secao.offsetWidth;
      if (e.key === 'ArrowLeft') valer(agora + LARGURA.passo);
      else if (e.key === 'ArrowRight') valer(agora - LARGURA.passo);
      else if (e.key === 'Home') valer(LARGURA.min);
      else if (e.key === 'End') valer(Number.MAX_SAFE_INTEGER);
      else if (e.key === 'Enter') valer(null);
      else if (e.key === 'Escape') soltar(false);
      else return;
      e.preventDefault();
    });

    function guardarAberto() {
      window.sessionStorage.setItem(CHAVE, aberto() ? (estaAmpliado() ? '2' : '1') : '');
      o.botao.setAttribute('aria-pressed', String(aberto()));
    }
    function ampliado(sim: boolean) {
      secao.classList.toggle('ampliado', sim);
      const nome = sim ? 'Voltar ao tamanho de antes' : 'Ampliar o navegador';
      ampliar.title = nome;
      ampliar.setAttribute('aria-label', nome);
      ampliar.replaceChildren(icone(sim ? 'voltar' : 'ampliar', 16));
      medir();
      guardarAberto();
      agendar();
    }

    // ---------- abrir e fechar
    function abrir() {
      if (!ligado || !o.ponte.navegador) return;
      o.mostrar();
      secao.hidden = false;
      medir();
      guardarAberto();
      mandar({ acao: 'ler' });
      agendar();
    }
    function fechar(voltaTeclado = true) {
      if (!aberto()) return;
      const comigo = ligado ? agentes.assumidas() : []; // desligado nas Configurações, as abas já fecharam
      if (comigo.length)
        avisar(`${comigo.join(', ')} continua esperando: a aba está com você. Abra o navegador para devolver.`, 8000);
      secao.hidden = true;
      limpando = false;
      recados.querySelector('.p-pergunta')?.remove();
      ampliado(false);
      enviado = '';
      mandar({ acao: 'fechar' });
      if (voltaTeclado) o.focarMissao();
    }
    /** Vendo a aba de um agente, não há barra de endereço: o teclado vai à faixa dela. */
    function focarEndereco() {
      if (agentes.vendo()) return agentes.focar();
      campo.focus();
      campo.select();
    }

    // ---------- onde a página do site fica
    function conferir() {
      if (!aberto()) return;
      let lugar: Lugar | null = null;
      if (arrasto === null && !document.querySelector('dialog[open]') && pagina.offsetParent) {
        const caixas = [...document.querySelectorAll(COBREM)].map(el => el.getBoundingClientRect());
        const recado = document.querySelector('#aviso:not(:empty)')?.getBoundingClientRect();
        lugar = lugarLivre(pagina.getBoundingClientRect(), caixas, recado);
      }
      const texto = JSON.stringify(lugar);
      if (texto === enviado) return;
      enviado = texto;
      mandar({ acao: 'lugar', lugar });
    }
    let quadroPedido = 0;
    function agendar() {
      quadroPedido ||= requestAnimationFrame(() => {
        quadroPedido = 0;
        conferir();
      });
    }
    const tamanhos = new ResizeObserver(() => {
      if (aberto()) medir();
      agendar();
    });
    for (const el of [corpo, lateral, conversa, lado, pagina]) tamanhos.observe(el);
    new MutationObserver(mudancas => {
      // os terminais redesenham o tempo todo, e não cobrem nada
      if (mudancas.some(m => !(m.target as Element).closest?.('.xterm'))) agendar();
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'hidden', 'class', 'style'],
    });
    document.addEventListener('toggle', agendar, true);

    // ---------- desenho
    function desenharAbas(e: Estado) {
      redesenhar(abas, () =>
        abas.replaceChildren(
          ...e.abas.map(a => {
            const nome = nomeDaAba(a);
            const escolhida = a.id === e.ativa && !agentes.vendo();
            return h(
              'span',
              { class: 'nav-aba' },
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'data-k': `aba ${a.id}`,
                  'aria-selected': String(escolhida),
                  'aria-busy': a.carregando && 'true',
                  tabindex: escolhida ? '0' : '-1',
                  title: a.url ? `${nome}\n${a.url}` : nome,
                  onclick: () => mandar({ acao: 'aba-ir', id: a.id }),
                },
                nome,
              ),
              botaoIcone('fechar', `Fechar a aba ${nome}`, () => mandar({ acao: 'aba-fechar', id: a.id }), {
                'data-k': `x ${a.id}`,
              }),
            );
          }),
        ),
      );
    }
    abas.addEventListener('keydown', e => {
      const passo = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!passo) return;
      e.preventDefault();
      const todas = [...abas.querySelectorAll<HTMLElement>('[role="tab"]')];
      const i = todas.indexOf(document.activeElement as HTMLElement);
      todas[(i + passo + todas.length) % todas.length]?.focus();
    });

    /** O que ocupa o lugar da página quando não há o que mostrar. */
    function semPagina(e: Estado): Node[] {
      const deNovo = (texto: string) => Pecas.botao(texto, () => mandar({ acao: 'recarregar' }));
      if (e.falha === 'caiu') return [h('p', { class: 'p-erro' }, 'Esta aba travou ou caiu.'), deNovo('Recarregar')];
      if (e.falha === 'parou')
        return [
          h(
            'p',
            { class: 'p-erro' },
            'O compasso parou esta página: ela não parava de trabalhar e prenderia o app inteiro. ' +
              'O que estava digitado nela se perdeu.',
          ),
          h('p', { class: 'p-ajuda' }, 'Se ela é assim mesmo, use "Abrir no navegador do Windows", em Mais ações.'),
          deNovo('Abrir de novo'),
        ];
      if (e.erro) return [h('p', { class: 'p-erro' }, e.erro), deNovo('Tentar de novo')];
      // com a página por cima, isto não se vê; sem ela (menu ou janela na frente), diz por quê
      if (atual()?.url) return [h('p', { class: 'p-ajuda' }, 'A página volta quando o que está na frente fechar.')];
      return [
        h('p', null, 'Escreva um endereço acima para abrir um site, como localhost:4200.'),
        h('p', { class: 'p-ajuda' }, 'F6 leva o teclado à página e traz de volta. Ctrl+Shift+B volta à missão.'),
      ];
    }

    function desenhar(e: Estado) {
      const aba = atual();
      const json = JSON.stringify([e.abas, e.ativa, e.erro, e.falha, e.avisos, e.baixando, e.pergunta, recusa]);
      voltar.disabled = !e.voltar;
      avancar.disabled = !e.avancar;
      const carregando = !!aba?.carregando;
      recarregar.disabled = !aba?.url;
      recarregar.title = carregando ? 'Parar' : 'Recarregar';
      recarregar.setAttribute('aria-label', recarregar.title);
      recarregar.replaceChildren(icone(carregando ? 'fechar' : 'atualizar', 16));
      linha.classList.toggle('carregando', carregando);
      const url = aba?.url ?? '';
      // o que se digitava fica; na troca de aba, não: era para a outra
      const digitando = document.activeElement === campo && campo.value !== mostrado;
      if (e.ativa !== daAba || (url !== mostrado && !digitando)) {
        campo.value = url;
        campo.scrollLeft = 0; // endereço comprido mostra o começo: o site
      }
      daAba = e.ativa;
      mostrado = url;
      if (json === desenhado) return; // igual não redesenha, para não engolir um clique em andamento
      desenhado = json;
      desenharAbas(e);
      // muitas abas rolam; a escolhida fica à vista
      abas.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      redesenhar(recados, desenharRecados);
      pagina.replaceChildren(...semPagina(e));
    }

    /** O que o site quer saber: o botão só vale para a pergunta que o dono leu. */
    function daPergunta(p: NonNullable<Estado['pergunta']>) {
      const responder = (sim: boolean) => () => {
        mandar({ acao: 'responder', id: p.id, sim });
        mandar({ acao: 'entrar' }); // o botão some, e o teclado iria junto
      };
      return NavegadorAgentesTela.pergunta(p, sim => responder(sim)());
    }
    function desenharRecados() {
      const e = estado;
      recados.replaceChildren(
        ...[
          limpando && daLimpeza(),
          e?.pergunta && daPergunta(e.pergunta),
          recusa && h('p', { class: 'p-erro' }, recusa),
          e?.falha === 'travou' &&
            h(
              'p',
              { class: 'p-erro' },
              'A página não está respondendo. ',
              Pecas.botao('Recarregar', () => mandar({ acao: 'recarregar' }), 'liso'),
            ),
          ...(e?.avisos ?? []).map(a => h('p', null, a)),
          ...(e?.baixando ?? []).map(b => h('p', null, `Download de ${b}`)),
        ].filter((n): n is HTMLElement => !!n),
      );
    }

    o.ponte.aoNavegador?.(e => {
      estado = e;
      if (!aberto()) return;
      // Enter aceito: a barra volta a mostrar o endereço da aba, por extenso. Recusado, o que se digitou fica
      if (mandado && !e.recusa) campo.value = mostrado;
      mandado = false;
      if (e.recusa) recusa = e.recusa;
      else if (atual()?.carregando) recusa = '';
      desenhar(e);
      if (e.sair === 'endereco') focarEndereco();
      else if (e.sair === 'missao') o.focarMissao();
      agendar();
    });
    o.ponte.aoConfig(c => {
      ligado = c?.navegador_ligado !== false;
      o.botao.hidden = !ligado || !o.ponte.navegador;
      if (!ligado) fechar(false);
    });

    o.botao.append(icone('navegador', 16));
    o.botao.hidden = !o.ponte.navegador;
    o.botao.onclick = () => {
      if (aberto()) return fechar();
      abrir();
      focarEndereco();
    };
    const antes = window.sessionStorage.getItem(CHAVE);
    if (antes) {
      // depois que a tela terminar de se montar
      queueMicrotask(() => {
        abrir();
        if (antes === '2') ampliado(true);
      });
    }
    o.botao.setAttribute('aria-pressed', 'false');

    return {
      /** O item do menu do "+", que leva ao painel; desligado nas Configurações, não há. */
      itemMenu(): ItemMenu | undefined {
        const fazer = () => {
          abrir();
          focarEndereco();
        };
        return o.botao.hidden ? undefined : { texto: 'Navegador', icone: 'navegador', nota: 'Ctrl+Shift+B', fazer };
      },
      fechar: () => fechar(false),
      /** true: a tecla era do navegador (Ctrl+Shift+B, ou F6 com o teclado no painel). */
      tecla(e: KeyboardEvent): boolean {
        const atalho = e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyB';
        const f6 = e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.shiftKey && aberto() && dentro();
        if (!atalho && !f6) return false;
        if (e.repeat) return true;
        if (f6) {
          if (agentes.comigo()) agentes.entrar();
          else if (!agentes.vendo() && atual()?.url && !estado!.erro && !estado!.falha) mandar({ acao: 'entrar' });
          else o.focarMissao();
        } else if (aberto() && dentro()) o.focarMissao();
        else {
          if (!aberto()) abrir();
          else o.mostrar();
          focarEndereco();
        }
        return true;
      },
    };
  }

  return { criar, larguraDe, lugarLivre };
})();
