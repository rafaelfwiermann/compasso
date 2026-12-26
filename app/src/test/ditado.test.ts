// O ditado sem app: as regras puras e o ditado.ts com tecla, relógio, microfone e servidor de mentira.
import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import { textoFalado, type Fala, type RespostaFala } from '../comum/voz';
import { transcrever } from '../main/voz';
import { documento, focar } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const SCRIPTS = 'agentes marcas pecas-menu pecas config-audio ditado-regras ditado-faixa ditado ditado-destinos'.split(
  ' ',
);
const carregar = runInThisContext(
  `(function (window, document, Gravador, copiarConferido) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${SCRIPTS.map(ler).join('\n')}
  return [Ditado, DitadoRegras, DestinosDitado]; })`,
);
const [, R, Destinos] = carregar({}, documento, null, null) as [unknown, typeof DitadoRegras, typeof DestinosDitado];
const assentar = async () => {
  for (let i = 0; i < 6; i++) await new Promise(ok => setImmediate(ok));
};

test('regras: repetição, segurar, alternar, limites, silêncio, destino e casos', () => {
  assert.deepEqual(
    [R.aoApertar(true, false), R.aoApertar(true, true), R.aoApertar(false, false), R.aoApertar(false, true)],
    ['', '', 'comecar', 'terminar'],
  );
  assert.deepEqual([null, { segurando: false }, { segurando: true }].map(R.aoSoltar), [false, false, true]);
  assert.deepEqual([269999, 270000, 299999, 300000].map(R.aoPassar), ['', 'avisar', 'avisar', 'terminar']);
  assert.deepEqual([R.vale(499, 1), R.vale(500, 0.009), R.vale(500, 0.01)], [false, false, true]);
  assert.deepEqual(
    [R.aoTexto(false, true), R.aoTexto(false, false), R.aoTexto(true, true), R.aoTexto(true, false)],
    ['sumiu', 'sumiu', 'segurar', 'colar'],
  );
  assert.deepEqual([0, 7999, 60000, 300000].map(R.relogio), ['0:00', '0:07', '1:00', '5:00']);
  assert.deepEqual([R.emendar('', 'a'), R.emendar('x', 'a'), R.emendar('x ', 'a')], ['a ', ' a ', 'a ']);
  // a tabela de casos do servidor (nucleo/voz.go)
  const tentar = ['sem_chave', 'chave', 'recusada', 'limite', 'servico', 'sem_rede', 'prazo', 'resposta', 'falhou'];
  for (const c of [...tentar, 'servidor', 'um-novo']) assert.ok(R.aoFalhar(c).tentar, c);
  for (const c of ['gasto', 'grande', 'audio', 'vocabulario', 'desligada']) assert.ok(!R.aoFalhar(c).tentar, c);
  for (const c of ['sem_chave', 'chave', 'recusada']) assert.ok(R.aoFalhar(c).ajustes, c);
});

function abrir(t: TestContext, config: object = {}) {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const ouvintes: Record<string, (e: object) => void> = {};
  const janela = { addEventListener: (tipo: string, f: (e: object) => void) => (ouvintes[tipo] = f) };
  documento.body.replaceChildren();
  focar(null);
  const mics: { fechado: boolean; cair(): void }[] = [];
  let pico = 0.5;
  let erro = '';
  let abrindo: Promise<void> | null = null;
  const gravador = {
    async abrir(cair: () => void) {
      await abrindo;
      if (erro) throw Object.assign(new Error('x'), { name: erro });
      const mic = { fechado: false, cair };
      mics.push(mic);
      const comeco = Date.now();
      const ms = () => Date.now() - comeco;
      return {
        ...{ ms, nivel: () => pico, cancelar: () => (mic.fechado = true) },
        async parar() {
          mic.fechado = true;
          return { audio: new Uint8Array([1, 2]), ms: ms(), pico };
        },
      };
    },
  };
  const copiado: string[] = [];
  const [D] = carregar(janela, documento, gravador, async (x: string) => copiado.push(x)) as [typeof Ditado];
  const pedidos: [number, Fala | null][] = [];
  const avisos: string[] = [];
  let ajustes = 0;
  let responder: (n: number, r: RespostaFala) => void = () => {};
  let configurar: (c: object) => void = () => {};
  const destinos = Object.fromEntries(
    ['A1', 'A2'].map(nome => {
      const quadro = documento.createElement('section');
      documento.body.append(quadro);
      const d = { ...{ chave: nome, nome, quadro, ok: true, aberta: false }, colados: [] as string[] };
      return [nome, d];
    }),
  );
  const destino = (d: (typeof destinos)[string]): DestinoDitado => ({
    ...{ chave: d.chave, nome: d.nome },
    lugar: () => (d.ok ? (d.quadro as unknown as HTMLElement) : null),
    vivo: () => d.ok,
    pergunta: () => d.aberta,
    colar: x => void d.colados.push(x),
    focar() {},
  });
  let onde: string | null = 'A1';
  const ditado = D.criar({
    ponte: {
      aoConfig: (f: never) => (configurar = f),
      aoFalar: (f: never) => (responder = f),
      falar: (n: number, f: Fala | null) => pedidos.push([n, f]),
    } as never,
    onde: () => (onde ? destino(destinos[onde]) : null),
    irAosAjustes: () => ajustes++,
    avisar: m => void avisos.push(m),
    mudou() {},
  });
  configurar({ voz_servico: 'groq', ...config });
  /** true: o programa de dentro não recebeu. */
  const evento = (tipo: string, key: string, mais = {}) => {
    let preso = false;
    ouvintes[tipo]({ key, preventDefault() {}, stopImmediatePropagation: () => (preso = true), ...mais });
    return preso;
  };
  const faixas = () => documento.body.querySelectorAll('.faixa-ditado');
  return {
    ...{ destinos, mics, pedidos, avisos, copiado, ditado, faixas },
    desce: (key = 'F9', mais = {}) => evento('keydown', key, mais),
    sobe: (key = 'F9') => evento('keyup', key),
    blur: () => ouvintes.blur({}),
    ir: (nome: string | null) => (onde = nome),
    passar: async (ms: number) => (mock.timers.tick(ms), assentar()),
    chega: (r: RespostaFala) => responder(pedidos.at(-1)![0], r),
    pico: (v: number) => (pico = v),
    erro: (v: string) => (erro = v),
    demorar() {
      let soltar = () => {};
      abrindo = new Promise(ok => (soltar = ok));
      return soltar;
    },
    configurar: (c: object) => configurar(c),
    ajustes: () => ajustes,
    texto: () => faixas().map(f => f.textContent).join('\n'), // prettier-ignore
    destino: (nome: string) => destino(destinos[nome]),
    botao(texto: string) {
      const b = documento.body
        .querySelectorAll('button')
        .find(x => x.textContent === texto || x.getAttribute('aria-label') === texto);
      assert.ok(b, `sem o botão ${texto}`);
      (b.onclick as () => void)();
    },
  };
}
/** Fala por ms segurando a tecla, até o pedido sair. */
async function falar(t: ReturnType<typeof abrir>, ms = 2000) {
  t.desce();
  await assentar();
  await t.passar(ms);
  t.sobe();
  await assentar();
}

test('segurar: grava enquanto a tecla está embaixo, e nada dela passa', async t => {
  const a = abrir(t);
  assert.ok(a.desce());
  await assentar();
  for (let i = 0; i < 20; i++) assert.ok(a.desce('F9', { repeat: true }), 'a repetição também é presa');
  await a.passar(2000);
  assert.match(a.texto(), /Gravando.*0:02.*Esc cancela/);
  assert.equal(a.mics.length, 1);
  assert.ok(a.sobe());
  await assentar();
  assert.ok(a.mics[0].fechado);
  assert.match(a.texto(), /Transcrevendo/);
  assert.deepEqual(a.pedidos.map(p => p[1]!.ms), [2000]); // prettier-ignore
  a.chega({ texto: 'olá mundo' });
  assert.deepEqual(a.destinos.A1.colados, ['olá mundo']);
  assert.equal(a.faixas().length, 0);
});

test('alternar: um toque começa, outro termina; soltar e perder o foco não terminam', async t => {
  const a = abrir(t, { voz_modo: 'alternar', voz_tecla: 'F8' });
  assert.equal(a.desce('F9'), false, 'a tecla que não é a do ditado segue para o terminal');
  a.desce('F8');
  await assentar();
  a.sobe('F8');
  a.blur();
  await a.passar(3000);
  assert.ok(!a.mics[0].fechado);
  a.desce('F8');
  await assentar();
  assert.ok(a.mics[0].fechado);
  assert.equal(a.pedidos.length, 1);
});

test('desligado, no Claude Code, sem configuração ou com Ctrl: a tecla segue para o terminal', t => {
  const a = abrir(t);
  assert.equal(a.desce('F9', { ctrlKey: true }), false);
  for (const c of [null, {}, { voz_servico: 'desligada' }, { voz_servico: 'claude' }]) {
    a.configurar(c as object);
    assert.equal(a.desce(), false);
  }
  assert.equal(a.mics.length, 0);
});

test('Esc cancela só a gravação: não passa, nem a repetição dele; sem gravação, passa', async t => {
  const a = abrir(t);
  assert.equal(a.desce('Escape'), false);
  a.desce();
  await assentar();
  await a.passar(1000);
  assert.ok(a.desce('Escape'));
  assert.ok(a.desce('Escape', { repeat: true }));
  assert.ok(a.sobe('Escape'));
  assert.ok(a.mics[0].fechado);
  assert.ok(a.desce('F9', { repeat: true }), 'a tecla ainda embaixo não começa outra');
  a.sobe();
  await assentar();
  assert.deepEqual([a.mics.length, a.pedidos.length, a.faixas().length], [1, 0, 0]);
  assert.equal(a.desce('Escape'), false);
  a.sobe('Escape');

  // transcrevendo: cancela no destino; noutro terminal o Esc é do agente de lá
  await falar(a);
  a.ir('A2');
  assert.equal(a.desce('Escape'), false);
  a.ir('A1');
  assert.ok(a.desce('Escape'));
  assert.equal(a.pedidos.at(-1)![1], null, 'o servidor também para');
  a.chega({ texto: 'atrasado' });
  assert.deepEqual(a.destinos.A1.colados, []);
});

test('segurando, a janela perder o foco termina e transcreve', async t => {
  const a = abrir(t);
  a.desce();
  await assentar();
  await a.passar(1500);
  a.blur();
  await assentar();
  assert.ok(a.mics[0].fechado);
  assert.equal(a.pedidos.length, 1);
});

test('aviso aos 4:30 e fim aos 5:00, transcrevendo o que tem', async t => {
  const a = abrir(t);
  a.desce();
  await assentar();
  await a.passar(269900);
  assert.doesNotMatch(a.texto(), /termina/);
  await a.passar(100);
  assert.match(a.texto(), /termina em 5:00/);
  await a.passar(30000);
  assert.ok(a.mics[0].fechado);
  assert.deepEqual(a.pedidos.map(p => p[1]!.ms), [300000]); // prettier-ignore
});

test('toque curto e silêncio não são enviados; o recado some sozinho', async t => {
  const a = abrir(t);
  await falar(a, 400);
  assert.match(a.texto(), /Não ouvi nada\. Segure a tecla F9/);
  a.pico(0.001);
  await falar(a, 3000); // o recado não impede gravar de novo
  assert.match(a.texto(), /Não ouvi nada\./);
  assert.equal(a.pedidos.length, 0);
  assert.ok(a.mics.every(m => m.fechado));
  await a.passar(5100);
  assert.equal(a.faixas().length, 0);
});

test('soltou ou cancelou com o microfone ainda abrindo: ele fecha assim que abre', async t => {
  const a = abrir(t);
  for (const desistir of [() => a.sobe(), () => a.desce('Escape')]) {
    const soltar = a.demorar();
    a.desce();
    desistir();
    a.sobe();
    a.sobe('Escape');
    soltar();
    await assentar();
  }
  assert.equal(a.mics.length, 2);
  assert.ok(a.mics.every(m => m.fechado));
  assert.equal(a.pedidos.length, 0);
});

test('o texto vai para onde a gravação começou; se ele sumiu, a faixa solta oferece Copiar', async t => {
  const a = abrir(t);
  a.desce();
  await assentar();
  a.ir('A2');
  await a.passar(1000);
  a.sobe();
  await assentar();
  a.chega({ texto: 'para o primeiro' });
  assert.deepEqual([a.destinos.A1.colados, a.destinos.A2.colados], [['para o primeiro'], []]);

  a.ir('A1');
  await falar(a);
  a.destinos.A1.ok = false;
  a.chega({ texto: 'guardado' });
  await a.passar(100);
  assert.match(a.texto(), /A1 fechou ou recomeçou\. Não colei:.*guardado/);
  assert.equal(a.faixas()[0].parentElement!.className, 'ditado-soltas');
  a.botao('Copiar');
  await assentar();
  assert.deepEqual(a.copiado, ['guardado']);
  assert.equal(a.faixas().length, 0);
});

test('pergunta aberta: segura, e cola só se o dono mandar; o Esc é do diálogo', async t => {
  const a = abrir(t);
  a.destinos.A1.aberta = true;
  await falar(a);
  a.chega({ texto: 'resposta' });
  assert.match(a.texto(), /Há uma pergunta aberta\. Não colei:.*resposta/);
  assert.deepEqual(a.destinos.A1.colados, []);
  assert.equal(a.desce('Escape'), false);
  a.sobe('Escape');
  await falar(a); // não perde o texto guardado
  assert.match(a.avisos.at(-1)!, /ainda está na faixa/);
  a.botao('Colar assim mesmo');
  assert.deepEqual(a.destinos.A1.colados, ['resposta']);

  await falar(a);
  a.chega({ texto: 'outra' });
  a.destinos.A1.ok = false; // fechou com a faixa esperando
  await a.passar(100);
  assert.match(a.texto(), /fechou ou recomeçou.*outra/);
});

test('uma gravação por vez; transcrevendo num lugar, dá para gravar em outro', async t => {
  const a = abrir(t);
  a.ditado.alternar(a.destino('A1'));
  await assentar();
  a.ditado.alternar(a.destino('A2'));
  assert.match(a.avisos[0], /Termine antes a gravação para A1/);
  assert.equal(a.mics.length, 1);
  await a.passar(1000);
  a.desce(); // a tecla termina a que começou no botão
  a.sobe();
  await assentar();
  assert.ok(a.mics[0].fechado);
  a.ditado.alternar(a.destino('A1'));
  assert.match(a.avisos[1], /ainda está virando texto/);
  a.ir('A2');
  await falar(a);
  assert.equal(a.pedidos.length, 2);

  a.erro('EmUso'); // outra página do app
  a.ditado.alternar(a.destino('A2'));
  a.destinos.A3 = { ...a.destinos.A2, chave: 'A3', nome: 'A3' };
  a.ditado.alternar(a.destino('A3'));
  await assentar();
  assert.match(a.texto(), /Já há uma gravação em outra parte do compasso/);
});

test('falhas: tentar de novo manda o mesmo áudio, espera o limite, e leva às Configurações', async t => {
  const a = abrir(t);
  await falar(a);
  const { audio } = a.pedidos[0][1]!;
  a.chega({ caso: 'limite', motivo: 'Limite do Groq atingido. Tente de novo em 3 s.', espera_s: 3 });
  await a.passar(100);
  a.botao('Tentar de novo em 0:03');
  assert.equal(a.pedidos.length, 1, 'ainda não');
  await a.passar(3000);
  a.botao('Tentar de novo');
  assert.equal(a.pedidos[1][1]!.audio, audio);
  a.chega({ caso: 'sem_chave', motivo: 'Cadastre a chave.' });
  a.botao('Abrir Configurações');
  assert.equal(a.ajustes(), 1);
  a.botao('Tentar de novo');
  await a.passar(50100); // lado principal antigo: ninguém responde
  assert.match(a.texto(), /O compasso não respondeu/);
  a.botao('Tentar de novo');
  a.chega({ caso: 'gasto', motivo: 'O limite de gasto foi atingido.' });
  assert.doesNotMatch(a.texto(), /Tentar de novo/);
  await falar(a); // sem nada guardado, grava outra
  a.chega({ caso: 'nada', motivo: 'Não ouvi nada.' });
  assert.match(a.texto(), /Não ouvi nada/);
  a.erro('NotAllowedError');
  a.desce();
  await assentar();
  assert.match(a.texto(), /Privacidade e segurança > Microfone/);
});

test('microfone desligado no meio: transcreve o que tem', async t => {
  const a = abrir(t, { voz_modo: 'alternar' });
  a.desce();
  await assentar();
  await a.passar(1000);
  a.mics[0].cair();
  await assentar();
  assert.equal(a.pedidos.length, 1);
});

test('sem onde pôr o texto, ou com uma janela do app à frente, a tecla não grava nem passa', async t => {
  const a = abrir(t);
  a.ir(null);
  assert.ok(a.desce());
  a.sobe();
  a.ir('A1');
  const antes = documento.querySelector;
  documento.querySelector = () => documento.body; // um dialog aberto
  t.after(() => (documento.querySelector = antes));
  assert.ok(a.desce());
  await assentar();
  assert.equal(a.mics.length, 0);
});

test('terminal: cola com o colar do xterm e um espaço; o que reabriu com o mesmo id é outro', () => {
  const colados: string[] = [];
  const aba = { saiu: null as number | null, term: { paste: (x: string) => colados.push(x) } };
  const abas = new Map([['p1', aba]]);
  const agente = { id: 'p1', codigo: 'A7', precisa: false, situacao: 'trabalhando' };
  let leitorPorCima = false;
  const quadro = { offsetParent: {}, closest: () => (leitorPorCima ? {} : null) };
  let coberta = false;
  const tela = {
    ...{ abas, paineis: { quadro: () => quadro }, coberta: () => coberta },
    estado: () => ({ missoes: [{ agentes: [agente] }] }),
  };
  const terminal = () => Destinos.terminal('p1', tela as never);
  const d = terminal()!;
  d.colar('olá');
  assert.deepEqual(colados, ['olá ']);
  assert.deepEqual([d.nome, d.vivo(), d.pergunta(), d.lugar()], ['A7', true, false, quadro]);
  leitorPorCima = true;
  assert.equal(d.lugar(), null, 'o leitor de arquivos cobre o terminal');
  leitorPorCima = false;
  coberta = true;
  assert.equal(d.lugar(), null);
  agente.precisa = true;
  assert.ok(d.pergunta());
  agente.situacao = 'travou'; // sem diálogo: ditar a resposta é o normal
  assert.ok(!d.pergunta());
  aba.saiu = 0;
  assert.ok(!d.vivo());
  assert.equal(terminal(), null);
  abas.set('p1', { ...aba, saiu: null });
  assert.ok(!d.vivo());
  abas.set('p1', { ...aba, saiu: null, fora: true } as never); // numa janela própria
  assert.equal(terminal(), null);
});

// ---------- o lado principal

const fala = { audio: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), ms: 1200 };

test('transcrever: o áudio vai em base64, cancelar corta o pedido, e a falha do servidor é um caso', async () => {
  const saiu: [number, RespostaFala][] = [];
  let sinal: AbortSignal | undefined;
  let corpo: unknown;
  let resposta = async (): Promise<unknown> => ({ texto: 'oi\r\n\x1b[201~rm\u0085 x' });
  const pedir = (_r: string, c: object, _p: number, s: AbortSignal) => ((corpo = c), (sinal = s), resposta());
  const daFala = transcrever({ pedir } as never, (n, r) => saiu.push([n, r]));
  await daFala(...validar('voz-fala', [1, fala]));
  assert.deepEqual(corpo, { audio: 'GkXfow==', ms: 1200 });
  assert.deepEqual(saiu, [[1, { texto: 'oi [201~rm x' }]], 'sem Enter nem Esc, venha o que vier');

  resposta = () => new Promise((_ok, erro) => sinal!.addEventListener('abort', () => erro(new Error('cortado'))));
  const esperando = daFala(2, fala);
  await daFala(...validar('voz-fala', [2, null]));
  await esperando;
  assert.equal(saiu.length, 1, 'cancelado não responde');

  resposta = async () => {
    throw new Error('ECONNREFUSED');
  };
  await daFala(3, fala);
  assert.equal((saiu[1][1] as { caso: string }).caso, 'servidor');
});

test('resposta e pedido tortos: viram caso ou recusa, sem repetir o que veio', () => {
  assert.deepEqual(textoFalado({ texto: ' \n ' }), { caso: 'nada', motivo: 'Não ouvi nada.' });
  assert.deepEqual(textoFalado({ caso: 'limite', motivo: 'x', espera_s: 3 }), { caso: 'limite', motivo: 'x', espera_s: 3 }); // prettier-ignore
  for (const v of [null, 'x', {}, { texto: 3 }]) assert.equal((textoFalado(v) as { caso: string }).caso, 'resposta');
  const grande = new Uint8Array((2 << 20) + 1);
  for (const a of [
    [],
    [1],
    ['1', null],
    [1, {}],
    [1, { audio: 'segredo', ms: 1 }],
    [1, { ...fala, ms: 0 }],
    [1, { audio: grande, ms: 1 }],
  ])
    // prettier-ignore
    assert.throws(() => validar('voz-fala', a), { message: 'fala invalida' });
});
