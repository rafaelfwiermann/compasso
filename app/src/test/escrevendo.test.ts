import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EstadoTela } from '../comum/ipc';
import { DUVIDA_MS, Escrevendo } from '../main/escrevendo';
import { apertou, porEnviar, teclas, vazio, type PorEnviar } from '../main/rascunho';

const assentar = () => new Promise<void>(r => setImmediate(r));
const estado = (situacao = 'trabalhando') =>
  ({
    missoes: [
      {
        codigo: 'M1',
        agentes: [
          { id: 'ab-0', papel: 'orquestrador', anterior: true, situacao: 'encerrado' },
          { id: 'ab-1', papel: 'orquestrador', anterior: false, situacao },
          { id: 'ab-2', papel: 'ajudante', situacao: 'trabalhando' },
        ],
      },
    ],
  }) as EstadoTela;

function montar(falha?: Error) {
  const m = { agora: 1_000_000, tem: 'nao' as PorEnviar, pedidos: [] as unknown[][], falha };
  const e = new Escrevendo({
    agora: () => m.agora,
    terminal: () => m.tem,
    servidor: {
      alvo: id => ({ ws: 'ab', agente: Number(id.split('-')[1]) }),
      pedir: (async (rota: string, corpo: object) => {
        m.pedidos.push([rota, corpo]);
        if (m.falha) throw m.falha;
        return {};
      }) as never,
    },
  });
  e.estado(estado());
  /** Deixa o tempo passar com o passo de um segundo do projeto.ts. */
  const passar = async (s: number) => {
    for (let i = 0; i < s; i++) {
      m.agora += 1000;
      e.passo();
    }
    await assentar();
  };
  return Object.assign(m, { e, passar });
}

test('caixa da conversa com texto: avisa na hora e a cada 3 s, sem mandar o texto, até esvaziar', async () => {
  const m = montar();
  m.e.caixa('M1', true);
  m.e.caixa('M1', true); // outra letra logo depois não repete
  assert.deepEqual(m.pedidos, [['/api/orquestrador/escrevendo', { ws: 'ab', agente: 1 }]]);
  await m.passar(9);
  assert.equal(m.pedidos.length, 4);
  m.e.caixa('M1', false);
  await m.passar(30);
  assert.equal(m.pedidos.length, 4);
});

test('terminal: avisa enquanto há texto; na dúvida, só por um tempo depois da última tecla', async () => {
  const m = montar();
  m.tem = 'sim';
  m.e.digitou('ab-1', 'a');
  await m.passar(300);
  assert.equal(m.pedidos.length, 101);
  m.tem = 'nao';
  await m.passar(30);
  assert.equal(m.pedidos.length, 101);

  m.tem = 'talvez';
  m.e.digitou('ab-1', '\r');
  const antes = m.pedidos.length;
  await m.passar(DUVIDA_MS / 1000 + 60);
  assert.equal(m.pedidos.length - antes, DUVIDA_MS / 3000 - 1); // um foi o da própria tecla
});

test('terminal: resposta automática, ajudante, orquestrador encerrado e quem nunca digitou não avisam', async () => {
  const m = montar();
  m.tem = 'sim';
  await m.passar(10); // o programa escreveu, o dono não
  m.e.digitou('ab-1', '\x1b[?1;2c\x1b[I'); // o terminal respondendo ao Claude
  m.e.digitou('ab-2', 'oi');
  await m.passar(10);
  m.e.estado(estado('encerrado'));
  m.e.digitou('ab-1', 'oi');
  m.e.caixa('M1', true);
  await m.passar(10);
  assert.deepEqual(m.pedidos, []);
});

test('servidor antigo, sem a rota: não insiste; outra falha tenta de novo', async () => {
  const antigo = montar(Object.assign(new Error('404 page not found'), { status: 404 }));
  antigo.e.caixa('M1', true);
  await assentar();
  await antigo.passar(30);
  assert.equal(antigo.pedidos.length, 1);

  const fora = montar(Object.assign(new Error('ECONNREFUSED'), { status: 0 }));
  const erros: unknown[] = [];
  const original = console.error;
  console.error = (x: unknown) => void erros.push(x);
  try {
    fora.e.caixa('M1', true);
    await assentar();
    await fora.passar(6);
  } finally {
    console.error = original;
  }
  assert.equal(fora.pedidos.length, 3);
  assert.deepEqual(erros, ['[escrevendo] ECONNREFUSED']); // no log uma vez só
});

test('servidor de antes do prazo devolve os campos sem usar: eles não chegam à tela', async () => {
  const c = { bypass_orquestrador: true, pergunta_prazo_ligado: true, pergunta_prazo_s: 1800 };
  const chega = async (status: number) => {
    let visto: unknown;
    await montar(Object.assign(new Error('x'), { status })).e.config(c, x => (visto = x));
    return visto;
  };
  assert.deepEqual(await chega(405), c); // a rota existe, só não é de GET
  assert.deepEqual(await chega(404), { ...c, pergunta_prazo_ligado: undefined, pergunta_prazo_s: undefined });
});

test('pelas teclas: há texto, não há ou não dá para saber', () => {
  const depois = (...dados: string[]) => {
    const r = vazio();
    let agora = 1_000_000;
    for (const t of dados.flatMap(teclas)) apertou(r, t, { agora: (agora += 1000), perguntando: false, vim: false });
    return porEnviar(r);
  };
  assert.equal(depois(), 'nao');
  assert.equal(depois('oi'), 'sim');
  assert.equal(depois('oi', '\x7f\x7f'), 'nao');
  assert.equal(depois('oi', '\r'), 'nao'); // enviou
  assert.equal(depois('veja @arquivo', '\r'), 'talvez'); // o Enter pode só ter completado o nome
  assert.equal(depois('oi', '\x1b'), 'talvez'); // Esc
  assert.equal(depois('oi', '\x1b', '\x1b'), 'talvez'); // dois limpam a caixa
  assert.equal(depois('oi', '\x03', 'x'), 'talvez'); // Ctrl+C pode ter limpado
  assert.equal(depois('oi', '\x03', '\x7f\x7f', 'nova'), 'sim'); // apagado até o fim, volta a se saber
});
