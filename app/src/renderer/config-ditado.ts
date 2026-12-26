// A seção Ditado das Configurações: quem transcreve (ninguém, o Groq ou o Claude Code) e os ajustes que valem para o
// escolhido, com a chave do Groq (chave-linha.ts). Os valores moram no servidor (nucleo/config.go). Script comum (sem import),
// depois de pecas.js e chave-linha.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigDitado = (() => {
  type Servico = NonNullable<ConfigServidor['voz_servico']>;
  type Resposta = import('../comum/ipc').ParaRenderer['voz'][0];

  const ID = 'ditado';
  const LETRAS = 600; // o teto do servidor (nucleo/voz.go)
  const COMO =
    'Na conversa ou num terminal, aperte a tecla e fale: o texto entra onde você está, sem ser enviado. Esc cancela. ' +
    'O botão de microfone, ao lado da caixa da conversa, e “Ditar”, no menu ⋯ do terminal, fazem o mesmo.';
  const SAI =
    'Ao gravar, sua fala é enviada ao Groq, nos Estados Unidos. O compasso não guarda o áudio. Evite ditar senhas e ' +
    'dados de clientes.';
  const PAGINA = 'https://code.claude.com/docs/en/voice-dictation';

  const categoria: CategoriaConfig = {
    id: ID,
    grupo: 'Voz',
    nome: 'Ditado',
    curta: 'falar em vez de digitar',
    icone: 'microfone',
    frase: 'Falar em vez de digitar: quem transforma a sua fala em texto.',
    oculta: true, // até o servidor mostrar que tem a voz
    ajustes: [
      ['Quem transcreve', 'voz falar groq claude code desligado'],
      ['Modelo do Groq', 'whisper preciso barato rapido'],
      ['Tecla do ditado', 'atalho f9 f2 f4 f7 f8'],
      ['Segurar ou alternar', 'modo toque apertar'],
      ['Vocabulário', 'palavras grafia termos'],
      ['Chave do Groq', 'api key gravar testar apagar'],
    ],
  };

  /** aoAparecer: a categoria passou a existir (false) ou sumiu (true). */
  function criar(gravar: (m: Partial<ConfigServidor>) => unknown, aoAparecer: (sumiu: boolean) => void) {
    const { h, cartao, escolha, linha, seletor } = Pecas;
    const { escrever } = LinhaChave;
    const ajuste = <T extends HTMLElement>(nome: string, el: T) => {
      el.dataset.ajuste = nome;
      return el;
    };
    let temChave = false; // o servidor respondeu sobre a chave

    const quem = ajuste(
      'Quem transcreve',
      escolha<Servico>(
        [
          { valor: 'desligada', titulo: 'Desligado (Padrão)', frase: 'Os Claudes abrem como hoje e nada é enviado.' },
          {
            valor: 'groq',
            titulo: 'Groq',
            frase: 'Não gasta o limite do Claude. Usa a cota da sua conta no Groq.',
          },
          {
            valor: 'claude',
            titulo: 'Claude Code',
            frase: 'Não gasta o limite do Claude: a transcrição não conta mensagens nem tokens.',
          },
        ],
        'desligada',
        v => gravar({ voz_servico: v }),
        'Quem transcreve',
      ),
    );
    const sai = h('p', { class: 'p-ajuda' }, h('b', null, 'O que sai do computador: '), SAI);
    const recusa = h('p', { class: 'p-erro', role: 'alert' });

    // ---------- Groq
    const modelo = seletor(
      [
        ['whisper-large-v3', 'Mais preciso (Padrão)'],
        ['whisper-large-v3-turbo', 'Mais rápido e barato'],
      ],
      'whisper-large-v3',
      () => gravar({ voz_modelo: modelo.value as ConfigServidor['voz_modelo'] }),
    );
    const tecla = seletor(['F2', 'F4', 'F7', 'F8', ['F9', 'F9 (Padrão)']], 'F9', () =>
      gravar({ voz_tecla: tecla.value as ConfigServidor['voz_tecla'] }),
    );
    const modo = seletor(
      [
        ['segurar', 'Segurar a tecla (Padrão)'],
        ['alternar', 'Um toque começa, outro termina'],
      ],
      'segurar',
      () => gravar({ voz_modo: modo.value as ConfigServidor['voz_modo'] }),
    );
    const linhaModelo = ajuste('Modelo do Groq', linha('Modelo', 'Quem transforma a fala em texto no Groq.', modelo));

    let escrito = false; // há no campo algo que o servidor ainda não confirmou
    const palavras = h('textarea', {
      rows: '4',
      spellcheck: 'false',
      'aria-label': 'Vocabulário',
      'aria-describedby': 'ditado-palavras ditado-conta',
      oninput: () => {
        escrito = true;
        contar();
      },
      // grava ao sair do campo; passando do teto, o texto fica onde está até caber
      onchange: () => contar() <= LETRAS && gravar({ voz_vocabulario: palavras.value }),
    });
    const conta = h('p', { class: 'p-ajuda', id: 'ditado-conta' });
    const demais = h('p', { class: 'p-erro', role: 'alert' });
    function contar() {
      const n = [...palavras.value].length;
      conta.textContent = `${n} de ${LETRAS} letras`;
      escrever(demais, n > LETRAS ? `Passa de ${LETRAS} letras: encurte para gravar.` : '');
      return n;
    }

    const chave = LinhaChave.criar({
      id: 'groq',
      guarda: 'Crie uma em console.groq.com/keys. Ela fica cifrada neste computador e não aparece de novo.',
      testar: 'Testar só roda no seu clique: pergunta ao Groq se a chave vale, sem mandar áudio.',
      prazoMs: 50000, // o lado principal espera o servidor por até 45 s
      pedir: (tipo, valor) => ponte.voz?.(tipo === 'gravar' ? { tipo, chave: valor } : { tipo }),
    });

    const cartaoModo = cartao(
      'Como gravar',
      { frase: COMO },
      linhaModelo,
      ajuste('Tecla do ditado', linha('Tecla', 'A que começa a gravação.', tecla)),
      ajuste('Segurar ou alternar', linha('Segurar ou alternar', 'Como a tecla funciona.', modo)),
    );
    const cartaoPalavras = ajuste(
      'Vocabulário',
      cartao(
        'Vocabulário',
        {},
        h(
          'div',
          { class: 'p-campo' },
          h(
            'p',
            { class: 'p-ajuda', id: 'ditado-palavras' },
            'Nomes e termos que ajudam a acertar a grafia. Vão ao Groq junto com a fala.',
          ),
          palavras,
          conta,
          demais,
        ),
      ),
    );
    const cartaoChave = ajuste('Chave do Groq', cartao('Chave', {}, chave.el));

    // ---------- Claude Code
    const pagina = h(
      'a',
      {
        href: PAGINA,
        onclick: (e: Event) => {
          e.preventDefault(); // quem abre o navegador é o lado principal
          ponte.voz?.({ tipo: 'ajuda' });
        },
      },
      'Como funciona o ditado do Claude Code',
    );
    const cartaoClaude = cartao(
      'Como usar',
      {},
      h(
        'p',
        null,
        'A tecla é a do Claude Code: segure Espaço (ou a tecla do seu keybindings.json) na caixa dele e fale. Só ' +
          'segurando, e só nos terminais do Claude abertos depois desta escolha. Precisa de conta claude.ai.',
      ),
      h('p', null, 'Se você não escolheu inglês ou espanhol, o idioma das respostas do Claude passa a português.'),
      h('p', null, pagina),
    );

    const raiz = h(
      'div',
      { class: 'ditado' },
      cartao('Quem transcreve', {}, quem, sai, recusa),
      cartaoModo,
      cartaoPalavras,
      cartaoChave,
      cartaoClaude,
    );

    let config: ConfigServidor | null = null;
    let aviso = ''; // por que a última mudança não valeu
    let falhaLer = '';
    function desenhar() {
      const servico: Servico = config?.voz_servico ?? 'desligada';
      for (const r of quem.querySelectorAll('input')) {
        r.disabled = config?.voz_servico === undefined;
        r.checked = r.value === servico;
      }
      const groq = servico === 'groq';
      sai.hidden = cartaoModo.hidden = cartaoPalavras.hidden = !groq;
      cartaoChave.hidden = !groq || !temChave;
      cartaoClaude.hidden = servico !== 'claude';
      linhaModelo.hidden = config?.voz_modelo === undefined;
      // escondido e ligado, a busca mandaria o teclado para lugar nenhum
      modelo.disabled = !groq || linhaModelo.hidden;
      tecla.disabled = modo.disabled = palavras.disabled = !groq;
      modelo.value = config?.voz_modelo ?? 'whisper-large-v3';
      tecla.value = config?.voz_tecla ?? 'F9';
      modo.value = config?.voz_modo ?? 'segurar';
      const doServidor = config?.voz_vocabulario ?? '';
      if (!escrito || palavras.value === doServidor) {
        palavras.value = doServidor;
        escrito = false;
      }
      contar();
      escrever(recusa, aviso || falhaLer);
    }

    function receber(r: Resposta) {
      if (!r) temChave = false;
      else if (r.pedido === 'ler' && 'erro' in r) falhaLer = r.erro;
      else {
        if ('ok' in r) {
          falhaLer = '';
          temChave = true;
          chave.mudou({ nome: 'Groq', ...r.ok });
        }
        if (r.pedido !== 'ler') chave.receber(r);
      }
      desenhar();
    }
    ponte.aoVoz?.(receber);
    // a página que estava aberta antes da recarga não some enquanto o servidor não responde
    categoria.oculta = window.sessionStorage.getItem('compasso.config.categoria') !== ID;
    desenhar();

    return {
      pagina: [raiz],
      /** a: por que a última mudança não valeu. */
      pintar(c: ConfigServidor | null, a: string) {
        config = c;
        aviso = a;
        desenhar();
        if (!c) return; // não disse: a categoria fica como está
        const some = c.voz_servico === undefined;
        if (categoria.oculta === some) return;
        categoria.oculta = some;
        aoAparecer(some);
      },
      ler() {
        chave.limpar();
        ponte.voz?.({ tipo: 'ler' });
      },
    };
  }

  return { categoria, criar };
})();
