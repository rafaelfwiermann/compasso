// "Levar o que eu já configurei" (issue #23): a caixa do formulário de adicionar e, na linha da conta, o que iria, o que foi e o
// que não foi. Quem leva é o servidor (nucleo/contas_levar.go), e só nomes chegam aqui, nunca valores. Script comum (sem import),
// depois de contas-regras.js e antes de config-ia-contas.js; os estilos estão em config-ia.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config-ia-contas.js
const LevarDaIa = (() => {
  type Item = import('../comum/contas').ItemLevado;
  type Levado = import('../comum/contas').Levado;

  interface Acoes {
    /** O id da conta do programa: é dela que as coisas vão. */
    chave: string;
    pedir: PedirIaClaude;
    desenhar(): void;
    focar(k: string): void;
    nome(conta: string): string;
    /** O recado da página, que o leitor de tela anuncia. */
    dizer(texto: string): void;
  }
  interface Aberto {
    conta: string;
    levado: Levado | null;
    /** false: é só o que iria. */
    feito: boolean;
    /** Os arquivos da conta que o dono marcou para trocar. */
    trocar: string[];
    tudo: boolean;
    erro: string;
    andando: '' | 'ver' | 'levar';
  }

  /** Vai nas duas caixas de levar: o que se copia leva o que a pessoa escreveu dentro. */
  const SENHA =
    'Senha que você escreveu dentro de hook, plugin, linha de status, MCP ou proxy vai junto, neste computador; o login nunca vai.';

  const PALAVRAS: Record<Item['estado'], string> = {
    levaria: 'vai',
    levado: 'foi',
    igual: 'já igual',
    diferente: 'diferente na conta',
    nao_da: 'não dá',
    fica: 'não vai',
  };

  function caixa(k: string, titulo: string, ajuda: string, marcada: boolean, mudar: (marcada: boolean) => void) {
    const { h } = Pecas;
    const onchange = (e: Event) => mudar((e.target as HTMLInputElement).checked);
    return h(
      'label',
      { class: 'conta-caixa' },
      h('input', { type: 'checkbox', checked: marcada, 'data-k': k, onchange }),
      h('span', null, h('b', null, titulo), h('span', { class: 'p-ajuda' }, ajuda)),
    );
  }

  /** O antigo do .claude.json não é guardado: tem o e-mail da conta. */
  const oAntigo = (nome: string) =>
    nome === '.claude.json'
      ? 'Só mudam os MCPs dele. O antigo não fica guardado, porque tem o e-mail da conta.'
      : `O antigo fica guardado ao lado, como ${nome.replace(/(?=\.[^.]+$)/, '-1')}.`;

  const marca = () => [' ', Pecas.etiqueta('pode ter senha')];

  /** Os campos que vão, cada um com a marca. O env é um só em "leva", e a marca vem por variável (env.HTTPS_PROXY). */
  function campos(x: Item) {
    const senha = x.pode_ter_senha ?? [];
    return x.leva.map((nome, i) => {
      const variaveis = nome === 'env' ? senha.filter(s => s.startsWith('env.')) : [];
      return [
        i > 0 && ', ',
        nome,
        senha.includes(nome) && marca(),
        variaveis.length > 0 && [' (', variaveis.map((v, j) => [j > 0 && ', ', v.slice(4), marca()]), ')'],
      ];
    });
  }

  function criar(o: Acoes) {
    const { h, botao } = Pecas;
    let a: Aberto | null = null;
    let sabe = false; // o lado principal e o servidor sabem levar
    let vez = 0; // marcar outro arquivo pergunta de novo: só vale a última resposta

    const nomes = (l: Levado, ...estados: Item['estado'][]) =>
      l.itens.filter(x => estados.includes(x.estado)).map(x => x.nome);
    const novo = (conta: string, levado: Levado | null): Aberto => ({
      ...{ conta, levado, feito: !!levado },
      ...{ trocar: [], tudo: false, erro: '', andando: '' },
    });

    async function pedir(gravar: boolean) {
      const dele = a!;
      const esta = ++vez;
      [dele.andando, dele.erro] = [gravar ? 'levar' : 'ver', ''];
      o.desenhar();
      const mudanca = { fazer: 'levar' as const, conta: dele.conta, gravar, trocar: [...dele.trocar] };
      const r = await o.pedir({ tipo: 'contas', mudanca });
      if (a !== dele || esta !== vez) return;
      dele.andando = '';
      const levado = r?.pedido === 'contas' && 'ok' in r ? r.ok.levado : undefined;
      if (levado) [dele.levado, dele.feito] = [levado, gravar];
      else dele.erro = PedidosNumerados.recusa(r);
      if (levado && gravar) {
        const algo = nomes(levado, 'levado').length > 0;
        o.dizer(`${algo ? 'Levado' : 'Nada foi levado'} para ${o.nome(dele.conta)}.`);
      }
      o.desenhar();
      if (levado && gravar) o.focar('levar-fechar');
    }

    function sair() {
      if (!a || a.andando === 'levar') return;
      const { conta } = a;
      a = null;
      o.desenhar();
      o.focar(`conta-mais:${conta}`);
    }

    /** O resumo: o que foi (ou vai), o que não e, antes de levar, os arquivos que só vão se o dono marcar. */
    function resumo(dele: Aberto, l: Levado) {
      const { feito } = dele;
      const de_novo = 'use "Levar o que eu já configurei…" no "⋯" desta conta';
      if (l.erro)
        return [
          h('p', { class: 'p-erro' }, `A conta foi criada, mas nada foi levado: ${l.erro}`),
          h('p', null, `Ela segue na lista. Para tentar de novo, ${de_novo}.`),
        ];
      const vai = nomes(l, feito ? 'levado' : 'levaria');
      const iguais = nomes(l, 'igual');
      const trocaveis = feito
        ? []
        : l.itens.filter(x => x.estado === 'diferente' || (x.estado === 'levaria' && dele.trocar.includes(x.nome)));
      const ficam = l.itens.filter(
        x => x.estado === 'nao_da' || x.estado === 'fica' || (feito && x.estado === 'diferente'),
      );
      const linha = (rotulo: string, itens: string[]) =>
        h('p', null, h('b', null, rotulo), ` ${ContasIa.junto(itens)}.`);
      const nada = () => {
        if (!l.itens.length) return 'Não há nada seu para levar.';
        if (trocaveis.length) return 'Sem marcar um arquivo abaixo, nada muda na conta.';
        if (feito && nomes(l, 'nao_da', 'diferente').length)
          return `Nada foi levado. Resolva o motivo abaixo e ${de_novo}.`;
        return iguais.length ? 'Nada novo: a conta já tem o que dá para levar.' : 'Nada novo para levar.';
      };
      return [
        vai.length ? linha(feito ? 'Foi:' : 'Vai:', vai) : h('p', null, nada()),
        iguais.length > 0 && linha(feito ? 'Já estava igual:' : 'Já está igual:', iguais),
        ficam.length > 0 &&
          h(
            'div',
            null,
            h('b', null, feito ? 'Não foi:' : 'Não vai:'),
            h(
              'ul',
              null,
              ficam.map(x => h('li', null, `${x.nome}: ${x.motivo}`)),
            ),
          ),
        ...trocaveis.map(({ nome }) =>
          caixa(`levar-trocar:${nome}`, `Trocar o ${nome} da conta`, oAntigo(nome), dele.trocar.includes(nome), v => {
            dele.trocar = v ? [...dele.trocar, nome] : dele.trocar.filter(n => n !== nome);
            void pedir(false);
          }),
        ),
      ];
    }

    function inteira(l: Levado) {
      const lista = h(
        'ul',
        null,
        l.itens.map(x =>
          h(
            'li',
            null,
            h('b', null, x.nome),
            !!x.pode_ter_senha && marca(),
            ` · ${PALAVRAS[x.estado]}`,
            x.motivo && h('div', null, x.motivo),
            x.leva.length > 0 && h('div', null, 'Leva: ', campos(x), '.'),
            x.fora.map(f => h('div', null, `Fica de fora: ${f.campo}. ${f.motivo}`)),
          ),
        ),
      );
      return h('div', null, h('b', null, 'Item por item:'), lista);
    }

    function bloco(conta: string) {
      if (a?.conta !== conta) return false;
      const dele = a;
      const l = dele.levado;
      const titulo = dele.feito ? `O que foi para ${o.nome(conta)}` : `Levar para ${o.nome(conta)}`;
      const pode = !!l && !dele.feito && nomes(l, 'levaria').length > 0;
      // o texto do servidor, quando vem, entra no lugar da frase fixa
      const aviso = l?.aviso || (pode && SENHA);
      const verTudo = () => {
        dele.tudo = !dele.tudo;
        o.desenhar();
      };
      return h(
        'div',
        { class: 'conta-inteira conta-levar', role: 'group', 'aria-label': titulo, onkeydown: CamposIa.comEsc(sair) },
        h('b', null, titulo),
        l ? resumo(dele, l) : !dele.erro && h('p', { class: 'p-ajuda', role: 'status' }, 'Conferindo o que iria…'),
        l && l.itens.length > 0 && dele.tudo && inteira(l),
        aviso && h('p', { class: 'p-ajuda' }, aviso),
        dele.erro && h('p', { class: 'p-erro', role: 'alert' }, dele.erro),
        h(
          'div',
          { class: 'p-acoes' },
          pode &&
            CamposIa.espera(
              'levar-fazer',
              ['Levar', dele.andando === 'ver' ? 'Conferindo…' : 'Levando…'],
              !!dele.andando, // conferindo o que se marcou, ainda não dá para mandar
              () => void (!dele.andando && pedir(true)),
              'forte',
            ),
          botao(pode ? 'Cancelar' : 'Fechar', sair, 'liso', { 'data-k': 'levar-fechar' }),
          l &&
            l.itens.length > 0 &&
            botao(dele.tudo ? 'Esconder a lista' : 'Ver a lista inteira', verTudo, 'liso', {
              'data-k': 'levar-tudo',
              'aria-expanded': String(dele.tudo),
            }),
        ),
      );
    }

    return {
      bloco,
      sabe: () => sabe,
      servidor(sabeLevar: boolean) {
        sabe = sabeLevar;
      },
      /** O item do "⋯" da conta; limpar fecha o que mais estiver aberto na página. Abrir não grava nada. */
      noMenu(conta: string, limpar: () => void): ItemMenu[] {
        if (!sabe || conta === o.chave) return [];
        const fazer = () => {
          limpar();
          a = novo(conta, null);
          o.desenhar();
          o.focar('levar-fechar');
          void pedir(false);
        };
        return [{ texto: 'Levar o que eu já configurei…', icone: 'pasta', fazer }];
      },
      /** O que veio ao adicionar; sem isso (não se pediu, ou o servidor não diz), nada aparece. */
      chegou(conta: string, levado: Levado | undefined) {
        a = levado ? novo(conta, levado) : null;
        o.desenhar();
      },
      fechar() {
        a = null;
      },
    };
  }

  return { criar, caixa, SENHA };
})();
