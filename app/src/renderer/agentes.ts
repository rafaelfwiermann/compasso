// O que lateral, painéis, avisos e barra dizem de um agente: situação na tela, nome, tempo, ícone e quem vem primeiro.
// Script comum (sem import), carregado antes deles.
/* eslint-disable @typescript-eslint/no-unused-vars -- quem usa são os outros scripts */
type AgenteTela = import('../comum/ipc').AgenteTela;
type MissaoTela = import('../comum/ipc').MissaoTela;
type FrenteTela = import('../comum/ipc').FrenteTela;
type EtapaTela = import('../comum/ipc').EtapaTela;
type ProvaTela = import('../comum/ipc').ProvaTela;
type AvulsoTela = import('../comum/ipc').AvulsoTela;

/** Situação como a tela mostra, da mais urgente para a menos. Uma nova entra aqui, em PALAVRA, em TRACOS e em sit-*. */
const URGENCIA = [
  'precisa',
  'falhou',
  'interrompido',
  'trabalhando',
  'abrindo',
  'fila',
  'limite',
  'parado',
  'pausado',
  'entregou',
  'nao-abriu',
  'encerrado',
] as const;
type Visual = (typeof URGENCIA)[number];
const PALAVRA: Record<Visual, string> = {
  precisa: 'precisa de você',
  falhou: 'falhou',
  interrompido: 'interrompido',
  trabalhando: 'trabalhando',
  abrindo: 'abrindo',
  fila: 'na fila',
  limite: 'esperando o limite',
  parado: 'parado',
  pausado: 'pausado',
  entregou: 'entregou',
  'nao-abriu': 'não abriu',
  encerrado: 'encerrado',
};
const PLURAL: Partial<Record<Visual, string>> = {
  precisa: 'precisam de você',
  falhou: 'falharam',
  interrompido: 'interrompidos',
  parado: 'parados',
  pausado: 'pausados',
  entregou: 'entregaram',
};
/** "2 parados", "1 na fila". */
const quantosEm = (n: number, v: Visual) => `${n} ${(n > 1 && PLURAL[v]) || PALAVRA[v]}`;

/** "Precisa de você" vem de `precisa`: quem travou e foi reaberto segue 'travou' na árvore, mas já está conversando. */
function visual(a: AgenteTela): Visual {
  if (a.precisa) return 'precisa';
  if (a.pausado) return 'pausado';
  if (a.naoAbriu) return 'nao-abriu';
  if (a.fila && a.situacao === 'abrindo') return 'fila';
  if (a.limite?.sozinho) return 'limite';
  if (a.situacao === 'travou') return a.fechado ? 'encerrado' : 'trabalhando';
  if (a.situacao === 'trabalhando' && a.parado) return 'parado';
  return a.situacao;
}

const MOTIVOS = new Map([
  ['memoria', 'esperando memória'],
  ['processador', 'esperando o processador'],
  ['medindo', 'medindo o computador'],
  ['app', 'esperando o app'],
  ['desligado', 'o Claude está desligado nas Configurações'],
  ['limite', 'esperando o limite do Claude'],
  ['limite_codex', 'esperando o limite do Codex'],
  ['codex', 'esperando o Codex'],
]);
// só para quem está na fila
const posicaoFila = (a: AgenteTela) => `${a.fila!.posicao}º na fila`;
const motivoFila = (a: AgenteTela) =>
  [MOTIVOS.get(a.fila!.motivo) ?? 'esperando a vez', textoVolta(a.fila!.volta ?? '')].filter(Boolean).join(', ');
/** "2º na fila, esperando memória". */
const lugarFila = (a: AgenteTela) => `${posicaoFila(a)}, ${motivoFila(a)}`;

const SAIDAS = new Map([
  ['dono', 'tirado da fila por você'],
  ['orquestrador', 'o orquestrador tirou da fila'],
  ['app', 'o app foi fechado'],
  ['parou', 'o compasso parou'],
]);
// só para quem não abriu
const motivoSaida = (a: AgenteTela) => SAIDAS.get(a.naoAbriu!) ?? 'saiu da fila';

const INTERROMPIDO = 'Parou no meio quando o compasso fechou. Ainda não entregou.';

/** O ajudante que ainda deve a entrega: fechar é desistir do que ele estava fazendo. */
const semEntrega = (a: AgenteTela) =>
  a.papel === 'ajudante' &&
  (['abrindo', 'trabalhando', 'interrompido'].includes(a.situacao) ||
    (a.situacao === 'falhou' && !a.resumo) ||
    (!!a.pausado && a.situacao === 'encerrado')); // pausado sem entregar

/**
 * O × do painel fecha no clique só quem já acabou. Reaberto de pé pergunta sempre: a árvore segue dizendo 'entregou'
 * enquanto ele responde de novo. vivo: a tela tem o processo dele de pé.
 */
function fechaSemPerguntar(a: AgenteTela, vivo: boolean): boolean {
  if (visual(a) === 'fila') return false; // não tem processo, mas tirar desfaz a delegação
  if (a.pausado && semEntrega(a)) return false; // nem este: fechar é desistir da task
  if (a.situacao === 'interrompido' || (a.situacao === 'falhou' && semEntrega(a))) return false;
  return !vivo || (!a.reaberto && ['entregou', 'encerrado'].includes(visual(a)));
}

/** Sai da lateral e vai para o Histórico. vivo: a tela tem o processo dele de pé. */
function estaEncerrado(a: AgenteTela, vivo: boolean): boolean {
  if (a.precisa) return false;
  if (a.anterior || a.fechado) return true;
  // o pausado não acabou: fica na lateral, com o ícone dele
  return !a.pausado && (a.situacao === 'encerrado' || (a.situacao === 'entregou' && !vivo));
}

/** "volta às 23h30", "volta em 27/12 às 10h"; '' se não se sabe ou se a hora já passou. */
function textoVolta(volta: string, agora = Date.now()): string {
  const d = new Date(volta);
  if (Number.isNaN(d.getTime()) || d.getTime() <= agora) return '';
  const dois = (n: number) => String(n).padStart(2, '0');
  const hora = `às ${dois(d.getHours())}h${d.getMinutes() ? dois(d.getMinutes()) : ''}`;
  const outroDia = d.toDateString() !== new Date(agora).toDateString();
  return `volta ${outroDia ? `em ${dois(d.getDate())}/${dois(d.getMonth() + 1)} ` : ''}${hora}`;
}

/** A situação em palavras, com a hora em que o limite volta: para título, leitor de tela e listas. */
function situacaoAgente(a: AgenteTela): string {
  const volta = a.limite ? textoVolta(a.limite.volta) : '';
  return volta ? `${PALAVRA[visual(a)]}, ${volta}` : PALAVRA[visual(a)];
}

const nomeAgente = (a: AgenteTela) => a.membro ?? (a.task ? a.task.replace(/^\d+-/, '').replaceAll('-', ' ') : a.papel);

/** "Opus, esforço alto"; '' se não se sabe nenhum dos dois. */
const modeloEsforco = ({ modelo, effort }: { modelo?: string; effort?: string }) =>
  [
    modelo && (modelo.startsWith('gpt') ? modelo : modelo[0].toUpperCase() + modelo.slice(1)),
    effort && `esforço ${Abrir.ESFORCO[effort] ?? effort}`,
  ]
    .filter(Boolean)
    .join(', ');

/** A segunda linha do terminal avulso. */
const apoioAvulso = (a: AvulsoTela) =>
  a.comando
    ? MARCAS[iaDoComando(a.titulo)].nome
    : a.tipo === 'terminal'
      ? 'Terminal de comandos'
      : modeloEsforco(a) || 'modelo padrão';

/** "agora", "4 min", "2 h", "3 d"; '' quando não se sabe desde quando. */
function tempo(desde: string, agora = Date.now()): string {
  const min = Math.floor((agora - Date.parse(desde)) / 60000);
  if (Number.isNaN(min)) return '';
  return min < 1 ? 'agora' : duracao(min);
}

/** A dica de quem está numa lista: código, task, situação, há quanto tempo, modelo e IA. */
function dicaAgente(a: AgenteTela, agora = Date.now()): string {
  const v = visual(a);
  const ha = tempo(a.desde, agora);
  const palavra =
    v === 'fila' ? lugarFila(a) : v === 'nao-abriu' ? `${PALAVRA[v]}: ${motivoSaida(a)}` : situacaoAgente(a);
  const comTempo = ha && ha !== 'agora' && v !== 'nao-abriu' && !a.limite;
  const falha = a.pausado?.falha;
  return [
    `${a.codigo} ${a.membro ?? a.task ?? a.papel}${a.anterior ? ' anterior' : ''}`,
    comTempo ? `${palavra} há ${ha}` : palavra,
    v === 'interrompido' && `${INTERROMPIDO} Clique para retomar.`,
    a.pausado && (falha ? `Não voltou da pausa: ${falha}` : 'Pausado para poupar memória, com a conversa guardada.'),
    [modeloEsforco(a), MARCAS[iaDoAgente(a)].nome].filter(Boolean).join(', '),
    a.precisa && a.pergunta,
  ]
    .filter(Boolean)
    .join('\n');
}

function duracao(min: number): string {
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

/** Quanto falta para a pergunta vencer: "vence em 26 min", "vence agora"; '' se não vence. */
function falta(vence: string, agora = Date.now()): string {
  const min = Math.ceil((Date.parse(vence) - agora) / 60000);
  if (Number.isNaN(min)) return '';
  return min < 1 ? 'vence agora' : `vence em ${duracao(min)}`;
}

const orquestradorAtual = (a: AgenteTela) => a.papel === 'orquestrador' && !a.anterior;

/** O que se diz da pergunta aberta que não está contando; '' com o servidor antigo, que não diz quem decide. */
const semPrazo = (soDono: boolean | undefined) =>
  soDono === undefined ? '' : soDono ? 'só você decide' : 'esperando você';

/** As perguntas abertas de uma missão, que viram uma linha só do orquestrador; null: não há. */
function perguntasAbertas(m: MissaoTela) {
  const abertas = (m.perguntas ?? []).filter(p => !p.por);
  const n = abertas.length;
  if (!n) return null;
  return {
    missao: m.codigo,
    orq: m.agentes.find(orquestradorAtual),
    n,
    quantas: `${n} ${n > 1 ? 'perguntas' : 'pergunta'}`,
    texto: n > 1 ? `${n} perguntas` : abertas[0].texto,
    // a que vence primeiro
    vence: abertas.flatMap(p => p.vence || []).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? '',
    // sem nenhuma contando: "só você decide" só se for assim com todas
    espera: semPrazo(abertas.some(p => p.soDono === undefined) ? undefined : abertas.every(p => p.soDono)),
  };
}

/** As que se respondem com um botão (pergunta-ok.ts): na lateral, cada uma tem o cartão dela, com o texto. */
const perguntasDeBotao = (m: MissaoTela) => (m.perguntas ?? []).filter(p => !p.por && p.tipo);

/**
 * As frentes da missão: as abertas, com quem pede o dono na frente, e as guardadas (paradas e concluídas). Etapa
 * cancelada não conta. "parada" e "concluída" saem do estado que o servidor calcula; o antigo não manda, e valem as etapas.
 */
function montarFrentes(frentes: FrenteTela[]) {
  const todas = frentes.map(f => {
    const valem = f.etapas.filter(e => e.situacao !== 'cancelada');
    const tem = (s: EtapaTela['situacao']) => valem.some(e => e.situacao === s);
    const feitas = valem.filter(e => e.situacao === 'feita').length;
    const pede = f.estado === 'esperando você' || tem('esperando você');
    const selo: '' | 'precisa' | 'falhou' = pede ? 'precisa' : tem('travou') ? 'falhou' : '';
    const parada = f.estado ? f.estado === 'adiado' : f.parada;
    // sem etapa nenhuma ainda não começou
    const concluida = f.estado ? f.estado === 'concluído' : f.etapas.length > 0 && feitas === valem.length;
    return { ...f, feitas, total: valem.length, selo, parada, concluida };
  });
  // quem pede o dono não se esconde na linha recolhida, mesmo parada
  const guardada = (f: (typeof todas)[number]) => !f.selo && (f.parada || f.concluida);
  const peso = { precisa: 0, falhou: 1, '': 2 };
  return {
    abertas: todas.filter(f => !guardada(f)).sort((a, b) => peso[a.selo] - peso[b.selo]),
    guardadas: todas.filter(guardada),
  };
}

const situacaoFrente = (f: { parada: boolean; concluida: boolean }) =>
  f.parada ? 'parada' : f.concluida ? 'concluída' : '';

/** A prova na linha do aviso; classe '' não pede destaque. null: nada a dizer. */
function textoProva(p: ProvaTela | null) {
  if (!p) return null;
  if (p.falharam) return { texto: 'conferência falhou', classe: 'falhou' };
  if (p.ressalva) return { texto: 'com ressalva', classe: 'ressalva' };
  if (!p.passaram) return null;
  return { texto: `${p.passaram} ${p.passaram > 1 ? 'conferências' : 'conferência'}`, classe: '' };
}

/** A missão que ninguém retomou: o que o clique nela faz. */
const CONTINUAR = 'clique para continuar';

/** O número, o selo e a situação da linha da missão. */
function resumoMissao(m: MissaoTela, vivo: (id: string) => boolean) {
  const abertos = m.agentes.map(a => comPergunta(m, a)).filter(a => !estaEncerrado(a, vivo(a.id)));
  const conta = (v: Visual) => (v === 'precisa' ? quantosPrecisam(m) : abertos.filter(a => visual(a) === v).length);
  const [precisam, falharam, naFila] = [conta('precisa'), conta('falhou'), conta('fila')];
  const parouNoMeio = conta('interrompido');
  const n = abertos.length - naFila; // quem está na fila ainda não abriu: conta à parte
  const v = URGENCIA.find(conta);
  // quem parou no meio só volta depois do orquestrador: a linha diz o que o clique faz
  const espera = !m.aberta && (!v || v === 'interrompido');
  return {
    codigo: m.codigo,
    nome: m.nome,
    abertos: n,
    naFila,
    selo: precisam ? 'precisa' : falharam ? 'falhou' : '',
    /** Em poucas palavras, só a mais importante: "3 trabalhando"; o orquestrador de pé e sem turno, "aberta". */
    situacao: espera
      ? CONTINUAR
      : !v
        ? 'abrindo'
        : v === 'parado' && conta(v) === 1 && m.aberta
          ? 'aberta'
          : quantosEm(conta(v), v),
    frase: [
      `${n} ${n === 1 ? 'agente aberto' : 'agentes abertos'}`,
      precisam && quantosEm(precisam, 'precisa'),
      falharam && quantosEm(falharam, 'falhou'),
      parouNoMeio && quantosEm(parouNoMeio, 'interrompido'),
      naFila && quantosEm(naFila, 'fila'),
    ]
      .filter(Boolean)
      .join(', '),
  };
}

/** Quem trabalha na missão, na ordem da lateral: o orquestrador e, um nível para dentro, os ajudantes por urgência. */
function equipe(m: MissaoTela, vivo: (id: string) => boolean) {
  const urgencia = (a: AgenteTela) => URGENCIA.indexOf(visual(a));
  const orq = m.agentes.find(orquestradorAtual);
  return {
    // fica mesmo encerrado: é nele que se clica para continuar a missão
    orq: orq && comPergunta(m, orq),
    ajudantes: m.agentes
      .filter(a => !orquestradorAtual(a) && !estaEncerrado(a, vivo(a.id)))
      .sort((a, b) => urgencia(a) - urgencia(b)),
  };
}

/**
 * O que a lateral mostra, na ordem. vista: a missão na tela. aberta: a missão ('M0': os terminais sem missão) mostra quem
 * está nela.
 */
function montarLateral(
  missoes: MissaoTela[],
  vista: string,
  vivo: (id: string) => boolean,
  avulsos: AvulsoTela[] = [],
  aberta: (codigo: string) => boolean = () => true,
) {
  const em = (m: MissaoTela) => (m.codigo === vista ? '' : m.nome);
  const comuns = (m: MissaoTela) => perguntasAbertas({ ...m, perguntas: (m.perguntas ?? []).filter(p => !p.tipo) });
  const soltos = avulsos.filter(a => !a.missao);
  const vivos = (lista: AvulsoTela[]) => lista.filter(a => a.vivo).length;
  return {
    // orquestrador que já está na lista por um diálogo leva as perguntas na mesma linha
    perguntas: missoes.flatMap(m => {
      const p = comuns(m);
      return p && !p.orq?.precisa ? [{ ...p, em: em(m) }] : [];
    }),
    decisoes: missoes.flatMap(m =>
      perguntasDeBotao(m).map(p => ({
        ...perguntasAbertas({ ...m, perguntas: [p] })!,
        // a frente: o mesmo workflow usado duas vezes deixa pausas de texto igual
        quantas:
          p.tipo === 'pausa'
            ? `pausa do workflow${p.frente ? ` · ${p.frente}` : ''}`
            : `${p.tipo === 'time' ? 'time' : 'workflow'} para você ver`,
        p,
        aberta: m.aberta,
        em: em(m),
      })),
    ),
    precisam: missoes.flatMap(m =>
      m.agentes
        .filter(a => a.precisa)
        .map(a => ({
          a,
          missao: m.codigo,
          em: em(m),
          perguntas: orquestradorAtual(a) ? comuns(m) : null,
        })),
    ),
    missoes: missoes.map(m => {
      const daqui = avulsos.filter(a => a.missao === m.codigo);
      const r = resumoMissao(m, vivo);
      const n = vivos(daqui);
      return {
        ...r,
        abertos: r.abertos + n,
        frase: r.frase + (n ? `, ${n} ${n > 1 ? 'terminais avulsos' : 'terminal avulso'}` : ''),
        // fechada não leva a equipe: o que muda dentro dela não redesenha a lateral
        dentro: aberta(m.codigo) ? { ...equipe(m, vivo), avulsos: daqui } : null,
      };
    }),
    soltos: soltos.length ? { abertos: vivos(soltos), dentro: aberta('M0') ? soltos : null } : null,
  };
}

/**
 * A missão a que a aba do projeto leva: a que estava à vista; sem nada nela, outra com o que mostrar ('M0': a grade dos
 * avulsos sem missão). null: não há nenhuma, é o Início. temPainel: a tela tem o terminal dele.
 */
function destinoDaAba(
  missoes: MissaoTela[],
  avulsos: import('../comum/ipc').AvulsoTela[],
  aVista: string,
  temPainel: (id: string) => boolean,
): string | null {
  const comPainel = [
    ...missoes.filter(m => m.agentes.some(a => temPainel(a.id))).map(m => m.codigo),
    ...avulsos.filter(v => temPainel(v.id)).map(v => v.missao || 'M0'),
  ];
  const vista = missoes.find(m => m.codigo === aVista);
  const abertas = missoes.filter(m => m.aberta);
  // fechada e sem painel, ainda é onde o dono estava, enquanto houver missão aberta
  if (comPainel.includes(aVista) || vista?.aberta || (vista && abertas.length)) return aVista;
  return (abertas.find(m => m.atual) ?? abertas[0])?.codigo ?? comPainel[0] ?? null;
}

/** O agente como quem chama: a pergunta aberta da missão é do orquestrador, e é no terminal dele que se responde. */
function comPergunta(m: MissaoTela, a: AgenteTela): AgenteTela {
  const p = orquestradorAtual(a) && !a.precisa ? perguntasAbertas(m) : null;
  // shortcut: o servidor não diz quando a pergunta foi feita, e sem hora ela conta como a que espera há mais tempo;
  // trocar quando PerguntaTela trouxer a hora
  return p ? { ...a, precisa: true, pergunta: p.texto, desde: '' } : a;
}

/**
 * Quantos precisam do dono na missão: cada agente parado nele e cada pergunta aberta. É a conta do servidor (a da Home),
 * e a de toda a tela.
 */
const quantosPrecisam = (m: MissaoTela) => m.agentes.filter(a => a.precisa).length + (perguntasAbertas(m)?.n ?? 0);

/**
 * Quem o botão da barra mostra: o próximo da fila depois do agente ativo, em qualquer missão, do que espera há mais tempo
 * para o mais novo. primeiro: o começo da fila, para quem a agulha aponta.
 */
function proximoQuePrecisa(missoes: MissaoTela[], ativo: string) {
  let total = 0;
  const fila = missoes.flatMap(m => {
    total += quantosPrecisam(m);
    // o orquestrador entra uma vez só na fila: o id repetido prenderia a volta nele
    return m.agentes.map(a => ({ a: comPergunta(m, a), missao: m })).filter(x => x.a.precisa);
  });
  if (!fila.length) return null;
  const hora = (a: AgenteTela) => Date.parse(a.desde) || 0;
  fila.sort((x, y) => hora(x.a) - hora(y.a));
  return { ...fila[(fila.findIndex(x => x.a.id === ativo) + 1) % fila.length], total, primeiro: fila[0].a };
}

// Todos os desenhos do app, menos as marcas das IAs (marcas.ts). Traços do Lucide 1.95 (THIRD_PARTY_LICENSES), menos
// orquestrador, que é nosso: a agulha do ícone, só de quem comanda. Os de situação (os últimos) têm formas diferentes
// entre si, não só cores.
const TRACOS = {
  mensagens:
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7"/><path d="M17 12H7"/>',
  automatico:
    '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  painel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  sino: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  ampliar: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  novaJanela:
    '<path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/><path d="m21 3-9 9"/><path d="M15 3h6v6"/>',
  fixar:
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  voltar: '<path d="m14 10 7-7"/><path d="M20 10h-6V4"/><path d="m3 21 7-7"/><path d="M4 14h6v6"/>',
  mais: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  engrenagem:
    '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  seta: '<path d="m9 18 6-6-6-6"/>',
  extras:
    '<rect width="7" height="7" x="14" y="3" rx="1"/><path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3"/>',
  ideia:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  fechar: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  casa: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  mapa: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
  arquivar:
    '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  pasta:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  arquivo:
    '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/>',
  terminal: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
  busca: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  volta: '<path d="m15 18-6-6 6-6"/>',
  tabela:
    '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
  chave:
    '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  ia: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  microfone:
    '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  fones:
    '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  clipe:
    '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>',
  maisZoom:
    '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/>',
  menosZoom:
    '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="8" x2="14" y1="11" y2="11"/>',
  ajustar:
    '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  ajustes:
    '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
  atualizar:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  recomecar: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  aoTerminal: '<path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/>',
  renova: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  abaixo: '<path d="m6 9 6 6 6-6"/>',
  recolherTudo: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
  abrirTudo: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  historico: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  cima: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  baixo: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  usar: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  apagar:
    '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  duplicar:
    '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  editar:
    '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  times:
    '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>', // Lucide: network
  workflows:
    '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
  navegador:
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M14 4v4"/><path d="M18 4v4"/><path d="M2 8h20"/>',
  voz: '<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>',
  cofre:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/><path d="m7.9 7.9 2.7 2.7"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/><path d="m13.4 10.6 2.7-2.7"/><circle cx="7.5" cy="16.5" r=".5" fill="currentColor"/><path d="m7.9 16.1 2.7-2.7"/><circle cx="16.5" cy="16.5" r=".5" fill="currentColor"/><path d="m13.4 13.4 2.7 2.7"/><circle cx="12" cy="12" r="2"/>',
  cadeado: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  ajudantes:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  limite: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  aparencia:
    '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
  memoria:
    '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.707 6.294A3 3 0 1 0 12 5a3 3 0 1 0-5.707 1.294"/><path d="M17.996 5.125a4 4 0 0 1 2.526 5.77"/><path d="M18 18a4 4 0 0 0 2-7.465"/><path d="M19.967 17.482a4 4 0 1 1-7.967.517 4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.465"/><path d="M6.004 5.125a4 4 0 0 0-2.526 5.77"/>',
  orquestrador: '<path d="M12 2 17 12H7z" fill="currentColor"/><path d="M12 22 7 12h10z"/>',
  abrindo: '<circle cx="12" cy="12" r="8" stroke-dasharray="4 4.4"/>',
  fila: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  trabalhando: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  parado: '<circle cx="12" cy="12" r="5"/>',
  pausado: '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  precisa: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  falhou: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  interrompido: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  entregou: '<path d="M20 6 9 17l-5-5"/>',
  'nao-abriu': '<circle cx="12" cy="12" r="10"/><line x1="9" x2="15" y1="15" y2="9"/>',
  encerrado: '<path d="M5 12h14"/>',
};
type Traco = keyof typeof TRACOS;

/**
 * A grossura do traço, em 24x24. Menor é o ícone, mais grosso o traço: na tela todos ficam perto de 1 px. Os de situação
 * têm o traço mais forte: são lidos pela forma, em 12 px.
 */
function grossura(nome: string, lado: number): number {
  // 'limite' e 'pausado' também aparecem grandes, fora das listas (Configurações, workflows): lá vale o traço dos outros
  if ((URGENCIA as readonly string[]).includes(nome) && !((nome === 'limite' || nome === 'pausado') && lado > 14))
    return 2.25;
  return lado <= 12 ? 2 : lado >= 20 ? 1.5 : 1.75;
}
const desenho = (nome: string, traco: string, lado: number) =>
  `<svg width="${lado}" height="${lado}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${grossura(nome, lado)}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${traco}</svg>`;
const svg = (nome: Traco, lado: number) => desenho(nome, TRACOS[nome], lado);

/** innerHTML só com os traços fixos acima; texto de agente, task ou missão entra sempre por textContent. */
function icone(nome: Traco, lado = 14, classe = ''): HTMLElement {
  const el = novo('span', `icone ${classe}`);
  el.innerHTML = svg(nome, lado);
  return el;
}

function novo<K extends keyof HTMLElementTagNameMap>(tag: K, classe: string, texto = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = classe;
  el.textContent = texto;
  return el;
}

/** Liga o elemento ao horário: pintarTempos() atualiza só o texto dele, sem redesenhar nada em volta. */
function porTempo(el: HTMLElement, desde: string): void {
  delete el.dataset.volta;
  el.dataset.desde = desde;
  el.textContent = textoTempo(el);
}
/** E para a hora em que o limite volta. */
function porVolta(el: HTMLElement, volta: string): void {
  el.dataset.volta = volta;
  el.textContent = textoVolta(volta);
}
/** Quanto falta para a pergunta aberta vencer, ou por que não está contando. */
function porSituacao(el: HTMLElement, p: { vence: string; soDono?: boolean }): void {
  if (p.vence) porPrazo(el, p.vence);
  else el.textContent = semPrazo(p.soDono);
}

/** O mesmo para o que vence. */
function porPrazo(el: HTMLElement, vence: string): void {
  el.dataset.vence = vence;
  el.textContent = falta(vence);
}
function textoTempo(el: HTMLElement): string {
  if (el.dataset.vence) return falta(el.dataset.vence);
  if (el.dataset.volta) return textoVolta(el.dataset.volta);
  const t = tempo(el.dataset.desde!);
  return el.dataset.ha && t && t !== 'agora' ? `há ${t}` : t;
}
function pintarTempos(): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-desde], [data-vence], [data-volta]')) {
    const t = textoTempo(el);
    if (el.textContent !== t) el.textContent = t;
  }
}

/** Depois de trocar os filhos: o foco do teclado volta ao botão equivalente (mesmo data-k). */
function redesenhar(raiz: HTMLElement, desenhar: () => void): void {
  const chave = raiz.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined;
  desenhar();
  if (chave === undefined) return;
  const botoes = [...raiz.querySelectorAll<HTMLElement>('[data-k]')];
  const achar = (k: string) => botoes.find(b => b.dataset.k === k);
  // o botão de uma ação que sumiu ("Chamar") entrega o teclado à linha dele
  (achar(chave) ?? achar(chave.replace(/:acao$/, '')))?.focus({ preventScroll: true });
}
