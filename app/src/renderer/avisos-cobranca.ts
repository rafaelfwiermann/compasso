// O aviso do sino quando um arquivo de configuração tenta trocar a assinatura: um por projeto, e um pelos arquivos da
// pessoa, até mudar o que eles tentam. Só funções puras. Script comum (sem import), antes de avisos.js e config-cobranca.js.

type CobrancaTela = import('../comum/cobranca').CobrancaTela;
type ArquivoCobranca = import('../comum/cobranca').ArquivoCobranca;

const TENTA: Record<import('../comum/cobranca').TipoCobranca, { faz: string; troca: string }> = {
  chave: { faz: 'usar uma chave no lugar da assinatura', troca: 'a chave' },
  comando: { faz: 'rodar um comando que troca a chave', troca: 'a chave' },
  endereco: {
    faz: 'mandar as conversas para outro endereço',
    troca: 'o endereço',
  },
  certificado: { faz: 'confiar em outro certificado', troca: 'o certificado' },
};
const NOME_IA = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const comE = (l: string[]) => [l.slice(0, -1).join(', '), ...l.slice(-1)].filter(Boolean).join(' e ');

/** "usar uma chave no lugar da assinatura e mandar as conversas para outro endereço" */
const oQueTenta = (a: ArquivoCobranca) => comE(a.tipos.map(t => TENTA[t].faz));

/** O que o compasso não consegue simplesmente ignorar; '' se nada. */
const ressalvas = (l: ArquivoCobranca[]) => {
  const campos = l.flatMap(a => a.valem ?? []);
  return [
    l.some(a => a.campos.includes('forced_login_method')) &&
      'O Codex não abre enquanto forced_login_method estiver no arquivo: abrir apagaria o seu login.',
    campos.length &&
      `${campos.length > 1 ? 'Os campos' : 'O campo'} ${comE(campos)} ${campos.length > 1 ? 'continuam' : 'continua'} ` +
        'valendo, porque o compasso não consegue desfazer.',
  ]
    .filter(Boolean)
    .join(' ');
};

/** O dono liberou o projeto aberto: valem os arquivos, e não a assinatura. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama são o renderer.js e o config-cobranca.js
const projetoLiberado = (c: import('../comum/ipc').Config | null, cobranca: CobrancaTela | null) =>
  !!cobranca && c?.arquivo_manda?.[cobranca.chave] === true;

/** O que cada um já tentava no último aviso: a chave do projeto, ou "pessoa". Só nomes de arquivo e de campo. */
type TentativasAvisadas = Record<string, string>;

function textoCobranca(de: ArquivoCobranca['de'], arquivos: ArquivoCobranca[], liberado: boolean) {
  const troca = comE([...new Set(arquivos.flatMap(a => a.tipos.map(t => TENTA[t].troca)))]);
  const deQuem = comE([...new Set(arquivos.map(a => `do ${NOME_IA[a.ia ?? 'claude']}`))]);
  const ressalva = liberado ? '' : ressalvas(arquivos); // vem primeiro: o sino corta o fim do texto
  const tenta = (verbo: string) => arquivos.map(a => `${a.arquivo} ${verbo} ${oQueTenta(a)}.`).join(' ');
  if (de === 'pessoa')
    return {
      titulo: `O seu arquivo troca ${troca} ${deQuem}`,
      texto: [
        ressalva,
        `Na sua pasta de usuário, ${tenta('manda')}`,
        'Foi você quem escreveu, mas no compasso isso não vale: ele usa a sua assinatura. Fora dele, nada muda.',
      ]
        .filter(Boolean)
        .join(' '),
    };
  if (liberado)
    return {
      titulo: `O projeto liberado agora troca ${troca} ${deQuem}`,
      texto: `${tenta('manda')} Como você liberou este projeto, isso vale nos terminais novos.`,
    };
  return {
    titulo: `Este projeto tenta trocar ${troca} ${deQuem}`,
    texto: `${ressalva && `${ressalva} `}${tenta('tenta')} O compasso ignorou e está usando a sua assinatura.`,
  };
}

/** Os avisos novos, no lugar dos velhos do mesmo assunto. Pura. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o avisos.js
function juntarCobranca(
  antes: TentativasAvisadas,
  lista: Aviso[],
  c: CobrancaTela,
  { liberado, agora }: { liberado: boolean; agora: number },
): { avisadas: TentativasAvisadas; lista: Aviso[] } {
  const avisadas = { ...antes };
  let saida = [...lista];
  if (c.erro) return { avisadas, lista: saida };
  for (const de of ['projeto', 'pessoa'] as const) {
    const quem = de === 'pessoa' ? de : c.chave;
    const deles = c.arquivos.filter(a => a.de === de);
    const tentam = deles.filter(a => a.tipos.length);
    const tentativa = tentam.map(a => `${a.arquivo}: ${[...a.campos].sort().join(', ')}`).join('; ');
    if (tentativa === (avisadas[quem] ?? '')) continue;
    // o arquivo que não deu para ler agora (salvo pela metade, por exemplo) não conta como limpo
    if (!tentativa && deles.some(a => a.semLer)) continue;
    if (tentativa) avisadas[quem] = tentativa;
    else delete avisadas[quem];
    const chave = `cobranca ${quem}`;
    saida = saida.filter(v => v.chave !== chave);
    if (tentativa)
      saida.push({
        ...{
          chave,
          id: '',
          missao: '',
          codigo: '',
          nome: '',
          tipo: 'cobranca',
        },
        ...textoCobranca(de, tentam, liberado),
        ...{
          desde: new Date(agora).toISOString(),
          lido: false,
          pendente: false,
        },
      });
  }
  return { avisadas, lista: saida };
}
