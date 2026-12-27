// O que o agente faz numa página: clicar, digitar, teclar, escolher, rolar, esperar, voltar e responder à pergunta dela. Vale o efeito:
// antes de clicar se confere o que está no ponto, e depois de digitar, o que ficou no campo. Sem Electron.
import type { Cdp } from './navegador-ler';
import { type MesaDoLogin, preencher } from './navegador-login';
import { Recusa } from './navegador-pedidos';
import { doQuadro, mesmoQuadro } from './navegador-quadros';
import type { Segredos } from './navegador-segredos';

export interface Passo {
  faz: string;
  ref?: string;
  texto?: string;
  ms?: number;
  /** cofre: usuario, senha ou codigo; o nome da credencial vem em texto. */
  campo?: string;
}

/** A página à mão, como a aba (navegador-agente.ts) a entrega. */
export interface Mesa {
  cdp: Cdp;
  segredos: Pick<Segredos, 'eCampo' | 'guardar' | 'curto' | 'limpar' | 'doCofre' | 'preenchido' | 'usouCofre'>;
  cofre?: MesaDoLogin['cofre'];
  travar: MesaDoLogin['travar'];
  /** O nó do código; recusa se a última leitura não o mostrou. */
  no(ref: string): number;
  /** Quanto a página está reduzida na tela: o mouse do Chromium conta em pixels da tela. */
  escala(): number;
  /** Os eventos de mouse feitos aqui dentro são do agente; os outros a página não recebe. */
  comMouse<T>(f: () => Promise<T>): Promise<T>;
  /** O que a página pergunta e a segura até a resposta. */
  pergunta(): { responder(sim: boolean): void } | undefined;
  /** Espera f, ou a página perguntar algo no meio: aí f só acaba depois da resposta. */
  ouPergunta(f: Promise<unknown>): Promise<void>;
  /** Guarda as senhas à vista, antes de alguém as mostrar. */
  observar(): Promise<void>;
  /** A página parou de carregar o que a ação começou, ou passou do tempo. */
  assentar(): Promise<void>;
  dorme(ms: number): Promise<void>;
  /** A página e os quadros de outro site dela, como o cdp os conhece. */
  quadros(): number[];
  /** Dá um código a este nó, como se a leitura o tivesse mostrado. */
  mostrar(no: number): string;
  /** A aba já não está nesta página: ela abriu outra, ou se fechou. */
  trocou(): boolean;
  /** Fecha a página nova, ou volta uma no histórico; diz o que fez. */
  voltar(): Promise<string>;
}

/** Para dizer algo que veio da página, que não pode ir na recusa. */
class ComPagina extends Error {
  constructor(
    motivo: string,
    readonly pagina: string,
  ) {
    super(motivo);
  }
}

const MUDOU = 'esse código não está mais na página. Leia de novo';
const MAX_ESPERA = 20_000;
const ESPERA_TEXTO = 10_000;

async function objeto(m: Mesa, no: number): Promise<string> {
  try {
    const { object } = await m.cdp<{ object: { objectId: string } }>('DOM.resolveNode', { backendNodeId: no });
    return object.objectId;
  } catch (e) {
    if (e instanceof Recusa) throw e;
    throw new Recusa(MUDOU);
  }
}

/** Roda uma função nossa com o elemento em this. */
async function noElemento<T>(m: Mesa, no: number, funcao: string, ...args: unknown[]): Promise<T> {
  const r = await m.cdp<{ result: { value: T }; exceptionDetails?: unknown }>('Runtime.callFunctionOn', {
    objectId: await objeto(m, no),
    functionDeclaration: funcao,
    arguments: args.map(value => ({ value })),
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Recusa('a página não deixou fazer isso nesse elemento');
  return r.result.value;
}

async function trazerAVista(m: Mesa, no: number): Promise<void> {
  await objeto(m, no); // o nó que saiu da página tem o seu próprio recado
  await m.cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: no }).catch(e => {
    if (e instanceof Recusa) throw e;
    throw new Recusa('ele não está visível na página');
  });
}

/** O meio do elemento, em pixels da página, se é ele que receberia o clique. */
async function ponto(m: Mesa, no: number): Promise<{ x: number; y: number }> {
  await trazerAVista(m, no);
  const { quads } = await m
    .cdp<{ quads: number[][] }>('DOM.getContentQuads', { backendNodeId: no })
    .catch(() => ({ quads: [] as number[][] }));
  const q = quads.find(q => Math.abs(q[4] - q[0]) >= 1 && Math.abs(q[5] - q[1]) >= 1);
  if (!q) throw new Recusa('ele não está visível na página');
  const [x, y] = [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2];
  const ali = await m
    .cdp<{ backendNodeId: number }>('DOM.getNodeForLocation', { x: Math.round(x), y: Math.round(y) })
    .catch(() => undefined);
  if (ali && ali.backendNodeId !== no) {
    const r =
      mesmoQuadro(ali.backendNodeId, no) &&
      (await m
        .cdp<{ result: { value?: boolean } }>('Runtime.callFunctionOn', {
          objectId: await objeto(m, no),
          // o que está no ponto é parte dele, ou o rótulo que o aciona
          functionDeclaration: `function (ali) {
          for (let n = ali; n; n = n.parentNode || n.host) if (n === this || n.control === this) return true;
          return false;
        }`,
          arguments: [{ objectId: await objeto(m, ali.backendNodeId) }],
          returnByValue: true,
        })
        .catch(() => undefined));
    if (!r || !r.result.value)
      throw new ComPagina('algo na página está na frente dele (veja abaixo)', await naFrente(m, ali.backendNodeId));
  }
  return { x, y };
}

/** O que cobre: a caixa solta sobre a página (aviso de cookies, janela) de que o nó faz parte, ou ele mesmo. */
async function naFrente(m: Mesa, no: number): Promise<string> {
  const { result } = await m.cdp<{ result: { objectId: string } }>('Runtime.callFunctionOn', {
    objectId: await objeto(m, no),
    functionDeclaration: `function () {
      let c = this.nodeType === 1 ? this : this.parentElement;
      for (let n = c; n && n !== document.body; n = n.parentElement || n.getRootNode().host)
        if (n.matches('dialog, [role=dialog], [role=alertdialog]') || /fixed|sticky/.test(getComputedStyle(n).position)) c = n;
      return c;
    }`,
  });
  const { node } = await m.cdp<{ node: { backendNodeId: number } }>('DOM.describeNode', { objectId: result.objectId });
  const ref = m.mostrar(node.backendNodeId);
  const texto = await noElemento<string>(m, node.backendNodeId, `function () { return this.innerText || ''; }`);
  return `Na frente está ${ref} (leia com ref ${ref} para ver os botões): ${m.segredos.curto(texto.replace(/\s+/g, ' ').trim(), 200) || '(sem texto)'}`;
}

async function clicar(m: Mesa, no: number): Promise<void> {
  const p = await ponto(m, no);
  const e = m.escala();
  const b = { x: p.x * e, y: p.y * e, button: 'left', clickCount: 1 };
  const manda = (type: string, o: object) => m.cdp('Input.dispatchMouseEvent', { type, ...o });
  // os três juntos: em página escondida, esperar a resposta de um para mandar o outro trava
  await m.comMouse(() =>
    m.ouPergunta(
      Promise.all([manda('mouseMoved', { x: b.x, y: b.y }), manda('mousePressed', b), manda('mouseReleased', b)]),
    ),
  );
}

const PREPARAR = `function () {
  const tipo = (this.type || '').toLowerCase();
  if (this.disabled) return 'desligado';
  if (this.readOnly) return 'leitura';
  if (this.tagName === 'INPUT' && /^(date|time|month|week|datetime-local|color|range)$/.test(tipo)) return 'valor';
  if (this.tagName === 'INPUT' && tipo === 'file') return 'arquivo';
  if (this.tagName === 'TEXTAREA' || (this.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|image|hidden)$/.test(tipo))) {
    this.focus(); this.select(); return 'texto';
  }
  if (this.isContentEditable) { this.focus(); getSelection().selectAllChildren(this); return 'texto'; }
  return 'nao';
}`;
// data, hora, cor e afins não aceitam letra solta: o valor entra pelo próprio Chromium, com os avisos que a página espera
const POR_VALOR = `function (v) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(this, v);
  for (const e of ['input', 'change']) this.dispatchEvent(new Event(e, { bubbles: true }));
}`;

const NAO_DIGITA: Record<string, string> = {
  desligado: 'o campo está desligado',
  leitura: 'o campo é só de leitura',
  arquivo: 'escolher arquivo ainda não dá para fazer aqui',
  nao: 'isso não é um campo de texto',
};

const SELECIONAR = `function () { this.select ? this.select() : getSelection().selectAllChildren(this); return !!(this.value ?? this.textContent); }`;
const MAX_TECLAS = 200;

/**
 * Tecla por tecla, como gente: máscara e busca costumam reagir a elas, e não ao texto que aparece pronto. Texto comprido ou de
 * várias linhas entra de uma vez: a tecla Enter enviaria o formulário.
 */
async function porTeclas(m: Mesa, no: number, texto: string): Promise<void> {
  await m.dorme(30); // há máscara que arruma o cursor logo depois do foco
  if (await noElemento<boolean>(m, no, SELECIONAR)) await tecla(m, 'Backspace');
  if (m.pergunta() || !texto) return;
  if (texto.length > MAX_TECLAS || /\p{Cc}/u.test(texto))
    return m.ouPergunta(m.cdp('Input.insertText', { text: texto }));
  const eventos = [...texto].flatMap(c => {
    const { text = c, ...t } = (lerTecla(c) ?? { key: c }) as { text?: string };
    const quais = /[A-Z]/.test(c) ? { ...t, modifiers: COM.shift } : t;
    return [
      { type: 'keyDown', text, ...quais },
      { type: 'keyUp', ...quais },
    ];
  });
  await m.ouPergunta(Promise.all(eventos.map(e => m.cdp('Input.dispatchKeyEvent', e))));
}

/** Devolve o que ficou no campo, se não foi o que se digitou; é da página. */
async function digitar(m: Mesa, no: number, texto: string): Promise<string> {
  if (m.segredos.preenchido(no))
    throw new Recusa('esse campo foi preenchido pelo cofre. Para trocar o que está nele, use o passo cofre de novo');
  await trazerAVista(m, no);
  const como = await noElemento<string>(m, no, PREPARAR);
  if (NAO_DIGITA[como]) throw new Recusa(NAO_DIGITA[como]);
  const senha = m.segredos.eCampo(no);
  if (senha) m.segredos.guardar(texto);
  if (como === 'valor') await m.ouPergunta(noElemento(m, no, POR_VALOR, texto));
  else await porTeclas(m, no, texto);
  if (m.pergunta()) return '';
  const ficou = await noElemento<string>(m, no, `function () { return String(this.value ?? this.innerText ?? ''); }`);
  const igual = (s: string) => s.replace(/\r/g, '').trim();
  if (igual(ficou) === igual(texto)) return '';
  if (senha) throw new Recusa('o campo de senha não ficou com o que foi digitado');
  if (como === 'valor' && !ficou) throw new Recusa('o campo não aceitou esse valor. Data é 2026-12-31, e hora é 14:30');
  return m.segredos.curto(ficou, 200) || '(vazio)';
}

const NOMES: Record<string, [key: string, code: string, vk: number, text?: string]> = {
  enter: ['Enter', 'Enter', 13, '\r'],
  tab: ['Tab', 'Tab', 9],
  esc: ['Escape', 'Escape', 27],
  escape: ['Escape', 'Escape', 27],
  espaço: [' ', 'Space', 32, ' '],
  espaco: [' ', 'Space', 32, ' '],
  space: [' ', 'Space', 32, ' '],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  arrowup: ['ArrowUp', 'ArrowUp', 38],
  arrowright: ['ArrowRight', 'ArrowRight', 39],
  arrowdown: ['ArrowDown', 'ArrowDown', 40],
};
const COM: Record<string, number> = { alt: 1, ctrl: 2, control: 2, shift: 8 };

/** "Ctrl+A" como o Chromium o recebe. null: não é tecla. Pura. */
export function lerTecla(texto: string): object | null {
  const partes = texto.length === 1 ? [texto] : texto.split('+').map(p => p.trim());
  const nome = partes.pop()!;
  let modifiers = 0;
  for (const p of partes) {
    if (!COM[p.toLowerCase()]) return null;
    modifiers |= COM[p.toLowerCase()];
  }
  const f = /^f([1-9]|1[0-2])$/i.exec(nome);
  const [key, code, vk, text] = f
    ? [nome.toUpperCase(), nome.toUpperCase(), 111 + Number(f[1])]
    : (NOMES[nome.toLowerCase()] ??
      (/^[a-z]$/i.test(nome)
        ? [nome, `Key${nome.toUpperCase()}`, nome.toUpperCase().charCodeAt(0), nome]
        : /^\d$/.test(nome)
          ? [nome, `Digit${nome}`, nome.charCodeAt(0), nome]
          : []));
  if (!key) return null;
  const escreve = text !== undefined && !(modifiers & (COM.ctrl | COM.alt));
  return { key, code, windowsVirtualKeyCode: vk, modifiers, ...(escreve && { text }) };
}

async function tecla(m: Mesa, texto: string): Promise<void> {
  const t = lerTecla(texto) as { text?: string } | null;
  if (!t) throw new Recusa('não conheço essa tecla. Use Enter, Tab, Escape, ArrowDown, F2, uma letra ou Ctrl+A');
  const { text, ...semTexto } = t;
  await m.ouPergunta(
    Promise.all([
      m.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...t }),
      m.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...semTexto }),
    ]),
  );
}

const ESCOLHER = `function (t) {
  if (this.tagName !== 'SELECT') return { nao: 'nao' };
  if (this.disabled) return { nao: 'desligado' };
  const n = s => s.trim().replace(/\\s+/g, ' ').toLowerCase();
  const o = [...this.options].find(x => n(x.text) === n(t) || x.value === t);
  if (!o) return { opcoes: [...this.options].slice(0, 30).map(x => x.text.trim()) };
  if (o.disabled) return { nao: 'opcao' };
  if (!this.multiple) this.selectedIndex = o.index; else o.selected = true;
  for (const e of ['input', 'change']) this.dispatchEvent(new Event(e, { bubbles: true }));
  return {};
}`;
const NAO_ESCOLHE: Record<string, string> = {
  nao: 'isso não é uma lista do navegador: clique nela e depois na opção que aparecer',
  desligado: 'a lista está desligada',
  opcao: 'essa opção está desligada',
};

/** Rola a caixa que rola: a do elemento, ou a que está no meio da tela. Diz se ainda há o que ver. */
const ROLAR = `function (para, doElemento) {
  let c = doElemento ? this : document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  const rola = e => e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY);
  while (c && c !== document.body && c !== document.documentElement && !rola(c)) c = c.parentElement;
  if (!c || c === document.body) c = document.scrollingElement || document.documentElement;
  const passo = c.clientHeight * 0.8;
  const topo = { baixo: c.scrollTop + passo, cima: c.scrollTop - passo, topo: 0, fim: c.scrollHeight }[para];
  c.scrollTo({ top: topo, behavior: 'instant' });
  return [c.scrollTop > 1, c.scrollTop + c.clientHeight < c.scrollHeight - 1];
}`;

async function rolar(m: Mesa, no: number | undefined, para: string): Promise<string> {
  if (no !== undefined && !para) {
    await trazerAVista(m, no);
    return '';
  }
  let acima: boolean, abaixo: boolean;
  if (no !== undefined) [acima, abaixo] = await noElemento<boolean[]>(m, no, ROLAR, para, true);
  else {
    const expression = `(${ROLAR}).call(null, ${JSON.stringify(para || 'baixo')}, false)`;
    const r = await m.cdp<{ result: { value: boolean[] } }>('Runtime.evaluate', { expression, returnByValue: true });
    [acima, abaixo] = r.result.value ?? [false, false];
  }
  return abaixo ? ' (há mais abaixo)' : acima ? ' (chegou ao fim)' : ' (não há o que rolar)';
}

async function esperar(m: Mesa, texto: string, ms: number): Promise<void> {
  if (!texto) return m.dorme(Math.min(ms, MAX_ESPERA));
  const teto = Math.min(ms || ESPERA_TEXTO, MAX_ESPERA);
  const expression = `!!document.body && document.body.innerText.includes(${JSON.stringify(texto)})`;
  for (let passou = 0; ; passou += 200) {
    for (const q of m.quadros()) {
      const r = m.cdp<{ result: { value?: boolean } }>('Runtime.evaluate', { expression, returnByValue: true }, q);
      if (!(await (q ? doQuadro(r) : r))?.result.value) continue;
      if (!m.segredos.usouCofre) return;
      // esperar por um palpite diria, letra por letra, o segredo que a página mostra: vale o texto já coberto
      const tudo = { expression: 'document.body.innerText', returnByValue: true };
      const inteiro = await m.cdp<{ result: { value?: string } }>('Runtime.evaluate', tudo, q);
      if (m.segredos.limpar(String(inteiro.result.value ?? '')).includes(texto)) return;
    }
    if (passou >= teto) throw new Recusa(`o texto não apareceu em ${Math.round(teto / 1000)} s`);
    await m.dorme(200);
    if (m.pergunta()) return;
  }
}

/** Um passo. Devolve o que dizer dele e, em pagina, o que veio dela. */
async function fazer(m: Mesa, p: Passo): Promise<{ texto: string; pagina?: string }> {
  const texto = p.texto ?? '';
  const no = p.ref ? m.no(p.ref) : undefined;
  const em = p.ref ? ` em ${p.ref}` : '';
  switch (p.faz) {
    case 'clicar':
      await clicar(m, no!);
      return { texto: `cliquei${em}` };
    case 'digitar': {
      const ficou = await digitar(m, no!, texto);
      const pagina = ficou && `O campo ${p.ref} ficou diferente do que foi digitado: ${ficou}`;
      return { texto: `digitei${em}${ficou ? ', mas a página mudou o texto (veja abaixo)' : ''}`, pagina };
    }
    case 'cofre':
      return { texto: await preencher(m, no!, texto, p.campo ?? '', p.ref!) };
    case 'tecla':
      if (no !== undefined) await noElemento(m, no, 'function () { this.focus(); }');
      await tecla(m, texto);
      return { texto: `apertei a tecla${em}` };
    case 'escolher': {
      const r = await noElemento<{ nao?: string; opcoes?: string[] }>(m, no!, ESCOLHER, texto);
      if (r.nao) throw new Recusa(NAO_ESCOLHE[r.nao]);
      if (r.opcoes)
        throw new ComPagina(
          'essa opção não existe (as que há estão abaixo)',
          `Opções de ${p.ref}: ${r.opcoes.join('; ')}`,
        );
      return { texto: `escolhi${em}` };
    }
    case 'rolar':
      return { texto: `rolei${await rolar(m, no, texto)}` };
    case 'esperar':
      await esperar(m, texto, p.ms ?? 0);
      return { texto: 'esperei' };
    case 'voltar':
      return { texto: await m.voltar() };
    case 'responder': {
      const q = m.pergunta();
      if (!q) throw new Recusa('a página não está perguntando nada');
      q.responder(texto === 'sim');
      return { texto: 'respondi à pergunta da página' };
    }
  }
  throw new Recusa('esta versão do app não conhece esse passo. Peça ao dono para fechar e abrir o compasso');
}

/**
 * Os passos, em ordem, até o primeiro que não dá. acabouOTempo: o prazo do pedido venceu, e o que já foi feito é contado; o
 * corte (o dono parou, o agente acabou) sobe para quem chamou.
 */
export async function agir(m: Mesa, passos: Passo[], acabouOTempo: () => boolean) {
  const feitos: string[] = [];
  const antesDo = (n: number) => `Parei antes do passo ${n}: a página da sua aba mudou.`;
  const pagina: string[] = [];
  let parou = '';
  for (const [i, p] of passos.entries()) {
    try {
      if (m.pergunta() && p.faz !== 'responder') {
        parou = `Parei antes do passo ${i + 1}: a página está perguntando algo. Responda com o passo responder (sim ou não).`;
        break;
      }
      if (!m.pergunta()) await m.observar();
      const r = await fazer(m, p);
      feitos.push(`${i + 1}. ${r.texto}`);
      if (r.pagina) pagina.push(r.pagina);
      if (!m.pergunta() && !m.trocou()) await m.assentar();
      if (!m.trocou()) continue;
      if (i + 1 < passos.length) parou = antesDo(i + 2);
      break;
    } catch (e) {
      if (m.trocou()) {
        // o passo já contado se fez, e quem falhou foi a espera depois dele
        if (feitos.length <= i) parou = `O passo ${i + 1} (${p.faz}) saiu, e a página se fechou no meio dele.`;
        else if (i + 1 < passos.length) parou = antesDo(i + 2);
        break;
      }
      const daPagina = e instanceof ComPagina;
      if (daPagina) pagina.push(e.pagina);
      if (!daPagina && !acabouOTempo() && !(e instanceof Recusa)) throw e;
      const motivo = acabouOTempo() && !daPagina ? 'acabou o tempo, e não sei se ele foi feito' : (e as Error).message;
      parou = `Parei no passo ${i + 1}: ${motivo}.`;
      break;
    }
  }
  return { texto: [...feitos, parou].filter(Boolean).join('\n'), pagina, parou: !!parou };
}
