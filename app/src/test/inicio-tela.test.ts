// O botão "Começar" do Início, com um DOM de mentira que só guarda o que a tela escreve nele.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

class El {
  attrs: Record<string, string> = {};
  filhos: (El | string)[] = [];
  dataset = {};
  classList = { add() {} };
  value = '';
  disabled = false;
  onsubmit?: (e: { preventDefault(): void }) => void;
  constructor(public tag: string) {}
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  toggleAttribute() {}
  append(...f: (El | string)[]) {
    this.filhos.push(...f);
  }
  replaceChildren(...f: (El | string)[]) {
    this.filhos = f;
  }
  contains() {
    return false;
  }
  get textContent(): string {
    return this.filhos.map(f => (f instanceof El ? f.textContent : f)).join('');
  }
  set textContent(t: string) {
    this.filhos = [t];
  }
  achar(tag: string): El[] {
    return this.filhos.flatMap(f => (f instanceof El ? [...(f.tag === tag ? [f] : []), ...f.achar(tag)] : []));
  }
  querySelector(tag: string) {
    return this.achar(tag)[0];
  }
}

const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'inicio']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const Tela = runInThisContext(`(function (window, document) {${fonte}\nreturn Inicio; })`)(
  { sessionStorage: { getItem: () => JSON.stringify({ pedido: 'Arrumar o login' }), setItem() {} } },
  { createElement: (t: string) => new El(t), activeElement: null },
) as typeof Inicio;

test('"Começando…" segue aceso e não deixa pedir duas vezes; sem resposta, o botão volta', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const criadas: string[] = [];
  const raiz = new El('section');
  const tela = Tela.criar(raiz as unknown as HTMLElement, {
    ...{ continuar() {}, abrirTerminais() {}, mapa() {}, vivo: () => false },
    criar: nome => void criadas.push(nome),
  });
  const estado = { projeto: 'p', caminho: 'C:\\p', missoes: [] };
  const [form] = raiz.achar('form');
  const comecar = form.achar('button')[0];
  const enviar = () => form.onsubmit!({ preventDefault() {} });

  assert.equal(comecar.disabled, true, 'sem estado do servidor não há o que pedir');
  tela.desenhar(estado);
  assert.deepEqual([comecar.disabled, comecar.textContent], [false, 'Começar']);
  enviar();
  enviar();
  assert.deepEqual(criadas, ['Arrumar o login']);
  assert.deepEqual(
    [comecar.disabled, comecar.attrs['aria-disabled'], comecar.textContent],
    [false, 'true', 'Começando…'],
  );
  mock.timers.tick(30000);
  assert.deepEqual([comecar.attrs['aria-disabled'], comecar.textContent], [undefined, 'Começar']);
  enviar();
  assert.equal(criadas.length, 2);
  tela.soltar(); // o servidor recusou
  assert.equal(comecar.attrs['aria-disabled'], undefined);
  mock.timers.reset();
});
