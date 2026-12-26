// As seções Áudio e Ditado das Configurações, com DOM, ponte, microfone e relógio de mentira: o microfone só abre no teste
// e sempre fecha, o que aparece em cada serviço, e a chave e o vocabulário.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import type { PedidoVoz, RespostaVoz } from '../comum/voz';
import { documento, El, focar, guardado } from './dom-falso';

const CHAVE = 'gsk_de-mentira-0123456789';
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const SCRIPTS = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'chave-linha', 'config-audio', 'config-ditado'];
const carregar = runInThisContext(
  `(function (window, document, ponte, navigator, AudioContext, MediaRecorder, setTimeout, clearTimeout, setInterval, clearInterval) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${SCRIPTS.map(ler).join('\n')}
  return [ConfigAudio, ConfigDitado]; })`,
);

const assentar = () => new Promise(ok => setImmediate(ok));
const achar = (raiz: El, texto: string) => raiz.todos().find(e => e.tag === 'button' && e.textContent === texto);
const apertar = (e: El) => (e.onclick as (ev: object) => void)({ preventDefault() {} });
const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));

function abrir(guardar = new Map<string, string>(), aparelhos = ['mic:Fone', 'fala:Caixa']) {
  const pedidos: PedidoVoz[] = [];
  const mudancas: object[] = [];
  const aparecer: boolean[] = [];
  const relogios: (() => void)[] = [];
  const abertos: object[] = []; // as restrições de cada abertura do microfone
  const faixas: { parada: boolean; onended?: () => void }[] = [];
  const saidas: string[] = [];
  let tocando: { onended?: () => void } | null = null;
  let receber: (r: RespostaVoz | null) => void = () => {};
  let negar = '';
  let segurar: Promise<void> | null = null;

  const navegador = {
    mediaDevices: {
      enumerateDevices: async () =>
        ['mic:default', ...aparelhos].map(a => {
          const [tipo, nome] = a.split(':');
          return { kind: tipo === 'mic' ? 'audioinput' : 'audiooutput', deviceId: nome, label: `${nome} (USB)` };
        }),
      getUserMedia: async (pedido: object) => {
        abertos.push(pedido);
        await segurar;
        if (negar) throw Object.assign(new Error('x'), { name: negar });
        const faixa = { parada: false, stop: () => (faixa.parada = true) };
        faixas.push(faixa);
        return { getTracks: () => [faixa] };
      },
      addEventListener() {},
    },
  };
  class Som {
    destination = {};
    createAnalyser = () => ({ fftSize: 4, getFloatTimeDomainData: (a: Float32Array) => a.fill(0.25) });
    createMediaStreamSource = () => ({ connect() {} });
    setSinkId = async (id: string) => void saidas.push(id);
    decodeAudioData = async () => ({});
    createBufferSource = () => (tocando = { connect() {}, start() {} } as { onended?: () => void });
    close = async () => {};
  }
  class Gravador {
    state = 'inactive';
    ondataavailable: (e: object) => void = () => {};
    onstop = () => {};
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['x']) });
      this.onstop();
    }
  }

  const ponte = {
    voz: (p: PedidoVoz) => pedidos.push(validar('voz', [p])[0]),
    aoVoz: (f: typeof receber) => (receber = f),
  };
  focar(null);
  const janela = { localStorage: guardado(guardar), sessionStorage: guardado(new Map()) };
  const relogio = (f: () => void) => relogios.push(f);
  const nada = () => {};
  const [Audio, Ditado] = carregar(
    janela,
    documento,
    ponte,
    navegador,
    Som,
    Gravador,
    relogio,
    nada,
    relogio,
    nada,
  ) as [typeof ConfigAudio, typeof ConfigDitado];
  const audio = Audio.criar();
  const ditado = Ditado.criar(
    m => mudancas.push(m),
    some => aparecer.push(some),
  );
  const dentro = (nos: Node[]) => {
    const raiz = documento.createElement('div');
    raiz.append(...(nos as unknown as El[]));
    return raiz;
  };
  return {
    Audio,
    Ditado,
    audio,
    ditado,
    a: dentro(audio.pagina),
    d: dentro(ditado.pagina),
    ...{ pedidos, mudancas, aparecer, relogios, abertos, faixas, saidas, guardar },
    receber: (r: RespostaVoz | null) => receber(r),
    negar: (nome: string) => (negar = nome),
    demorar() {
      let soltar = () => {};
      segurar = new Promise<void>(ok => (soltar = ok));
      return () => soltar();
    },
    acabarSom: () => tocando!.onended!(),
    pintar: (c: object | null) => ditado.pintar(c as never, ''),
  };
}

test('aparelhos: o padrão primeiro, sem os apelidos do Windows, e o que sumiu vira aviso', async () => {
  const guardar = new Map([['compasso.voz.microfone', '{"id":"velho","nome":"Fone de antes"}']]);
  const t = abrir(guardar);
  t.audio.ler();
  await assentar();
  const [microfone, altoFalante] = t.a.querySelectorAll('select');
  assert.deepEqual(
    microfone.children.map(o => o.textContent),
    ['Padrão do Windows', 'Fone (USB)'],
  );
  assert.equal(altoFalante.children.length, 2);
  assert.equal(microfone.value, '');
  assert.match(t.a.textContent, /“Fone de antes” não está ligado: usando o Padrão do Windows\./);
  assert.equal(t.abertos.length, 0, 'listar não abre o microfone');

  // o mesmo aparelho com outro id volta a ser o escolhido
  assert.deepEqual(t.Audio.escolhido([{ id: 'novo', nome: 'Fone' }], { id: 'velho', nome: 'Fone' }), {
    id: 'novo',
    sumiu: '',
  });
  for (const ruim of [null, '', 'x', '{}', '{"id":3}', '[]']) assert.equal(t.Audio.lido(ruim), null, String(ruim));
});

test('o teste abre o microfone escolhido, fecha antes de tocar e toca no alto-falante escolhido', async () => {
  const guardar = new Map([
    ['compasso.voz.microfone', '{"id":"Fone","nome":"Fone (USB)"}'],
    ['compasso.voz.alto-falante', '{"id":"Caixa","nome":"Caixa (USB)"}'],
  ]);
  const t = abrir(guardar);
  apertar(achar(t.a, 'Testar')!);
  await assentar();
  assert.deepEqual(t.abertos, [{ audio: { channelCount: 1, deviceId: { exact: 'Fone' } } }]);
  assert.ok(achar(t.a, 'Ouvir'), 'gravando');
  t.relogios.forEach(f => f()); // o nível e os 5 s
  for (let i = 0; i < 5; i++) await assentar();
  assert.ok(t.faixas[0].parada, 'o microfone fechou');
  assert.deepEqual(t.saidas, ['Caixa']);
  assert.ok(achar(t.a, 'Parar'), 'tocando');
  t.acabarSom();
  assert.ok(achar(t.a, 'Testar'));
});

test('bipe do ditado: vem ligado, e a chave vale na hora, só neste computador', () => {
  const t = abrir();
  const chave = (raiz: El) => raiz.querySelectorAll('input').find(e => e.attrs.role === 'switch')!;
  const mudar = (checked: boolean) => (chave(t.a).onchange as (e: object) => void)({ target: { checked } });
  assert.ok('checked' in chave(t.a).attrs && t.Audio.bipeLigado());
  mudar(false);
  assert.deepEqual([t.Audio.bipeLigado(), t.guardar.get('compasso.voz.bipe')], [false, '0']);
  assert.ok(!('checked' in chave(abrir(t.guardar).a).attrs), 'fica desligado ao abrir de novo');
  mudar(true);
  assert.deepEqual([t.Audio.bipeLigado(), t.guardar.size], [true, 0]);
});

test('sair da página fecha o microfone, mesmo o que ainda estava abrindo', async () => {
  const t = abrir();
  apertar(achar(t.a, 'Testar')!);
  await assentar();
  t.audio.parar();
  assert.ok(t.faixas[0].parada);
  assert.ok(achar(t.a, 'Testar'));
  assert.equal(t.saidas.length, 0, 'fechado, nada toca');

  const soltar = t.demorar();
  apertar(achar(t.a, 'Testar')!);
  await assentar();
  t.audio.parar();
  soltar();
  await assentar();
  assert.ok(t.faixas[1].parada);
  assert.ok(achar(t.a, 'Testar'));
});

test('microfone negado pelo Windows: a tela diz onde liberar', async () => {
  const t = abrir();
  t.negar('NotAllowedError');
  apertar(achar(t.a, 'Testar')!);
  await assentar();
  assert.match(t.a.textContent, /Privacidade e segurança > Microfone/);
  assert.ok(achar(t.a, 'Testar'));
  assert.match(t.Audio.porque('NotFoundError'), /Nenhum microfone/);
  assert.match(t.Audio.porque('NotReadableError'), /outro programa/);
});

const cartaoDe = (raiz: El, titulo: string) =>
  raiz.querySelectorAll('.p-cartao').find(c => c.querySelector('h2')!.textContent === titulo)!;

test('Ditado: some no servidor antigo, e mostra só o que vale para o serviço escolhido', () => {
  const t = abrir();
  assert.ok(t.Ditado.categoria.oculta);
  t.pintar({ bypass_orquestrador: false });
  assert.ok(t.Ditado.categoria.oculta);
  t.pintar({ voz_servico: 'desligada', voz_modelo: 'whisper-large-v3' });
  assert.equal(t.Ditado.categoria.oculta, false);
  assert.deepEqual(t.aparecer, [false]);
  const aVista = () =>
    t.d
      .querySelectorAll('.p-cartao')
      .filter(visivel)
      .map(c => c.querySelector('h2')!.textContent);
  assert.deepEqual(aVista(), ['Quem transcreve']);
  assert.ok(t.d.querySelector('textarea')!.disabled);

  t.receber({ pedido: 'ler', ok: { tem_chave: false } });
  t.pintar({ voz_servico: 'groq', voz_modelo: 'whisper-large-v3-turbo', voz_tecla: 'F4', voz_modo: 'alternar' });
  assert.deepEqual(aVista(), ['Quem transcreve', 'Como gravar', 'Vocabulário', 'Chave']);
  assert.match(t.d.textContent, /enviada ao Groq, nos Estados Unidos/);
  assert.deepEqual(
    t.d.querySelectorAll('select').map(s => s.value),
    ['whisper-large-v3-turbo', 'F4', 'alternar'],
  );

  t.pintar({ voz_servico: 'claude' });
  assert.deepEqual(aVista(), ['Quem transcreve', 'Como usar']);
  assert.match(cartaoDe(t.d, 'Como usar').textContent, /Espaço.*só nos terminais do Claude abertos depois/);
  apertar(t.d.querySelector('a')!);
  assert.deepEqual(t.pedidos, [{ tipo: 'ajuda' }]);

  t.receber(null); // servidor sem a rota da chave
  t.pintar({ voz_servico: 'groq' });
  assert.deepEqual(aVista(), ['Quem transcreve', 'Como gravar', 'Vocabulário']);
});

test('Ditado: a chave sai do campo na hora e não fica em lugar nenhum da tela', () => {
  const t = abrir();
  t.pintar({ voz_servico: 'groq' });
  t.receber({ pedido: 'ler', ok: { tem_chave: false } });
  const campo = t.d.querySelectorAll('input').find(e => e.attrs.type === 'password')!;
  campo.value = CHAVE;
  apertar(achar(t.d, 'Gravar')!);
  assert.equal(campo.value, '');
  assert.deepEqual(t.pedidos, [{ tipo: 'gravar', chave: CHAVE }]);
  t.receber({ pedido: 'gravar', ok: { tem_chave: true } });
  assert.match(t.d.textContent, /chave gravada/);
  assert.ok(!t.d.textContent.includes(CHAVE));
  assert.ok(!JSON.stringify([...t.guardar]).includes(CHAVE));

  apertar(achar(t.d, 'Testar')!);
  t.receber({ pedido: 'testar', teste: { ok: false, motivo: 'O Groq recusou a chave.' } });
  assert.match(t.d.textContent, /O teste falhou: O Groq recusou a chave\.(?!\.)/);
});

test('vocabulário: conta as letras, grava ao sair, e o que passa do teto fica no campo sem ir', () => {
  const t = abrir();
  const config = { voz_servico: 'groq', voz_vocabulario: 'commit' };
  t.pintar(config);
  const campo = t.d.querySelector('textarea')!;
  const digitar = (v: string) => {
    campo.value = v;
    (campo.oninput as () => void)();
    (campo.onchange as () => void)();
  };
  assert.match(t.d.textContent, /6 de 600 letras/);
  digitar('á'.repeat(601));
  assert.deepEqual(t.mudancas, []);
  assert.match(t.d.textContent, /601 de 600 letras.*Passa de 600 letras/);
  t.pintar(config); // outra mudança repinta: o texto do dono não se perde
  assert.equal(campo.value.length, 601);
  digitar('á'.repeat(600));
  assert.deepEqual(t.mudancas, [{ voz_vocabulario: 'á'.repeat(600) }]);
  t.pintar({ ...config, voz_vocabulario: 'á'.repeat(600) });
  t.pintar(config); // confirmado: o que vier do servidor volta a valer
  assert.equal(campo.value, 'commit');
});
