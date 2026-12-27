// O arranjo dos painéis de uma missão: quem fica à vista, em que ordem e quem é o ativo. Funções puras, sem DOM. Script
// comum (sem import), depois de grade.js e arrastar.js e antes de paineis.js, que desenha.

interface Arranjo {
  ids: string[]; // por ordem de chegada
  mortos: string[];
  orq: string | null;
  vista: string[]; // ajudantes à vista, na ordem da grade (por linha)
  ativo: string | null;
  foco: string[]; // o focado por último no fim
  marcas?: Record<string, 'precisa' | 'pronto' | 'livre'>; // quem não sai da tela e quem sai primeiro
  ampliado?: boolean; // só o ativo na tela
  vagas?: number; // ajudantes que cabem à vista (montarPaineis)
  ordem?: string[]; // a escolhida pelo dono (arrastar.ts), com quem já fechou; sem ela, a de chegada
  semOrq?: boolean; // ao lado da conversa: só os ajudantes
  grade?: Pick<Arranjo, 'vista' | 'ativo' | 'ampliado' | 'vagas'>; // com semOrq: a grade inteira, para voltar igual
}

/** Decide quem fica à vista e quem é o ativo. Pura: não toca no DOM nem no arranjo recebido. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o paineis.js
function arranjarPaineis(
  a: Arranjo,
  acao:
    | 'adicionar'
    | 'orquestrador'
    | 'ajudante'
    | 'saiu'
    | 'pausou' // o processo saiu porque o dono pausou: o painel não é um morto, e fica no lugar
    | 'remover'
    | 'mostrar'
    | 'proximo'
    | 'ampliar' // o ativo ampliado volta à grade; qualquer outro vira o ativo, ampliado
    | 'precisa'
    | 'pronto'
    | 'livre'
    | 'vagas'
    | 'semOrq'
    | 'comOrq',
  // id do painel; em 'proximo', o passo; em 'vagas', quantos ajudantes cabem; em 'semOrq' e 'comOrq', nada
  alvo: string | number,
): Arranjo {
  const id = String(alvo);
  const semAlvo = ['proximo', 'vagas', 'semOrq', 'comOrq'].includes(acao);
  if (!semAlvo && a.ids.includes(id) === (acao === 'adicionar')) return a;
  // escondido pela conversa, o que se pede do orquestrador vale para quando a grade inteira voltar
  if (a.semOrq && id === a.orq && (acao === 'mostrar' || acao === 'ampliar')) {
    const ampliado = acao === 'ampliar' ? !(a.grade?.ampliado && a.grade.ativo === id) : a.grade?.ampliado;
    return { ...a, grade: { vista: [], ...a.grade, ativo: id, ampliado } };
  }
  const r = { ...a, ids: [...a.ids], mortos: [...a.mortos], vista: [...a.vista], foco: [...a.foco] };
  const semOrq = () => r.orq === null || !!r.semOrq;
  const aVista = () => (semOrq() ? r.vista : [r.orq!, ...r.vista]);
  const espera = (x: string) => x !== r.orq && !r.mortos.includes(x) && !r.vista.includes(x);
  const ativar = (x: string | null) => {
    r.ativo = x;
    if (x !== null) r.foco = [...r.foco.filter(f => f !== x), x];
  };
  const vagas = () => r.vagas ?? MAX_A_VISTA - (semOrq() ? 0 : 1);
  // nunca o ativo nem quem precisa do dono; primeiro quem já entregou, depois o há mais tempo sem uso (-1: nunca focado)
  const quemSai = (entre: string[]) =>
    entre
      .filter(v => v !== r.ativo && r.marcas?.[v] !== 'precisa')
      .map(v => ({ v, peso: r.marcas?.[v] === 'pronto' ? 0 : 1, uso: r.foco.indexOf(v) }))
      .sort((x, y) => x.peso - y.peso || x.uso - y.uso)[0]?.v;
  /** Quem entra fica onde estava quem sai; ao lado da conversa, não: a troca de lá não muda a grade. */
  const trocar = (sai: string, entra: string) => {
    r.vista[r.vista.indexOf(sai)] = entra;
    if (r.ordem && !r.semOrq) r.ordem = moverNaOrdem(r, entra, sai).ordem;
  };
  const mostrar = () => {
    if (!aVista().includes(id)) {
      const sai = quemSai(r.vista);
      if (r.vista.length < vagas()) r.vista.push(id);
      else if (sai !== undefined) trocar(sai, id);
      else r.ampliado = true; // ninguém pode sair: aparece sozinho, e a grade fica como estava
    }
    ativar(id);
  };

  if (acao === 'adicionar') {
    if (!r.ids.length && !/^v\d+$/.test(id)) r.orq = id; // avulso (v1, v2...) nunca é o orquestrador
    r.ids.push(id);
  } else if (acao === 'orquestrador' && r.orq !== id) {
    const antigo = r.orq;
    r.orq = id;
    r.ordem &&= r.ordem.filter(x => x !== id); // passa a valer o lugar do orquestrador
    const i = r.vista.indexOf(id);
    if (i >= 0) r.vista.splice(i, 1, ...(antigo !== null && !r.mortos.includes(antigo) ? [antigo] : []));
  } else if (acao === 'ajudante' && r.orq === id) {
    r.orq = null;
  } else if (acao === 'saiu' && !r.mortos.includes(id)) {
    r.mortos.push(id);
    const proximo = r.ids.find(espera);
    if (r.vista.includes(id) && proximo !== undefined) trocar(id, proximo);
    r.vista = r.vista.filter(x => x !== id);
  } else if (acao === 'pausou') {
    r.mortos = r.mortos.filter(x => x !== id);
  } else if (acao === 'remover') {
    const sem = (l: string[]) => l.filter(x => x !== id);
    r.ids = sem(r.ids);
    r.mortos = sem(r.mortos);
    r.vista = sem(r.vista); // quem esperava entra pelo laço do fim
    r.foco = sem(r.foco);
    if (r.orq === id) r.orq = null;
  } else if (acao === 'mostrar') {
    mostrar();
  } else if (acao === 'ampliar') {
    if (r.ampliado && r.ativo === id) r.ampliado = false;
    else {
      mostrar();
      r.ampliado = true;
    }
  } else if (acao === 'precisa' || acao === 'pronto' || acao === 'livre') {
    r.marcas = { ...r.marcas, [id]: acao };
  } else if (acao === 'proximo') {
    const v = naOrdem(r);
    if (v.length) ativar(v[(v.indexOf(r.ativo!) + Number(alvo) + v.length) % v.length]);
  } else if (acao === 'vagas') {
    r.vagas = Number(alvo);
    // no empate sai o que chegou por último: ficam os primeiros, como quando a grade enche
    while (r.vista.length > r.vagas) {
      const sai = quemSai([...r.vista].reverse());
      if (sai === undefined) break; // só sobrou quem não pode sair: a grade aperta
      r.vista.splice(r.vista.indexOf(sai), 1);
    }
  } else if (acao === 'semOrq' && !r.semOrq) {
    r.grade = { vista: a.vista, ativo: a.ativo, ampliado: a.ampliado, vagas: a.vagas };
    Object.assign(r, { semOrq: true, ampliado: false, vagas: undefined });
  } else if (acao === 'comOrq' && r.semOrq) {
    const g = r.grade!;
    const ficou = g.ativo !== null && r.ids.includes(g.ativo);
    r.vista = g.vista.filter(x => x !== r.orq && r.ids.includes(x) && !r.mortos.includes(x));
    Object.assign(r, { semOrq: false, grade: undefined, ampliado: ficou && g.ampliado, vagas: g.vagas });
    ativar(ficou ? g.ativo : r.orq);
  }

  for (const x of r.ids) if (r.vista.length < vagas() && espera(x)) r.vista.push(x);
  if (r.ordem) {
    r.ordem = completarOrdem(r.ordem, r);
    r.vista = naOrdem({ ...r, semOrq: true });
  }
  // o ampliado que acabou ou sumiu devolve a grade (quem já se sabia que saiu, depois de recarregar, não acabou agora)
  const acabou = acao === 'saiu' && id !== r.orq && !a.mortos.includes(id);
  if (id === a.ativo && (acao === 'remover' || acabou)) r.ampliado = false;
  if (r.ativo === null || !(aVista().includes(r.ativo) || (r.ampliado && r.ids.includes(r.ativo))))
    ativar(aVista()[0] ?? null);
  return r;
}

/**
 * Depois da recarga: o arranjo de antes vale para os painéis que voltaram, para ninguém trocar de lugar nem de tamanho.
 * Quem já tinha saído segue fora da grade antes mesmo de o aviso da saída chegar de novo. Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o paineis.js
function reporArranjo(agora: Arranjo, antes: Arranjo): Arranjo {
  const voltou = (ids: string[] = []) => ids.filter(id => agora.ids.includes(id));
  const ajudantes = (ids: string[]) => voltou(ids).filter(id => id !== agora.orq);
  const ativo = antes.ativo !== null && agora.ids.includes(antes.ativo);
  return {
    ...antes,
    orq: agora.orq,
    marcas: agora.marcas,
    ids: [...voltou(antes.ids), ...agora.ids.filter(id => !antes.ids.includes(id))],
    mortos: voltou(antes.mortos),
    vista: ajudantes(antes.vista),
    foco: voltou(antes.foco),
    ativo: ativo ? antes.ativo : agora.ativo,
    ampliado: ativo && antes.ampliado,
    grade: antes.grade && { ...antes.grade, vista: ajudantes(antes.grade.vista) },
  };
}
