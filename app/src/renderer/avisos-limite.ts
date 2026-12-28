// Os avisos do limite da conta no sino: um por acontecimento (acabou, voltou), e não um por agente, e um por janela que
// passa do teto. Só funções puras. Script comum (sem import), depois de agentes.js e uso.js; quem chama é avisos.js.

/** Quem parou neste acontecimento; fica até o próximo, mesmo depois de voltar. */
interface ParadoLimite {
  codigo: string;
  missao: string;
  sozinho: boolean;
  volta: string; // ISO; '': não se sabe
  motivo: string; // por que precisa do dono; '' em quem continua sozinho
}
interface AcontecimentoLimite {
  n: number; // numera os acontecimentos, para a chave dos avisos
  aberto: boolean; // acabou, e o aviso da volta ainda não saiu
  todos: Record<string, ParadoLimite>;
  parados: string[]; // parados no último estado, e quem saiu antes de o limite voltar
  voltaram: string[];
  desdeVolta: number; // quando o primeiro deles voltou
}

/** Os agentes voltam um de cada vez, com um ou dois minutos entre o primeiro e o último: o aviso espera por eles. */
const JUNTAR_VOLTA = 120000;
const OUTRA_JANELA = 60000; // uma hora de volta mais tarde que isto é o limite acabando de novo

/** "2 esperando; continuam sozinhos às 23h30. A3 não continua sozinho. <o que fazer>" */
function textoLimiteAcabou(todos: ParadoLimite[], em: number): string {
  const esperando = todos.filter(p => p.sozinho);
  const presos = todos.filter(p => !p.sozinho);
  const partes: string[] = [];
  if (esperando.length) {
    const volta = esperando.map(p => textoVolta(p.volta, em)).find(Boolean);
    partes.push(
      `${esperando.length} esperando; ${esperando.length > 1 ? 'continuam sozinhos' : 'continua sozinho'} ` +
        `${volta ? volta.slice('volta '.length) : 'quando ele voltar'}.`,
    );
  }
  if (presos.length === 1) partes.push(`${presos[0].codigo} não continua sozinho. ${presos[0].motivo}`.trim());
  else if (presos.length)
    partes.push(`${presos.length} não continuam sozinhos: ${presos.map(p => p.codigo).join(', ')}. Veja os terminais.`);
  return partes.join(' ');
}

/**
 * O acontecimento e os avisos dele, com o que o estado trouxe. primeiro: o app acabou de abrir, e o que já existia não
 * vira aviso (quem precisa do dono entra como lido). avisar: a opção das Configurações; desligada, o acontecimento é
 * acompanhado do mesmo jeito e nada novo vai ao sino. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o avisos.js
function juntarLimite(
  antes: AcontecimentoLimite | undefined,
  lista: Aviso[],
  missoes: MissaoTela[],
  { primeiro, avisar, agora }: { primeiro: boolean; avisar: boolean; agora: number },
): { limite: AcontecimentoLimite; lista: Aviso[] } {
  const agentes = new Map(missoes.flatMap(m => m.agentes.map(a => [a.id, { a, missao: m.codigo }] as const)));
  const parados = [...agentes.values()].filter(x => x.a.limite);
  const agoraParado = new Set(parados.map(x => x.a.id));
  let e: AcontecimentoLimite = antes
    ? structuredClone(antes)
    : { n: 0, aberto: false, todos: {}, parados: [], voltaram: [], desdeVolta: 0 };
  // o limite é da conta: a hora mais tarde que alguém trouxe vale para todos
  const horaVolta = () => Math.max(0, ...Object.values(e.todos).map(p => Date.parse(p.volta) || 0));
  const antiga = horaVolta();
  const novo = parados.some(
    x =>
      (antiga && Date.parse(x.a.limite!.volta) > antiga + OUTRA_JANELA) || (!e.aberto && !e.parados.includes(x.a.id)),
  );
  if (novo) e = { n: e.n + 1, aberto: true, todos: {}, parados: [], voltaram: [], desdeVolta: 0 };

  let chama = false; // alguém passou a precisar do dono
  for (const { a, missao } of parados) {
    const era = e.todos[a.id];
    if (!e.aberto && !era) continue;
    const { sozinho, volta } = a.limite!;
    if (!sozinho && (era?.sozinho ?? true)) chama = true;
    const motivo = sozinho ? '' : a.pergunta;
    e.todos[a.id] = { codigo: a.codigo, missao, sozinho, volta: volta || (era?.volta ?? ''), motivo };
  }

  const pendentes: string[] = [];
  const cedo = horaVolta() > agora; // antes da hora, quem saiu foi o dono que mexeu: ainda não é a volta
  for (const id of e.parados.filter(id => !agoraParado.has(id))) {
    const a = agentes.get(id)?.a;
    if (a && (a.fechado || a.situacao === 'encerrado' || a.situacao === 'falhou')) continue;
    if (!a || a.precisa || cedo) pendentes.push(id);
    else if (e.todos[id] && !e.voltaram.includes(id)) {
      if (!e.voltaram.length) e.desdeVolta = agora;
      e.voltaram.push(id);
    }
  }
  e.parados = [...agoraParado, ...pendentes];
  e.voltaram = e.voltaram.filter(id => !agoraParado.has(id));

  const saida = [...lista];
  const por = (parte: 'acabou' | 'voltou', cria: boolean, id: string, titulo: string) => {
    const chave = `limite ${e.n} ${parte}`;
    let v = saida.find(x => x.chave === chave);
    if (!v && cria && avisar) {
      v = {
        ...{ chave, id, missao: e.todos[id].missao, codigo: '', nome: '', titulo, texto: '' },
        ...{ tipo: 'limite', desde: new Date(agora).toISOString(), lido: primeiro, pendente: false },
      };
      saida.push(v);
    }
    return v;
  };

  const todos = Object.entries(e.todos);
  if (todos.length) {
    const preso = parados.find(x => !x.a.limite!.sozinho);
    const alvo = preso?.a.id ?? todos[0][0];
    const v = por('acabou', (novo && !primeiro) || chama, alvo, 'O limite acabou');
    if (v) {
      v.texto = textoLimiteAcabou(Object.values(e.todos), Date.parse(v.desde));
      v.pendente = !!preso;
      if (preso) Object.assign(v, { id: alvo, missao: e.todos[alvo].missao });
      if (chama && !primeiro) v.lido = false;
    }
  }
  if (e.voltaram.length && (!e.aberto || agora - e.desdeVolta >= JUNTAR_VOLTA)) {
    const codigos = e.voltaram.map(id => e.todos[id].codigo);
    const v = por('voltou', e.aberto, e.voltaram[0], 'O limite voltou');
    if (v) v.texto = `${codigos.length > 1 ? 'Continuaram' : 'Continuou'}: ${codigos.join(', ')}.`;
    e.aberto = false;
  }
  if (!e.parados.length && !e.voltaram.length) e.aberto = false; // fecharam todos: não há volta a esperar
  return { limite: e, lista: saida };
}

/** O que o ajudante novo faz com o Claude no teto; na semana, ninguém espera. */
function noTetoDoClaude(esperam: boolean, noCodex: boolean): string {
  const outros = esperam ? 'esperam na fila até ele voltar' : 'continuam abrindo no Claude';
  return noCodex
    ? `Os ajudantes novos das linhas marcadas vão para o Codex, e os outros ${outros}.`
    : `Os ajudantes novos ${outros}.`;
}

/** As janelas que já passaram do teto, até renovarem: "claude semana" e a volta de cada uma (ISO; '': não se sabe). */
type TetosAvisados = Record<string, string>;

/**
 * Um aviso quando a conta passa do teto, uma vez por janela até ela renovar; o que se usou depois não repete. Vale a mesma
 * conta da barra. avisar: a opção das Configurações; desligada, a janela conta como avisada do mesmo jeito. esperam e noCodex:
 * o que acontece com o ajudante novo no teto das 5 horas do Claude. codexSegura: há ajudantes em Codex, e o servidor segura os
 * dele no teto e olha a semana do Claude. O servidor antigo não tem nenhum dos três. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o avisos.js
function juntarTeto(
  antes: TetosAvisados,
  lista: Aviso[],
  uso: UsoTela,
  {
    avisar,
    agora,
    esperam,
    noCodex,
    codexSegura,
  }: { avisar: boolean; agora: number; esperam?: boolean; noCodex?: boolean; codexSegura?: boolean },
): { tetos: TetosAvisados; lista: Aviso[] } {
  const saida = [...lista];
  // a folga: a hora da volta varia alguns segundos de uma leitura para outra
  const tetos = Object.fromEntries(
    Object.entries(antes).filter(([, volta]) => !volta || agora < Date.parse(volta) + OUTRA_JANELA),
  );
  for (const r of usoNaBarra(uso, agora) ?? []) {
    if (!r.vale) continue; // número velho não avisa nem encerra
    for (const j of r.conta) {
      const chave = `${r.idConta ?? r.ia} ${j.nome}`; // por conta: trocar de missão não repete o aviso
      const teto = tetoDaJanela(j, r.tetos);
      const era = tetos[chave];
      if (j.usado < teto) {
        // renovou antes da hora; subir o teto não conta como renovar
        if (era !== undefined && (!era || Date.parse(j.volta) > Date.parse(era) + OUTRA_JANELA)) delete tetos[chave];
        continue;
      }
      if (era !== undefined) continue;
      tetos[chave] = j.volta;
      if (!avisar) continue;
      const volta = textoVolta(j.volta, agora);
      saida.push({
        ...{ chave: `teto ${chave} ${j.volta || agora}`, id: '', missao: '', codigo: '', nome: '', tipo: 'limite' },
        titulo: `${MARCAS[r.ia].nome}${r.nomeConta ? ` (${r.nomeConta})` : ''} no teto ${daJanela(j.nome)}`,
        texto:
          `${porcento(j.usado)} usado, com o teto em ${teto}%. ${volta && `O limite ${volta}. `}` +
          (r.ia === 'claude' && j.nome === '5 horas' && (esperam || noCodex)
            ? noTetoDoClaude(!!esperam, !!noCodex)
            : r.ia === 'claude' && noCodex && codexSegura
              ? noTetoDoClaude(false, true)
              : r.ia === 'codex' && codexSegura
                ? 'Os ajudantes novos dele esperam na fila, e os terminais continuam abrindo.'
                : `É só um aviso: ${r.ia === 'claude' ? 'os ajudantes' : 'os terminais'} continuam abrindo.`),
        ...{ desde: new Date(agora).toISOString(), lido: false, pendente: false },
      });
    }
  }
  return { tetos, lista: saida };
}
