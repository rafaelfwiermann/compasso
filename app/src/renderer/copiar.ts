// Copiar, conferido (copiarConferido, para a tela toda) e nos terminais: selecionar com o mouse ja copia; Ctrl+C com
// selecao copia em vez de interromper; OSC 52 de escrita vai para a area de transferencia (leitura, nunca). Script comum
// (sem import).
// Com o rastreio de mouse ligado (Claude Code em tela cheia) o arrasto e dele, que seleciona e copia sozinho.

const JANELA_CTRL_C_MS = 1000; // apos copiar, um Ctrl+C sem selecao ainda nao interrompe (o redesenho pode te-la tirado)
const LIMITE_OSC52 = 1_000_000; // caracteres de base64, ~750 KB de texto

type AcaoCopia = 'passar' | 'engolir' | 'copiar' | 'copiarELimpar';

function decidirTeclaCopia(
  e: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'code' | 'key'>,
  temSelecao: boolean,
  msDesdeCopia: number,
): AcaoCopia {
  if (!e.ctrlKey || e.altKey || e.metaKey) return 'passar'; // com Alt: AltGr
  const c = e.code === 'KeyC' || e.key.toLowerCase() === 'c';
  if ((c && e.shiftKey) || (e.key === 'Insert' && !e.shiftKey)) return temSelecao ? 'copiar' : 'engolir';
  if (!c) return 'passar';
  if (temSelecao) return 'copiarELimpar';
  return msDesdeCopia < JANELA_CTRL_C_MS ? 'engolir' : 'passar';
}

// O xterm ja junta as linhas quebradas pela largura; sobram os espacos que o programa escreveu no fim de cada uma.
// Selecao so de espacos vira '': nao ha o que copiar.
function limparCopia(selecao: string): string {
  const texto = selecao
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .join('\n');
  return texto.trim() ? texto : '';
}

/** O que copiar quando o botao do mouse solta; '' = nao mexer na area de transferencia. */
function textoAoSoltar(botao: number, selecao: string): string {
  return botao === 0 ? limparCopia(selecao) : '';
}

/** Texto de um OSC 52 de escrita ("c;<base64>"); null para leitura ("?"), invalido ou grande demais. */
function lerOsc52(dado: string): string | null {
  const b64 = dado.slice(dado.indexOf(';') + 1);
  if (!dado.includes(';') || b64.length > LIMITE_OSC52 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))) || null;
  } catch {
    return null;
  }
}

/** Todo o texto do terminal, com o historico; '' se nao ha nenhum. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o opcoes.js
function textoDoTerminal(term: Pick<import('@xterm/xterm').Terminal, 'selectAll' | 'getSelection' | 'clearSelection'>) {
  term.selectAll(); // o xterm ja junta as linhas quebradas pela largura
  const texto = limparCopia(term.getSelection()).trimEnd();
  term.clearSelection();
  return texto;
}

/** false: não copiou. O writeText resolve mesmo com a área negada ou ocupada: só relendo se sabe. */
async function copiarConferido(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    const lido = await navigator.clipboard.readText();
    return lido.replace(/\r/g, '') === texto.replace(/\r/g, '');
  } catch {
    return false;
  }
}

/**
 * Liga o copiar num terminal ja aberto em el. aoCopiar so e chamado quando o texto foi mesmo para a area. Devolve o copiar,
 * para o menu do terminal: false se nao foi.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function ligarCopia(term: import('@xterm/xterm').Terminal, el: HTMLElement, aoCopiar: () => void) {
  let copiadoEm = -Infinity;
  const copiar = async (texto: string): Promise<boolean> => {
    copiadoEm = performance.now(); // ja na tentativa: falhando, o Ctrl+C seguinte tambem nao pode interromper
    const copiou = await copiarConferido(texto);
    if (copiou) aoCopiar();
    return copiou;
  };

  el.addEventListener(
    'mousedown',
    e => {
      if (e.button !== 0) return;
      // O clique simples limpa a selecao do xterm, entao sobrar selecao no mouseup e sempre uma selecao feita agora.
      // no window: roda depois do mouseup do xterm (no document), com a selecao ja fechada
      window.addEventListener(
        'mouseup',
        u => {
          const texto = textoAoSoltar(u.button, term.getSelection());
          if (texto) void copiar(texto);
        },
        { once: true },
      );
    },
    true,
  );
  // Captura no painel: chega antes do xterm, sem disputar o attachCustomKeyEventHandler (ele aceita um so).
  el.addEventListener(
    'keydown',
    e => {
      if (!e.ctrlKey) return;
      const texto = limparCopia(term.getSelection());
      const acao = decidirTeclaCopia(e, texto !== '', performance.now() - copiadoEm);
      if (acao === 'passar') return;
      e.preventDefault();
      e.stopPropagation();
      if (acao === 'engolir') return;
      void copiar(texto).then(ok => {
        if (ok && acao === 'copiarELimpar') term.clearSelection();
      });
    },
    true,
  );
  term.parser.registerOscHandler(52, dado => {
    const texto = lerOsc52(dado);
    if (texto !== null) void copiar(texto);
    return true;
  });
  return copiar;
}
