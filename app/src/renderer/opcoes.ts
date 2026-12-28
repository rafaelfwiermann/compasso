// O menu "⋯" de cada terminal: buscar, copiar, detalhes e recomeçar a sessão. O que é da janela (fixar, ampliar) vem de
// paineis.ts. O que não se aplica ao terminal não aparece. Script comum (sem import), depois de abrir.js e busca.js.

type EstadoDaTela = import('../comum/ipc').EstadoTela;

/** De quem é o terminal. Nenhum dos dois: o app aberto só numa pasta, sem servidor. */
interface DonoTerminal {
  agente?: AgenteTela;
  avulso?: AvulsoTela;
}

/** O que cada item faz; sem a ação, o item não existe. */
interface AcoesTerminal {
  /** Ausente no pausado que não tem terminal (pausa.ts). */
  buscar?(): void;
  /** O item do ditado (ditado-destinos.ts); vazio com ele desligado. */
  ditar?: ItemMenu[];
  copiarTudo?(): void;
  copiarConversa?(ferramentas: boolean): void;
  detalhes?(): void;
  recomecar?(): void;
  citados?(): void;
  /** Pausar ou continuar (pausa.ts). */
  pausa?: ItemMenu[];
}

/** O que dá para fazer neste terminal. vivo: o processo está de pé. Pura. */
function podeNoTerminal({ agente, avulso }: DonoTerminal, vivo: boolean) {
  // 'aberto' e 'desde' também dizem que o lado principal conhece o recomeçar e o copiar: a tela recarrega antes dele
  const daIa = agente ? agente.aberto !== undefined : avulso?.tipo === 'claude' && avulso.desde !== undefined && vivo;
  return {
    conversa: daIa,
    // Codex e Antigravity: não há como saber qual conversa está aberta neles, e retomar outra seria pior que não ter
    recomecar: daIa && vivo && !agente?.anterior && (!agente || visual(agente) !== 'abrindo'),
  };
}

/** O menu inteiro. janela: os itens de paineis.ts. Pura. */
function itensDoTerminal(a: AcoesTerminal, janela: ItemMenu[]): ItemMenu[] {
  const { copiarConversa } = a;
  const itens: ItemMenu[] = [{ titulo: copiarConversa ? 'Conversa' : 'Texto' }, ...(a.ditar ?? [])];
  if (a.buscar)
    itens.splice(1, 0, { texto: 'Buscar neste terminal', icone: 'busca', nota: 'Ctrl+Shift+F', fazer: a.buscar });
  if (a.citados) itens.push({ texto: 'Arquivos citados', icone: 'arquivo', fazer: a.citados });
  if (copiarConversa)
    itens.push(
      {
        texto: 'Copiar a conversa',
        icone: 'duplicar',
        dica: 'Os pedidos e as respostas, em texto.',
        fazer: () => copiarConversa(false),
      },
      {
        texto: 'Copiar com ferramentas',
        icone: 'duplicar',
        dica: 'Também o que cada ferramenta recebeu e mostrou.',
        fazer: () => copiarConversa(true),
      },
    );
  else if (a.copiarTudo)
    itens.push({ texto: 'Copiar tudo', icone: 'duplicar', dica: 'O texto que está no terminal.', fazer: a.copiarTudo });
  if (a.detalhes) itens.push('divisa', { titulo: 'Quem faz' }, { texto: 'Detalhes', icone: 'info', fazer: a.detalhes });
  itens.push('divisa', { titulo: 'Janela' }, ...janela);
  const avancado: ItemMenu[] = [...(a.pausa ?? [])];
  if (a.recomecar)
    avancado.unshift({
      texto: 'Recomeçar a sessão',
      icone: 'recomecar',
      dica: 'Fecha a IA e abre de novo na mesma conversa.',
      fazer: a.recomecar,
    });
  if (avancado.length) itens.push('divisa', { titulo: 'Avançado' }, ...avancado);
  return itens;
}

const comMaiuscula = (s: string) => s && s[0].toUpperCase() + s.slice(1);

/** As linhas da janela de detalhes; o que não se sabe não aparece. Pura. */
function detalhesDoTerminal({ agente, avulso }: DonoTerminal, pasta: string, agora = Date.now()): [string, string][] {
  const ia = agente ? iaDoAgente(agente) : avulso && avulso.tipo !== 'terminal' ? avulso.tipo : null;
  const dono = agente ?? avulso;
  const aberto = agente?.aberto ?? avulso?.desde ?? '';
  const d = new Date(aberto);
  const hora = d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const passou = tempo(aberto, agora);
  // modelo e esforço são os da abertura: trocados lá dentro com /model, o app não fica sabendo
  const modelo = dono?.modelo ?? '';
  const effort = dono?.effort ?? '';
  const linhas: [string, string | undefined][] = [
    [
      'IA',
      ia
        ? MARCAS[ia].nome
        : avulso?.comando
          ? MARCAS[iaDoComando(avulso.titulo)].nome
          : 'nenhuma: terminal de comandos',
    ],
    ['Modelo', ia ? (modelo.startsWith('gpt') ? modelo : comMaiuscula(modelo)) || 'Padrão' : ''],
    ['Esforço', ia ? comMaiuscula(effort ? (Abrir.ESFORCO[effort] ?? effort) : 'padrão') : ''],
    ['Task', agente?.task ? nomeAgente(agente) : ''],
    ['Escolha', agente?.escolha],
    ['Pasta', agente?.pasta ?? avulso?.pasta ?? pasta],
    ['Aberto desde', passou && `${hora}${passou === 'agora' ? '' : ` (há ${passou})`}`],
  ];
  return linhas.filter((l): l is [string, string] => !!l[1]);
}

/** A pergunta antes de recomeçar. Pura. */
function avisoRecomecar({ agente }: DonoTerminal): string {
  const volta = 'Ele fecha e abre de novo na mesma conversa.';
  const perde = 'O que estiver digitado e não enviado se perde.';
  const v = agente && visual(agente);
  if (v === 'parado') return `${volta} ${perde}`;
  if (v !== 'trabalhando')
    return `Se ele estiver trabalhando, o que está em andamento é interrompido. ${volta} ${perde}`;
  const depois = agente?.papel === 'ajudante' && !agente.reaberto ? ' e continua a task de onde parou' : '';
  return `Ele está trabalhando: o que está em andamento é interrompido. ${volta.slice(0, -1)}${depois}. ${perde}`;
}

/** O que as opções usam da tela. */
interface TelaOpcoes {
  ponte: import('../comum/ipc').Ponte;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'mostrar' | 'quadro' | 'guardarLugar'>;
  estado(): EstadoDaTela | undefined;
  avulsoDe(id: string): AvulsoTela | undefined;
  vivo(id: string): boolean;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** "Arquivos citados"; na janela separada não há leitor. */
  citados?(id: string): void;
  ditar?(id: string): ItemMenu[];
  pausa?: Pick<ReturnType<typeof Pausa.criar>, 'itens'>;
  perguntas: Pick<ReturnType<typeof PerguntasPainel.criar>, 'perguntar'>;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Opcoes = {
  criar({ ponte, abas, paineis, estado, avulsoDe, vivo, avisar, citados, ditar, pausa, perguntas }: TelaOpcoes) {
    const recomecando = new Map<string, ReturnType<typeof setTimeout>>();
    const donoDe = (id: string): DonoTerminal => ({
      avulso: avulsoDe(id),
      agente: estado()
        ?.missoes.flatMap(m => m.agentes)
        .find(a => a.id === id),
    });
    const nomeDe = ({ agente, avulso }: DonoTerminal) => agente?.codigo ?? avulso?.titulo ?? 'este terminal';
    function soltar(id: string): boolean {
      clearTimeout(recomecando.get(id));
      return recomecando.delete(id);
    }

    function buscar(id: string): void {
      const aba = abas.get(id);
      if (!aba || aba.semTerminal) return;
      paineis.mostrar(id); // antes: ele leva o teclado ao terminal
      Busca.abrir(aba.term, paineis.quadro(id)!);
    }
    async function copiarTudo({ term, copiar }: Aba): Promise<void> {
      const texto = textoDoTerminal(term);
      if (!texto) return avisar('Ainda não há texto neste terminal.');
      if (!(await copiar(texto))) avisar('Não copiei: o Windows não liberou a área de transferência.', 8000, 'erro');
    }
    function detalhar(d: DonoTerminal): void {
      const linhas = detalhesDoTerminal(d, estado()?.caminho ?? '').map(([n, v]) => Pecas.linha(n, '', v));
      const titulo = d.agente ? `${d.agente.codigo}, ${nomeAgente(d.agente)}` : nomeDe(d);
      Pecas.janela(titulo, Pecas.cartao('', {}, linhas), [], { 'data-cancelar': 'Fechar' });
    }
    function recomecar(id: string): void {
      if (recomecando.has(id) || !vivo(id)) return; // já pedido, ou o processo acabou
      const nome = nomeDe(donoDe(id));
      recomecando.set(
        id,
        setTimeout(() => {
          recomecando.delete(id);
          avisar(`${nome} não abriu de novo. Veja a lateral; se nada mudou, feche e abra o compasso.`, 8000, 'erro');
        }, 40000), // o servidor tem 30 s para fechar o processo velho
      );
      avisar(`Recomeçando ${nome}…`);
      ponte.recomecar?.(id);
    }

    /** O que "Recomeçar a sessão" pergunta agora; null: já não dá para recomeçar. */
    function regraRecomecar(id: string): PerguntaPainel | null {
      const d = donoDe(id);
      if (!podeNoTerminal(d, vivo(id)).recomecar) return null;
      const [quem, texto] = [nomeDe(d), avisoRecomecar(d)];
      const botoes = { ficar: 'Cancelar', acao: 'Recomeçar' };
      return { ...botoes, quem, texto, titulo: `Recomeçar ${quem}?`, fazer: () => recomecar(id) };
    }

    ponte.aoCopiada?.((_id, erro) => avisar(erro || 'Conversa copiada', erro ? 8000 : 2500, erro ? 'erro' : undefined));

    return {
      buscar,
      itens(id: string, janela: ItemMenu[]): ItemMenu[] {
        const semTerminal = !!abas.get(id)?.semTerminal;
        const aba = semTerminal ? undefined : abas.get(id);
        const dono = donoDe(id);
        const pode = podeNoTerminal(dono, vivo(id));
        return itensDoTerminal(
          {
            buscar: semTerminal ? undefined : () => buscar(id),
            citados: semTerminal ? undefined : citados && (() => citados(id)),
            pausa: pausa?.itens(id, vivo(id)),
            ditar: ditar?.(id),
            copiarTudo: aba && (() => void copiarTudo(aba)),
            copiarConversa: pode.conversa
              ? ferramentas => {
                  avisar('Copiando a conversa…');
                  ponte.copiarConversa?.(id, ferramentas);
                }
              : undefined,
            detalhes: dono.agente || dono.avulso ? () => detalhar(dono) : undefined,
            recomecar: pode.recomecar ? () => perguntas.perguntar(id, () => regraRecomecar(id)) : undefined,
          },
          janela,
        );
      },
      /** A setinha: o teclado no terminal, e a rolagem no fim. */
      voltar(id: string): void {
        paineis.mostrar(id);
        abas.get(id)?.term.scrollToBottom();
      },
      /** Antes de trocar o terminal do id: se é um recomeço, devolve quem o repõe no lugar. */
      trocando: (id: string): (() => void) | undefined => (soltar(id) ? paineis.guardarLugar(id) : undefined),
      /** Erro do lado principal: só o de um recomeço (main/recomeco.ts) os solta, e ele não diz de qual é. true: soltou. */
      erro(mensagem: string): boolean {
        if (!/^(Não recomecei|Para recomeçar)/.test(mensagem)) return false;
        return [...recomecando.keys()].map(soltar).length > 0;
      },
    };
  },
};
