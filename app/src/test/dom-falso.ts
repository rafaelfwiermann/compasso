// Um DOM de mentira para os testes das páginas das Configurações: só o que elas usam, sem medida nem estilo.

let ativo: El | null = null;
export const focar = (e: El | null) => void (ativo = e);
export class El {
  attrs: Record<string, string> = {};
  childNodes: (El | string)[] = [];
  pai: El | null = null;
  value = '';
  innerHTML = '';
  inert = false;
  style: Record<string, string> = {};
  [k: string]: unknown;
  constructor(public tag: string) {}
  dataset = new Proxy({} as Record<string, string | undefined>, {
    get: (_, k) => this.attrs[`data-${String(k)}`],
    set: (_, k, v) => ((this.attrs[`data-${String(k)}`] = String(v)), true),
  });
  get className() {
    return this.attrs.class ?? '';
  }
  set className(v: string) {
    this.attrs.class = v;
  }
  get id() {
    return this.attrs.id ?? '';
  }
  set id(v: string) {
    this.attrs.id = v;
  }
  get hidden() {
    return 'hidden' in this.attrs;
  }
  set hidden(v: boolean) {
    this.toggleAttribute('hidden', v);
  }
  get disabled() {
    return 'disabled' in this.attrs;
  }
  set disabled(v: boolean) {
    this.toggleAttribute('disabled', v);
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  toggleAttribute(k: string, sim: boolean) {
    if (sim) this.attrs[k] = '';
    else delete this.attrs[k];
  }
  get isConnected(): boolean {
    return this === documento.body || !!this.pai?.isConnected;
  }
  get parentElement() {
    return this.pai;
  }
  hasChildNodes() {
    return this.childNodes.length > 0;
  }
  get children() {
    return this.childNodes.filter((n): n is El => n instanceof El);
  }
  /** Só do <select>. */
  get options() {
    return this.querySelectorAll('option');
  }
  get firstElementChild(): El | null {
    return this.children[0] ?? null;
  }
  get lastElementChild(): El | null {
    return this.children.at(-1) ?? null;
  }
  append(...ns: (El | string)[]) {
    for (const n of ns) {
      if (n instanceof El) {
        n.remove();
        n.pai = this;
      }
      this.childNodes.push(n);
    }
  }
  prepend(...ns: (El | string)[]) {
    const resto = this.childNodes.filter(n => !ns.includes(n));
    this.childNodes = [];
    this.append(...ns, ...resto);
  }
  before(n: El) {
    const p = this.pai!;
    n.pai = p;
    p.childNodes.splice(p.childNodes.indexOf(this), 0, n);
  }
  after(...ns: El[]) {
    const p = this.pai!;
    for (const n of ns) n.pai = p;
    p.childNodes.splice(p.childNodes.indexOf(this) + 1, 0, ...ns);
  }
  replaceWith(...ns: El[]) {
    if (!this.pai) return;
    for (const n of ns) this.before(n);
    this.remove();
  }
  replaceChildren(...ns: (El | string)[]) {
    for (const c of this.children) c.pai = null;
    this.childNodes = [];
    this.append(...ns);
  }
  remove() {
    if (this.pai) this.pai.childNodes = this.pai.childNodes.filter(n => n !== this);
    this.pai = null;
  }
  get textContent(): string {
    return this.childNodes.map(n => (n instanceof El ? n.textContent : n)).join('');
  }
  set textContent(t: string) {
    this.replaceChildren(...(t ? [t] : []));
  }
  todos(): El[] {
    return this.children.flatMap(c => [c, ...c.todos()]);
  }
  /** Só "tag", "#id", ".classe", "[atributo]" e '[atributo="valor"]', separados por vírgula. */
  matches(seletor: string): boolean {
    return seletor.split(', ').some(s => {
      if (s[0] === '#') return this.id === s.slice(1);
      if (s[0] === '.') return this.className.split(' ').includes(s.slice(1));
      if (s[0] !== '[') return this.tag === s;
      const [, k, v] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(s)!;
      return k in this.attrs && (v === undefined || this.attrs[k] === v);
    });
  }
  querySelectorAll(seletor: string) {
    return this.todos().filter(e => e.matches(seletor));
  }
  querySelector(seletor: string) {
    return this.querySelectorAll(seletor)[0] ?? null;
  }
  closest(seletor: string): El | null {
    return this.matches(seletor) ? this : (this.pai?.closest(seletor) ?? null);
  }
  contains(e: El | null) {
    return !!e && (e === this || this.todos().includes(e));
  }
  /** Um por tipo, que é o que os testes usam. */
  addEventListener(tipo: string, ouvinte: unknown) {
    this[`on${tipo}`] = ouvinte;
  }
  select() {}
  scrollIntoView() {}
  focus() {
    if (!this.disabled && !this.hidden) focar(this);
  }
}

export const documento: {
  createElement(t: string): El;
  body: El;
  querySelectorAll(seletor: string): El[];
  querySelector(seletor: string): El | null;
  readonly activeElement: El | null;
} = {
  createElement: (t: string) => new El(t),
  body: new El('body'),
  querySelectorAll: (seletor: string) => documento.body.querySelectorAll(seletor),
  querySelector: (seletor: string) => documento.body.querySelector(seletor),
  get activeElement() {
    return ativo;
  },
};
export const guardado = (de: Map<string, string>) => ({
  getItem: (k: string) => de.get(k) ?? null,
  setItem: (k: string, v: string) => void de.set(k, v),
  removeItem: (k: string) => void de.delete(k),
});
