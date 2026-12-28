import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { carregar } from './carregar';

// tema.js é script comum: avaliado dentro de uma função, com window e document de mentira.
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}`), 'utf8');
const html = { dataset: {} as Record<string, string> };
const guardado: Record<string, string> = { 'compasso.paleta': 'quente', 'compasso.letra': '15' };
const [lerGuardado, temas, inicial, terminalDe] = carregar(['tema'], '[lerAparencia, TEMAS, aparencia, TERMINAL_DE]', [
  'window',
  'document',
])({ localStorage: { getItem: (k: string) => guardado[k] ?? null } }, { documentElement: html }) as [
  typeof lerAparencia,
  typeof TEMAS,
  Aparencia,
  typeof TERMINAL_DE,
];

test('a paleta guardada vale já ao carregar; a Quente abre no Grafite, e o estragado volta ao padrão', () => {
  assert.deepEqual(inicial, { paleta: 'grafite', letra: 15 });
  assert.equal(html.dataset.cores, 'grafite');

  const padrao = { paleta: 'preto', letra: 13 };
  for (const [p, l] of [
    [null, null],
    ['', ''],
    ['roxo', 'grande'],
    ['constructor', '11'],
    ['__proto__', '19'],
    ['Vivo', '13.5'],
    ['{}', '-14'],
  ])
    assert.deepEqual(lerGuardado(p, l), padrao, `${p} ${l}`);
  assert.deepEqual(lerGuardado('vivo', '12'), { paleta: 'grafite', letra: 12 });
  assert.deepEqual(lerGuardado('grafite', '14'), { paleta: 'grafite', letra: 14 });
  assert.deepEqual(lerGuardado('claro', '16'), { paleta: 'claro', letra: 16 });
  assert.deepEqual(lerGuardado('preto', '18'), { paleta: 'preto', letra: 18 });
});

const variaveis = (nome: string) => {
  const bloco = new RegExp(`\\[data-cores='${nome}'\\] \\{([^}]*)\\}`).exec(ler('tema.css'))![1];
  return Object.fromEntries([...bloco.matchAll(/--([\w-]+): ([^;]+);/g)].map(m => [m[1], m[2]]));
};

const canais = (cor: string) => [1, 3, 5].map(i => parseInt(cor.slice(i, i + 2), 16));
const luz = (rgb: number[]) =>
  rgb
    .map(c => c / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((soma, c, i) => soma + c * [0.2126, 0.7152, 0.0722][i], 0);
const misturar = (de: number[], peso: number, para: number[]) => de.map((c, i) => c * peso + para[i] * (1 - peso));

type Cores = Record<string, string>;
type Conta = [minimo: number, onde: string, frente: (v: Cores) => number[], fundo: (v: Cores) => number[]];
const cor = (nome: string) => (v: Cores) => canais(v[nome]);

/** As cores que o CSS põe uma sobre a outra. */
function contas(): Conta[] {
  const lista: Conta[] = [];
  const FUNDOS = ['fundo', 'superficie', 'superficie-alta', 'moldura', 'placa-cor'];
  const pares: [minimo: number, frente: string[], fundos: string[]][] = [
    [4.5, ['texto', 'texto-suave', 'texto-fraco', 'ok', 'erro', 'aviso', 'perto'], FUNDOS],
    [4.5, ['texto', 'erro'], ['erro-fundo']],
    [4.5, ['texto', 'aviso-texto'], ['aviso-fundo', 'aviso-fundo-alto']],
    [4.5, ['aviso-letra'], ['aviso-cheio']],
    [3, ['borda-botao', 'borda-forte', 'borda-ativo', 'destaque'], FUNDOS],
  ];
  for (const [minimo, frentes, fundos] of pares)
    for (const frente of frentes)
      for (const fundo of fundos) lista.push([minimo, `${frente} sobre ${fundo}`, cor(frente), cor(fundo)]);

  // no quadro dos limites, o texto em cima da parte cheia
  const tema = ler('tema.css');
  for (const nome of ['medidor', 'medidor-perto', 'medidor-teto']) {
    const [, tinta, parte, base] = new RegExp(
      `--${nome}: color-mix\\(in srgb, var\\(--([\\w-]+)\\) (\\d+)%, var\\(--([\\w-]+)\\)\\)`,
    ).exec(tema)!;
    const cheio = (v: Cores) => misturar(canais(v[tinta]), Number(parte) / 100, canais(v[base]));
    lista.push([4.5, nome, cor('texto'), cheio]);
    if (nome === 'medidor-perto') lista.push([4.5, `perto sobre ${nome}`, cor('perto'), cheio]); // a palavra em amarelo
  }

  // a letra de apoio sobre o fundo de quem está com o foco ou abrindo: a nota do menu e, na Home, a pasta e a data
  const nota =
    /\.p-menu-item:focus > \.p-menu-nota \{\s*color: var\(--([\w-]+)\)/.exec(ler('pecas.css'))?.[1] ?? 'texto-fraco';
  const apertado = Number(/--apertado: color-mix\(in srgb, var\(--texto\) (\d+)%, transparent\)/.exec(tema)![1]) / 100;
  for (const [frente, fundo] of [
    [nota, 'superficie-alta'],
    ['texto-suave', 'placa-cor'],
  ])
    lista.push([
      4.5,
      `${frente} sobre ${fundo} apertado`,
      cor(frente),
      v => misturar(canais(v.texto), apertado, canais(v[fundo])),
    ]);

  // no foco do menu e no "⋯" do terminal ativo, com o fundo misturado
  const corDe = (arquivo: string, seletor: string) => {
    const css = ler(arquivo);
    const i = css.indexOf(`\n${seletor} {`);
    assert.ok(i >= 0, `falta a regra ${seletor}`);
    return /[^-]color: var\(--([\w-]+)\)/.exec(css.slice(i, css.indexOf('}', i)))![1];
  };
  const opcoes = corDe('paineis.css', '.quadro.ativo .opcoes:not(:hover)');
  lista.push([
    4.5,
    'atalho no item com foco',
    cor(corDe('pecas.css', '.p-menu-item:focus > .p-menu-nota')),
    v => misturar(canais(v.texto), 0.15, canais(v['superficie-alta'])), // --apertado
  ]);
  lista.push([
    4.5,
    '"⋯" do ativo',
    cor(opcoes),
    v => {
      const alta = canais(v['superficie-alta']);
      const cabeca = v['topo-ativo'][0] === '#' ? canais(v['topo-ativo']) : misturar(canais(v.texto), 0.05, alta); // --tecla
      const brilho = canais(v.luz[0] === '#' ? v.luz : v.texto);
      return misturar(brilho, 0.03 * Number(v['luz-forca']), cabeca); // --relevo, no alto
    },
  ]);
  return lista;
}

test('contraste em toda paleta: 4,5:1 no que se lê, 3:1 no contorno e no foco, também sobre fundo misturado', () => {
  const todas = contas();
  for (const paleta of Object.keys(temas)) {
    const v = variaveis(paleta);
    for (const [minimo, onde, frente, fundo] of todas) {
      const [a, b] = [luz(frente(v)), luz(fundo(v))].sort((x, y) => y - x);
      const razao = (a + 0.05) / (b + 0.05);
      assert.ok(razao >= minimo, `${paleta}: ${onde} dá ${razao.toFixed(2)}`);
    }
  }
});

test('as 3 paletas têm todas as variáveis e o mesmo fundo do terminal', () => {
  const folhas = [
    'tema',
    'lateral',
    'historico',
    'paineis',
    'avisos',
    'pecas',
    'config',
    'config-ia',
    'config-extras',
    'config-tabela',
    'chave-linha',
    'config-voz',
    'config-cofre',
    'config-automatico',
    'barra',
    'home',
    'abrir',
    'inicio',
    'mapa',
    'conversa',
    'lado',
    'lado-time',
    'uso',
  ];
  const usadas = folhas.flatMap(f => [...ler(`${f}.css`).matchAll(/var\(--([\w-]+)/g)]);
  // não mudam com a paleta, ou saem das cores dela: as dos blocos ":root {" de tema.css
  const fixas = [...ler('tema.css').matchAll(/^:root \{([^}]*)\}/gm)].flatMap(r =>
    [...r[1].matchAll(/--([\w-]+):/g)].map(m => m[1]),
  );
  const preto = variaveis('preto');
  for (const [, nome] of usadas) if (!fixas.includes(nome)) assert.ok(preto[nome], `--${nome} sem valor`);
  assert.deepEqual(Object.keys(temas), ['preto', 'grafite', 'claro']);
  for (const [nome, tema] of Object.entries(temas)) {
    assert.deepEqual(Object.keys(variaveis(nome)), Object.keys(preto), nome);
    assert.deepEqual(Object.keys(tema), Object.keys(temas.preto), nome);
    assert.equal(tema.background, variaveis(nome).terminal, nome);
    assert.equal(tema.background, variaveis(terminalDe[nome as keyof typeof TEMAS]).fundo, nome);
  }
});

const [c, p, limite, ajudantes, regras] = carregar(
  [
    'avisos-cobranca',
    'config-ia-campos',
    'config-ia-comum',
    'config-ia-claude',
    'config-ia-codex',
    'config-ia-antigravity',
    'config-ia-modelos',
    'config-ia-cli',
    'contas-regras',
    'config-ia-contas-projetos',
    'config-ia-levar',
    'config-ia-contas-form',
    'config-ia-contas-tirar',
    'config-ia-contas-linha',
    'config-ia-contas',
    'config-ia',
    'config-ias',
    'config-cobranca',
    'extras-regras',
    'config-extras',
    'config-automatico-ajudantes',
    'config-automatico-regras',
    'config-automatico',
    'config-mensagens',
    'config-prazo',
    'config-orquestrador',
    'config-ajudantes',
    'config-limite',
    'config-memoria',
    'config-imagem',
    'config-shell',
    'config-navegador',
    'config-cofre',
    'config-audio',
    'config-ditado',
    'tabela-regras',
    'config-tabela-linha',
    'config-tabela-teto',
    'config-tabela',
    'workflow-regras',
    'workflows-lista',
    'config-workflows',
    'times-regras',
    'time-editor-membro',
    'time-editor',
    'config-times',
    'config',
  ],
  '[Configuracoes, PrazoPergunta, ConfigLimite, ConfigAjudantes, ConfigAutomaticoRegras]',
  ['window'],
)({}) as [
  typeof Configuracoes,
  typeof PrazoPergunta,
  typeof ConfigLimite,
  typeof ConfigAjudantes,
  typeof ConfigAutomaticoRegras,
];
// "O que é automático" repete nomes e frases das outras páginas; o que ela acha é conferido no teste dela
const achados = (texto: string) =>
  c
    .buscar(texto)
    .filter(a => a.c.id !== 'automatico')
    .map(a => [a.c.id, a.ajuste]);

test('a busca das Configurações acha cada função de "O que é automático" pelo nome dela', () => {
  const nomes = c.categorias.find(x => x.id === 'automatico')!.ajustes.map(a => a[0]);
  assert.ok(nomes.length > 40);
  for (const nome of nomes)
    assert.ok(
      c.buscar(nome).some(a => a.c.id === 'automatico' && a.ajuste === nome),
      nome,
    );
});

test('o caminho de cada função leva a uma página e a um ajuste que existem', () => {
  const ajustes = c.categorias
    .filter(x => x.id !== 'automatico')
    .flatMap(x => x.ajustes.map(([titulo, , pagina]) => `${pagina ?? x.id} ${titulo}`));
  for (const f of regras.FUNCOES) {
    if (!f.pagina?.[1]) continue;
    assert.ok(ajustes.includes(f.pagina.join(' ')), `${f.nome}: ${f.pagina.join(' ')}`);
  }
});

test('a busca acha categoria pelo nome e ajuste dentro dela, sem acento nem maiúscula', () => {
  assert.deepEqual(
    achados(''),
    [
      'ias',
      'cobranca',
      'extras',
      'mensagens',
      'orquestrador',
      'ajudantes',
      'limite',
      'memoria',
      'audio',
      'cofre',
      'terminal',
      'navegador',
      'aparencia',
    ].map(id => [id, '']),
  );
  assert.deepEqual(achados(' APARENCIA '), [['aparencia', '']]);
  assert.deepEqual(achados('bypass'), [
    ['ias', 'Permissões'],
    ['orquestrador', 'Trabalhar sem pedir permissão'],
  ]);
  // na página do Claude; e já está na frase do menu das outras duas
  assert.deepEqual(achados('permiss'), [
    ['ias', 'Permissões'],
    ['orquestrador', ''],
    ['ajudantes', ''],
  ]);
  assert.deepEqual(achados('refazer'), [['ajudantes', 'Quando um ajudante pede permissão para um comando']]);
  assert.deepEqual(achados('minutos'), [['orquestrador', 'Tempo para responder']]);
  assert.deepEqual(achados('recomendação'), [['orquestrador', 'Se eu não responder, seguir com a recomendação']]);
  assert.deepEqual(achados('conversa'), [
    ['orquestrador', 'Abrir a missão em'],
    ['memoria', ''],
  ]);
  assert.deepEqual(achados('codex'), [
    ['ias', 'Codex'],
    ['ajudantes', 'Ajudantes em Codex'],
  ]);
  assert.deepEqual(achados('segurar'), [['limite', 'Ajudante novo espera quando as 5 horas estão no teto']]);
  assert.deepEqual(achados('fonte'), [['terminal', 'Tamanho da letra']]);
  assert.deepEqual(achados('f5'), [['terminal', '']]); // já está no menu dela
  assert.deepEqual(achados('recarregar'), [['terminal', 'F5 reorganiza a tela']]);
  for (const palavra of ['print', 'imagem', 'arrastar', 'alt+v'])
    assert.equal(achados(palavra)[0][0], 'terminal', palavra);
  assert.deepEqual(achados('print'), [['terminal', 'Ao colar imagem']]);
  assert.deepEqual(achados('limite'), [
    ['ias', 'Teto das 5 horas'],
    ['ajudantes', 'No Codex, só abrir a task que cabe'],
    ['limite', ''],
  ]);
  assert.deepEqual(achados('semana'), [
    ['ias', 'Teto da semana'],
    ['limite', 'Continuar quando o limite voltar'],
  ]);
  assert.deepEqual(achados('teto'), [
    ['ias', 'Teto das 5 horas'],
    ['ajudantes', 'Ajudantes em Codex'],
    ['limite', 'Tetos de uso'],
  ]);
  assert.deepEqual(achados('barra de cima'), [
    ['ias', 'Limites na barra'],
    ['limite', 'Mostrar os limites na barra de cima'],
  ]);
  assert.deepEqual(achados('fila'), [
    ['ajudantes', ''],
    ['limite', 'Ajudante novo espera quando as 5 horas estão no teto'],
  ]);
  assert.deepEqual(achados('memória'), [
    ['orquestrador', 'Orquestrador pausado volta sozinho quando chega um aviso'],
    ['ajudantes', 'Deixar livre na memória'],
    ['memoria', ''],
  ]);
  for (const palavra of ['lembrar', 'esquecer', 'ai-memory', 'histórico'])
    assert.deepEqual(achados(palavra), [['memoria', 'Memória entre conversas']], palavra);
  assert.deepEqual(achados('privacidade'), [['memoria', 'Privacidade']]);
  assert.deepEqual(achados('senha'), [
    ['memoria', 'Privacidade'],
    ['cofre', ''],
  ]);
  assert.deepEqual(achados('RAM'), [['ajudantes', 'Deixar livre na memória']]);
  assert.deepEqual(achados('processador'), [['ajudantes', 'Deixar livre no processador']]);
  assert.deepEqual(achados('cpu'), [['ajudantes', 'Deixar livre no processador']]);
  for (const palavra of ['lento', 'travando'])
    assert.deepEqual(achados(palavra), [['ajudantes', 'Fila de ajudantes']], palavra);
  for (const palavra of ['anthropic_api_key', 'certificado', 'gateway'])
    assert.deepEqual(achados(palavra), [['cobranca', 'Liberar este projeto']], palavra);
  assert.deepEqual(achados('2fa'), [['cofre', 'Nova credencial']]);
  assert.deepEqual(achados('plugin'), [
    ['extras', ''],
    ['ajudantes', 'Ajudante abre só com os MCPs que usa'],
  ]);
  // o que está na página do Claude leva até ela; o resto, à página da categoria
  assert.deepEqual(
    c.buscar('auto-compact').map(a => [a.para, a.ajuste]),
    [['ias/claude', 'Auto-compact']],
  );
  assert.equal(c.buscar('codex')[0].para, 'ias');
  assert.equal(c.buscar('fonte')[0].para, 'terminal');
});

test('categoria que o servidor não tem fica fora do menu e da busca', () => {
  const tabela = c.categorias.find(x => x.id === 'tabela')!;
  assert.deepEqual(achados('quem faz'), []);
  tabela.oculta = false;
  assert.deepEqual(achados('quem faz'), [['tabela', '']]);
  assert.deepEqual(achados('sonnet'), [
    ['ias', 'Modelos'],
    ['tabela', 'Linhas da tabela'],
  ]);
  tabela.oculta = true;
});

test('toda categoria tem os campos do menu e nenhuma repete o id', () => {
  for (const x of c.categorias)
    assert.ok(x.id && x.grupo && x.nome && x.curta && x.icone && x.frase && x.ajustes.length, x.id);
  assert.equal(new Set(c.categorias.map(x => x.id)).size, c.categorias.length);
});

test('minutos viram segundos só de 1 a 1440, inteiros', () => {
  assert.equal(p.segundos('1'), 60);
  assert.equal(p.segundos(' 30 '), 1800);
  assert.equal(p.segundos('1440'), 86400);
  for (const ruim of ['', ' ', '0', '1441', '-5', '1.5', '1,5', '1e3', 'abc'])
    assert.equal(p.segundos(ruim), null, ruim);
});

test('o prazo da pergunta: ligado, gravado por fora, desligado e sem os campos (servidor antigo)', () => {
  const com = (s: number, ligado = true) =>
    p.prazo({ bypass_orquestrador: true, pergunta_prazo_ligado: ligado, pergunta_prazo_s: s });
  assert.deepEqual({ ...com(1800), frase: '' }, { disponivel: true, ligado: true, minutos: '30', frase: '' });
  assert.match(com(1800).frase, /em 30 minutos, o orquestrador segue/);
  assert.equal(com(90).minutos, '1.5'); // gravado por fora: a tela não arredonda para 2
  assert.match(com(90).frase, /em 1 minuto e 30 segundos,/);
  assert.match(com(10).frase, /em 10 segundos,/);
  assert.match(com(1800, false).frase, /sem prazo/);
  for (const config of [null, { bypass_orquestrador: true }])
    assert.deepEqual(
      p.prazo(config),
      { disponivel: false, ligado: false, minutos: '', frase: '' },
      JSON.stringify(config),
    );
});

test('continuar quando o limite voltar: ligado, desligado e servidor antigo', () => {
  const com = (ligado: boolean) => limite.estado({ bypass_orquestrador: true, limite_continuar: ligado });
  assert.deepEqual([com(true).disponivel, com(true).ligado], [true, true]);
  assert.match(com(true).frase, /limite de 5 horas continua sozinho\. Se faltar mais de 24 horas/);
  const comUso = { bypass_orquestrador: true, limite_continuar: true, uso_ligado: true };
  assert.match(limite.estado(comUso).frase, /5 horas ou da semana continua sozinho/); // só com a leitura ligada
  assert.deepEqual([com(false).disponivel, com(false).ligado], [true, false]);
  assert.match(com(false).frase, /espera você ou o orquestrador mandar continuar/);
  for (const config of [null, { bypass_orquestrador: true }]) assert.equal(limite.estado(config).disponivel, false);
  // o aviso no sino é outra opção, que o servidor antigo pode não ter
  assert.equal(com(true).avisar, undefined);
  assert.equal(limite.estado({ bypass_orquestrador: true, limite_avisar: false }).avisar, false);
});

const fila = {
  bypass_orquestrador: true,
  fila_ligada: true,
  fila_memoria_pct: 10,
  fila_processador_pct: 60,
  fila_aviso_s: 900,
};
const MEMORIA = 'Deixar livre na memória';
const PROCESSADOR = 'Deixar livre no processador';
const AVISO = 'Avisar se esperar mais de';

test('o que se digita na fila vira o que se grava, e volta; fora dos limites ou que não é inteiro não vai', () => {
  // o processador livre é gravado ao contrário, e 0% livre é não olhar
  for (const [livre, uso] of [
    [0, 100],
    [40, 60],
    [50, 50],
  ]) {
    assert.deepEqual(ajudantes.digitado(PROCESSADOR, String(livre)), { fila_processador_pct: uso }, `${livre}% livre`);
    assert.equal(ajudantes.estado({ ...fila, fila_processador_pct: uso }).valores[1], String(livre), `${uso}% de uso`);
  }
  assert.match(ajudantes.estado({ ...fila, fila_processador_pct: 100 }).semProcessador, /só a memória/);
  assert.equal(ajudantes.estado(fila).semProcessador, '');
  // a espera é digitada em minutos e gravada em segundos
  assert.deepEqual(ajudantes.digitado(AVISO, '1'), { fila_aviso_s: 60 });
  assert.deepEqual(ajudantes.digitado(AVISO, ' 1440 '), { fila_aviso_s: 86400 });
  assert.equal(ajudantes.estado(fila).valores[2], '15');
  assert.equal(ajudantes.estado({ ...fila, fila_aviso_s: 90 }).valores[2], '1.5'); // gravado por fora
  assert.equal(ajudantes.estado({ ...fila, fila_aviso_s: 100 }).valores[2], '1.67');
  // dentro e fora dos limites
  assert.deepEqual(ajudantes.digitado(MEMORIA, '5'), { fila_memoria_pct: 5 });
  assert.deepEqual(ajudantes.digitado(MEMORIA, '50'), { fila_memoria_pct: 50 });
  for (const [campo, ruins] of [
    [MEMORIA, ['4', '51', '10.5', '', 'abc']],
    [PROCESSADOR, ['-1', '51', '1e1', ' ']],
    [AVISO, ['0', '1441', '1,5']],
  ] as const)
    for (const ruim of ruins) assert.equal(ajudantes.digitado(campo, ruim), null, `${campo}: ${ruim}`);
});

test('fila ligada, desligada e servidor antigo', () => {
  assert.match(ajudantes.estado(fila).frase, /^Ligada: .* espera na fila/);
  const desligada = ajudantes.estado({ ...fila, fila_ligada: false });
  assert.deepEqual([desligada.disponivel, desligada.ligado, desligada.valores], [true, false, ['10', '40', '15']]);
  assert.match(desligada.frase, /^Desligada: todo ajudante abre na hora/);
  for (const config of [null, { bypass_orquestrador: true }])
    assert.deepEqual(ajudantes.estado(config), {
      disponivel: false,
      ligado: false,
      valores: ['', '', ''],
      semProcessador: '',
      frase: '',
    });
});

test('na barra de cima o nome das abas não se perde: na janela estreita e com a pergunta, o resto cede antes', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}`), 'utf8');
  assert.match(ler('index.html'), /class="projeto" title="Configurações">Configurações</);
  const css = ler('config.css');
  for (const cede of ['.uso-barras', '#projetos', '.projeto', '#vista-missao', '.chamada-resto'])
    assert.ok(css.includes(`#aba-config:not([hidden])) ${cede}`) || css.includes(`[aria-current]) ${cede}`), cede);
  // na barra cheia o texto da pergunta cede antes do nome das abas
  // base zero: qualquer flex-shrink tira das abas uma fração de ponto, e o nome ganha reticências
  assert.match(/#chamada \{[^}]*/.exec(ler('tema.css'))![0], /flex: 1 1 0;/);
});
