// Caixa de avisos: perguntas, falhas e entregas desta sessão do app, com "não lido". Script comum (sem import), depois
// de agentes.js; os estilos estão em avisos.css.

interface Aviso {
  chave: string;
  id: string;
  missao: string;
  codigo: string;
  nome: string;
  tipo: 'precisa' | 'falhou' | 'entregou' | 'decidido'; // decidido: a pergunta venceu sem o dono
  pergunta?: string; // o código dela (P7), no 'decidido'
  prova?: ReturnType<typeof textoProva>; // no 'entregou'
  texto: string;
  desde: string;
  lido: boolean;
  pendente: boolean; // pergunta ainda sem resposta
}
interface RegistroAvisos {
  vistos: string[]; // tudo o que já aconteceu, inclusive o que não virou aviso
  lista: Aviso[];
}

/**
 * O registro com o que a árvore trouxe de novo. antes null: o app acabou de abrir, e o que já existia não vira aviso;
 * só a pergunta ainda sem resposta entra, como lida. Pura.
 */
function atualizarAvisos(antes: RegistroAvisos | null, missoes: MissaoTela[], agora = Date.now()): RegistroAvisos {
  const vistos = new Set(antes?.vistos);
  const lista = (antes?.lista ?? []).map(v => ({ ...v, pendente: false }));
  for (const m of missoes) {
    for (const a of m.agentes) {
      const tipo = visual(a);
      if (tipo !== 'precisa' && tipo !== 'falhou' && tipo !== 'entregou') continue;
      const chave = `${a.id} ${tipo} ${a.desde}`; // reaberto que entrega de novo tem outro horário
      const texto = tipo === 'precisa' ? a.pergunta : a.resumo;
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
      if (p.por !== 'prazo') continue;
      const chave = `${m.codigo} ${p.codigo} prazo`;
      const orq = m.agentes.find(orquestradorAtual);
      // a árvore não diz quando venceu: o aviso leva a hora em que chegou
      if (!vistos.has(chave) && antes && orq)
        lista.push({
          ...{ chave, id: orq.id, missao: m.codigo, codigo: orq.codigo, nome: nomeAgente(orq), texto: p.texto },
          ...{ tipo: 'decidido', pergunta: p.codigo, desde: new Date(agora).toISOString() },
          lido: false,
          pendente: false,
        });
      vistos.add(chave);
    }
  }
  for (const v of lista) if (v.tipo === 'precisa' && !v.pendente) v.lido = true; // respondida
  const quando = (v: Aviso) => Date.parse(v.desde) || 0;
  lista.sort((a, b) => Number(b.pendente) - Number(a.pendente) || quando(b) - quando(a));
  return { vistos: [...vistos], lista: lista.slice(0, 50) };
}

const Avisos = {
  /** aoEscolher recebe o aviso clicado, já marcado como lido. O registro sobrevive à recarga da página, não ao app. */
  criar(sino: HTMLElement, caixa: HTMLElement, aoEscolher: (v: Aviso) => void) {
    const CHAVE = 'compasso.avisos';
    let registro: RegistroAvisos | null = JSON.parse(window.sessionStorage.getItem(CHAVE) ?? 'null');
    let nomes = new Map<string, string>(); // das missões; vazio com uma só
    let desenhado = '';

    function linha(v: Aviso) {
      const b = novo('button', v.lido ? 'aviso' : 'aviso novo');
      b.type = 'button';
      b.dataset.k = v.chave;
      const frase =
        v.tipo === 'precisa'
          ? v.pendente
            ? PALAVRA.precisa
            : 'perguntou'
          : v.tipo === 'falhou'
            ? 'falhou'
            : 'entregou';
      const quando = novo('span', 'tempo');
      quando.dataset.ha = '1';
      porTempo(quando, v.desde);
      const missao = nomes.get(v.missao);
      const decidido = v.tipo === 'decidido';
      const titulo = decidido ? `Decidido sem você: ${v.pergunta}` : `${v.codigo} ${frase}`;
      const cabeca = novo('span', 'titulo', `${titulo}${v.lido ? ' (lido)' : ''}`);
      if (v.prova) cabeca.append(' · ', novo('span', `prova ${v.prova.classe}`, v.prova.texto));
      b.append(
        v.tipo === 'decidido' ? icone('orquestrador', 14) : icone(v.tipo, 14, `sit-${v.tipo}`),
        cabeca,
        quando,
        novo('span', 'resumo', v.texto || (v.tipo === 'falhou' ? 'Terminou sem entregar.' : 'Sem texto.')),
        novo('span', 'onde', missao ? `${v.nome}, em ${missao}` : v.nome),
      );
      b.title = v.texto; // o resumo é cortado em 6 linhas
      b.onclick = () => {
        ler(x => x === v);
        aoEscolher(v);
      };
      return b;
    }

    function desenhar() {
      const lista = registro?.lista ?? [];
      const json = JSON.stringify([lista, [...nomes]]);
      if (json === desenhado) return;
      desenhado = json;
      window.sessionStorage.setItem(CHAVE, JSON.stringify(registro));
      const n = lista.filter(v => !v.lido).length;
      sino.replaceChildren(icone('sino'), novo('span', '', 'avisos'), ...(n ? [novo('b', '', String(n))] : []));
      sino.setAttribute('aria-label', n ? `Avisos, ${n} não ${n > 1 ? 'lidos' : 'lido'}` : 'Avisos');
      const topo = novo('header', '');
      topo.append(novo('h2', 'rotulo', 'Avisos'));
      if (n) {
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
          ...(lista.length
            ? lista.map(linha)
            : [novo('p', '', 'Nenhum aviso. Perguntas, falhas e entregas aparecem aqui.')]),
        ),
      );
    }
    function ler(quais: (v: Aviso) => boolean) {
      for (const v of registro?.lista ?? []) if (quais(v)) v.lido = true;
      desenhar();
    }
    desenhar();

    return {
      estado(missoes: MissaoTela[]) {
        registro = atualizarAvisos(registro, missoes);
        nomes = new Map(missoes.length > 1 ? missoes.map(m => [m.codigo, m.nome]) : []);
        desenhar();
      },
      /** O dono foi até o agente: os avisos dele estão lidos. */
      lerAgente: (id: string) => ler(v => v.id === id),
    };
  },
};
Object.assign(window, { Avisos });
