// O login pelo cofre dentro da página: o passo "cofre" do agente. Conferir o endereço e o campo e escrever nele é uma função só,
// que roda dentro do documento do campo: a página não tem como trocar no meio, e a tecla não vai para outro lugar. Ela roda
// num mundo à parte, em que o que a página mudou no JavaScript não vale. E a trava: do campo que o cofre preencheu, o agente
// não copia nem apaga letra por letra para descobrir o resto; e a área de transferência, que é do dono, ele não usa. Sem
// Electron.
import { CAMPOS_DO_LOGIN, type CampoDoLogin, type CofreDoAgente } from './cofre-uso';
import type { Mesa } from './navegador-agir';
import { DE_NOVO, MUNDO } from './navegador-assumido';
import { Recusa } from './navegador-pedidos';
import { type Manda, quadroDe } from './navegador-quadros';

export interface MesaDoLogin extends Pick<Mesa, 'cdp' | 'pergunta' | 'ouPergunta'> {
  segredos: { doCofre(no: number, valor: string): void };
  cofre?: CofreDoAgente;
}

const TROCOU = 'a página trocou na hora de preencher, e nada ficou nela. Leia de novo';
const NAO_CABE: Record<CampoDoLogin, string> = {
  usuario: 'o usuário só entra num campo de texto de uma linha, ligado',
  senha: 'a senha só entra num campo de senha, ligado',
  codigo: 'o código só entra num campo de texto ou de número de uma linha, ligado',
};
const NOME: Record<CampoDoLogin, string> = { usuario: 'o usuário', senha: 'a senha', codigo: 'o código' };

// caixas: o campo, ou os de uma letra só a partir dele, em que muito site reparte o código
const COMUM = `
  const TIPOS = { usuario: /^(text|email|tel|number|search|url)$/, senha: /^password$/, codigo: /^(text|tel|number|password)$/ };
  const serve = c => !!c && c.isConnected && c.ownerDocument === document && c.tagName === 'INPUT' && TIPOS[campo].test(c.type) && !c.disabled && !c.readOnly;
  const origem = /^https?:$/.test(location.protocol) && self.origin === location.origin ? self.origin : '';
  const caixas = () => {
    if (this.maxLength !== 1 || campo === 'usuario') return [this];
    const todas = [...this.getRootNode().querySelectorAll('input')].filter(c => c.maxLength === 1 && serve(c));
    return todas.slice(todas.indexOf(this));
  };`;

const OLHAR = `function (campo) {${COMUM}
  return { origem, serve: serve(this), caixas: serve(this) ? caixas().length : 0 };
}`;

// letra por letra, com os avisos de tecla: máscara e botão que só liga ao digitar dependem deles. A senha, inteira: a página
// que repete o campo a cada tecla (console, busca, alerta) mostraria o começo dela, que não se reconhece. O que não fica
// como se escreveu é apagado
const ESCREVER = `function (esperada, campo, valor, qual) {${COMUM}
  if (origem !== esperada) return 'trocou';
  if (!serve(this)) return 'campo';
  let alvo = caixas()[qual];
  const raiz = this.getRootNode();
  const usados = new Set([alvo]);
  const pronto = () => serve(alvo) && raiz.activeElement === alvo;
  const desfazer = porque => {
    if (campo !== 'usuario') for (const c of usados) if (c?.value) {
      c.value = '';
      c.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return porque;
  };
  // sem a trava de pé (o quadro acabou de chegar) dá erro aqui, e nada se escreve
  const meu = c => { for (; c; c = c.getRootNode().host) globalThis.compassoMeus.add(c); };
  if (!serve(alvo)) return 'campo';
  if (campo !== 'usuario') meu(alvo);
  alvo.focus();
  if (!pronto()) return 'trocou';
  alvo.select();
  if (campo === 'senha' && alvo.maxLength >= 0 && valor.length > alvo.maxLength) return 'mudou';
  if (alvo.value) document.execCommand('delete');
  if (alvo.value) alvo.value = '';
  for (const parte of campo === 'senha' ? [valor] : valor) {
    const inteira = campo === 'senha';
    if (!pronto()) {
      // cada algarismo num campo, e a página passou ao próximo
      const outro = raiz.activeElement;
      if (campo !== 'codigo' || !serve(outro) || alvo.value.length !== 1) return desfazer('trocou');
      usados.add(alvo = outro);
      meu(alvo);
    }
    const t = { key: inteira ? 'Unidentified' : parte, bubbles: true, cancelable: true, composed: true };
    const com = n => ({ ...t, keyCode: n, which: n });
    // 229: o que o Chromium diz do texto que não veio de uma tecla
    const vk = com(inteira ? 229 : parte.toUpperCase().charCodeAt(0));
    const letra = parte.codePointAt(0);
    const segue = alvo.dispatchEvent(new KeyboardEvent('keydown', vk)) &&
      (inteira || alvo.dispatchEvent(new KeyboardEvent('keypress', { ...com(letra), charCode: letra })));
    if (!pronto()) return desfazer('trocou');
    if (segue && !document.execCommand('insertText', false, parte)) return desfazer('campo');
    alvo.dispatchEvent(new KeyboardEvent('keyup', vk));
  }
  const ficou = [...usados].map(c => c.value).join('');
  const so = s => s.toLowerCase().replace(/[^\\p{L}\\p{N}]/gu, '');
  const igual = campo === 'senha' ? ficou === valor && serve(alvo) : so(ficou) === so(valor);
  return igual ? 'ok' : desfazer('mudou');
}`;

const APAGAR = `function (campo) {${COMUM}
  for (const c of caixas()) if (c.value) {
    c.value = '';
    c.dispatchEvent(new Event('input', { bubbles: true }));
  }
}`;

interface Ramo {
  frame: { id: string };
  childFrames?: Ramo[];
}
interface Olhada {
  origem: string;
  serve: boolean;
  caixas: number;
}

/** Chama uma função nossa com o elemento em this, no mundo à parte do documento dele. */
async function noMundo(m: MesaDoLogin, no: number) {
  const quadro = quadroDe(no);
  const chamar = async <T>(objectId: string, functionDeclaration: string, args: unknown[]): Promise<T> => {
    const p = { objectId, functionDeclaration, arguments: args.map(value => ({ value })), returnByValue: true };
    const r = await m.cdp<{ result: { value: T }; exceptionDetails?: unknown }>('Runtime.callFunctionOn', p);
    if (r.exceptionDetails) throw new Recusa(TROCOU); // sem a mensagem: ela pode citar o valor
    return r.result.value;
  };
  const { frameTree } = await m.cdp<{ frameTree: Ramo }>('Page.getFrameTree', {}, quadro);
  const ids = (r: Ramo): string[] => [r.frame.id, ...(r.childFrames ?? []).flatMap(ids)];
  for (const frameId of ids(frameTree)) {
    try {
      const mundo = { frameId, worldName: MUNDO };
      const { executionContextId } = await m.cdp<{ executionContextId: number }>(
        'Page.createIsolatedWorld',
        mundo,
        quadro,
      );
      const { object } = await m.cdp<{ object: { objectId: string } }>('DOM.resolveNode', {
        backendNodeId: no,
        executionContextId,
      });
      const dele = await chamar<boolean>(
        object.objectId,
        'function () { return this.ownerDocument === document; }',
        [],
      );
      if (dele) return <T>(funcao: string, ...args: unknown[]) => chamar<T>(object.objectId, funcao, args);
    } catch (e) {
      if (e instanceof Recusa) throw e;
      // o nó não é deste quadro, ou o quadro saiu da página
    }
  }
  throw new Recusa('esse código não está mais na página. Leia de novo');
}

/** O passo. Devolve o que dizer dele; nenhum texto daqui traz o valor. */
export async function preencher(m: MesaDoLogin, no: number, nome: string, qual: string, ref: string): Promise<string> {
  const campo = CAMPOS_DO_LOGIN.find(c => c === qual);
  if (!campo || !m.cofre) throw new Recusa('campo é usuario, senha ou codigo');
  const rodar = await noMundo(m, no);
  const olhada = await rodar<Olhada>(OLHAR, campo);
  if (!olhada.serve) throw new Recusa(NAO_CABE[campo]);
  const { id, texto } = await m.cofre.valor(nome, campo, olhada.origem);
  const letras = [...texto];
  const partes = olhada.caixas > 1 ? letras : [texto];
  if (partes.length > olhada.caixas) throw new Recusa(`${NOME[campo]} não cabe nas caixas que a página dá para ele`);
  if (campo !== 'usuario') {
    m.segredos.doCofre(no, texto);
    // o código entra um algarismo por vez, e a página pode repetir o começo dele
    if (campo === 'codigo') for (let i = 4; i < texto.length; i++) m.segredos.doCofre(no, texto.slice(0, i));
  }
  let mudou = '';
  for (const [i, parte] of partes.entries()) {
    let r = '';
    const escrita = rodar<string>(ESCREVER, olhada.origem, campo, parte, i).then(
      x => (r = x),
      e => {
        if (e instanceof Recusa) throw e;
        throw new Recusa(TROCOU);
      },
    );
    await m.ouPergunta(escrita);
    if (m.pergunta()) return `comecei a preencher ${NOME[campo]} em ${ref}, e a página perguntou algo no meio`;
    if (r === 'mudou' && campo === 'usuario')
      mudou = ', mas a página mudou o texto: leia para ver'; // uma máscara
    else if (r !== 'ok' && i) await rodar(APAGAR, campo).catch(() => {}); // o começo do código, nas caixas de antes
    if (r === 'campo') throw new Recusa(NAO_CABE[campo]);
    if (r === 'ok' || mudou) continue;
    if (r === 'mudou') throw new Recusa(`o campo não ficou com ${NOME[campo]}, e o que havia nele foi apagado`);
    throw new Recusa(TROCOU);
  }
  await m.cofre.usou(id, olhada.origem);
  return `preenchi ${NOME[campo]} em ${ref}${mudou}`;
}

// ---------- a trava ----------

// fica em toda página desde o começo, antes dos scripts dela, e só age com compassoTrava. O dono, com a aba assumida, copia,
// cola e corrige à vontade: ali ela é solta. Com o agente, o site de um clique ou de um Ctrl+V dele leria o que o dono copiou,
// ou poria ali um comando para o dono colar num terminal
const TRAVA = `(() => {
  const meus = (globalThis.compassoMeus = new WeakSet());
  const parar = e => {
    if (!globalThis.compassoTrava) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const tecla = e => {
    if (e.isTrusted && meus.has(e.composedPath()[0]) && !/^(Enter|Tab|Escape)$/.test(e.key)) parar(e);
  };
  const ouvir = () => {
    addEventListener('keydown', tecla, true);
    for (const tipo of ['copy', 'cut', 'paste']) addEventListener(tipo, parar, true);
  };
  ouvir();
  ${DE_NOVO}
})()`;

const porNaPagina = (manda: Manda, sessao: string, source: string) =>
  manda(
    'Page.addScriptToEvaluateOnNewDocument',
    { source, worldName: MUNDO, runImmediately: true },
    sessao || undefined,
  );

/** Em cada sessão nova do depurador, depois do Page.enable. */
export async function porTrava(manda: Manda, sessao: string, travada: boolean): Promise<void> {
  await porNaPagina(manda, sessao, TRAVA);
  await travar(manda, [sessao], travada);
}

/** Liga ou solta nas páginas abertas e nas próximas: vale a última. */
export const travar = (manda: Manda, sessoes: string[], sim: boolean) =>
  Promise.all(sessoes.map(s => porNaPagina(manda, s, `globalThis.compassoTrava = ${sim}`)));
