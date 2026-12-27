// O que um site pergunta ao dono: sair com algo por salvar, alert e confirm. O Electron abriria uma janela do Windows, que
// prende a do app (e a de sair para o processo principal, com todos os terminais); aqui a pergunta vai para o painel e só a
// aba dela espera. Do Electron, só os tipos.
import type { WebContents } from 'electron';
import type { PerguntaNavegador } from '../comum/navegador';

/** O que se guarda na aba. */
export interface Perguntas {
  /** A que espera resposta. */
  pergunta?: PerguntaNavegador & { responder(sim: boolean): void; largada?(): void };
  /** O que o dono pediu e pode esbarrar na pergunta de sair; sem isto, quem quis sair foi a página (um link). */
  tentou?: () => void;
  /** O dono já disse "Sair" desta página. */
  podeSair?: boolean;
}

interface Dialogo {
  dialogType: 'alert' | 'confirm' | 'prompt';
  messageText: string;
  frame: { origin: string } | null;
}

const MAX_TEXTO = 1000;
let ultima = 0;

/** A pergunta some sem resposta: outra tomou o lugar, ou a página dela saiu. */
export function largarPergunta(aba: Perguntas): void {
  const p = aba.pergunta;
  aba.pergunta = undefined;
  p?.largada?.();
}

/** largada: sumiu sem resposta. */
export function perguntarNaAba(
  aba: Perguntas,
  p: Omit<PerguntaNavegador, 'id'>,
  resposta: (sim: boolean) => void,
  mudou: () => void,
  largada?: () => void,
): void {
  const id = ++ultima;
  const responder = (sim: boolean) => {
    if (aba.pergunta?.id !== id) return;
    aba.pergunta = undefined;
    resposta(sim);
    mudou();
  };
  largarPergunta(aba);
  aba.pergunta = { id, ...p, responder, largada };
  mudou();
}

export function ligarPerguntas(aba: Perguntas, wc: WebContents, avisar: (aviso: string) => void, mudou: () => void) {
  const perguntar = (p: Omit<PerguntaNavegador, 'id'>, resposta: (sim: boolean) => void) =>
    perguntarNaAba(aba, p, sim => wc.isDestroyed() || resposta(sim), mudou);

  wc.on('will-prevent-unload', e => {
    if (aba.podeSair) return e.preventDefault(); // no Electron, é o que deixa sair
    if (aba.pergunta) return;
    // o evento não espera: a página fica, e "Sair" repete o que se tentou
    perguntar(
      { texto: 'Sair desta página? O que você escreveu nela pode se perder.', sim: 'Sair', nao: 'Ficar' },
      sim => {
        const deNovo = aba.tentou;
        aba.tentou = undefined;
        if (!sim) return;
        aba.podeSair = true;
        if (deNovo) deNovo();
        else avisar('Agora a página deixa sair: clique de novo no que você tinha clicado.');
      },
    );
  });
  wc.on('did-start-navigation', d => {
    if (d.isMainFrame) aba.tentou = undefined; // passou sem pergunta
  });
  wc.on('did-navigate', () => {
    aba.podeSair = false;
    largarPergunta(aba);
  });

  // shortcut: evento interno do Electron, o único jeito de responder a alert e confirm sem a janela dele nem depurador
  // ligado; se uma versão o tirar, a janela do Windows volta e o log diz. Trocar quando houver um evento público.
  let dialogo = 0;
  const interno = wc as unknown as NodeJS.EventEmitter;
  if (!interno.listenerCount('-run-dialog'))
    return console.error('[navegador] este Electron não entrega alert e confirm: eles abrem janela do Windows');
  interno.removeAllListeners('-run-dialog');
  interno.on('-run-dialog', (d: Dialogo, responder: (sim: boolean, texto: string) => void) => {
    if (d.dialogType === 'prompt') return responder(false, ''); // o Electron também não tem
    // a página está parada esperando: passa na frente da pergunta de sair, que vale como "Ficar"
    const texto = `${d.frame?.origin ?? 'O site'} diz: ${d.messageText.slice(0, MAX_TEXTO)}`;
    const botoes = d.dialogType === 'confirm' ? { sim: 'Confirmar', nao: 'Cancelar' } : { sim: 'Continuar' };
    perguntar({ texto, ...botoes }, sim => responder(sim, ''));
    dialogo = ultima;
  });
  interno.on('-cancel-dialogs', () => {
    if (aba.pergunta?.id !== dialogo) return;
    aba.pergunta = undefined;
    mudou();
  });
}
