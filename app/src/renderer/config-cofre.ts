// A página "Cofre" das Configurações (config.ts): logins, senhas e chaves que o lado principal guarda cifrados
// (main/cofre.ts). Aqui o segredo só existe no campo em que é digitado, sai dele no instante em que vai e nunca volta. Antes
// de mandá-lo, o lado principal confere o resto: um endereço errado não faz perder a senha colada. Script comum (sem import),
// depois de pecas.js e config-automatico-regras.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigCofre = (() => {
  type Item = import('../comum/cofre').CredencialTela;
  type Campos = import('../comum/cofre').CamposCredencial;
  type Pedido = Exclude<import('../comum/cofre').PedidoCofre, { tipo: 'ler' }>;
  type Resposta = import('../comum/cofre').RespostaCofre;
  type Campo = NonNullable<Resposta['campo']>;
  type Tipo = Item['tipo'];
  type Uso = NonNullable<Item['agentes']>;

  const NOVA = 'Nova credencial';
  const categoria: CategoriaConfig = {
    id: 'cofre',
    grupo: 'Aplicativo',
    nome: 'Cofre',
    curta: 'logins, senhas e chaves',
    icone: 'cofre',
    frase:
      'Logins, senhas e chaves guardados cifrados neste computador. Depois de gravado, o segredo não aparece mais.',
    ajustes: [[NOVA, 'credencial senha login chave api dois fatores 2fa totp guardar segredo agentes entrar site']],
  };
  const TIPOS: Record<Tipo, { nome: string; curto: string; segredo: string }> = {
    site: { nome: 'Site (usuário e senha)', curto: 'site', segredo: 'Senha' },
    api: { nome: 'Chave de API', curto: 'chave de API', segredo: 'Chave' },
    outro: { nome: 'Outro', curto: 'outro', segredo: 'Segredo' },
  };
  const PROTECAO =
    'Protege do uso normal, de engano e de cópia do disco; um programa ou agente que tente de propósito, no seu ' +
    'usuário do Windows, consegue abrir. Se você deixar, os agentes entram nos sites com o que está aqui, sem ver a senha.';
  const USO: { valor: Uso; titulo: string; frase: string; naLista: string }[] = [
    {
      valor: 'perguntar',
      titulo: 'Perguntar',
      frase: 'Na primeira vez em cada missão, você diz se pode.',
      naLista: 'Agentes: pergunta a você em cada missão.',
    },
    {
      valor: 'liberada',
      titulo: 'Liberada',
      frase: 'Qualquer agente entra neste site com ela, sem perguntar.',
      naLista: 'Agentes: liberada.',
    },
    {
      valor: 'nao',
      titulo: 'Agentes não usam',
      frase: 'Eles nem ficam sabendo que ela existe.',
      naLista: 'Agentes não usam.',
    },
  ];
  const SEM_NADA = 'Nada respondeu: feche e abra o compasso.';
  const PRAZO = 30000;

  /** "Último uso: A3, na M2 de “Loja”, em https://loja.com, 27/12/2026, 10:12." */
  function ultimoUso({ quando, agente, missao, projeto, site }: NonNullable<Item['ultimoUso']>): string {
    const hora = new Date(quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    return `Último uso: ${agente}, na M${missao} de “${projeto}”, em ${site}, ${hora}.`;
  }

  function criar() {
    const { h, botao, etiqueta, campo, seletor, cartao, escolha } = Pecas;
    const { simples } = ConfigAutomaticoRegras;
    let itens: Item[] | null = null; // null: ainda não veio
    let projetos: { ws: string; nome: string }[] = [];
    let comAgentes = false; // o lado principal antigo não guarda a escolha
    let uso: Uso = 'perguntar'; // a do formulário
    let parado = '';
    let falha = '';
    let feito = '';
    let aberto: { id: string } | null = null; // o formulário: id '' é uma nova
    let apagando = '';
    let esperando: { n: number; tipo: Pedido['tipo']; digitou: boolean } | null = null;
    let n = 0;
    let prazo: ReturnType<typeof setTimeout>;
    let prazoLer: ReturnType<typeof setTimeout>;

    // ---------- o formulário (montado uma vez: redesenhar a lista não apaga o que se digita)
    const entrada = (props: Record<string, unknown> = {}) =>
      h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', ...props });
    // o navegador não preenche sozinho
    const escondido = () => entrada({ type: 'password', autocomplete: 'new-password', maxlength: '4096' });
    const nome = entrada({ maxlength: '80' });
    const tipo = seletor(
      (Object.keys(TIPOS) as Tipo[]).map(t => [t, TIPOS[t].nome] as [string, string]),
      'site',
      () => desenharForm(),
    );
    const endereco = entrada({ inputmode: 'url', maxlength: '2000', placeholder: 'https://' });
    const usuario = entrada({ maxlength: '200' });
    const segredo = escondido();
    const codigo = escondido();
    const tirar = h('input', { type: 'checkbox' });
    const vale = (rotulo: string) => {
      const radio = h('input', { type: 'radio', name: 'cofre-vale', onchange: () => desenharForm() });
      return { radio, el: h('label', null, radio, rotulo) };
    };
    const todos = vale('Todos os projetos');
    const alguns = vale('Só os escolhidos');
    const caixas = h('div', { class: 'cofre-projetos' });
    const observacao = h('textarea', { maxlength: '2000', rows: '3' });

    const casaSegredo = campo('Senha', segredo, { ajuda: ' ' });
    const casaCodigo = campo('Código de dois fatores', codigo, { ajuda: ' ', opcional: true });
    const casaTirar = h('label', { class: 'cofre-marca' }, tirar, 'Tirar o código de dois fatores');
    const casaVale = h(
      'fieldset',
      { class: 'cofre-vale' },
      h('legend', null, 'Onde vale'),
      todos.el,
      alguns.el,
      caixas,
    );
    const subdominios = h('input', { type: 'checkbox' });
    const lugarUso = h('div');
    const casaAgentes = h(
      'fieldset',
      { class: 'cofre-vale' },
      h('legend', null, 'Os agentes entram com ela?'),
      lugarUso,
      h('label', null, subdominios, 'Também nos subdomínios do endereço, como conta.loja.com.br'),
      h(
        'p',
        { class: 'p-ajuda' },
        'Só no mesmo endereço (protocolo, nome e porta). Ao gravar, volta a perguntar em cada missão.',
      ),
    );
    const casas: Record<Campo, { controle: HTMLElement; casa: HTMLElement }> = {
      nome: { controle: nome, casa: campo('Nome', nome) },
      endereco: {
        controle: endereco,
        casa: campo('Endereço', endereco, { ajuda: 'Obrigatório em site. https, ou http://localhost.' }),
      },
      usuario: { controle: usuario, casa: campo('Usuário', usuario, { opcional: true }) },
      segredo: { controle: segredo, casa: casaSegredo },
      doisFatores: { controle: codigo, casa: casaCodigo },
      projetos: { controle: todos.radio, casa: casaVale },
      observacao: {
        controle: observacao,
        casa: campo('Observação', observacao, {
          opcional: true,
          ajuda: 'Aparece nesta tela: não escreva senha aqui.',
        }),
      },
    };
    const descricoes = new Map(
      Object.values(casas).map(c => [c.controle, c.controle.getAttribute('aria-describedby')]),
    );
    const erro = h('p', { class: 'p-erro', role: 'alert', id: 'cofre-erro' });
    const gravarBotao = botao('Gravar', null, 'forte', { type: 'submit' });
    const acoes = h(
      'div',
      { class: 'p-acoes' },
      gravarBotao,
      botao('Cancelar', () => cancelar(), 'liso'),
    );
    const ficha = cartao(
      NOVA,
      {},
      casas.nome.casa,
      campo('Tipo', tipo),
      casas.endereco.casa,
      casas.usuario.casa,
      casaSegredo,
      casaCodigo,
      casaTirar,
      casaVale,
      casaAgentes,
      casas.observacao.casa,
    );
    const titulo = ficha.querySelector('h2')!;
    // o F6 das Configurações vai ao primeiro controle ligado: o que está escondido fica desligado
    const tudo = h('fieldset', { class: 'cofre-tudo' }, ficha, acoes);
    const form = h(
      'form',
      {
        class: 'cofre-form',
        novalidate: true,
        onsubmit: (e: Event) => {
          e.preventDefault();
          salvar();
        },
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          cancelar();
        },
      },
      tudo,
    );

    function limparErro() {
      erro.textContent = '';
      erro.remove();
      for (const [controle, descricao] of descricoes) {
        controle.removeAttribute('aria-invalid');
        if (descricao) controle.setAttribute('aria-describedby', descricao);
        else controle.removeAttribute('aria-describedby');
      }
    }
    function mostrarErro(onde: Campo | undefined, texto: string) {
      limparErro();
      erro.textContent = texto;
      const c = onde && casas[onde];
      if (!c) return acoes.before(erro);
      c.casa.append(erro);
      c.controle.setAttribute('aria-invalid', 'true');
      c.controle.setAttribute('aria-describedby', 'cofre-erro');
      c.controle.focus();
      erro.scrollIntoView({ block: 'nearest' }); // em janela baixa, a frase ficaria fora da vista
    }

    /** Só esvaziar não basta: Ctrl+Z e Ctrl+Y trariam o segredo de volta. Trocar o tipo faz o Chromium esquecer o digitado. */
    function limparSegredos() {
      for (const c of [segredo, codigo]) {
        c.value = '';
        c.type = 'text';
        c.type = 'password';
      }
    }

    const nomeDoProjeto = (ws: string) => projetos.find(p => p.ws === ws)?.nome ?? 'um projeto fora da lista';
    const marcados = () =>
      [...caixas.querySelectorAll<HTMLInputElement>('input')].filter(c => c.checked).map(c => c.value);
    function desenharProjetos(escolhidos: string[]) {
      // o que já valia num projeto que saiu da lista continua à vista, para não sumir sem o dono ver
      const fora = escolhidos.filter(ws => !projetos.some(p => p.ws === ws));
      const lista = [...projetos, ...fora.map(ws => ({ ws, nome: nomeDoProjeto(ws) }))];
      redesenhar(caixas, () =>
        caixas.replaceChildren(
          ...(lista.length
            ? lista.map(p => {
                const c = h('input', { type: 'checkbox', value: p.ws, 'data-k': p.ws });
                c.checked = escolhidos.includes(p.ws);
                return h('label', null, c, p.nome);
              })
            : [h('p', { class: 'p-ajuda' }, 'Nenhum projeto na lista ainda.')]),
        ),
      );
    }

    function desenharForm() {
      const t = TIPOS[tipo.value as Tipo];
      const item = itens?.find(i => i.id === aberto?.id);
      titulo.textContent = item ? `Editar “${item.nome}”` : NOVA;
      casaSegredo.querySelector('label')!.textContent = t.segredo;
      const gravado = (controle: HTMLInputElement, casa: HTMLElement, tem: boolean, novo: string) => {
        controle.placeholder = tem ? 'gravado' : '';
        casa.querySelector('.p-ajuda')!.textContent = tem ? 'Já gravado. Em branco, fica como está.' : novo;
      };
      gravado(segredo, casaSegredo, !!item, 'Depois de gravado, não aparece mais.');
      gravado(
        codigo,
        casaCodigo,
        !!item?.temDoisFatores,
        'O texto da chave ou o endereço otpauth://. Imagem de QR code não serve.',
      );
      casaTirar.hidden = !item?.temDoisFatores;
      caixas.hidden = !alguns.radio.checked;
      casaAgentes.hidden = casaAgentes.disabled = !comAgentes || tipo.value !== 'site';
    }

    function abrirForm(item?: Item) {
      aberto = { id: item?.id ?? '' };
      apagando = feito = falha = '';
      limparErro();
      nome.value = item?.nome ?? '';
      tipo.value = item?.tipo ?? 'site';
      endereco.value = item?.endereco ?? '';
      usuario.value = item?.usuario ?? '';
      observacao.value = item?.observacao ?? '';
      limparSegredos();
      tirar.checked = false;
      todos.radio.checked = !item?.projetos;
      alguns.radio.checked = !!item?.projetos;
      desenharProjetos(item?.projetos ?? []);
      uso = item?.agentes ?? 'perguntar';
      lugarUso.replaceChildren(escolha(USO, uso, v => (uso = v), 'Os agentes entram com ela?'));
      subdominios.checked = !!item?.subdominios;
      desenharForm();
      desenhar();
      nome.focus();
    }
    function fecharForm() {
      aberto = null;
      limparSegredos();
      limparErro();
    }
    /** O botão da linha, se ela está à vista; senão, o de criar. */
    function focar(k: string) {
      (lista.querySelector<HTMLElement>(`[data-k="${k}"]`) ?? nova).focus();
    }
    function cancelar() {
      if (esperando) return;
      const id = aberto?.id;
      fecharForm();
      desenhar();
      focar(`editar:${id}`);
    }

    // ---------- pedidos
    function pedir(p: Pedido, digitou = false) {
      esperando = { n: p.n, tipo: p.tipo, digitou };
      prazo = setTimeout(() => receber({ n: p.n, erro: SEM_NADA }), PRAZO);
      ponte.cofre?.(p);
      desenhar();
    }
    const campos = (): Campos => ({
      nome: nome.value,
      tipo: tipo.value as Tipo,
      endereco: endereco.value,
      usuario: usuario.value,
      observacao: observacao.value,
      projetos: alguns.radio.checked ? marcados() : null,
      ...(comAgentes && { agentes: uso, subdominios: subdominios.checked }),
    });
    function salvar() {
      if (esperando || !aberto) return;
      limparErro();
      pedir({ tipo: 'conferir', n: ++n, id: aberto.id, dados: campos() });
    }
    /** O resto está certo: agora o segredo vai, e sai do campo. */
    function gravar() {
      const dados = {
        ...campos(),
        segredo: segredo.value,
        doisFatores: codigo.value.trim(),
        tirarDoisFatores: tirar.checked,
      };
      limparSegredos();
      pedir({ tipo: 'gravar', n: ++n, id: aberto!.id, dados }, !!(dados.segredo || dados.doisFatores));
    }

    function receber(r: Resposta) {
      if (r.n === 0) {
        clearTimeout(prazoLer);
        if (r.itens) itens = r.itens;
        comAgentes ||= !!r.comAgentes;
        parado = r.parado ?? '';
        falha = r.erro ?? '';
        return desenhar();
      }
      const e = esperando;
      if (!e || r.n !== e.n) return; // de um pedido que já não se espera
      esperando = null;
      clearTimeout(prazo);
      if (r.parado) {
        parado = r.parado;
        apagando = '';
        fecharForm();
        return desenhar();
      }
      if (r.erro) {
        desenhar();
        if (e.tipo === 'apagar') {
          apagando = '';
          falha = r.erro;
          return desenhar();
        }
        const redigitar = e.digitou ? ' Digite de novo o que estava nos campos escondidos.' : '';
        return mostrarErro(r.campo, `${r.erro}${redigitar}`);
      }
      if (e.tipo === 'conferir') return gravar();
      if (r.itens) itens = r.itens;
      parado = falha = '';
      feito = e.tipo === 'apagar' ? 'Credencial apagada.' : 'Credencial gravada.';
      const gravada = e.tipo === 'gravar' ? itens?.find(i => simples(i.nome) === simples(nome.value.trim()))?.id : '';
      apagando = '';
      if (e.tipo === 'gravar') fecharForm();
      desenhar();
      focar(`editar:${gravada}`);
    }

    // ---------- a lista
    const busca = entrada({
      type: 'search',
      placeholder: 'Buscar por nome, usuário ou endereço',
      'aria-label': 'Buscar no cofre',
      oninput: () => desenhar(),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !busca.value) return;
        e.preventDefault();
        busca.value = '';
        desenhar();
      },
    });
    const nova = botao(NOVA, () => abrirForm(), 'forte', { 'data-ajuste': NOVA });
    const topo = h(
      'div',
      { class: 'cofre-topo' },
      h('div', { class: 'config-busca' }, Pecas.icone('busca', 14), busca),
      nova,
    );
    const recusa = h('p', { class: 'p-erro', role: 'alert' });
    const lerDeNovo = botao('Ler de novo', () => ler());
    const status = h('p', { class: 'p-ajuda', role: 'status' });
    const lista = h('div');
    const pagina = h(
      'div',
      { class: 'cofre' },
      h('p', { class: 'p-ajuda cofre-protege' }, PROTECAO),
      recusa,
      lerDeNovo,
      status,
      topo,
      lista,
      form,
    );

    function linhaItem(i: Item) {
      const id = `cofre-item-${i.id}`;
      const detalhe = [i.usuario, i.endereco].filter(Boolean).join(' · ');
      const texto = (t: string) => h('p', { class: 'p-ajuda' }, t);
      const acao = (rotulo: string, k: string, fazer: () => void, classe: ClasseBotao = '') =>
        botao(rotulo, () => !esperando && fazer(), classe, {
          'data-k': `${k}:${i.id}`,
          'aria-describedby': id,
          'aria-disabled': esperando && k === 'sim' ? 'true' : null,
        });
      const desistir = () => {
        apagando = '';
        desenhar();
        focar(`apagar:${i.id}`);
      };
      const controles =
        apagando === i.id
          ? [
              h('span', null, 'Apagar? Não tem volta.'),
              acao('Cancelar', 'nao', desistir, 'liso'),
              acao('Apagar a credencial', 'sim', () => pedir({ tipo: 'apagar', n: ++n, id: i.id }), 'perigo'),
            ]
          : [
              acao('Editar', 'editar', () => abrirForm(i)),
              acao('Apagar', 'apagar', () => {
                apagando = i.id;
                feito = falha = '';
                desenhar();
                focar(`nao:${i.id}`);
              }),
            ];
      return h(
        'div',
        { class: 'p-linha cofre-item' },
        h(
          'div',
          { class: 'p-texto' },
          h(
            'div',
            { class: 'p-titulo' },
            h('span', { id }, i.nome),
            etiqueta(TIPOS[i.tipo]?.curto ?? i.tipo),
            i.temDoisFatores && etiqueta('2 fatores'),
          ),
          detalhe && texto(detalhe),
          texto(i.projetos ? `Vale em: ${i.projetos.map(nomeDoProjeto).join(', ')}.` : 'Vale em todos os projetos.'),
          i.tipo === 'site' && i.agentes && texto(USO.find(u => u.valor === i.agentes)!.naLista),
          i.ultimoUso && texto(ultimoUso(i.ultimoUso)),
          i.observacao && texto(i.observacao),
        ),
        h(
          'div',
          {
            class: 'p-controle',
            onkeydown: (e: KeyboardEvent) => {
              if (e.key !== 'Escape' || apagando !== i.id || esperando) return;
              e.preventDefault();
              e.stopPropagation();
              desistir();
            },
          },
          controles,
        ),
      );
    }

    function conteudo(): Node | string {
      const vazio = (t: string) => h('p', { class: 'p-ajuda' }, t);
      if (parado) return '';
      if (!itens) return falha ? '' : vazio('Abrindo o cofre…');
      if (!itens.length) return vazio('Nenhuma credencial ainda. O que você guardar aparece aqui.');
      const b = simples(busca.value.trim());
      const achados = itens.filter(i => simples(`${i.nome} ${i.usuario} ${i.endereco} ${i.observacao}`).includes(b));
      if (!achados.length) return vazio(`Nada com “${busca.value.trim()}”.`);
      return h('div', { class: 'p-caixa' }, achados.map(linhaItem));
    }

    function desenhar() {
      recusa.textContent = parado || falha;
      lerDeNovo.hidden = lerDeNovo.disabled = !(parado || falha) || !!aberto;
      status.textContent = feito;
      form.hidden = tudo.disabled = !aberto;
      topo.hidden = busca.disabled = nova.disabled = !!aberto || !itens || !!parado;
      lista.hidden = !!aberto;
      const ocupado = !!esperando && !!aberto;
      gravarBotao.textContent = ocupado ? 'Gravando…' : 'Gravar';
      if (ocupado) gravarBotao.setAttribute('aria-disabled', 'true');
      else gravarBotao.removeAttribute('aria-disabled');
      redesenhar(lista, () => lista.replaceChildren(aberto ? '' : conteudo()));
    }

    function ler() {
      // o que ficou digitado num campo escondido não espera a volta do dono
      limparSegredos();
      apagando = feito = falha = '';
      clearTimeout(prazoLer);
      prazoLer = setTimeout(() => receber({ n: 0, erro: SEM_NADA }), PRAZO); // lado principal antigo não responde
      ponte.lerProjetos?.();
      ponte.cofre?.({ tipo: 'ler' });
      desenhar();
    }

    ponte.aoCofre?.(receber);
    ponte.aoProjetos?.(l => {
      projetos = l ?? [];
      if (aberto) desenharProjetos(marcados());
      desenhar();
    });
    if (!ponte.aoCofre) categoria.oculta = true; // preload antigo
    desenhar();

    return { pagina: [pagina], ler };
  }

  return { categoria, criar };
})();
