// As regras da página "Skills e MCPs" (config-extras.ts): as abas, o nome e o tamanho de cada item e os grupos por origem.
// Sem DOM. Script comum (sem import), antes de config-extras.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config-extras.js
const ExtrasRegras = (() => {
  type Item = import('../comum/extras').ItemExtra;
  type Lista = import('../comum/extras').Extras;
  type Tipo = Item['tipo'];

  interface Aba {
    tipo: Tipo;
    nome: string;
    um: string;
    feminino?: boolean;
    parte: keyof Lista['erros'];
    frase: string;
  }
  const ABAS: Aba[] = [
    {
      tipo: 'skill',
      nome: 'Skills',
      um: 'skill',
      feminino: true,
      parte: 'skills',
      frase:
        'Instruções prontas, que o Claude lê quando o assunto pede. A escolhida em Quem faz cada tarefa, ou pedida na ' +
        'delegação, abre mesmo desligada aqui.',
    },
    {
      tipo: 'agent',
      nome: 'Agents',
      um: 'agent',
      parte: 'skills',
      frase: 'Agentes que o próprio Claude chama. O orquestrador não usa agents: ele abre ajudantes.',
    },
    {
      tipo: 'plugin',
      nome: 'Plugins',
      um: 'plugin',
      parte: 'plugins',
      frase: 'Pacotes que trazem skills, agents e MCPs juntos. Desligado, sai tudo o que veio dele.',
    },
    {
      tipo: 'mcp',
      nome: 'MCPs',
      um: 'MCP',
      parte: 'mcps',
      frase: 'Ligam o Claude a outros programas. Os conectores da sua conta do claude.ai não aparecem aqui.',
    },
  ];
  const PARTE = { skills: 'as skills e os agents', plugins: 'os plugins', mcps: 'os MCPs' };

  const antesDoArroba = (nome: string) => nome.split('@')[0];
  /** O título do item: plugin é nome@loja, e o MCP de plugin, plugin:NOME:MCP. */
  const nomeDe = (i: Item) =>
    i.tipo === 'plugin'
      ? antesDoArroba(i.nome)
      : i.tipo === 'mcp' && i.nome.startsWith('plugin:')
        ? i.nome.split(':').slice(2).join(':')
        : i.nome;
  // espaços que não quebram: o tamanho não se parte no meio de uma frase
  const tamanho = (n = 0) =>
    n ? `≈ ${n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} mil` : n} tokens`.replaceAll(' ', '\u00a0') : '';
  const simples = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();

  /** As partes da lista, na ordem da tela. O que não carregou vem primeiro, seja de quem for. */
  function grupos(itens: Item[], aba: Aba, pasta: string) {
    const nomeDaPasta = pasta.split(/[\\/]/).filter(Boolean).pop() ?? '';
    const titulos: [string, string][] = [
      ['erro', 'Não carregaram'],
      ['pessoa', aba.feminino ? 'Suas' : 'Seus'],
      ['projeto', `Do projeto ${nomeDaPasta}`.trim()],
      ['plugin', 'Vieram de plugins'],
      ['compasso', 'Do compasso'],
      ['claude', 'Vêm com o Claude'],
    ];
    const de = (i: Item) => (i.erro ? 'erro' : titulos.some(([id]) => id === i.origem) ? i.origem : 'pessoa');
    return titulos
      .map(([id, titulo]) => ({ id, titulo, itens: itens.filter(i => de(i) === id) }))
      .filter(g => g.itens.length);
  }

  const aba = (tipo: Tipo) => ABAS.find(a => a.tipo === tipo)!;

  return { ABAS, PARTE, aba, antesDoArroba, nomeDe, tamanho, simples, grupos };
})();
