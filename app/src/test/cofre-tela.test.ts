// A página "Cofre" (renderer/config-cofre.ts): o segredo só sai do campo depois de o resto ser aceito, sai no mesmo instante e não
// fica na tela. Com um DOM e uma ponte de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { CredencialTela, PedidoCofre, RespostaCofre } from '../comum/cofre';
import { validar } from '../comum/ipc';
import { documento, El, focar } from './dom-falso';

const SEGREDO = 'senha-inventada-ZQ8#x1';
const TOTP = 'JBSWY3DPEHPK3PXP';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const montar = runInThisContext(`(function (window, document, ponte, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-automatico-regras', 'config-cofre'].map(ler).join('\n')}
  return ConfigCofre; })`);

const item = (mais: Partial<CredencialTela> = {}): CredencialTela => ({
  id: 'a1',
  nome: 'ERP de teste',
  tipo: 'site',
  endereco: 'https://erp.exemplo.com/',
  usuario: 'ana',
  observacao: '',
  projetos: null,
  temDoisFatores: false,
  ...mais,
});

function abrir(itens: CredencialTela[] = []) {
  const pedidos: PedidoCofre[] = [];
  const prazos: (() => void)[] = [];
  let receber: (r: RespostaCofre) => void = () => {};
  const ponte = {
    cofre: (p: PedidoCofre) => pedidos.push(validar('cofre', [structuredClone(p)])[0]),
    aoCofre: (f: typeof receber) => (receber = f),
  };
  focar(null);
  const Config = montar(
    {},
    documento,
    ponte,
    (f: () => void) => prazos.push(f),
    () => {},
  ) as typeof ConfigCofre;
  const pagina = Config.criar();
  const raiz = pagina.pagina[0] as unknown as El;
  documento.body.replaceChildren(raiz);
  const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));
  const botao = (texto: string) => raiz.todos().find(e => e.tag === 'button' && visivel(e) && e.textContent === texto);
  const apertar = (texto: string) => {
    const b = botao(texto);
    assert.ok(b, `há o botão ${texto}`);
    b.focus();
    if (b.getAttribute('type') === 'submit') enviar();
    else (b.onclick as () => void)();
  };
  const form = raiz.querySelector('.cofre-form')!;
  const enviar = () => (form.onsubmit as (e: object) => void)({ preventDefault() {} });
  const [nome, endereco, usuario] = form.querySelectorAll('input').filter(e => e.attrs.type === 'text');
  const [segredo, codigo] = form.querySelectorAll('[type="password"]');
  pagina.ler();
  receber({ n: 0, itens });
  return {
    raiz,
    form,
    pedidos,
    prazos,
    pagina,
    apertar,
    botao,
    enviar,
    visivel,
    nome,
    endereco,
    usuario,
    segredo,
    codigo,
    receber: (r: RespostaCofre) => receber(r),
    ultimo: () => pedidos.at(-1) as Extract<PedidoCofre, { n: number }>,
  };
}

/** Tudo o que a página mostra ou guarda num elemento. */
const naTela = (e: El) =>
  [e, ...e.todos()].map(x => `${x.textContent} ${x.value} ${JSON.stringify(x.attrs)}`).join('|');

test('o segredo só vai depois de o resto ser aceito, e sai do campo no mesmo instante', () => {
  const t = abrir();
  assert.match(t.raiz.textContent, /um programa ou agente que tente de propósito/);
  assert.match(t.raiz.textContent, /Nenhuma credencial ainda/);
  t.apertar('Nova credencial');
  assert.equal(documento.activeElement, t.nome);
  t.nome.value = 'ERP de teste';
  t.endereco.value = 'erp.exemplo.com';
  t.segredo.value = SEGREDO;
  t.codigo.value = TOTP;
  t.apertar('Gravar');

  assert.equal(t.ultimo().tipo, 'conferir');
  assert.ok(!JSON.stringify(t.pedidos).includes(SEGREDO));
  t.receber({ n: t.ultimo().n, erro: 'O endereço precisa começar com https://.', campo: 'endereco' });
  assert.equal(t.segredo.value, SEGREDO, 'o erro de endereço não faz perder a senha');
  assert.equal(t.endereco.getAttribute('aria-invalid'), 'true');
  assert.equal(documento.activeElement, t.endereco);

  t.endereco.value = 'https://erp.exemplo.com';
  t.enviar();
  t.receber({ n: t.ultimo().n });
  const gravar = t.ultimo() as Extract<PedidoCofre, { tipo: 'gravar' }>;
  assert.equal(gravar.tipo, 'gravar');
  assert.equal(gravar.dados.segredo, SEGREDO);
  assert.equal(gravar.dados.doisFatores, TOTP);
  assert.equal(t.segredo.value, '');
  assert.equal(t.codigo.value, '');
  t.enviar(); // um segundo Enter enquanto grava não manda de novo
  assert.equal(t.ultimo(), gravar);

  t.receber({ n: gravar.n, itens: [item({ temDoisFatores: true })] });
  assert.equal(t.form.hidden, true);
  assert.match(t.raiz.textContent, /Credencial gravada\./);
  assert.match(t.raiz.textContent, /ana · https:\/\/erp\.exemplo\.com/);
  assert.equal(documento.activeElement, t.botao('Editar'));
  for (const s of [SEGREDO, TOTP]) assert.ok(!naTela(t.raiz).includes(s));
});

test('a recusa depois de o segredo ir pede para digitar de novo; o que não responde solta o botão', () => {
  const t = abrir([item()]);
  t.apertar('Editar');
  assert.equal(t.segredo.placeholder, 'gravado');
  assert.equal(t.segredo.value, '');
  t.segredo.value = SEGREDO;
  t.enviar();
  t.receber({ n: t.ultimo().n });
  t.receber({ n: t.ultimo().n, erro: 'Não deu para gravar o cofre (ENOSPC).' });
  assert.match(t.raiz.textContent, /ENOSPC\)\. Digite de novo/);
  assert.equal(t.segredo.value, '');

  t.enviar();
  t.prazos.at(-1)!();
  assert.match(t.raiz.textContent, /Nada respondeu/);
  assert.equal(t.botao('Gravar')!.getAttribute('aria-disabled'), null);
});

test('cancelar, e abrir as Configurações de novo, limpam o que estava no campo escondido', () => {
  const t = abrir([item()]);
  t.apertar('Nova credencial');
  t.segredo.value = SEGREDO;
  t.pagina.ler();
  assert.equal(t.segredo.value, '');
  t.segredo.value = SEGREDO;
  t.apertar('Cancelar');
  assert.equal(t.segredo.value, '');
});

test('apagar pergunta na própria página; a busca e o cofre parado aparecem', () => {
  const t = abrir([item(), item({ id: 'b2', nome: 'Banco', projetos: ['ws-fora'] })]);
  assert.match(t.raiz.textContent, /Vale em: um projeto fora da lista\./);
  t.apertar('Apagar');
  assert.equal(documento.activeElement, t.botao('Cancelar'));
  assert.equal(t.pedidos.filter(p => p.tipo === 'apagar').length, 0);
  t.apertar('Apagar a credencial');
  assert.deepEqual(t.ultimo(), { tipo: 'apagar', n: t.ultimo().n, id: 'a1' });
  t.receber({ n: t.ultimo().n, itens: [item({ id: 'b2', nome: 'Banco' })] });
  assert.match(t.raiz.textContent, /Credencial apagada\./);

  const busca = t.raiz.querySelector('[type="search"]')!;
  busca.value = 'nada disso';
  (busca.oninput as () => void)();
  assert.match(t.raiz.textContent, /Nada com “nada disso”\./);

  t.receber({ n: 0, parado: 'O cofre está estragado. Arquivo: C:\\x' });
  assert.match(t.raiz.textContent, /está estragado/);
  assert.equal(t.botao('Nova credencial'), undefined);
  assert.ok(t.botao('Ler de novo'));
});

test('o que saiu do campo escondido não volta por desfazer e refazer: o tipo troca e volta, e o Chromium esquece', () => {
  const t = abrir();
  const tipos: string[] = [];
  for (const [i, campo] of [t.segredo, t.codigo].entries())
    Object.defineProperty(campo, 'type', { set: (v: string) => tipos.push(`${i} ${v} ${campo.value}|`) });
  const limpou = (quando: string) =>
    assert.deepEqual(tipos.splice(0).sort(), ['0 password |', '0 text |', '1 password |', '1 text |'], quando);
  t.apertar('Nova credencial');
  tipos.length = 0;
  t.segredo.value = SEGREDO;
  t.codigo.value = TOTP;
  t.enviar();
  t.receber({ n: t.ultimo().n });
  assert.equal(t.ultimo().tipo, 'gravar');
  limpou('ao gravar');
  t.receber({ n: t.ultimo().n, erro: 'não deu' });
  t.segredo.value = SEGREDO;
  t.apertar('Cancelar');
  limpou('ao cancelar');
  t.pagina.ler();
  limpou('ao abrir as Configurações de novo');
});
