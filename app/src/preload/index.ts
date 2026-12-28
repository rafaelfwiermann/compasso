// Ponte minima main <-> renderer. Com sandbox o preload so carrega 'electron': do contrato vem apenas tipo.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ParaMain, ParaRenderer, Ponte } from '../comum/ipc';

const enviar = <C extends keyof ParaMain>(canal: C, ...a: ParaMain[C]) => ipcRenderer.send(canal, ...a);
const ouvir = <C extends keyof ParaRenderer>(canal: C, f: (...a: ParaRenderer[C]) => void) =>
  ipcRenderer.on(canal, (_e, ...a) => f(...(a as ParaRenderer[C])));

// abrir e executar arquivo só de dentro de um clique (ou Enter num botão) de verdade, e um pedido por clique
let clique = false;
window.addEventListener(
  'click',
  e => {
    if (!e.isTrusted) return;
    clique = true;
    setTimeout(() => (clique = false));
  },
  true,
);

const aoDados = new Map<string, (dados: string) => void>();
const aoSair = new Map<string, (codigo: number) => void>();
ouvir('pty-dados', (id, dados) => aoDados.get(id)?.(dados));
ouvir('pty-saiu', (id, codigo) => aoSair.get(id)?.(codigo));

const ponte: Required<Ponte> = {
  abrir: (id, cols, rows) => enviar('pty-abrir', id, cols, rows),
  escrever: (id, dados) => enviar('pty-escrever', id, dados),
  redimensionar: (id, cols, rows) => enviar('pty-redimensionar', id, cols, rows),
  abrirMissao: missao => enviar('missao-abrir', missao),
  criarMissao: (nome, objetivo) => enviar('missao-criar', nome, objetivo),
  reabrir: id => enviar('agente-reabrir', id),
  fechar: id => enviar('agente-fechar', id),
  abrirAgora: id => enviar('agente-abrir-agora', id),
  recomecar: id => enviar('sessao-recomecar', id),
  pausa: (id, acao) => enviar('agente-pausa', id, acao),
  aoPausa: f => {
    ouvir('pausa', f);
  },
  copiarConversa: (id, ferramentas) => enviar('conversa-copiar', id, ferramentas),
  aoCopiada: f => {
    ouvir('conversa-copiada', f);
  },
  lerConfig: () => enviar('config-ler'),
  mudarConfig: mudancas => enviar('config-mudar', mudancas),
  reorganizarTela: () => enviar('tela-reorganizar'),
  aoF5: f => {
    ouvir('f5', f);
  },
  coresJanela: (fundo, simbolos) => enviar('janela-cores', fundo, simbolos),
  abrirAvulso: pedido => enviar('avulso-abrir', pedido),
  fecharAvulso: id => enviar('avulso-fechar', id),
  lerIas: () => enviar('ias-ler'),
  aoIas: f => {
    ouvir('ias', f);
  },
  aoConfig: f => {
    ouvir('config', f);
  },
  verConversa: id => enviar('conversa-ver', id),
  conversaAntes: (id, posicao) => enviar('conversa-antes', id, posicao),
  fecharConversa: () => enviar('conversa-fechar'),
  enviarConversa: (n, id, partes) => enviar('conversa-enviar', n, id, partes),
  interromper: id => enviar('conversa-interromper', id),
  rascunho: (missao, tem) => enviar('conversa-rascunho', missao, tem),
  renomearMissao: (missao, nome) => enviar('missao-renomear', missao, nome),
  arquivarMissao: (missao, arquivar) => enviar('missao-arquivar', missao, arquivar),
  lerPrimeira: () => enviar('primeira-ler'),
  fazerPrimeira: acao => enviar('primeira-fazer', acao),
  aoPrimeira: f => {
    ouvir('primeira', f);
  },
  tentarFalha: chave => enviar('falha-tentar', chave),
  fecharFalha: chave => enviar('falha-fechar', chave),
  aoFalhas: f => {
    ouvir('falhas', f);
  },
  memoria: pedido => enviar('memoria', pedido),
  aoMemoria: f => {
    ouvir('memoria', f);
  },
  tabela: pedido => enviar('tabela', pedido),
  aoTabela: f => {
    ouvir('tabela', f);
  },
  decisor: pedido => enviar('decisor', pedido),
  aoDecisor: f => {
    ouvir('decisor', f);
  },
  lerMensagens: () => enviar('mensagens-ler'),
  aoMensagens: f => {
    ouvir('mensagens', f);
  },
  extras: pedido => enviar('extras', pedido),
  aoExtras: f => {
    ouvir('extras', f);
  },
  cofre: pedido => enviar('cofre', pedido),
  aoCofre: f => {
    ouvir('cofre', f);
  },
  perguntasCofre: pedido => enviar('cofre-perguntas', pedido),
  aoPerguntasCofre: f => {
    ouvir('cofre-perguntas', f);
  },
  voz: pedido => enviar('voz', pedido),
  aoVoz: f => {
    ouvir('voz', f);
  },
  falar: (n, fala) => enviar('voz-fala', n, fala),
  aoFalar: f => {
    ouvir('voz-fala', f);
  },
  abrirAjustesVoz: () => enviar('voz-ajustes'),
  aoAjustesVoz: f => {
    ouvir('voz-ajustes', f);
  },
  workflows: (n, pedido) => enviar('workflows', n, pedido),
  aoWorkflows: f => {
    ouvir('workflows', f);
  },
  times: (n, pedido) => enviar('times', n, pedido),
  aoTimes: f => {
    ouvir('times', f);
  },
  criarMissaoTime: (n, nome, objetivo, time) => enviar('missao-criar-time', n, nome, objetivo, time),
  aoMissaoTime: f => {
    ouvir('missao-time', f);
  },
  chamarMembro: (n, missao, membro) => enviar('membro-chamar', n, missao, membro),
  aoMembroChamado: f => {
    ouvir('membro-chamado', f);
  },
  iaClaude: (n, pedido) => enviar('ia-claude', n, pedido),
  aoIaClaude: f => {
    ouvir('ia-claude', f);
  },
  lerCobranca: () => enviar('cobranca-ler'),
  aoCobranca: f => {
    ouvir('cobranca', f);
  },
  atualizarUso: () => enviar('uso-ler'),
  aoUso: f => {
    ouvir('uso', f);
  },
  saida: passo => enviar('saida', passo),
  aoSaida: f => {
    ouvir('saida', f);
  },
  guardarImagens: (id, imagens) => enviar('imagens-guardar', id, imagens),
  aoImagens: f => {
    ouvir('imagens-guardadas', f);
  },
  aoConversa: f => {
    ouvir('conversa', f);
  },
  aoEnvio: f => {
    ouvir('conversa-envio', f);
  },
  lerProjetos: () => enviar('projetos-ler'),
  irProjeto: (...a) => enviar('projeto-ir', ...a),
  escolherProjeto: () => enviar('projeto-escolher'),
  gravarProjeto: n => enviar('projeto-gravar', n),
  procurarProjeto: ws => enviar('projeto-procurar', ws),
  fecharProjeto: (ws, como) => enviar('projeto-fechar', ws, como),
  esquecerProjeto: ws => enviar('projeto-esquecer', ws),
  aoProjetos: f => {
    ouvir('projetos', f);
  },
  aoTerminal: f => {
    ouvir('terminal-ver', f);
  },
  aoAbas: f => {
    ouvir('abas', f);
  },
  aoAbrindo: f => {
    ouvir('projeto-abrindo', f);
  },
  aoPastaNova: f => {
    ouvir('pasta-nova', f);
  },
  aoFechando: f => {
    ouvir('projeto-fechando', f);
  },
  terminalJanela: (id, acao) => enviar('terminal-janela', id, acao),
  aoFora: f => {
    ouvir('aba-fora', f);
  },
  aoIr: f => {
    ouvir('aba-ir', f);
  },
  procurarArquivos: (n, pedido) => enviar('arquivo-procurar', n, pedido),
  aoAchados: f => {
    ouvir('arquivo-achados', f);
  },
  lerArquivo: (n, caminho) => enviar('arquivo-ler', n, caminho),
  aoArquivo: f => {
    ouvir('arquivo-lido', f);
  },
  vigiarArquivos: caminhos => enviar('arquivo-vigiar', caminhos),
  aoArquivoMudou: f => {
    ouvir('arquivo-mudou', f);
  },
  mostrarNaPasta: caminho => enviar('arquivo-mostrar', caminho),
  abrirLink: endereco => enviar('arquivo-link', endereco),
  abrirFora: pedido => {
    if (!clique) return;
    clique = false;
    enviar('arquivo-abrir', pedido);
  },
  aoAberto: f => {
    ouvir('arquivo-aberto', f);
  },
  navegador: pedido => enviar('navegador', pedido),
  aoNavegador: f => {
    ouvir('navegador-estado', f);
  },
  navegadorAgentes: pedido => enviar('navegador-agentes', pedido),
  aoNavegadorAgentes: f => {
    ouvir('navegador-agentes-estado', f);
  },
  codigo: (n, pedido) => enviar('codigo', n, pedido),
  aoCodigo: f => {
    ouvir('codigo-resposta', f);
  },
  // o caminho sai do arquivo de verdade: a página não consegue inventar um para liberar a rede
  arrastados: arquivos =>
    arquivos.flatMap(f => {
      const caminho = webUtils.getPathForFile(f);
      if (caminho) enviar('arquivo-arrastado', caminho);
      return caminho ? [caminho] : [];
    }),
  // corpo em bloco: o retorno do Map.set nao pode voltar pelo contextBridge (nao e clonavel)
  aoAbrirAba: f => {
    ouvir('aba-abrir', f);
  },
  aoEstado: f => {
    ouvir('estado', f);
  },
  aoErro: f => {
    ouvir('erro', f);
  },
  aoDados: (id, f) => {
    aoDados.set(id, f);
  },
  aoSair: (id, f) => {
    aoSair.set(id, f);
  },
  soltar: id => {
    aoDados.delete(id);
    aoSair.delete(id);
  },
};
contextBridge.exposeInMainWorld('ponte', ponte);
