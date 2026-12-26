// As chaves do Jev e a seção dele em "Quem faz cada tarefa": o que se diz em cada situação, e a chave, que não pode ficar
// no campo, na tela, guardada, nem em mensagem de erro. Com um DOM e uma ponte de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import type { PedidoDecisor, RespostaDecisor, ServicoDecisor } from '../comum/decisor';
import { decisor } from '../main/decisor';
import { ErroHttp } from '../main/pedido';
import { documento, El, focar } from './dom-falso';

const CHAVE = 'sk-de-mentira-0123456789';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const montar = runInThisContext(`(function (window, document, ponte, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'chave-linha', 'config-decisor'].map(ler).join('\n')}
  return ConfigDecisor; })`);

const servico = (id: string, mais: Partial<ServicoDecisor> = {}): ServicoDecisor => ({
  id,
  nome: id === 'openrouter' ? 'OpenRouter' : 'TypeSafe',
  tem_chave: false,
  ...mais,
});
const dois = (o: Partial<ServicoDecisor> = {}, t: Partial<ServicoDecisor> = {}) => [
  servico('typesafe', t),
  servico('openrouter', o),
];

function abrir() {
  const pedidos: PedidoDecisor[] = [];
  const mudancas: object[] = [];
  const prazos: (() => void)[] = [];
  let receber: (r: RespostaDecisor | null) => void = () => {};
  const ponte = {
    decisor: (p: PedidoDecisor) => pedidos.push(validar('decisor', [p])[0]),
    aoDecisor: (f: typeof receber) => (receber = f),
  };
  focar(null);
  const Config = montar(
    {},
    documento,
    ponte,
    (f: () => void) => prazos.push(f),
    () => {},
  ) as typeof ConfigDecisor;
  const jev = Config.criar(m => mudancas.push(m));
  const raiz = jev.pagina[0] as unknown as El;
  const ordem = documento.createElement('p');
  ordem.textContent = 'sem o Jev';
  jev.ordem(ordem as unknown as HTMLElement);
  const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));
  const linha = (id: string) => raiz.querySelector(`[data-servico="${id}"]`)!;
  const botao = (id: string, texto: string) =>
    linha(id)
      .todos()
      .find(e => e.tag === 'button' && visivel(e) && e.textContent === texto);
  return {
    Config,
    jev,
    raiz,
    ordem,
    pedidos,
    mudancas,
    prazos,
    linha,
    botao,
    visivel,
    receber: (r: RespostaDecisor | null) => receber(r),
    lista: (s: ServicoDecisor[]) => receber({ pedido: 'ler', servico: '', ok: s }),
    apertar(id: string, texto: string) {
      const e = botao(id, texto);
      assert.ok(e, `há o botão ${texto} em ${id}`);
      e.focus();
      (e.onclick as () => void)();
    },
    campo: (id: string) =>
      linha(id)
        .todos()
        .find(e => e.tag === 'input')!,
    frase: () => raiz.querySelectorAll('[role="status"]')[0].textContent,
    erro: (id: string) => linha(id).querySelector('[role="alert"]')!.textContent,
    aviso: (id: string) => linha(id).querySelector('[role="status"]')!.textContent,
    config: (ligado?: boolean, preferido: 'openrouter' | 'typesafe' = 'openrouter') =>
      jev.pintar((ligado === undefined ? {} : { decisor_ligado: ligado, decisor_servico: preferido }) as never, ''),
  };
}

test('a situação numa frase: desligado, sem chave, tabela vazia, chave que não abre e rodando', () => {
  const { situacao } = abrir().Config;
  const com = { tem_chave: true };
  assert.match(situacao(false, 'openrouter', dois(com, com), 3).texto, /^Desligado/);
  assert.equal(
    situacao(true, 'openrouter', dois(), 3).texto,
    'Ligado, mas sem chave: o orquestrador continua escolhendo.',
  );
  assert.equal(
    situacao(true, 'openrouter', dois(com), 0).texto,
    'Ligado, mas a tabela está vazia: o orquestrador continua escolhendo.',
  );
  assert.match(situacao(true, 'openrouter', dois({ erro: 'não abre' }), 3).texto, /a chave gravada não abre/);
  assert.deepEqual(situacao(true, 'openrouter', dois(com, com), 3), {
    texto: 'Rodando: o Jev escolhe a linha, pelo OpenRouter. Se um falhar, a task vai para o outro.',
    roda: true,
  });
  // com uma chave só, vale a dela, seja qual for o preferido
  assert.equal(situacao(true, 'openrouter', dois({}, com), 1).texto, 'Rodando: o Jev escolhe a linha, pelo TypeSafe.');
});

test('servidor antigo: a seção some, sem o campo na configuração ou sem a rota', () => {
  const t = abrir();
  assert.ok(t.raiz.hidden, 'antes de qualquer resposta');
  t.config(undefined);
  t.lista(dois());
  assert.ok(t.raiz.hidden, 'configuração sem os campos');
  t.config(true);
  assert.ok(!t.raiz.hidden);
  t.receber(null);
  assert.ok(t.raiz.hidden, 'sem a rota');
});

test('a frase de quem manda muda com o Jev rodando, e volta', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois({ tem_chave: true }));
  t.jev.linhas(2);
  assert.match(t.ordem.textContent, /a linha que o Jev escolher/);
  t.jev.linhas(0);
  assert.equal(t.ordem.textContent, 'sem o Jev');
});

test('ligar e trocar o serviço vão para a configuração', () => {
  const t = abrir();
  t.config(false);
  t.lista(dois());
  const liga = t.raiz.todos().find(e => e.attrs.role === 'switch')!;
  (liga.onchange as (ev: object) => void)({ target: { checked: true } });
  const seletor = t.raiz.todos().find(e => e.tag === 'select')!;
  seletor.value = 'typesafe';
  (seletor.onchange as () => void)();
  assert.deepEqual(t.mudancas, [{ decisor_ligado: true }, { decisor_servico: 'typesafe' }]);
});

test('gravar esvazia o campo na hora, e a chave não fica na tela', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois());
  const campo = t.campo('openrouter');
  assert.equal(campo.attrs.type, 'password');
  campo.focus();
  campo.value = CHAVE;
  t.apertar('openrouter', 'Gravar');
  assert.equal(campo.value, '');
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'gravar', servico: 'openrouter', chave: CHAVE });
  assert.ok(t.botao('openrouter', 'Gravando…'), 'o botão diz que está indo');
  t.receber({ pedido: 'gravar', servico: 'openrouter', ok: dois({ tem_chave: true }) });
  assert.ok(!t.visivel(campo));
  assert.match(t.linha('openrouter').textContent, /chave gravada/);
  assert.equal(documento.activeElement, t.botao('openrouter', 'Testar'));
  assert.ok(!t.raiz.textContent.includes(CHAVE));
  assert.ok(!JSON.stringify(t.raiz.todos().map(e => [e.attrs, e.value])).includes(CHAVE));
});

test('campo vazio não é mandado; a recusa aparece na linha, e o campo continua vazio', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois());
  t.apertar('typesafe', 'Gravar');
  assert.deepEqual(t.pedidos, []);
  assert.match(t.erro('typesafe'), /Cole a chave/);
  const campo = t.campo('typesafe');
  campo.value = 'curta';
  t.apertar('typesafe', 'Gravar');
  t.receber({ pedido: 'gravar', servico: 'typesafe', erro: 'isso não parece uma chave' });
  assert.equal(t.erro('typesafe'), 'isso não parece uma chave');
  assert.equal(campo.value, '');
  assert.equal(t.erro('openrouter'), '');
});

test('testar diz se a chave serve; sem resposta, o botão volta', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois({ tem_chave: true }));
  t.apertar('openrouter', 'Testar');
  t.receber({ pedido: 'testar', servico: 'openrouter', teste: { ok: true, motivo: '' } });
  assert.equal(t.aviso('openrouter'), 'A chave funcionou.');
  t.apertar('openrouter', 'Testar');
  t.receber({ pedido: 'testar', servico: 'openrouter', teste: { ok: false, motivo: 'a chave foi recusada' } });
  assert.equal(t.erro('openrouter'), 'O teste falhou: a chave foi recusada.');
  assert.equal(t.aviso('openrouter'), '');
  t.apertar('openrouter', 'Testar');
  t.prazos.at(-1)!();
  assert.match(t.erro('openrouter'), /Nada respondeu/);
  assert.ok(t.botao('openrouter', 'Testar'));
});

test('trocar abre o campo e desiste com Cancelar; apagar pergunta na própria linha, com o teclado em Cancelar', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois({ tem_chave: true }));
  const campo = t.campo('openrouter');
  t.apertar('openrouter', 'Trocar');
  assert.equal(documento.activeElement, campo);
  campo.value = CHAVE;
  t.apertar('openrouter', 'Cancelar');
  assert.equal(campo.value, '');
  assert.equal(documento.activeElement, t.botao('openrouter', 'Trocar'));

  t.apertar('openrouter', 'Apagar');
  assert.equal(documento.activeElement, t.botao('openrouter', 'Cancelar'));
  const esc = { key: 'Escape', preventDefault() {}, stopPropagation() {} };
  (t.linha('openrouter').lastElementChild!.onkeydown as (e: object) => void)(esc);
  assert.ok(t.botao('openrouter', 'Testar'), 'Esc desiste');
  assert.deepEqual(t.pedidos, []);

  t.apertar('openrouter', 'Apagar');
  t.apertar('openrouter', 'Apagar a chave');
  assert.deepEqual(t.pedidos, [{ tipo: 'apagar', servico: 'openrouter' }]);
  t.receber({ pedido: 'apagar', servico: 'openrouter', ok: dois() });
  assert.equal(documento.activeElement, campo);
  assert.equal(t.aviso('openrouter'), 'Chave apagada.');
});

test('chave que não abre: diz o porquê, pede de novo e deixa apagar', () => {
  const t = abrir();
  t.config(true);
  t.lista(dois({ erro: 'a chave gravada não abre neste computador' }));
  assert.equal(t.erro('openrouter'), 'A chave gravada não abre neste computador.');
  assert.ok(t.visivel(t.campo('openrouter')));
  assert.ok(t.botao('openrouter', 'Apagar'));
  assert.ok(!t.botao('openrouter', 'Testar'));
});

test('a validação do pedido não repete a chave na recusa, que vai para o log', () => {
  for (const ruim of [
    [{ tipo: 'gravar', servico: 'Não é serviço', chave: CHAVE }],
    [{ tipo: CHAVE, servico: 'typesafe', chave: CHAVE }],
    [{ tipo: 'gravar', servico: CHAVE, chave: CHAVE }],
    [{ tipo: 'gravar', servico: 'typesafe', chave: CHAVE.repeat(400) }],
    [CHAVE, CHAVE],
  ])
    assert.throws(
      () => validar('decisor', ruim),
      (e: Error) => e.message === 'pedido do Jev invalido',
    );
});

test('lado principal: a chave sai da mensagem de erro, o servidor antigo é null e nada vai para o log', async t => {
  const log = ['log', 'error', 'warn'].map(n => t.mock.method(console, n as 'log', () => {}));
  const respostas: (RespostaDecisor | null)[] = [];
  let falha: Error = new ErroHttp(400, `recebi "${CHAVE}" e não serve`);
  const jev = decisor(
    {
      pedir: async () => {
        throw falha;
      },
    },
    r => respostas.push(r),
  );
  await jev({ tipo: 'gravar', servico: 'typesafe', chave: ` ${CHAVE} ` });
  falha = new ErroHttp(404, '404 page not found');
  await jev({ tipo: 'ler' });
  assert.deepEqual(respostas, [{ pedido: 'gravar', servico: 'typesafe', erro: 'recebi "[oculto]" e não serve' }, null]);
  assert.equal(
    log.reduce((n, m) => n + m.mock.callCount(), 0),
    0,
  );
});

test('lado principal: o motivo do teste sai sem a chave, se o servidor a repetir', async () => {
  const respostas: (RespostaDecisor | null)[] = [];
  const jev = decisor({ pedir: async <T>() => ({ ok: false, motivo: `recusou Bearer ${CHAVE}` }) as T }, r =>
    respostas.push(r),
  );
  await jev({ tipo: 'testar', servico: 'typesafe' });
  assert.deepEqual(respostas, [
    { pedido: 'testar', servico: 'typesafe', teste: { ok: false, motivo: 'recusou [oculto]' } },
  ]);
});

test('ao lado do Testar, a tela diz que ele funciona com o Jev desligado; sem o botão, nada', () => {
  const t = abrir();
  t.config(false);
  t.lista(dois({ tem_chave: true }));
  const nota = (id: string) =>
    t
      .linha(id)
      .todos()
      .find(e => e.tag === 'p' && /Testar .*desligado/.test(e.textContent))!;
  assert.ok(t.botao('openrouter', 'Testar'));
  assert.ok(t.visivel(nota('openrouter')));
  assert.ok(!t.visivel(nota('typesafe')));
});
