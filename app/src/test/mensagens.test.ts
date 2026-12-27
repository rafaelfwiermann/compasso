// A página "Mensagens automáticas", com um DOM de mentira, e o pedido dela ao servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { mudancas } from '../comum/config';
import type { Config } from '../comum/ipc';
import { mensagensRecebidas, type RespostaMensagens } from '../comum/mensagens';
import { mensagens } from '../main/mensagens';
import { ErroHttp } from '../main/pedido';
import { documento, El } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');

const DO_SERVIDOR = mensagensRecebidas({
  max_texto: 20,
  itens: [
    {
      id: 'entrega',
      para: 'orquestrador',
      nome: 'Ajudante entregou',
      quando: 'Quando entrega.',
      uso: 'acorda',
      campo: 'texto_entrega',
      textos: [{ pedacos: [{ t: 'feito ' }, { t: '005', nome: 'task' }] }],
    },
    {
      id: 'recusa',
      para: 'ajudante',
      nome: 'Comando recusado',
      quando: 'Ao pedir permissão.',
      uso: 'junto',
      fixa: 'Ensina a refazer.',
      textos: [{ pedacos: [{ t: '<b>não</b>' }] }],
    },
  ],
});

/** Uma página nova, com o lado principal de mentira; semPonte: o de uma versão anterior. */
function pagina(semPonte = false) {
  let responder: (r: RespostaMensagens | null) => void = () => {};
  const pedidos: Partial<Config>[] = [];
  const ponte = semPonte ? {} : { lerMensagens: () => {}, aoMensagens: (f: typeof responder) => void (responder = f) };
  const M = runInThisContext(`(function (window, document, ponte, setTimeout, clearTimeout, queueMicrotask) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-automatico-ajudantes', 'config-automatico-regras', 'config-mensagens'].map(ler).join('\n')}
    return ConfigMensagens; })`)(
    {},
    documento,
    ponte,
    () => 0,
    () => {},
    (f: () => void) => f(),
  ) as typeof ConfigMensagens;
  const p = M.criar(m => pedidos.push(m));
  const raiz = documento.createElement('div');
  raiz.append(...(p.pagina as unknown as El[]));
  documento.body.replaceChildren(raiz);
  const botao = (texto: string) => raiz.querySelectorAll('button').find(b => b.textContent === texto && !escondido(b));
  const apertar = (texto: string) => {
    const b = botao(texto);
    assert.ok(b, `sem o botão "${texto}" em: ${visto()}`);
    (b.onclick as () => void)();
  };
  const escondido = (e: El): boolean => e.hidden || (!!e.pai && escondido(e.pai));
  const texto = (e: El | string): string =>
    typeof e === 'string' ? e : e.hidden ? '' : e.childNodes.map(texto).join(' ');
  const visto = () => texto(raiz).replace(/\s+/g, ' ');
  const abrir = (nome: string) => {
    const b = raiz.querySelectorAll('.auto-abre').find(x => x.textContent.includes(nome))!;
    (b.onclick as () => void)();
  };
  const escrever = (v: string) => {
    const t = raiz.querySelector('textarea')!;
    t.value = v;
    (t.oninput as () => void)();
  };
  return {
    p,
    raiz,
    pedidos,
    abrir,
    apertar,
    botao,
    visto,
    escrever,
    chegar: (r: RespostaMensagens | null) => responder(r),
  };
}

const CONFIG = { bypass_orquestrador: true, texto_entrega: '' } as Config;

test('a página mostra o texto com o nome do que muda, e o exemplo; texto de fora entra como texto', () => {
  const t = pagina();
  t.p.pintar(CONFIG, '');
  t.p.ler();
  assert.match(t.visto(), /Lendo as mensagens/);
  t.chegar(DO_SERVIDOR);
  assert.match(
    t.visto(),
    /Para o orquestrador.*Ajudante entregou.*gasta uso.*Para o ajudante.*Comando recusado.*vai junto/,
  );
  const marca = () => t.raiz.querySelector('mark')!.textContent;
  assert.equal(marca(), 'task');
  t.apertar('Com um exemplo');
  assert.equal(marca(), '005');
  assert.ok(t.raiz.querySelectorAll('pre').some(p => p.textContent === '<b>não</b>'));
});

test('acrescentar: salva sem as bordas, recusa mantém o rascunho, e o Desfazer devolve o de antes uma vez', () => {
  const t = pagina();
  t.p.pintar(CONFIG, '');
  t.chegar(DO_SERVIDOR);
  t.abrir('Ajudante entregou');
  t.apertar('Acrescentar um texto seu');
  t.escrever('   ');
  t.apertar('Salvar');
  assert.match(t.visto(), /Escreva algo, ou cancele/);
  t.escrever('x'.repeat(21));
  t.apertar('Salvar');
  assert.match(t.visto(), /tem 21 letras, e o máximo é 20/);
  assert.equal(t.pedidos.length, 0);

  t.escrever('  Meu texto  ');
  t.apertar('Salvar');
  assert.deepEqual(t.pedidos.pop(), { texto_entrega: 'Meu texto' });
  t.apertar('Salvando…'); // o segundo clique não manda de novo
  assert.equal(t.pedidos.length, 0);
  t.p.recusa('o disco está cheio');
  t.p.pintar(CONFIG, ''); // o servidor recusou: a config volta como era
  assert.match(t.visto(), /Não salvei: o disco está cheio\./);
  assert.equal(t.raiz.querySelector('textarea')!.value, '  Meu texto  ');

  t.apertar('Salvar');
  t.pedidos.pop();
  t.p.pintar({ ...CONFIG, texto_entrega: 'Meu texto' }, '');
  assert.match(t.visto(), /com o seu texto/);
  assert.match(t.visto(), /O seu texto, no fim Meu texto/);

  t.apertar('Voltar ao original');
  assert.deepEqual(t.pedidos.pop(), { texto_entrega: '' });
  t.p.pintar(CONFIG, '');
  t.apertar('Desfazer');
  assert.deepEqual(t.pedidos.pop(), { texto_entrega: 'Meu texto' });
  t.p.pintar({ ...CONFIG, texto_entrega: 'Meu texto' }, '');
  assert.equal(t.botao('Desfazer'), undefined);
});

test('a que é fixa diz por quê e não tem botão; servidor sem a opção também não ganha', () => {
  const t = pagina();
  t.p.pintar({ bypass_orquestrador: true } as Config, '');
  t.chegar(DO_SERVIDOR);
  t.abrir('Ajudante entregou');
  assert.match(t.raiz.textContent, /Texto fixo\. Ensina a refazer\./);
  assert.equal(t.botao('Acrescentar um texto seu'), undefined);
});

test('lado principal ou servidor de antes, e leitura que falha, dizem o que fazer', () => {
  const antigo = pagina(true);
  antigo.p.pintar(CONFIG, '');
  antigo.p.ler();
  assert.match(antigo.visto(), /versão anterior.*Feche e abra/);

  const t = pagina();
  t.p.pintar(CONFIG, '');
  t.chegar(null);
  assert.match(t.visto(), /versão anterior/);
  t.chegar({ erro: 'O servidor do compasso não respondeu.' });
  assert.match(t.visto(), /Não consegui ler as mensagens: O servidor do compasso não respondeu/);
  assert.ok(t.botao('Tentar de novo'));
});

test('o pedido ao servidor separa o servidor sem a rota da recusa', async () => {
  const pedir = async (erro: Error) => {
    let veio: unknown = 'nada';
    const servidor = { pedir: async () => Promise.reject(erro) };
    await mensagens(servidor as never, r => (veio = r))();
    return veio;
  };
  assert.equal(await pedir(new ErroHttp(404, '404 page not found')), null);
  assert.deepEqual(await pedir(new ErroHttp(500, 'o banco está preso')), { erro: 'o banco está preso' });
});

test('o texto do dono é conferido antes de ir ao servidor', () => {
  assert.deepEqual(mudancas({ texto_protocolo: 'é'.repeat(2000), pedir_situacao: false }).pedir_situacao, false);
  assert.throws(() => mudancas({ texto_entrega: 'é'.repeat(2001) }), /até 2000 letras/);
  assert.throws(() => mudancas({ texto_entrega: 1 }), /até 2000 letras/);
});
