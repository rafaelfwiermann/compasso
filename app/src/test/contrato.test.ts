// O contrato entre o servidor e a tela, deste lado: os arquivos de nucleo\testdata\contrato, que o servidor gera do código
// dele (nucleo\contrato_test.go), passam pelas funções de verdade do app. Campo que ninguém lê, pedido que o servidor não
// entende e regra diferente entre os dois lados aparecem aqui. Não precisa do Go instalado: só lê os arquivos.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { arquivosCobranca } from '../comum/cobranca';
import { mudancas } from '../comum/config';
import { ID_DE_CONTA } from '../comum/contas';
import { servicosRecebidos } from '../comum/decisor';
import { extrasRecebidos } from '../comum/extras';
import { mensagensRecebidas, type Mensagens } from '../comum/mensagens';
import { validar, type EstadoTela, type MissaoTela } from '../comum/ipc';
import { pastaConferida, projetoAberto, projetosDoServidor } from '../comum/projetos';
import { usoTela } from '../comum/uso';
import { lugarDoErro, membroDaRecusa, timeDaMissaoRecebido, timesRecebidos } from '../comum/times';
import { copiasDoWorkflow, listaRecebida, MAX_RESPOSTA, problemas } from '../comum/workflows';
import { Abas } from '../main/abas';
import { arquivador } from '../main/arquivar';
import { CERTIFICADOS, SO_ASSINATURA, type PedidoIa } from '../main/avulsos';
import { ConfigServidor } from '../main/config';
import { agentesAbertos } from '../main/contas';
import { Conversa } from '../main/conversa';
import { decisor } from '../main/decisor';
import { extras } from '../main/extras';
import { transcrever, voz } from '../main/voz';
import { chaveRecebida } from '../comum/voz';
import { Escrevendo } from '../main/escrevendo';
import { type Arvore, estadoTela, idPainel } from '../main/estado';
import { Falhas, motivoDaRecusa, saiuNaHora } from '../main/falhas';
import { paginaIas } from '../main/ias';
import { memoria } from '../main/memoria';
import { mensagens } from '../main/mensagens';
import { Freio, PedidosNavegador, Recusa } from '../main/navegador-pedidos';
import { ErroHttp, noLog, pedir as pedirHttp } from '../main/pedido';
import { Projeto } from '../main/projeto';
import { COBRANCA } from '../main/ptys';
import { Projetos } from '../main/projetos';
import { Recomeco } from '../main/recomeco';
import { Servidor } from '../main/servidor';
import { tabela } from '../main/tabela';
import { limites } from '../main/uso';
import { chamarMembro, comecarComTime } from '../main/time-comecar';
import { times } from '../main/times';
import { workflows } from '../main/workflows';
import { paginaFalsa } from './pagina-falsa';
import { carregar } from './carregar';
import { apagarPasta } from './apagar-pasta';

const NUCLEO = path.join(__dirname, '../../../nucleo');
const FONTE = path.join(__dirname, '../../src');
type Json = Record<string, unknown>;
/** Uma cópia nova a cada leitura: os testes tiram campos dela. */
const contrato = <T = Json>(nome: string) =>
  JSON.parse(fs.readFileSync(path.join(NUCLEO, 'testdata/contrato', `${nome}.json`), 'utf8')) as T;
const WS = contrato<Arvore>('arvore').ws;
const assentar = async () => {
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
};

// ---------- tirar um campo por vez ----------

const objeto = (v: unknown): v is Json => typeof v === 'object' && !!v && !Array.isArray(v);

/** Os campos do JSON: "missoes[].agentes[].codigo". */
function campos(v: unknown, caminho = '', em = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) campos(x, `${caminho}[]`, em);
  else if (objeto(v))
    for (const [k, x] of Object.entries(v)) {
      const c = caminho ? `${caminho}.${k}` : k;
      em.add(c);
      campos(x, c, em);
    }
  return em;
}

/** Tira o campo de todos os itens em que ele aparece. */
function tirar(v: unknown, campo: string): void {
  if (campo.startsWith('[]')) {
    for (const x of v as unknown[]) tirar(x, campo.slice(2).replace(/^\./, ''));
    return;
  }
  const [, nome, resto] = /^([^.[]+)\.?(.*)$/.exec(campo)!;
  if (!objeto(v)) return;
  if (!resto) delete v[nome];
  else if (v[nome] !== undefined && v[nome] !== null) tirar(v[nome], resto);
}

interface Leitura {
  arquivo: string;
  /** A função de verdade; o que ela devolve é o que chega à tela. */
  ler(v: never): unknown;
  /** O que a tela não lê de propósito, e por quê. */
  naoUsa?: Record<string, string>;
  /** Sem estes a resposta não serve, e o app diz que não entendeu. O servidor sempre os mandou. */
  exige?: string[];
}

async function resultado(l: Leitura, v: unknown): Promise<{ sai: string; quebrou: boolean }> {
  try {
    return { sai: JSON.stringify(await l.ler(v as never)) ?? '', quebrou: false };
  } catch (e) {
    return { sai: `erro: ${(e as Error).message}`, quebrou: true };
  }
}

// ---------- o servidor de mentira ----------

type Pedido = { rota: string; corpo?: object };

const montados: Servidor[] = [];
after(() => montados.forEach(s => s.parar())); // um prazo que sobre seguraria o fim do teste

/** Um Servidor sem rede: guarda o que ele pede e responde pelos arquivos do contrato. */
function montar(respostas: Record<string, unknown> = {}) {
  const pedidos: Pedido[] = [];
  const abas: { id: string; titulo: string; missao: number }[] = [];
  const processos: unknown[][] = [];
  const escritos: unknown[][] = [];
  const relidos: string[] = [];
  const pedir = async <T>(rota: string, corpo?: object): Promise<T> => {
    const base = rota.split('?')[0];
    if (corpo) pedidos.push({ rota: base, corpo: JSON.parse(JSON.stringify(corpo)) as object });
    else relidos.push(base);
    return (respostas[base] ?? {}) as T;
  };
  const s = new Servidor({
    ...{ porta: 0, ws: WS, subir: async () => {}, reservaMs: 86_400_000, juntarMs: 0 },
    ptys: {
      abrir: (...a: unknown[]) => (processos.push([...a.slice(0, 6), (a[6] as NodeJS.ProcessEnv).COR]), 4321),
      escrever: (...a: unknown[]) => void escritos.push(a),
      saida: () => undefined,
      vivos: () => [],
      fechar: () => {},
    } as never,
    aba: (id, titulo, missao) => void abas.push({ id, titulo, missao }),
    aviso: () => {},
    estado: () => {},
    falhas: new Falhas(() => {}),
    erro: () => {},
    uso: () => void relidos.push('uso'),
  });
  s.pedir = pedir;
  const dentro = s as unknown as { assinado: boolean; evento(json: string): void };
  montados.push(s);
  dentro.assinado = true; // a assinatura é por HTTP: servidor.test.ts
  return {
    s,
    pedir,
    pedidos,
    abas,
    processos,
    escritos,
    relidos,
    evento: (e: object) => dentro.evento(JSON.stringify(e)),
  };
}

/** Abre a aba que o app pediu, e diz com que processo, e a quem o olá foi. */
async function abertura(m: ReturnType<typeof montar>) {
  await assentar();
  const [aba] = m.abas;
  if (!aba) throw new Error('não pediu a aba');
  await m.s.abrirPty(aba.id, 80, 24);
  m.s.parar();
  return [aba, m.processos, m.pedidos.filter(p => p.rota === '/interno/ola')];
}

async function abrirIa(tipo: PedidoIa['tipo'], resposta: unknown) {
  const saiu: unknown[] = [];
  const c = new ConfigServidor({
    pedir: (async (rota: string) => (rota === '/api/config' ? (saiu.push('releu a config'), {}) : resposta)) as never,
    projeto: () => 'C:\\Projetos\\loja',
    chegou: () => {},
    erro: e => void saiu.push(e.message),
  });
  const modo = await c.modoAvulso({ tipo, modelo: '', effort: '' }, true, { dasContas });
  await assentar();
  return [modo, saiu];
}

const lerLista = (respostas: Json) =>
  new Promise(
    ok => void workflows({ pedir: montar(respostas).pedir, ws: () => WS }, (_n, r) => ok(r))(1, { tipo: 'ler' }),
  );

/** A pasta das contas nos exemplos. */
const dasContas = 'C:\\contas';
const SO_COMANDOS = 'a tela mostra o código; isto é do missao.md e dos comandos do nucleo';
const naLista = { formato: 'o formato do arquivo é assunto do servidor' };
const prefixar = (p: string, o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}${k}`, v]));
const DO_WORKFLOW = {
  ...prefixar('workflow.', naLista),
  'workflow.nome': 'vale o nome do item, que existe também no arquivo estragado',
  arquivo: 'a tela diz a origem, e não o caminho',
};

const LEITURAS: Leitura[] = [
  {
    arquivo: 'arvore',
    ler: (a: Arvore) => estadoTela(a, 3),
    naoUsa: prefixar('missoes[].', {
      estado: 'a tela só separa as arquivadas, e para isso usa arquivada_em',
      'agentes[].nome': SO_COMANDOS,
      'agentes[].terminal': SO_COMANDOS,
      'agentes[].sessao_nome': 'o nome da sessão chega no evento "abrir"',
      'agentes[].pid': 'quem sabe do processo é o app, que o abriu',
      'tasks[].nome': SO_COMANDOS,
      'tasks[].pedido': SO_COMANDOS,
      'tasks[].motivo': 'o exemplo não tem quem falhou ao abrir; o sino o lê por estadoTela (agentes.test.ts)',
    }),
    exige: [
      ...['ws', 'missoes', 'missoes[].agentes', 'missoes[].tasks'],
      ...['missoes[].frentes[].nome', 'missoes[].frentes[].etapas[].nome', 'missoes[].perguntas[].texto'],
    ],
  },
  {
    arquivo: 'projetos',
    ler: projetosDoServidor,
    naoUsa: { 'itens[].aberto': 'é o carregado no servidor; a aba é do app' },
    exige: ['itens'],
  },
  {
    arquivo: 'projeto-conferido',
    ler: pastaConferida,
    naoUsa: {
      era: 'o servidor acerta a pasta sozinho ao abrir',
      existe: 'a recusa já diz, em frase',
      motivo: 'a recusa já diz, em frase',
      instalado: 'a lista do que vai ser gravado já diz',
    },
    exige: ['caminho', 'grava', 'grava[].arquivo', 'grava[].como'],
  },
  { arquivo: 'projeto-aberto', ler: projetoAberto, exige: ['ws', 'caminho'] },
  { arquivo: 'uso', ler: usoTela, exige: ['ligado', 'ias'] },
  { arquivo: 'decisor', ler: servicosRecebidos, exige: ['servicos'] },
  { arquivo: 'extras', ler: extrasRecebidos, exige: ['itens'] },
  { arquivo: 'mensagens', ler: mensagensRecebidas, exige: ['itens', 'max_texto'] },
  { arquivo: 'voz', ler: chaveRecebida },
  { arquivo: 'cobranca', ler: arquivosCobranca, exige: ['achados', 'nao_lidos'] },
  {
    arquivo: 'evento-navegador',
    ler: async v => {
      const fez: unknown[] = [];
      const p = new PedidosNavegador({
        freio: new Freio(),
        fazer: async (quem, acao, args) => (fez.push(quem, acao, args), {}),
      });
      p.ligar(async r => fez.push(r));
      fez.push(p.evento(v));
      await assentar();
      return fez;
    },
    naoUsa: { ws: 'o servidor só o manda à ligação do projeto, e o servidor.ts confere' },
  },
  { arquivo: 'abrir-claude', ler: v => abrirIa('claude', v) },
  { arquivo: 'abrir-outra', ler: v => abrirIa('codex', v) },
  {
    arquivo: 'modelos',
    ler: async v => {
      const saiu: unknown[] = [];
      const { pedir } = montar({ '/api/ia/claude/modelos/atualizar': v });
      const servidor = { pedir, lerConfig: async () => {} };
      const responder = (_n: number, r: unknown) => void saiu.push(r);
      const nada = async () => '';
      await paginaIas({ servidor, responder, comando: async () => {}, abrirPasta: nada, buscar: nada })(1, {
        tipo: 'atualizar-modelos',
      });
      return saiu;
    },
    naoUsa: Object.fromEntries(
      [...campos(contrato('modelos'))].filter(c => /^modelos\b/.test(c)).map(c => [c, 'a lista chega pela config']),
    ),
  },
  {
    arquivo: 'workflows',
    ler: v => lerLista({ '/api/workflows': v, '/api/workflows/propostas': { itens: [] } }),
    naoUsa: prefixar('itens[].', DO_WORKFLOW),
  },
  {
    arquivo: 'propostas',
    ler: v => listaRecebida({ itens: [] }, v),
    naoUsa: prefixar('itens[].', DO_WORKFLOW),
    exige: ['itens'],
  },
  { arquivo: 'workflow-copias', ler: copiasDoWorkflow },
  {
    arquivo: 'recusa-workflow',
    ler: (v: { problemas: unknown }) => problemas(v.problemas),
    naoUsa: { erro: 'é a frase da recusa, igual em toda rota: o teste dela é o da "recusa"' },
  },
  {
    arquivo: 'times',
    ler: timesRecebidos,
    naoUsa: Object.fromEntries(
      ['itens[].', 'propostas[].', 'exemplo.'].map(p => [
        `${p}${p === 'exemplo.' ? '' : 'time.'}formato`,
        'o formato do arquivo é assunto do servidor',
      ]),
    ),
    exige: ['itens'],
  },
  {
    arquivo: 'time-de-missao',
    ler: timeDaMissaoRecebido,
    naoUsa: { 'time.formato': 'o formato do arquivo é assunto do servidor' },
  },
  {
    arquivo: 'recusa-time',
    ler: lugarDoErro,
    naoUsa: { erro: 'é a frase da recusa, igual em toda rota: o teste dela é o da "recusa"' },
  },
  {
    arquivo: 'recusa-membro',
    ler: membroDaRecusa,
    naoUsa: { erro: 'é a frase da recusa, igual em toda rota: o teste dela é o da "recusa"' },
  },
  { arquivo: 'recusa', ler: recusada },
  // o "erro_log" é o que vai ao app.log no lugar do "erro", que leva o nome da conta
  {
    arquivo: 'recusa-conta',
    exige: ['corpo'], // toda resposta tem corpo
    ler: async (v: RecusaDaConta) => [await claudeRecusado(v), noLog(new ErroHttp(v.status, v.corpo.erro, v.corpo))],
  },
  {
    arquivo: 'recusa-tirar',
    ler: (v: { status: number; corpo?: { erro?: string } }) => {
      const e = new ErroHttp(v.status, v.corpo?.erro ?? '', v.corpo);
      return [e.status, e.message, agentesAbertos(e.corpo)];
    },
  },
  {
    arquivo: 'orquestrador',
    ler: async (v: { ws?: string }) => {
      if (!v.ws) throw new Error('sem o projeto, o app não sabe de quem é o painel'); // ele falharia fora do alcance daqui
      const m = montar({ '/api/orquestrador': v });
      await m.s.abrirMissao('M3');
      return abertura(m);
    },
    naoUsa: {
      slug: 'é do lançador, na linha de comando',
      codigo: 'o nome da sessão já o traz',
      nome: 'o nome da sessão já o traz',
      dir: 'é do lançador, na linha de comando',
    },
    exige: ['ws', 'comando'],
  },
  {
    // o pedido da partida que achou o orquestrador pausado: a missão é mostrada e nada abre
    arquivo: 'orquestrador-pausado',
    ler: async (v: { pausado?: boolean }) => {
      if (!v.pausado) throw new Error('sem ele, a tela procuraria um comando que não veio'); // fora do alcance daqui
      const vistos: unknown[] = [];
      const m = montar({ '/api/orquestrador': v, '/api/arvore': contrato('arvore') });
      const dentro = m.s as unknown as { o: { estado(e: unknown): void } };
      dentro.o.estado = e => void vistos.push(e);
      await m.s.abrirMissao('M3');
      await assentar();
      m.s.parar();
      return [m.abas, vistos];
    },
    naoUsa: { ws: 'ao mostrar a missão, o projeto vem da árvore' },
    exige: ['pausado'],
  },
  {
    arquivo: 'evento-abrir',
    ler: v => {
      const m = montar();
      m.evento(v);
      return abertura(m);
    },
    exige: ['tipo', 'ws', 'comando'],
  },
];

/** A recusa como sai do pedido de verdade, por HTTP. */
async function recusada(v: object) {
  const srv = http.createServer((_req, res) => void res.writeHead(400).end(JSON.stringify(v)));
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    const { port: porta } = srv.address() as AddressInfo;
    const servidor = {
      pedir: ((rota: string, corpo?: object) => pedirHttp({ porta }, rota, corpo, 5000)) as Servidor['pedir'],
      lerConfig: async () => {},
    };
    let saiu: unknown;
    const nada = async () => '';
    await paginaIas({
      ...{ servidor, comando: async () => {}, abrirPasta: nada, buscar: nada },
      responder: (_n, r) => void (saiu = r),
    })(1, { tipo: 'modelos', mudanca: { padrao: 'x' } });
    return saiu;
  } finally {
    await new Promise(ok => srv.close(ok));
  }
}

interface RecusaDaConta {
  status: number;
  corpo: { erro: string };
}
/** O Claude avulso quando a conta do projeto não serve: como abriria, ou por que não abre. */
async function claudeRecusado({ status, corpo }: RecusaDaConta) {
  const c = new ConfigServidor({
    pedir: () => Promise.reject(new ErroHttp(status, corpo.erro)),
    projeto: () => 'C:\\Projetos\\loja',
    chegou: () => {},
    erro: () => {},
  });
  return c.modoAvulso({ tipo: 'claude', modelo: '', effort: '' }, true).then(
    abre => ({ abre }),
    (e: Error) => ({ naoAbre: e.message }),
  );
}

test('contrato: com a conta do projeto recusada, o Claude avulso não abre na do programa, e o orquestrador diz o motivo', async () => {
  const recusa = contrato<RecusaDaConta>('recusa-conta');
  const { erro } = recusa.corpo;
  assert.match(erro, /^A conta Pessoal está sem login\. Entre em /);
  assert.deepEqual(await claudeRecusado(recusa), { naoAbre: erro });
  const { motivo } = motivoDaRecusa(new ErroHttp(recusa.status, erro), true);
  assert.equal(motivo, `O servidor recusou: ${erro}`); // sem dobrar o ponto
});

for (const l of LEITURAS)
  test(`contrato: a tela lê cada campo de ${l.arquivo}.json`, async t => {
    t.mock.method(console, 'error', () => {});
    const { naoUsa = {}, exige = [] } = l;
    const inteiro = await resultado(l, contrato(l.arquivo));
    assert.ok(!inteiro.quebrou, `a tela não leu ${l.arquivo}.json: ${inteiro.sai}`);
    const todos = [...campos(contrato(l.arquivo))];
    const erros: string[] = [];
    for (const campo of todos) {
      const v = contrato(l.arquivo);
      tirar(v, campo);
      const sem = await resultado(l, v);
      if (sem.sai === inteiro.sai && !naoUsa[campo])
        erros.push(
          `o servidor manda "${campo}", e o app não o lê. Trocou de nome num dos lados? Acerte quem lê ${l.arquivo}.json. ` +
            'Se a tela não precisa dele, ponha-o em naoUsa (contrato.test.ts), com o motivo.',
        );
      if (sem.sai !== inteiro.sai && naoUsa[campo])
        erros.push(`"${campo}" está em naoUsa, mas o app o lê: tire-o de lá.`);
      if (sem.quebrou && !exige.includes(campo))
        erros.push(
          `sem "${campo}", que um servidor antigo pode não mandar, o app quebra: ${sem.sai}. Leia-o com um padrão.`,
        );
      if (!sem.quebrou && exige.includes(campo))
        erros.push(`"${campo}" está em exige, mas o app vive sem ele: tire-o de lá.`);
    }
    for (const campo of [...Object.keys(naoUsa), ...exige])
      if (!todos.includes(campo))
        erros.push(`o servidor não manda mais "${campo}": tire-o da lista em contrato.test.ts.`);
    assert.deepEqual(erros, []);

    // servidor antigo: só com o que nunca faltou
    const v = contrato(l.arquivo);
    const listas = todos.filter(c => todos.some(x => x.startsWith(`${c}[]`) || x.startsWith(`${c}.`)));
    for (const campo of todos) if (!exige.includes(campo) && !listas.includes(campo)) tirar(v, campo);
    const antigo = await resultado(l, v);
    assert.ok(!antigo.quebrou, `sem nenhum dos campos opcionais, o app quebra em ${l.arquivo}.json: ${antigo.sai}`);
  });

test('contrato: a árvore de um servidor antigo vira a mesma tela, sem o que ele não sabia', () => {
  const a = contrato<Arvore>('arvore');
  const base = ['id', 'codigo', 'papel', 'estado', 'task'];
  for (const m of a.missoes) {
    m.agentes = m.agentes.map(x => Object.fromEntries(Object.entries(x).filter(([k]) => base.includes(k)))) as never;
    m.tasks = m.tasks.map(({ codigo, estado }) => ({ codigo, estado }));
    delete m.frentes;
    delete m.perguntas;
    delete m.arquivada_em;
  }
  const [m] = estadoTela(a, 3).missoes;
  assert.deepEqual([m.atual, m.aberta, m.frentes, m.perguntas], [true, true, [], []]);
  const { id, ...a3 } = m.agentes[2];
  assert.equal(id, idPainel(WS, 3));
  assert.deepEqual(a3, {
    ...{ pai: null, codigo: 'A3', papel: 'ajudante', situacao: 'travou', precisa: true, pergunta: '', desde: '' },
    ...{
      resumo: '',
      prova: null,
      fechado: false,
      task: '001-a',
      modelo: '',
      effort: '',
      anterior: false,
      reaberto: false,
    },
  });
});

test('contrato: os valores chegam ao lugar certo da tela', () => {
  const [m] = estadoTela(contrato<Arvore>('arvore'), 3).missoes;
  const de = (codigo: string) => m.agentes.find(a => a.codigo === codigo)!;
  const a3 = de('A3');
  assert.deepEqual(
    [a3.situacao, a3.modelo, a3.effort, a3.resumo, a3.prova, a3.pasta, a3.pai],
    [
      'travou',
      'opus',
      'high',
      'Qual mês?',
      { passaram: 3, falharam: 2, ressalva: true },
      'C:\\copias\\a',
      idPainel(WS, 2),
    ],
  );
  assert.deepEqual(de('A4').fila, {
    ...{ posicao: 2, motivo: 'limite_codex', demorou: true, volta: '2026-01-02T11:00:00Z' },
    porque: 'não cabe no Codex agora',
  });
  assert.deepEqual([de('A5').naoAbriu, de('A5').situacao, de('A6').fechado], ['dono', 'encerrado', true]);
  assert.deepEqual(
    [de('A15').situacao, de('A15').pausado],
    ['encerrado', { desde: '2026-01-02T11:00:00Z', falha: 'não ficou pronto a tempo', avisos: 2 }],
  );
  assert.deepEqual(de('A7').limite, { situacao: 'esperando', volta: '2026-01-02T11:00:00Z', sozinho: true });
  // cada parada pelo limite tem a frase dela: um nome trocado no servidor cairia na frase genérica
  const frases = ['A8', 'A9', 'A10'].map(c => de(c).pergunta);
  assert.match(frases.join('\n'), /Aperte Enter[^\n]*\n[^\n]*desistiu[^\n]*\n[^\n]*cancelada/);
  assert.deepEqual([de('A11').pergunta, de('A12').situacao, de('O2').parado], ['Posso apagar?', 'abrindo', true]);
  assert.deepEqual(
    m.frentes[0].etapas.map(e => e.situacao),
    ['a fazer', 'andando', 'travou', 'esperando você', 'conferir', 'feita', 'cancelada'],
  );
  assert.deepEqual(m.perguntas[1], {
    ...{ codigo: 'P2', texto: 'Azul?', vence: '', por: 'prazo', soDono: true, naoVista: true, resposta: 'azul' },
  });

  const [claude, codex] = usoTela(contrato('uso')).ias;
  assert.deepEqual(claude.janelas, [{ nome: '5 horas', grupo: 'Opus', usado: 42.5, volta: '2026-01-02T10:30:00Z' }]);
  assert.deepEqual([claude.usoPago, claude.velha, claude.teto5h, claude.tetoSemana], [true, true, 70, 75]);
  assert.deepEqual([codex.ausente, codex.semLeitura], [true, 'não está conectado']);
  const [outra] = usoTela(contrato('uso')).contas!;
  assert.deepEqual(
    [outra.ia, outra.conta, outra.janelas[0].usado, outra.teto5h],
    ['claude', 'claude-2-7f3a', 12.5, 50],
  );

  const [loja, site] = projetosDoServidor(contrato('projetos'));
  assert.deepEqual([loja.pasta, loja.contas], ['', { vivos: 4, trabalham: 2, precisam: 1, parados: 1 }]);
  assert.deepEqual([site.pasta, site.contas, site.erro], ['sem_acesso', null, 'não li']);

  const [chave, naoLido] = arquivosCobranca(contrato('cobranca'));
  assert.deepEqual([chave.tipos, chave.valem, chave.de], [['chave'], ['ANTHROPIC_API_KEY'], 'projeto']);
  assert.deepEqual([naoLido.ia, naoLido.de, naoLido.semLer], ['codex', 'pessoa', 'está na rede: não li']);
});

// ---------- o que passa direto, só com o tipo ----------

/** Os campos de uma interface, pelo texto dela: o que o app não confere ao receber só existe no tipo. */
function doTipo(arquivo: string, nome: string): string[] {
  const texto = fs.readFileSync(path.join(FONTE, arquivo), 'utf8').replace(/\r/g, '');
  const corpo = new RegExp(`^export interface ${nome} \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(texto)?.[1];
  assert.ok(corpo, `não achei a interface ${nome} em app\\src\\${arquivo}`);
  return [...corpo.matchAll(/^ {2}(\w+)\??:/gm)].map(m => m[1]).sort();
}

test('contrato: a config, os modelos e a prova têm no app os mesmos campos que no servidor', () => {
  const config = contrato('config');
  const [missao] = contrato<Arvore>('arvore').missoes;
  const modelos = config.claude_modelos as { lista: object[] };
  const pares: [string, string, object][] = [
    ['comum/config.ts', 'Config', config],
    ['comum/config.ts', 'ContaIa', (config.contas as { claude: object[] }).claude[0]],
    ['comum/ia-claude.ts', 'ModelosClaude', modelos],
    ['comum/ia-claude.ts', 'ModeloClaude', modelos.lista[0]],
    ['comum/estado.ts', 'ProvaTela', missao.tasks[0].prova!],
    ['comum/decisor.ts', 'ServicoDecisor', contrato<{ servicos: object[] }>('decisor').servicos[1]],
    ['comum/voz.ts', 'ChaveVoz', contrato('voz')],
    ['comum/mensagens.ts', 'Mensagens', contrato('mensagens')],
    ['comum/mensagens.ts', 'MensagemAuto', contrato<Mensagens>('mensagens').itens[0]],
    ['comum/mensagens.ts', 'TextoMensagem', contrato<Mensagens>('mensagens').itens[0].textos[0]],
    ['comum/mensagens.ts', 'PedacoMensagem', contrato<Mensagens>('mensagens').itens[0].textos[0].pedacos[0]],
    ['comum/estado.ts', 'PodePausar', contrato('pode-pausar')],
    ['comum/extras.ts', 'ItemExtra', contrato<{ itens: object[] }>('extras').itens[0]],
  ];
  for (const [arquivo, nome, doServidor] of pares) {
    const app = doTipo(arquivo, nome);
    const servidor = Object.keys(doServidor);
    const falta = servidor.filter(c => !app.includes(c));
    const sobra = app.filter(c => !servidor.includes(c));
    assert.deepEqual(
      { falta, sobra },
      { falta: [], sobra: [] },
      `${nome}, em app\\src\\${arquivo}: "falta" são os campos que o servidor manda e o tipo não tem; "sobra", os que o tipo tem e o servidor não manda. Acerte o nome num dos lados.`,
    );
  }
  assert.deepEqual(Object.keys(config).filter(c => /_modelos$/.test(c)).length, 3);
});

// ---------- os pedidos ----------

/** O que o app manda e o servidor não lê, por rota. */
const SOBRAM: Record<string, string> = {};
/** O que o servidor lê e o app não manda. */
const NAO_MANDA: Record<string, string> = {
  '/api/orquestrador modelo': 'é da linha de comando',
  '/api/orquestrador effort': 'é da linha de comando',
  '/interno/ola vez': 'é do script do Windows Terminal',
  '/api/renomear missao': 'o app só renomeia a missão, e ela vai em alvo',
  '/api/tabela padrao.cli': 'passa como veio',
  '/api/tabela padrao.conta': 'passa como veio',
  '/api/tabela padrao.agente': 'passa como veio',
  '/api/tabela linhas[].cli': 'passa como veio',
  '/api/tabela linhas[].conta': 'passa como veio',
  '/api/tabela linhas[].agente': 'passa como veio',
  '/api/workflows workflow.formato': 'o servidor o escreve',
  '/api/voz/transcrever vocabulario': 'vale o das Configurações',
  '/api/times time.formato': 'o servidor o escreve',
};
const NAO_CHAMA: Record<string, string> = {
  '/api/uso/vivo': 'quem chama é o comando nucleo, na linha de estado do Claude',
  '/interno/recarregar': 'é do dev.ps1',
  '/api/agente/pausar': 'a tela ainda não tem',
  '/api/agente/continuar': 'a tela ainda não tem',
  '/api/memoria/copiar': 'a tela ainda não tem',
  '/api/memoria/restaurar': 'a tela ainda não tem',
  '/api/memoria/apagar': 'a tela ainda não tem',
};

/** Faz o app mandar tudo o que ele manda, pelas funções de verdade. */
async function todosOsPedidos(t: TestContext): Promise<Pedido[]> {
  const pasta = contrato('projeto-conferido');
  const m = montar({
    '/api/orquestrador': contrato('orquestrador'),
    '/api/arvore': contrato('arvore'),
    '/api/projetos': contrato('projetos'),
    '/api/projeto': { ...pasta, ws: '', recusa: '' },
    '/api/projeto/abrir': contrato('projeto-aberto'),
    '/api/ia/claude/abrir': contrato('abrir-claude'),
    '/api/ia/codex/abrir': contrato('abrir-outra'),
    '/api/ia/antigravity/abrir': { ...contrato<object>('abrir-outra'), env: undefined }, // só tem uma conta
    '/api/uso/ler': contrato('uso'),
    '/api/agente/recomecar': { estado: 'vivo' },
  });
  const { s, pedir } = m;
  const servidor = s as Servidor;

  await s.partir('C:\\Projetos\\loja', 'M3', true, true);
  await abertura({ ...m, s: Object.assign(Object.create(s), { parar() {} }) as Servidor });
  await s.saiu(m.abas[0].id, 1); // caiu ao abrir
  await s.partir('C:\\Projetos\\loja', 'M3', true); // a partida comum, que não tira ninguém da pausa
  await s.criarMissao('Vendas', 'somar');
  const id = idPainel(WS, 3);
  await s.reabrir(id);
  await s.fechar(id);
  await s.abrirAgora(id);
  await s.mudarConfig(validar('config-mudar', [{ claude_verbose: true }])[0]);
  for (const tipo of ['claude', 'codex', 'antigravity'] as const)
    await s.modoAvulso({ tipo, modelo: 'opus', effort: 'high' }, true, { dasContas });

  const comCodex = { servidor, caminho: pasta.caminho, avulsos: { codexAbertos: () => [1234] } };
  await Projeto.prototype['contarCodex'].call(comCodex as unknown as Projeto);

  const nada = async () => '';
  // um avulso na conta: é por ele que o app pergunta o que mais há, antes de tirar
  const avulso = { ws: WS, id: 'v1', nome: 'Claude 1', fechar: async () => {} };
  const ias = paginaIas({
    ...{ servidor, responder: () => {}, comando: async () => {}, abrirPasta: nada, buscar: nada },
    abertosNaConta: () => [avulso],
  });
  for (const ia of ['claude', 'codex', 'antigravity']) {
    const mudanca = { ordem: ['opus'], padrao: 'opus', modelo: 'opus', effort: 'high', fora: false };
    await ias(...validar('ia-claude', [1, { ia, tipo: 'modelos', mudanca }]));
    await ias(...validar('ia-claude', [1, { ia, tipo: 'atualizar-modelos' }]));
  }
  await ias(...validar('ia-claude', [1, { tipo: 'adicionar-modelo', id: 'claude-x-1' }]));
  const conta = 'claude-2-7f3a';
  for (const mudanca of [
    { fazer: 'adicionar', nome: 'Pessoal', levar: true },
    { fazer: 'levar', conta, gravar: true, trocar: ['CLAUDE.md'] },
    { fazer: 'renomear', conta, nome: 'Casa' },
    { fazer: 'tirar', conta },
    {
      fazer: 'tirar',
      conta,
      fechar: [
        { ws: WS, id: 'v1' },
        { ws: WS, id: idPainel(WS, 3), agente: 3 },
      ],
    },
    { fazer: 'voltar', conta },
    { fazer: 'padrao', conta },
    { fazer: 'tetos', conta, teto_5h_pct: 50, teto_semana_pct: 0 },
    { fazer: 'projeto', projeto: 'C:\\Projetos\\loja', conta },
    { fazer: 'ligar', ligado: true },
  ])
    await ias(...validar('ia-claude', [1, { tipo: 'contas', mudanca }]));

  const wf = workflows(servidor, () => {});
  const alvo = { origem: 'dono', nome: 'Vendas', versao: 'abc' };
  const { entrega, perguntas, passos } = listaRecebida(contrato('workflows'), { itens: [] }).itens[0];
  for (const p of [
    { ...alvo, tipo: 'gravar', texto: 'nome: Vendas' },
    { ...alvo, tipo: 'gravar', workflow: { nome: 'Vendas', entrega, perguntas, passos } },
    { ...alvo, tipo: 'apagar' },
    { ...alvo, tipo: 'desfazer', id: '20260102' },
    { ...alvo, tipo: 'proposta', versaoAtual: 'def', ok: true, resposta: 'pode' },
    { tipo: 'pergunta', missao: 'M3', codigo: 'P1', ok: true, resposta: 'pode' },
  ])
    await wf(...validar('workflows', [1, p]));

  const dosTimes = times(servidor, () => {});
  const { chave, versao, time } = timesRecebidos(contrato('times')).itens[0];
  for (const p of [
    { tipo: 'gravar', chave, versao, time },
    { tipo: 'apagar', chave, versao },
    { tipo: 'desfazer', chave, versao },
    { tipo: 'proposta', chave, versao, versaoAtual: 'def456', ok: true, resposta: 'pode' },
    { tipo: 'ler' },
    { tipo: 'de-missao', missao: 'M3' },
  ])
    await dosTimes(...validar('times', [1, p]));
  const { orquestrador, membros } = time;
  const desta = validar('missao-criar-time', [1, 'Vendas', 'somar', { chave, versao, orquestrador, membros }]);
  await comecarComTime(servidor, () => {})(...desta);
  await chamarMembro(servidor, () => {})(...validar('membro-chamar', [1, 'M1', 'Conferência']));

  const linha = { id: 'a', titulo: 't', descricao: 'd', nao_e: 'n', exemplos: ['e'], skills: ['s'] };
  const deQuem = { modelo: 'opus', effort: 'high', no_teto: { modelo: 'gpt', effort: 'low' } };
  const naTabela = { versao: 1, padrao: { ...deQuem, skills: ['s'] }, linhas: [{ ...linha, ...deQuem }] };
  await tabela(servidor, () => {})(validar('tabela', [{ tipo: 'salvar', tabela: naTabela }])[0]);
  await tabela(servidor, () => {})(validar('tabela', [{ tipo: 'desfazer', versao: 1, id: '20260102' }])[0]);

  await mensagens(servidor, () => {})();
  const jev = decisor(servidor, () => {});
  for (const tipo of ['gravar', 'testar', 'apagar'])
    await jev(...validar('decisor', [{ tipo, servico: 'typesafe', chave: 'sk-de-mentira-0123456789' }]));

  const doClaude = extras(servidor, () => {});
  for (const campo of ['ligado', 'todo_ajudante'])
    await doClaude(...validar('extras', [{ tipo: 'mudar', item: 'mcp', nome: 'notas', campo, valor: false }]));

  const fala = voz(
    servidor,
    () => {},
    () => {},
  );
  for (const tipo of ['gravar', 'testar', 'apagar'])
    await fala(...validar('voz', [{ tipo, chave: 'gsk_de-mentira-0123456789' }]));
  await transcrever(servidor, () => {})(...validar('voz-fala', [1, { audio: new Uint8Array([1]), ms: 900 }]));

  const nav = new PedidosNavegador({
    freio: new Freio(),
    fazer: async (_quem, acao) => {
      if (acao === 'ler') throw new Recusa('não há página');
      return { texto: 'a', pagina: 'b', imagem: 'Yw==' };
    },
  });
  nav.ligar(r => pedir('/api/navegador/resposta', r));
  for (const acao of ['foto', 'ler']) nav.evento({ tipo: 'navegador', agente: 3, pedido: { n: 1, acao } });
  await assentar();

  await arquivador(servidor, () => {})('M3', true);
  await limites(servidor, { uso: () => {}, erro: () => {} }).atualizar();
  await memoria(servidor, { estado: () => {}, abrir: nada, erro: () => {} })('tentar');
  const ptys = { escrever: () => {}, vivos: () => [], saida: () => undefined };
  await new Conversa({ ptys, servidor, enviar: () => {} }).renomear('M3', 'Vendas');

  const estado = estadoTela(contrato<Arvore>('arvore'), 3);
  const escrevendo = new Escrevendo({ terminal: () => 'sim', servidor });
  escrevendo.estado(estado);
  escrevendo.tocou(idPainel(WS, 2));
  const avulsos = { de: () => undefined, recomecar: async () => {} };
  await new Recomeco({ servidor, avulsos, ptys, caiu() {}, mostrarSaida() {}, erro() {} }).pedir(id);

  await pelosProjetos(t, pedir);
  await s.encerrar();
  return m.pedidos;
}

/** A Home: abrir, gravar numa pasta nova, procurar, tirar da lista e fechar. */
async function pelosProjetos(t: TestContext, pedir: Servidor['pedir']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrato-'));
  t.after(() => apagarPasta(dir));
  const home = paginaFalsa();
  const p = new Projetos({
    servidor: { pedir, conectar: async () => {}, encerrar: async () => {}, parar: () => {} },
    home: home.pagina,
    abas: new Abas(path.join(dir, 'abas.json')),
    escolherPasta: async () => 'C:\\Projetos\\nova',
    criar: x =>
      ({
        ...x,
        pagina: paginaFalsa().pagina,
        partir: async () => {},
        vivos: () => [],
        avulsosVivos: () => 0,
        parar: () => {},
        encerrar: async () => {},
      }) as unknown as Projeto,
    mostrar: () => {},
    destruir: () => {},
    pausaMs: 1,
  });
  home.tela('projeto-procurar', WS);
  await assentar();
  home.tela('projeto-esquecer', WS);
  await assentar();
  home.tela('projeto-escolher');
  await assentar();
  home.tela('projeto-gravar', 1);
  await assentar();
  home.tela('projeto-fechar', WS, 'perguntar');
  await assentar();
  home.tela('projeto-fechar', WS, 'encerrar'); // o projeto do contrato tem gente trabalhando: há a pergunta
  await assentar();
  home.tela('projeto-ir', WS);
  await assentar();
  await p.sair();
}

const nomeDoTipo = { string: 'texto', number: 'número', boolean: 'sim ou não' } as Record<string, string>;

/** Os campos do corpo que o servidor não lê, ou lê com outro tipo. Anota em mandou os que ele lê. */
function sobras(v: unknown, le: unknown, caminho: string, mandou: Set<string>): string[] {
  if (Array.isArray(le))
    return Array.isArray(v) ? v.flatMap(x => sobras(x, le[0], `${caminho}[]`, mandou)) : [`${caminho} (não é lista)`];
  if (objeto(le)) {
    if (!objeto(v)) return [`${caminho} (não é objeto)`];
    return Object.entries(v).flatMap(([k, x]) => {
      const c = caminho ? `${caminho}.${k}` : k;
      if (!(k in le)) return [c];
      mandou.add(c);
      return sobras(x, le[k], c, mandou);
    });
  }
  return nomeDoTipo[typeof v] === le
    ? []
    : [`${caminho} (o app manda ${nomeDoTipo[typeof v] ?? typeof v}; o servidor lê ${le})`];
}

test('contrato: o servidor lê tudo o que a tela manda', async t => {
  t.mock.method(console, 'error', () => {});
  const servidor = contrato<Record<string, unknown>>('pedidos');
  const pedidos = await todosOsPedidos(t);
  const erros: string[] = [];
  const mandou = new Map<string, Set<string>>(); // por formato: rotas irmãs leem o mesmo corpo, e cada uma usa uma parte
  const sobrou = new Set<string>();
  for (const { rota, corpo } of pedidos) {
    const le = servidor[rota];
    if (le === undefined) erros.push(`${rota}: o app chama, e o servidor não tem essa rota.`);
    if (le === undefined || le === 'campos livres') continue; // a config: o teste dela é o dos campos
    const formato = JSON.stringify(le);
    if (!mandou.has(formato)) mandou.set(formato, new Set());
    for (const c of sobras(corpo, le === 'nada' ? {} : le, '', mandou.get(formato)!)) {
      sobrou.add(`${rota} ${c}`);
      if (!SOBRAM[`${rota} ${c}`])
        erros.push(
          `${rota}: a tela manda "${c}", e o servidor não o lê assim. Trocou de nome ou de tipo num dos lados?`,
        );
    }
  }
  const chamadas = new Set(pedidos.map(p => p.rota));
  for (const rota of Object.keys(servidor))
    if (chamadas.has(rota) === !!NAO_CHAMA[rota])
      erros.push(
        chamadas.has(rota)
          ? `${rota} está em NAO_CHAMA, mas o app a chama: tire-a de lá.`
          : `${rota}: o servidor tem a rota, e nenhum pedido deste teste passou por ela. Ponha-o em todosOsPedidos ou, se o app não a chama, em NAO_CHAMA.`,
      );
  const naoManda = new Set<string>();
  for (const [formato, foram] of mandou) {
    const rota = Object.keys(servidor).find(r => JSON.stringify(servidor[r]) === formato)!;
    for (const c of campos(servidor[rota]))
      if (!foram.has(c)) {
        naoManda.add(`${rota} ${c}`);
        if (!NAO_MANDA[`${rota} ${c}`])
          erros.push(
            `${rota}: o servidor lê "${c}", e a tela não o manda. Trocou de nome num dos lados? Se é assim mesmo, ponha-o em NAO_MANDA, com o motivo.`,
          );
      }
  }
  for (const c of Object.keys(SOBRAM)) if (!sobrou.has(c)) erros.push(`"${c}" não sobra mais: tire-o de SOBRAM.`);
  for (const c of Object.keys(NAO_MANDA)) if (!naoManda.has(c)) erros.push(`"${c}": tire-o de NAO_MANDA.`);
  assert.deepEqual(erros, []);
});

// ---------- os eventos ----------

test('contrato: os eventos que o app trata são publicados pelo servidor, e fazem o que devem', async t => {
  t.mock.method(console, 'error', () => {});
  const publicados = contrato<string[]>('eventos');
  const fonte = fs.readFileSync(path.join(FONTE, 'main/servidor.ts'), 'utf8');
  const trata = new Set([...fonte.matchAll(/\be\.tipo === '(\w+)'/g)].map(m => m[1]));
  assert.ok(trata.size >= 6, 'não achei em main\\servidor.ts os tipos de evento que ele trata (e.tipo === ...)');
  for (const tipo of trata)
    assert.ok(
      publicados.includes(tipo),
      `o app espera o evento "${tipo}", e o servidor não o publica: ${publicados.join(', ')}`,
    );

  const { ws, agente } = contrato('evento-abrir') as { ws: string; agente: number };
  const m = montar();
  for (const tipo of ['uso', 'config', 'fechar_menu']) m.evento({ tipo, ws, agente });
  await assentar();
  assert.deepEqual(m.relidos, ['uso', '/api/config']);
  assert.deepEqual(m.escritos, [[idPainel(ws, agente), '\x1b']]);
  m.evento(contrato('evento-abrir'));
  m.evento({ tipo: 'encerrado', ws, agente }); // desistiu antes de abrir: a aba não vira processo
  await m.s.abrirPty(m.abas[0].id, 80, 24);
  assert.deepEqual(m.processos, []);
  m.s.parar();
});

// ---------- as regras repetidas ----------

/** O que o servidor aceita num campo da configuração: regraDe, em nucleo\contrato_test.go. */
type Regra =
  | 'sim ou não'
  | string[]
  | { de: number; ate: number }
  | { letras: number }
  | { aceita: unknown[] | null; recusa: unknown[] | null };
interface Regras {
  config: Record<string, Regra>;
  cobranca: { variaveis: string; so_assinatura: string; certificados: string[] };
  times: Record<string, number>;
  esforcos: Record<string, string[]>;
  ids_de_modelo: Record<string, boolean>;
  queda_ao_abrir_ms: number;
  letras_da_pergunta: number;
  letras_da_resposta: number;
}

const passa = (f: () => unknown) => {
  try {
    f();
    return true;
  } catch {
    return false;
  }
};

/** O que o app tem de aceitar e de recusar num campo com esta regra. */
function casosDe(regra: Regra, opcoes: string[]): [aceita: unknown[], recusa: unknown[]] {
  if (regra === 'sim ou não')
    return [
      [true, false],
      [null, 0, 1, '', 'sim', 'true'],
    ];
  if (Array.isArray(regra)) return [regra, [null, 1, true, '', [regra[0]], ...opcoes.filter(o => !regra.includes(o))]];
  if ('letras' in regra)
    return [
      ['', 'á'.repeat(regra.letras)],
      [null, 1, 'á'.repeat(regra.letras + 1)],
    ];
  if ('de' in regra) {
    const { de, ate } = regra;
    return [
      [de, ate],
      [null, de - 1, ate + 1, de + 0.5, String(de)],
    ];
  }
  return [regra.aceita ?? [], regra.recusa ?? []];
}

test('regras: o app aceita em cada configuração o mesmo que o servidor', () => {
  const { config: regras } = contrato<Regras>('regras');
  const aceita = (nome: string, valor: unknown) => passa(() => mudancas({ [nome]: valor }));
  const opcoes = [...new Set(Object.values(regras).flatMap(r => (Array.isArray(r) ? r : [])))];
  const erros: string[] = [];
  for (const [nome, regra] of Object.entries(regras)) {
    const [sim, nao] = casosDe(regra, opcoes);
    for (const [valores, quero] of [
      [sim, true],
      [nao, false],
    ] as const)
      for (const v of valores)
        if (aceita(nome, v) !== quero)
          erros.push(
            `${nome}: o servidor ${quero ? 'aceita' : 'recusa'} ${JSON.stringify(v).slice(0, 60)}, e o app não. ` +
              'Acerte camposConfig (app\\src\\comum\\config.ts) ou aplicar (nucleo\\config.go).',
          );
  }
  // o que muda por outra rota não está nas regras, e o app não o manda
  for (const [nome, valor] of Object.entries(contrato('config')))
    if (aceita(nome, valor) !== nome in regras)
      erros.push(
        `${nome}: ${nome in regras ? 'o valor do servidor não passa no app' : 'não muda por aqui, e o app deixa'}`,
      );
  assert.deepEqual(erros, []);
});

test('regras: o que cobra por uso, o que força a assinatura e os certificados são os do servidor', () => {
  const { cobranca } = contrato<Regras>('regras');
  assert.deepEqual(
    { variaveis: COBRANCA.source, so_assinatura: SO_ASSINATURA, certificados: CERTIFICADOS },
    cobranca,
    'COBRANCA (main\\ptys.ts), SO_ASSINATURA e CERTIFICADOS (main\\avulsos.ts) repetem os de nucleo\\cobranca.go',
  );
});

test('regras: os limites do time na tela são os do servidor', () => {
  const { MAX: M } = carregar(['tabela-regras', 'times-regras'], 'TimesRegras', ['window'])({}) as typeof TimesRegras;
  assert.deepEqual(contrato<Regras>('regras').times, {
    ...{ membros_min: M.membrosMin, membros_max: M.membrosMax, letras_do_membro: M.letrasDoMembro },
    ...{ letras_da_parte: M.letrasDaParte, caminhos: M.caminhos, letras_do_nome: M.letrasDoNome },
    ...{ letras_do_serve: M.letrasDoServe, skills: M.skills },
  });
});

test('regras: o que é um id de conta é o mesmo dos dois lados', () => {
  const { id_de_conta: regra } = contrato<{ id_de_conta: string }>('regras');
  assert.equal(ID_DE_CONTA.source, regra, 'ID_DE_CONTA, em comum\\contas.ts, e reConta, em contas_limites.go');
});

test('regras: modelo e esforço que o servidor aceita, a tela consegue pedir', () => {
  const { esforcos, ids_de_modelo: ids } = contrato<Regras>('regras');
  const aceita = (tipo: string, modelo: string, effort: string) =>
    passa(() => validar('avulso-abrir', [{ tipo, modelo, effort, missao: '' }]));
  for (const [ia, niveis] of Object.entries(esforcos))
    for (const effort of niveis)
      assert.ok(aceita(ia, 'x', effort), `${ia}: o app recusa o esforço "${effort}" (comum\\ipc.ts)`);
  for (const [id, serve] of Object.entries(ids))
    assert.equal(
      aceita('claude', id, ''),
      serve,
      `MODELO, em comum\\ipc.ts, e reIDModelo, em ia_modelos.go, discordam de "${id}"`,
    );
});

test('regras: a queda ao abrir e os tamanhos são os do servidor', () => {
  const r = contrato<Regras>('regras');
  const ms = r.queda_ao_abrir_ms;
  assert.deepEqual(
    [saiuNaHora(ms - 1, 1), saiuNaHora(ms, 1)],
    [true, false],
    `NA_HORA (main\\falhas.ts) e cedoDemais (de_novo.go): ${ms} ms`,
  );
  const a = contrato<Arvore>('arvore');
  const quem = a.missoes[0].agentes.find(x => x.esperando)!;
  const mostra = (letras: number) => {
    quem.pergunta = 'ç'.repeat(letras);
    return estadoTela(a, 3).missoes[0].agentes.find(x => x.codigo === quem.codigo)!.pergunta === quem.pergunta;
  };
  const max = r.letras_da_pergunta;
  assert.deepEqual(
    [mostra(max), mostra(max + 1)],
    [true, false],
    `MAX_PERGUNTA (main\\estado.ts) e maxPergunta (espera.go): ${max}`,
  );
  assert.equal(
    MAX_RESPOSTA,
    r.letras_da_resposta,
    'MAX_RESPOSTA (comum\\workflows.ts) e maxTextoPergunta (pergunta.go)',
  );
});

test('regras: quem precisa do dono é o mesmo na Home, pelo servidor, e dentro do projeto', () => {
  const { arvore, precisam } = contrato<{ arvore: Arvore; precisam: Record<string, number> }>('precisa');
  // agentes.js e missoes-lista.js são scripts comuns, avaliados dentro de uma função
  const t = carregar(['agentes', 'marcas', 'missoes-lista'], '{ proximoQuePrecisa, MissoesLista }', ['window'])({}) as {
    proximoQuePrecisa(m: MissaoTela[], ativo: string): { total: number } | null;
    MissoesLista: { separar(e: EstadoTela): EstadoTela };
  };
  const estado = estadoTela(arvore, 1);
  for (const m of estado.missoes) {
    const { missoes } = t.MissoesLista.separar({ ...estado, missoes: [m] }); // sem as arquivadas, como na tela
    const naTela = t.proximoQuePrecisa(missoes, '')?.total ?? 0;
    assert.equal(
      naTela,
      precisam[m.codigo],
      `"${m.nome}": a tela diz ${naTela}, e o servidor, ${precisam[m.codigo]}. A regra está em contas (nucleo\\projetos.go), Travados (registro_projetos.go) e estadoTela (app\\src\\main\\estado.ts).`,
    );
  }
});

// ---------- frases do servidor que o app usa como código ----------

/** Onde o app as procura, como está escrito lá, e o arquivo do servidor que diz cada uma. */
const FRASES: { app: string; trecho: string; servidor: Record<string, RegExp> }[] = [
  {
    app: 'main/servidor.ts',
    trecho: '/tem O\\d+ vivo|já está aberto/',
    servidor: { 'orquestrador.go': /tem O\d+ vivo/, 'delegar.go': /já está aberto/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '`${codigo} não abriu: `',
    servidor: { 'registro_agente.go': / não abriu: / },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/está ocupada por (.+?) \\(PID/',
    servidor: { 'porta.go': /está ocupada por (.+?) \(PID/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/^todas as missões deste projeto estão arquivadas/',
    servidor: { 'orquestrador.go': /^todas as missões deste projeto estão arquivadas/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/^a conversa do \\S+ não existe mais na conta dele/',
    servidor: { 'contas_escolha.go': /^a conversa do \S+ não existe mais na conta dele/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/^a conversa do \\S+ não existe mais/',
    servidor: { 'sessao.go': /^a conversa do \S+ não existe mais/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/^As contas desta missão não se leem/',
    servidor: { 'contas_escolha.go': /^As contas desta missão não se leem/ },
  },
  {
    app: 'main/falhas.ts',
    trecho: '/não tem conversa gravada/',
    servidor: { 'delegar.go': /não tem conversa gravada/ },
  },
  {
    app: 'renderer/config-memoria.ts',
    trecho: "'a memória está abrindo'",
    servidor: { 'memoria.go': /^a memória está abrindo$/ },
  },
  {
    app: 'renderer/config-memoria.ts',
    trecho: "'a memória ainda não foi aberta'",
    servidor: { 'memoria_ligar.go': /^a memória ainda não foi aberta/ },
  },
  {
    app: 'renderer/tabela-regras.ts',
    trecho: '/^a skill (\\S+) \\(linha\\) não está/',
    servidor: { 'tabela.go': /^a skill (\S+) \(linha\) não está/ },
  },
  {
    app: 'renderer/tabela-regras.ts',
    trecho: '/^a skill (\\S+) \\((linha|padrão)\\) não está nesta máquina/',
    servidor: { 'tabela.go': /^a skill (\S+) \((linha|padrão)\) não está nesta máquina/ },
  },
  {
    app: 'renderer/tabela-regras.ts',
    trecho: '/^a skill (\\S+) não está nesta máquina$/',
    servidor: { 'tabela.go': /^a skill (\S+) não está nesta máquina$/ },
  },
];

/** Os textos de um arquivo do servidor, com um valor no lugar de cada %s e %d. */
function textosDoGo(arquivo: string): string[] {
  const go = fs
    .readFileSync(path.join(NUCLEO, arquivo), 'utf8')
    .replace(/(^|\s)\/\/ .*$/gm, '')
    .replace(/" \+ \w+ \+ "/g, '%s'); // "a skill " + s + " não está"
  const textos = [...go.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map(m => m[1].replace(/%d/g, '3'));
  return ['O1', 'linha'].flatMap(valor => textos.map(s => s.replace(/%s/g, valor)));
}

test('frases: cada uma que o app procura ainda é dita pelo servidor', () => {
  for (const { app, trecho, servidor } of FRASES) {
    assert.ok(
      fs.readFileSync(path.join(FONTE, app), 'utf8').includes(trecho),
      `app/src/${app} não procura mais ${trecho}: acerte a linha dele em FRASES (contrato.test.ts)`,
    );
    for (const [arquivo, frase] of Object.entries(servidor))
      assert.ok(
        textosDoGo(arquivo).some(s => frase.test(s)),
        `nenhum texto de nucleo/${arquivo} casa com ${frase}, que app/src/${app} usa para saber o que houve. Mudou a frase? Mude nos dois.`,
      );
  }
});

test('contrato: o estado e a espera da frente chegam à tela, e sem eles (servidor antigo) a frente continua', () => {
  const lida = () => estadoTela(a, 3).missoes[0].frentes[0];
  const a = contrato<Arvore>('arvore');
  assert.deepEqual([lida().estado, lida().espera], ['esperando você', 'testar a soma']);
  const f = a.missoes[0].frentes![0];
  f.estado = 'inventado';
  assert.equal('estado' in lida(), false);
  delete f.estado;
  delete f.espera;
  assert.deepEqual(['estado' in lida(), 'espera' in lida(), lida().nome], [false, false, 'Somar as vendas']);
});
