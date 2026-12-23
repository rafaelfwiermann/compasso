// O que lateral, painéis, avisos e barra dizem de um agente: situação na tela, nome, tempo, ícone e quem vem primeiro.
// Script comum (sem import), carregado antes deles.
/* eslint-disable @typescript-eslint/no-unused-vars -- quem usa são os outros scripts */
type AgenteTela = import('../comum/ipc').AgenteTela;
type MissaoTela = import('../comum/ipc').MissaoTela;
type FrenteTela = import('../comum/ipc').FrenteTela;
type EtapaTela = import('../comum/ipc').EtapaTela;
type ProvaTela = import('../comum/ipc').ProvaTela;
type AvulsoTela = import('../comum/ipc').AvulsoTela;

/** Situação como a tela mostra, da mais urgente para a menos. */
const URGENCIA = ['precisa', 'falhou', 'trabalhando', 'abrindo', 'entregou', 'encerrado'] as const;
type Visual = (typeof URGENCIA)[number];
const PALAVRA: Record<Visual, string> = {
  precisa: 'precisa de você',
  falhou: 'falhou',
  trabalhando: 'trabalhando',
  abrindo: 'abrindo',
  entregou: 'entregou',
  encerrado: 'encerrado',
};

/** "Precisa de você" vem de `precisa`: quem travou e foi reaberto segue 'travou' na árvore, mas já está conversando. */
function visual(a: AgenteTela): Visual {
  if (a.precisa) return 'precisa';
  if (a.situacao === 'travou') return a.fechado ? 'encerrado' : 'trabalhando';
  return a.situacao;
}

/**
 * O × do painel fecha no clique só quem já acabou. Reaberto de pé pergunta sempre: a árvore segue dizendo 'entregou'
 * enquanto ele responde de novo. vivo: a tela tem o processo dele de pé.
 */
function fechaSemPerguntar(a: AgenteTela, vivo: boolean): boolean {
  return !vivo || (!a.reaberto && ['entregou', 'encerrado'].includes(visual(a)));
}

/** Vai para o grupo recolhido da lateral. vivo: a tela tem o processo dele de pé. */
function estaEncerrado(a: AgenteTela, vivo: boolean): boolean {
  if (a.precisa) return false;
  return a.anterior || a.fechado || a.situacao === 'encerrado' || (a.situacao === 'entregou' && !vivo);
}

const nomeAgente = (a: AgenteTela) => (a.task ? a.task.replace(/^\d+-/, '').replaceAll('-', ' ') : a.papel);

/** "agora", "4 min", "2 h", "3 d"; '' quando não se sabe desde quando. */
function tempo(desde: string, agora = Date.now()): string {
  const min = Math.floor((agora - Date.parse(desde)) / 60000);
  if (Number.isNaN(min)) return '';
  return min < 1 ? 'agora' : duracao(min);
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
  };
}

/**
 * As frentes da missão: as abertas, com quem pede o dono na frente, e as guardadas (paradas e concluídas). Etapa
 * cancelada não conta.
 */
function montarFrentes(frentes: FrenteTela[]) {
  const todas = frentes.map(f => {
    const valem = f.etapas.filter(e => e.situacao !== 'cancelada');
    const tem = (s: EtapaTela['situacao']) => valem.some(e => e.situacao === s);
    const feitas = valem.filter(e => e.situacao === 'feita').length;
    const selo: '' | 'precisa' | 'falhou' = tem('esperando você') ? 'precisa' : tem('travou') ? 'falhou' : '';
    // sem etapa nenhuma ainda não começou
    const concluida = f.etapas.length > 0 && feitas === valem.length;
    return { ...f, feitas, total: valem.length, selo, concluida };
  });
  // quem pede o dono não se esconde na linha recolhida, mesmo parada
  const guardada = (f: (typeof todas)[number]) => !f.selo && (f.parada || f.concluida);
  const peso = { precisa: 0, falhou: 1, '': 2 };
  return {
    abertas: todas.filter(f => !guardada(f)).sort((a, b) => peso[a.selo] - peso[b.selo]),
    guardadas: todas.filter(guardada),
  };
}

/** A prova na linha do aviso; classe '' não pede destaque. null: nada a dizer. */
function textoProva(p: ProvaTela | null) {
  if (!p) return null;
  if (p.falharam) return { texto: 'conferência falhou', classe: 'falhou' };
  if (p.ressalva) return { texto: 'com ressalva', classe: 'ressalva' };
  if (!p.passaram) return null;
  return { texto: `${p.passaram} ${p.passaram > 1 ? 'conferências' : 'conferência'}`, classe: '' };
}

/** O número e o selo da linha da missão. */
function resumoMissao(m: MissaoTela, vivo: (id: string) => boolean) {
  const abertos = m.agentes.filter(a => !estaEncerrado(a, vivo(a.id)));
  const conta = (v: Visual) => abertos.filter(a => visual(a) === v).length;
  const [precisam, falharam] = [conta('precisa'), conta('falhou')];
  const n = abertos.length;
  return {
    codigo: m.codigo,
    nome: m.nome,
    abertos: n,
    selo: precisam ? 'precisa' : falharam ? 'falhou' : '',
    frase: [
      `${n} ${n === 1 ? 'agente aberto' : 'agentes abertos'}`,
      precisam && `${precisam} ${precisam > 1 ? 'precisam' : 'precisa'} de você`,
      falharam && `${falharam} ${falharam > 1 ? 'falharam' : 'falhou'}`,
    ]
      .filter(Boolean)
      .join(', '),
  };
}

/** O que a lateral mostra, na ordem. vista: a missão na tela, a única com os agentes abertos na lista. */
function montarLateral(missoes: MissaoTela[], vista: string, vivo: (id: string) => boolean) {
  const daqui = missoes.find(m => m.codigo === vista)?.agentes ?? [];
  const resto = daqui.filter(a => !a.precisa);
  const urgencia = (a: AgenteTela) => URGENCIA.indexOf(visual(a));
  const em = (m: MissaoTela) => (m.codigo === vista ? '' : m.nome);
  return {
    // orquestrador que já está na lista por um diálogo leva as perguntas na mesma linha
    perguntas: missoes.flatMap(m => {
      const p = perguntasAbertas(m);
      return p && !p.orq?.precisa ? [{ ...p, em: em(m) }] : [];
    }),
    precisam: missoes.flatMap(m =>
      m.agentes
        .filter(a => a.precisa)
        .map(a => ({
          a,
          missao: m.codigo,
          em: em(m),
          perguntas: orquestradorAtual(a) ? perguntasAbertas(m) : null,
        })),
    ),
    missoes: missoes.map(m => resumoMissao(m, vivo)),
    // o orquestrador atual fica mesmo encerrado: é nele que se clica para continuar a missão
    agentes: [
      ...resto.filter(orquestradorAtual),
      ...resto
        .filter(a => !orquestradorAtual(a) && !estaEncerrado(a, vivo(a.id)))
        .sort((a, b) => urgencia(a) - urgencia(b)),
    ],
    encerrados: resto.filter(a => !orquestradorAtual(a) && estaEncerrado(a, vivo(a.id))).reverse(),
    frentes: montarFrentes(missoes.find(m => m.codigo === vista)?.frentes ?? []),
  };
}

/** O agente como quem chama: a pergunta aberta da missão é do orquestrador, e é no terminal dele que se responde. */
function comPergunta(m: MissaoTela, a: AgenteTela): AgenteTela {
  const p = orquestradorAtual(a) && !a.precisa ? perguntasAbertas(m) : null;
  // shortcut: o servidor não diz quando a pergunta foi feita, e sem hora ela conta como a que espera há mais tempo;
  // trocar quando PerguntaTela trouxer a hora
  return p ? { ...a, precisa: true, pergunta: p.texto, desde: '' } : a;
}

/**
 * Quem o botão da barra mostra: o próximo da fila depois do agente ativo, em qualquer missão, do que espera há mais tempo
 * para o mais novo. primeiro: o começo da fila, para quem a agulha aponta.
 */
function proximoQuePrecisa(missoes: MissaoTela[], ativo: string) {
  let total = 0;
  const fila = missoes.flatMap(m => {
    total += m.agentes.filter(a => a.precisa).length + (perguntasAbertas(m)?.n ?? 0); // cada pergunta conta
    // o orquestrador entra uma vez só na fila: o id repetido prenderia a volta nele
    return m.agentes.map(a => ({ a: comPergunta(m, a), missao: m })).filter(x => x.a.precisa);
  });
  if (!fila.length) return null;
  const hora = (a: AgenteTela) => Date.parse(a.desde) || 0;
  fila.sort((x, y) => hora(x.a) - hora(y.a));
  return { ...fila[(fila.findIndex(x => x.a.id === ativo) + 1) % fila.length], total, primeiro: fila[0].a };
}

// Traços do Lucide (THIRD_PARTY_LICENSES), menos orquestrador, que é nosso: a agulha do ícone, só de quem comanda.
// Os de situação têm formas diferentes entre si, não só cores.
const TRACOS = {
  painel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  sino: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  ampliar: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  voltar: '<path d="m14 10 7-7"/><path d="M20 10h-6V4"/><path d="m3 21 7-7"/><path d="M4 14h6v6"/>',
  bandeira: '<path d="M4 22V4a1 1 0 0 1 1-1h14l-3 5 3 5H4"/>',
  mais: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  engrenagem:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  seta: '<path d="m9 18 6-6-6-6"/>',
  orquestrador: '<path d="M12 2 17 12H7z" fill="currentColor"/><path d="M12 22 7 12h10z"/>',
  abrindo: '<circle cx="12" cy="12" r="8" stroke-dasharray="4 4.4"/>',
  trabalhando: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  precisa: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  falhou: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  entregou: '<path d="M20 6 9 17l-5-5"/>',
  encerrado: '<path d="M5 12h14"/>',
};
type Traco = keyof typeof TRACOS;

/** Um desenho de 24x24. Os de situação têm o traço mais forte: são lidos pela forma, em 12 px. */
const desenho = (nome: string, traco: string, lado: number) =>
  `<svg width="${lado}" height="${lado}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${(URGENCIA as readonly string[]).includes(nome) ? 2.25 : 1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${traco}</svg>`;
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
  el.dataset.desde = desde;
  el.textContent = textoTempo(el);
}
/** O mesmo para o que vence. */
function porPrazo(el: HTMLElement, vence: string): void {
  el.dataset.vence = vence;
  el.textContent = falta(vence);
}
function textoTempo(el: HTMLElement): string {
  if (el.dataset.vence) return falta(el.dataset.vence);
  const t = tempo(el.dataset.desde!);
  return el.dataset.ha && t && t !== 'agora' ? `há ${t}` : t;
}
function pintarTempos(): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-desde], [data-vence]')) {
    const t = textoTempo(el);
    if (el.textContent !== t) el.textContent = t;
  }
}

/** Depois de trocar os filhos: o foco do teclado volta ao botão equivalente (mesmo data-k). */
function redesenhar(raiz: HTMLElement, desenhar: () => void): void {
  const chave = raiz.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined;
  desenhar();
  if (chave !== undefined)
    [...raiz.querySelectorAll<HTMLElement>('[data-k]')]
      .find(b => b.dataset.k === chave)
      ?.focus({ preventScroll: true });
}
