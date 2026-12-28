// Caixa de avisos: perguntas, falhas, entregas, o limite da conta e o que tenta trocar a assinatura, nesta sessão do app, com
// "não lido". Script comum (sem import), depois de agentes.js, avisos-limite.js e avisos-cobranca.js; os estilos estão em
// avisos.css.

interface Aviso {
  chave: string;
  id: string;
  missao: string;
  codigo: string;
  nome: string;
  // decidido: a pergunta venceu sem o dono; pausado: há aviso esperando por quem está pausado
  tipo: 'precisa' | 'falhou' | 'entregou' | 'decidido' | 'pausado' | 'limite' | 'cobranca' | 'config';
  titulo?: string; // no 'limite', no 'cobranca' e no 'config', que não são de um agente só
  pergunta?: string; // o código dela (P7), no 'decidido'
  valeu?: string; // o que o prazo escolheu; o servidor antigo não diz
  prova?: ReturnType<typeof textoProva>; // no 'entregou'
  texto: string;
  desde: string;
  lido: boolean;
  pendente: boolean; // pergunta ainda sem resposta
}
interface RegistroAvisos {
  vistos: string[]; // tudo o que já aconteceu, inclusive o que não virou aviso
  lista: Aviso[];
  limite?: AcontecimentoLimite;
}

/** Sem resposta primeiro, depois o mais novo. */
function arrumarLista(lista: Aviso[]): Aviso[] {
  const quando = (v: Aviso) => Date.parse(v.desde) || 0;
  return lista.sort((a, b) => Number(b.pendente) - Number(a.pendente) || quando(b) - quando(a)).slice(0, 50);
}

/** Os avisos de cada agente e os do limite da conta, juntos. avisarLimite: a opção das Configurações. Pura. */
function avisosDoEstado(
  antes: RegistroAvisos | null,
  missoes: MissaoTela[],
  avisarLimite: boolean,
  agora = Date.now(),
): RegistroAvisos {
  const r = atualizarAvisos(antes, missoes, agora);
  const l = juntarLimite(antes?.limite, r.lista, missoes, { primeiro: !antes, avisar: avisarLimite, agora });
  // a arquivada conta como vista (trazida de volta, não repete tudo), mas não fica no sino
  const fora = new Set(missoes.filter(m => m.arquivada).map(m => m.codigo));
  return { vistos: r.vistos, lista: arrumarLista(l.lista.filter(v => !fora.has(v.missao))), limite: l.limite };
}

/**
 * O registro com o que a árvore trouxe de novo. antes null: o app acabou de abrir, e o que já existia não vira aviso;
 * só a pergunta ainda sem resposta entra, como lida. Pura.
 */
function atualizarAvisos(antes: RegistroAvisos | null, missoes: MissaoTela[], agora = Date.now()): RegistroAvisos {
  const vistos = new Set(antes?.vistos);
  let lista = (antes?.lista ?? []).map(v => ({ ...v, pendente: false }));
  const valendo = new Set<string>(); // as decididas pelo prazo que o dono ainda não viu
  const esperando = new Set<string>(); // os avisos presos num pausado
  for (const m of missoes) {
    for (const a of m.agentes) {
      const presos = a.pausado?.avisos;
      if (presos) {
        const chave = `${a.id} espera ${a.pausado!.desde} ${presos}`; // chegou outro, avisa de novo
        esperando.add(chave);
        const texto = `${presos === 1 ? '1 aviso espera' : `${presos} avisos esperam`} por ele. Continue o ${a.codigo} para ele receber.`;
        if (!vistos.has(chave))
          lista.push({
            ...{ chave, id: a.id, missao: m.codigo, codigo: a.codigo, nome: nomeAgente(a), tipo: 'pausado', texto },
            ...{ desde: new Date(agora).toISOString(), lido: false, pendente: false },
          });
        vistos.add(chave);
      }
      const tipo = visual(a);
      if (tipo !== 'precisa' && tipo !== 'falhou' && tipo !== 'entregou') continue;
      if (tipo === 'precisa' && a.limite) continue; // entra no aviso do limite, que é um só
      const chave = `${a.id} ${tipo} ${a.desde}`; // reaberto que entrega de novo tem outro horário
      const texto = tipo === 'precisa' ? a.pergunta : tipo === 'falhou' ? a.motivo || a.resumo : a.resumo;
      const prova = tipo === 'entregou' ? textoProva(a.prova) : null;
      const ja = lista.find(v => v.chave === chave);
      if (ja) Object.assign(ja, { texto: texto || ja.texto, prova: prova ?? ja.prova, pendente: tipo === 'precisa' });
      else if (!vistos.has(chave) && (antes || tipo === 'precisa'))
        lista.push({
          ...{ chave, id: a.id, missao: m.codigo, codigo: a.codigo, nome: nomeAgente(a), tipo, texto, desde: a.desde },
          prova,
          lido: !antes,
          pendente: tipo === 'precisa',
        });
      vistos.add(chave);
    }
    for (const p of m.perguntas ?? []) {
      if (p.por !== 'prazo' || p.naoVista === false) continue;
      const chave = `${m.codigo} ${p.codigo} prazo`;
      valendo.add(chave);
      const orq = m.agentes.find(orquestradorAtual);
      // a árvore não diz quando venceu: o aviso leva a hora em que chegou
      // com o servidor novo, a que ele não viu avisa mesmo que já fosse assim ao abrir o app
      if (!vistos.has(chave) && (antes || p.naoVista) && orq)
        lista.push({
          ...{ chave, id: orq.id, missao: m.codigo, codigo: orq.codigo, nome: nomeAgente(orq), texto: p.texto },
          ...{ tipo: 'decidido', pergunta: p.codigo, valeu: p.resposta, desde: new Date(agora).toISOString() },
          lido: false,
          pendente: false,
        });
      vistos.add(chave);
    }
  }
  // ele já falou com o orquestrador (ou respondeu): o aviso cumpriu o papel. Sem "valeu" é do servidor antigo, e fica
  const daqui = new Set(missoes.map(m => m.codigo));
  lista = lista.filter(v => {
    if (v.tipo === 'pausado') return !daqui.has(v.missao) || esperando.has(v.chave);
    const sai = v.tipo === 'decidido' && !!v.valeu && daqui.has(v.missao) && !valendo.has(v.chave);
    if (sai) vistos.delete(v.chave); // reaberta e vencida de novo, avisa outra vez
    return !sai;
  });
  for (const v of lista) if (v.tipo === 'precisa' && !v.pendente) v.lido = true; // respondida
  return { vistos: [...vistos], lista: arrumarLista(lista) };
}

/** O arquivo de configurações com erro: um aviso só, até o erro mudar; corrigido, o aviso sai. avisado: o último erro. Pura. */
function juntarConfig(avisado: string, lista: Aviso[], estragado: string, agora: number): Aviso[] {
  if (estragado && estragado === avisado) return lista;
  const resto = lista.filter(v => v.tipo !== 'config');
  if (!estragado) return resto;
  const texto =
    `${estragado}. Nada foi apagado. Até você corrigir, o que não se lê segue como estava. Se o compasso já reabriu com o ` +
    'arquivo assim, isso volta ao padrão: o que dá permissão ou gasta sem você fica desligado e, se o erro é nas suas contas, ' +
    'nada novo abre.';
  return [
    ...resto,
    {
      ...{ chave: 'config', id: '', missao: '', codigo: '', nome: '', tipo: 'config', texto },
      ...{ titulo: 'O arquivo de configurações está com erro', desde: new Date(agora).toISOString() },
      ...{ lido: false, pendente: false },
    },
  ];
}

const Avisos = {
  /** aoEscolher recebe o aviso clicado, já marcado como lido. O registro sobrevive à recarga da página, não ao app. */
  criar(sino: HTMLElement, caixa: HTMLElement, aoEscolher: (v: Aviso) => void) {
    const CHAVE = 'compasso.avisos';
    const CHAVE_TETOS = 'compasso.avisos.tetos';
    const CHAVE_COBRANCA = 'compasso.avisos.cobranca';
    const CHAVE_CONFIG = 'compasso.avisos.config';
    let registro: RegistroAvisos | null = JSON.parse(window.sessionStorage.getItem(CHAVE) ?? 'null');
    let nomes = new Map<string, string>(); // das missões; vazio com uma só
    let desenhado = '';
    let avisarLimite = true; // até a configuração chegar
    let noTeto: { esperam?: boolean; noCodex?: boolean; codexSegura?: boolean } = {};
    let configurado = false;
    let estragado = '';
    let uso: UsoTela | null = null;
    let doCofre: PerguntaCofre[] = []; // esperam o dono, também as de outro projeto; não são avisos: saem quando ele responde
    let ultimas: MissaoTela[] | undefined;

    function linha(v: Aviso) {
      const b = novo('button', v.lido ? 'aviso' : 'aviso novo');
      b.type = 'button';
      b.dataset.k = v.chave;
      const frase =
        v.tipo === 'precisa'
          ? v.pendente
            ? PALAVRA.precisa
            : 'perguntou'
          : v.tipo === 'pausado'
            ? PALAVRA.pausado
            : v.tipo === 'falhou'
              ? 'falhou'
              : 'entregou';
      const quando = novo('span', 'tempo');
      quando.dataset.ha = '1';
      porTempo(quando, v.desde);
      const missao = nomes.get(v.missao);
      const decidido = v.tipo === 'decidido';
      const titulo = v.titulo ?? (decidido ? `Decidido sem você: ${v.pergunta}` : `${v.codigo} ${frase}`);
      const cabeca = novo('span', 'titulo', `${titulo}${v.lido ? ' (lido)' : ''}`);
      if (v.prova) cabeca.append(' · ', novo('span', `prova ${v.prova.classe}`, v.prova.texto));
      const sit = v.tipo === 'limite' && v.pendente ? 'precisa' : v.tipo; // amarelo só com alguém parado no dono
      b.append(
        sit === 'decidido'
          ? icone('orquestrador', 14)
          : sit === 'cobranca'
            ? icone('chave', 14)
            : sit === 'config'
              ? icone('engrenagem', 14)
              : icone(sit, 14, `sit-${sit}`),
        cabeca,
        quando,
        ...(v.valeu ? [novo('span', 'resumo', `Valeu: ${v.valeu}`)] : []),
        novo('span', 'resumo', v.texto || (v.tipo === 'falhou' ? 'Terminou sem entregar.' : 'Sem texto.')),
      );
      if (v.nome) b.append(novo('span', 'onde', missao ? `${v.nome}, em ${missao}` : v.nome));
      b.title = v.texto; // o resumo é cortado em 6 linhas
      b.onclick = () => {
        ler(x => x.chave === v.chave); // cada estado recria os avisos, e o botão continua o mesmo
        aoEscolher(v);
      };
      return b;
    }

    function desenhar() {
      // o acontecimento do limite muda sem a lista mudar: guarda sempre
      window.sessionStorage.setItem(CHAVE, JSON.stringify(registro));
      const lista = registro?.lista ?? [];
      const json = JSON.stringify([lista, [...nomes], doCofre]);
      if (json === desenhado) return;
      desenhado = json;
      const naoLidos = lista.filter(v => !v.lido).length;
      const n = naoLidos + doCofre.length;
      sino.replaceChildren(icone('sino'), novo('span', '', 'avisos'), ...(n ? [novo('b', '', String(n))] : []));
      sino.setAttribute('aria-label', n ? `Avisos, ${n} não ${n > 1 ? 'lidos' : 'lido'}` : 'Avisos');
      const topo = novo('header', '');
      topo.append(novo('h2', 'rotulo', 'Avisos'));
      if (naoLidos) {
        const lidos = novo('button', '', 'Marcar tudo como lido');
        lidos.type = 'button';
        lidos.onclick = () => {
          ler(() => true);
          sino.focus(); // o botão some junto
        };
        topo.append(lidos);
      }
      redesenhar(caixa, () =>
        caixa.replaceChildren(
          topo,
          ...doCofre.map(p => CofrePerguntas.cartao(p)),
          ...(lista.length || doCofre.length
            ? lista.map(linha)
            : [novo('p', '', 'Nenhum aviso. Perguntas, falhas e entregas aparecem aqui.')]),
        ),
      );
    }
    /** Quem passou do teto. Espera o primeiro estado, que diz o que já existia, e a configuração. */
    function verTetos() {
      if (!registro || !configurado || !uso) return;
      // no localStorage: reabrir o app não repete o aviso da mesma janela
      const antes = window.localStorage.getItem(CHAVE_TETOS) ?? '{}';
      const r = juntarTeto(JSON.parse(antes), registro.lista, uso, {
        ...{ avisar: avisarLimite, agora: Date.now() },
        ...noTeto,
      });
      registro.lista = arrumarLista(r.lista);
      if (JSON.stringify(r.tetos) !== antes) window.localStorage.setItem(CHAVE_TETOS, JSON.stringify(r.tetos));
      desenhar();
    }
    function ler(quais: (v: Aviso) => boolean) {
      for (const v of registro?.lista ?? []) if (quais(v)) v.lido = true;
      desenhar();
    }
    desenhar();

    return {
      estado(missoes: MissaoTela[]) {
        ultimas = missoes;
        registro = avisosDoEstado(registro, missoes, avisarLimite);
        const ativas = missoes.filter(m => !m.arquivada);
        nomes = new Map(ativas.length > 1 ? ativas.map(m => [m.codigo, m.nome]) : []);
        desenhar();
        verTetos();
      },
      /** O aviso da volta do limite sai um tempo depois dela, sem o estado mudar. */
      passarTempo() {
        if (ultimas) this.estado(ultimas);
      },
      /** Desligada a opção, o sino para de receber o limite; a situação continua nos agentes. */
      config(c: import('../comum/ipc').Config | null) {
        avisarLimite = c?.limite_avisar !== false;
        noTeto = {
          ...{ esperam: c?.fila_limite_5h, noCodex: c?.ajudante_codex && c.ajudante_codex_no_teto },
          codexSegura: c?.ajudante_codex && c.codex_so_se_couber !== undefined,
        };
        configurado = true;
        estragado = c?.estragado ?? '';
        if (c && !estragado) this.arquivo(); // corrigido: o aviso sai de todas as páginas
        verTetos();
      },
      /** O erro do arquivo de configurações. No localStorage: um aviso para todas as páginas, sem repetir ao reabrir o app. */
      arquivo() {
        if (!registro || !configurado) return;
        const lista = juntarConfig(
          window.localStorage.getItem(CHAVE_CONFIG) ?? '',
          registro.lista,
          estragado,
          Date.now(),
        );
        registro.lista = arrumarLista(lista);
        window.localStorage.setItem(CHAVE_CONFIG, estragado);
        desenhar();
      },
      cofre(p: PerguntaCofre[]) {
        doCofre = p;
        desenhar();
      },
      uso(u: UsoTela | null) {
        uso = u;
        verTetos();
      },
      /** O que os arquivos tentam trocar. No localStorage: reabrir o app não repete o aviso. */
      cobranca(c: CobrancaTela, liberado: boolean) {
        if (!registro) return; // o primeiro estado pede a leitura de novo
        const antes = window.localStorage.getItem(CHAVE_COBRANCA) ?? '{}';
        const r = juntarCobranca(JSON.parse(antes), registro.lista, c, { liberado, agora: Date.now() });
        registro.lista = arrumarLista(r.lista);
        window.localStorage.setItem(CHAVE_COBRANCA, JSON.stringify(r.avisadas));
        desenhar();
      },
      /** O dono foi até o agente: os avisos dele estão lidos. O do limite é da conta, e o da cobrança, do projeto. */
      lerAgente: (id: string) => ler(v => !!id && v.id === id && v.tipo !== 'limite'),
    };
  },
};
Object.assign(window, { Avisos });
