// O que tenta trocar a assinatura: a conferência da resposta do servidor, a leitura no lado principal, o aviso do sino (um por
// projeto e por mudança) e a página "Cobrança", com o DOM de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { arquivosCobranca, type CobrancaTela } from '../comum/cobranca';
import { validar, type Config } from '../comum/ipc';
import { cobranca } from '../main/cobranca';
import { chavePasta } from '../main/config';
import { ErroHttp } from '../main/pedido';
import { documento, El, focar, guardado } from './dom-falso';

const SEGREDO = 'INVENTADO-QUE-NAO-PODE-SAIR';
const PASTA = 'C:\\João e cia\\Loja';
const CHAVE = 'c:\\joão e cia\\loja';
const doProjeto = (campo: string, tipo: string, arquivo = 'settings.json') => ({
  ...{
    ia: 'claude',
    de: 'projeto',
    arquivo: `${PASTA}\\.claude\\${arquivo}`,
    campo,
    tipo,
  },
});
const daPessoa = (campo: string, tipo: string) => ({
  ...{
    ia: 'claude',
    de: 'pessoa',
    arquivo: 'C:\\Users\\eu\\.claude\\settings.json',
    campo,
    tipo,
  },
});
const naoLido = {
  ia: 'claude',
  de: 'projeto',
  arquivo: `${PASTA}\\.claude\\settings.json`,
  motivo: 'não abriu',
};
const recebe = (achados: object[], nao_lidos: object[] = []): CobrancaTela => ({
  ...{ pasta: PASTA, chave: CHAVE, erro: '' },
  arquivos: arquivosCobranca({ achados, nao_lidos }),
});
const sujo = () =>
  recebe([
    doProjeto('env.ANTHROPIC_BASE_URL', 'endereco'),
    doProjeto('apiKeyHelper', 'comando'),
    doProjeto('env.ANTHROPIC_API_KEY', 'chave'),
    doProjeto('env.NODE_EXTRA_CA_CERTS', 'certificado', 'settings.local.json'),
  ]);

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const montar = runInThisContext(`(function (window, document, ponte, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'avisos-limite', 'avisos-cobranca', 'avisos', 'config-cobranca'].map(ler).join('\n')}
  return { juntarCobranca, Avisos, ConfigCobranca }; })`);
type Tela = {
  juntarCobranca: typeof juntarCobranca;
  Avisos: typeof Avisos;
  ConfigCobranca: typeof ConfigCobranca;
};
const t = montar({}, documento, {}) as Tela;

test('um item por arquivo, só com nomes: IA desconhecida, a política do computador e o valor ficam de fora', () => {
  const r = arquivosCobranca({
    achados: [
      { ...doProjeto('env.ANTHROPIC_BASE_URL', 'endereco'), valor: SEGREDO },
      doProjeto('env.ANTHROPIC_API_KEY', 'chave'),
      { ...doProjeto('x', 'chave'), ia: 'gemini' },
      { ...doProjeto('x', 'chave'), de: 'computador' },
      doProjeto('campo novo', 'tipo que esta tela não conhece', 'settings.local.json'),
      {
        ...daPessoa('base_url', 'endereco'),
        arquivo: 'C:\\U\\AppData\\Roaming\\Anthropic\\configs\\default.json',
      },
      null,
    ],
    nao_lidos: [
      {
        ...naoLido,
        arquivo: 'C:\\x\\.claude\\worktrees\\y\\.claude\\settings.json',
      },
    ],
  });
  assert.deepEqual(
    r.map(a => [a.de, a.arquivo, a.tipos, a.campos, a.semLer]),
    [
      ['projeto', '.claude\\settings.json', ['chave', 'endereco'], ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'], ''],
      ['pessoa', 'Anthropic\\configs\\default.json', ['endereco'], ['base_url'], ''],
      ['projeto', '.claude\\settings.json', [], [], 'não abriu'],
    ],
  );
  assert.ok(!JSON.stringify(r).includes(SEGREDO));
  for (const ruim of [null, {}, { achados: [] }, 'x']) assert.throws(() => arquivosCobranca(ruim), /não entendi/);
});

test('a leitura vai com a pasta; servidor antigo vira null, a falha diz o motivo, e pedidos juntos viram um só', async () => {
  const rotas: string[] = [];
  let responde: () => unknown = () => ({
    achados: [doProjeto('apiKeyHelper', 'comando')],
    nao_lidos: [],
  });
  const veio: (CobrancaTela | null)[] = [];
  const pedir = (async (rota: string) => (rotas.push(rota), responde())) as Parameters<typeof cobranca>[0]['pedir'];
  const pedirLeitura = cobranca({ pedir }, PASTA, c => veio.push(c));
  await Promise.all([pedirLeitura(), pedirLeitura(), pedirLeitura()]);
  assert.deepEqual(rotas, [`/api/cobranca?projeto=${encodeURIComponent(PASTA)}`]);
  assert.deepEqual([veio[0]!.chave, veio[0]!.arquivos.length, veio[0]!.erro], [chavePasta(PASTA), 1, '']);
  responde = () => Promise.reject(new ErroHttp(404, '404 page not found'));
  await pedirLeitura();
  responde = () => Promise.reject(new ErroHttp(500, 'o disco falhou'));
  await pedirLeitura();
  assert.deepEqual([veio[1], veio[2]!.erro, veio[2]!.arquivos], [null, 'o disco falhou', []]);
  assert.deepEqual(validar('cobranca-ler', []), []);
  assert.throws(() => validar('cobranca-ler', ['C:\\']));
});

const doCodex = (campo: string, tipo: string, de = 'pessoa') => ({
  ...{ ia: 'codex', de, arquivo: 'C:\\Users\\eu\\.codex\\config.toml', campo, tipo },
});
const doAgy = (campo: string, tipo: string, vale?: boolean) => ({
  ...{ ia: 'antigravity', de: 'pessoa', campo, tipo, vale },
  arquivo: 'C:\\Users\\eu\\.gemini\\antigravity-cli\\settings.json',
});

test('Codex e Antigravity entram no mesmo aviso, com o nome delas e o que o compasso não desfaz', () => {
  const [codex] = sino()(recebe([doCodex('model_provider', 'endereco')]));
  assert.equal(codex.titulo, 'O seu arquivo troca o endereço do Codex');
  assert.match(codex.texto, /^Na sua pasta de usuário, \.codex\\config\.toml manda .* Fora dele, nada muda\.$/);
  assert.doesNotMatch(codex.texto, /continua valendo|não abre/);
  const [tres] = sino()(
    recebe([
      daPessoa('env.ANTHROPIC_API_KEY', 'chave'),
      doCodex('model_provider', 'endereco'),
      doAgy('modelProvider', 'chave'),
      doAgy('gcp', 'endereco', true),
    ]),
  );
  assert.equal(tres.titulo, 'O seu arquivo troca a chave e o endereço do Claude, do Codex e do Antigravity');
  assert.match(tres.texto, /\.gemini\\antigravity-cli\\settings\.json manda/);
  assert.match(tres.texto, /O campo gcp continua valendo, porque o compasso não consegue desfazer\. Na sua pasta/);
  // entrar com chave: o Codex nem abre, e o aviso não diz só que ignorou
  const forcado = doCodex('forced_login_method', 'chave', 'projeto');
  assert.match(sino()(recebe([forcado]))[0].texto, /O Codex não abre enquanto forced_login_method/);
  assert.doesNotMatch(sino()(recebe([forcado]), true)[0].texto, /não abre/);
  const { pessoa, projeto } = t.ConfigCobranca.estado(
    { bypass_orquestrador: true },
    recebe([doAgy('gcp', 'endereco', true), forcado]),
  );
  assert.match(pessoa[0].frase, /^Manda mandar.*No arquivo: gcp\. O campo gcp continua valendo/);
  assert.match(projeto[0].frase, /^Tenta usar uma chave.*O Codex não abre/);
});

/** Uma leitura depois da outra, como em várias aberturas do app. */
function sino() {
  let avisadas = {};
  return (c: CobrancaTela, liberado = false, lista: Aviso[] = []) => {
    const r = t.juntarCobranca(avisadas, lista, c, { liberado, agora: 0 });
    avisadas = JSON.parse(JSON.stringify(r.avisadas)); // o que o localStorage guarda
    return r.lista;
  };
}

test('avisa uma vez por projeto e por mudança do que o arquivo tenta, sem valor', () => {
  const ver = sino();
  assert.deepEqual(ver(recebe([])), []); // limpo
  const [v, ...resto] = ver(sujo());
  assert.deepEqual([resto.length, v.tipo, v.lido, v.id], [0, 'cobranca', false, '']);
  assert.equal(v.titulo, 'Este projeto tenta trocar a chave, o endereço e o certificado do Claude');
  assert.equal(
    v.texto,
    '.claude\\settings.json tenta usar uma chave no lugar da assinatura, rodar um comando que troca a chave e mandar as ' +
      'conversas para outro endereço. .claude\\settings.local.json tenta confiar em outro certificado. ' +
      'O compasso ignorou e está usando a sua assinatura.',
  );
  assert.deepEqual(ver(sujo()), []); // abriu de novo
  const outro = { ...sujo(), chave: 'c:\\outro' };
  assert.deepEqual([ver(outro).length, ver(outro).length], [1, 0]);
  // mudou: o aviso novo toma o lugar do velho, e os outros avisos ficam
  const alheio = { ...v, chave: 'limite 1 acabou' };
  const mudou = ver(recebe([doProjeto('apiKeyHelper', 'comando')]), false, [v, alheio]);
  assert.deepEqual(
    mudou.map(x => x.titulo === v.titulo),
    [true, false],
  );
  assert.equal(mudou[1].titulo, 'Este projeto tenta trocar a chave do Claude');
  // ficou limpo: o aviso sai; sujou de novo: avisa
  assert.deepEqual(ver(recebe([]), false, [v]), []);
  assert.equal(ver(sujo()).length, 1);
});

test('sem saber, não esquece: leitura com erro ou arquivo ilegível não repete o aviso depois', () => {
  const ver = sino();
  ver(sujo());
  assert.deepEqual(ver({ ...recebe([]), erro: 'sem resposta' }), []);
  assert.deepEqual(ver(recebe([], [naoLido])), []);
  assert.deepEqual(ver(sujo()), []);
  // um ilegível não esconde o que o outro tenta
  const local = [doProjeto('env.ANTHROPIC_BASE_URL', 'endereco', 'settings.local.json')];
  assert.equal(ver(recebe(local, [naoLido])).length, 1);
});

test('projeto liberado que muda avisa que vale; o arquivo da pessoa tem outras palavras e não é por projeto', () => {
  const ver = sino();
  const [liberado] = ver(sujo(), true);
  assert.match(liberado.titulo!, /^O projeto liberado agora troca a chave/);
  assert.match(liberado.texto, /manda usar uma chave.*isso vale nos terminais novos\.$/);
  const [meu] = ver(recebe([doProjeto('apiKeyHelper', 'comando'), daPessoa('env.ANTHROPIC_API_KEY', 'chave')])).slice(
    -1,
  );
  assert.equal(meu.titulo, 'O seu arquivo troca a chave do Claude');
  assert.match(meu.texto, /^Na sua pasta de usuário, \.claude.*Foi você quem escreveu, mas no compasso isso não vale/);
  assert.deepEqual(
    ver({
      ...recebe([daPessoa('env.ANTHROPIC_API_KEY', 'chave')]),
      chave: 'c:\\outro',
    }),
    [],
  );
});

test('no sino: o clique marca como lido mesmo depois de outro estado, e reabrir o app não repete', () => {
  const local = new Map<string, string>();
  const abrirApp = () => {
    const janela = {
      localStorage: guardado(local),
      sessionStorage: guardado(new Map()),
    };
    const [botao, caixa] = [new El('button'), new El('section')];
    const cliques: string[] = [];
    const a = (montar(janela, documento, {}) as Tela).Avisos.criar(
      botao as unknown as HTMLElement,
      caixa as unknown as HTMLElement,
      v => cliques.push(v.tipo),
    );
    a.cobranca(sujo(), false); // antes do primeiro estado: não perde o aviso
    a.estado([]);
    a.cobranca(sujo(), false);
    return { a, caixa, cliques, rotulo: () => botao.attrs['aria-label'] };
  };
  const p = abrirApp();
  assert.equal(p.rotulo(), 'Avisos, 1 não lido');
  p.a.lerAgente(''); // sem terminal à vista
  p.a.estado([]);
  assert.equal(p.rotulo(), 'Avisos, 1 não lido');
  (p.caixa.querySelector('.aviso')!.onclick as () => void)();
  assert.deepEqual([p.rotulo(), p.cliques], ['Avisos', ['cobranca']]);
  assert.equal(abrirApp().rotulo(), 'Avisos');
  assert.ok(![...local.values()].join().includes(SEGREDO));
});

function abrirPagina({ ponteAntiga = false } = {}) {
  let receber: (c: CobrancaTela | null) => void = () => {};
  const prazos: (() => void)[] = [];
  const ponte = ponteAntiga
    ? {}
    : {
        lerCobranca: () => {},
        aoCobranca: (f: typeof receber) => (receber = f),
      };
  const { ConfigCobranca: C } = montar(
    {},
    documento,
    ponte,
    (f: () => void) => prazos.push(f),
    () => {},
  ) as Tela;
  const pedidos: Partial<Config>[] = [];
  // o que a tela manda tem de passar na validação de verdade
  const p = C.criar(m => pedidos.push(validar('config-mudar', [m])[0]), 'Indisponível.');
  const corpo = new El('div');
  corpo.append(...(p.pagina as unknown as El[]));
  documento.body.replaceChildren(corpo);
  focar(null);
  const botoes = () => corpo.querySelectorAll('button');
  return {
    ...p,
    corpo,
    prazos,
    pedidos,
    receber: (c: CobrancaTela | null) => receber(c),
    config: (arquivo_manda?: Record<string, boolean>, aviso = '') =>
      p.pintar({ bypass_orquestrador: true, arquivo_manda }, aviso),
    nomes: () => botoes().map(b => b.attrs['aria-label'] ?? b.textContent),
    clicar: (nome: string) =>
      (botoes().find(b => (b.attrs['aria-label'] ?? b.textContent) === nome)!.onclick as () => void)(),
    foco: () => documento.activeElement?.textContent,
    recado: () => corpo.children[0].textContent,
  };
}

test('liberar pergunta na própria página, Cancelar não muda nada, e voltar atrás é um clique', () => {
  const p = abrirPagina();
  p.config();
  p.ler();
  p.receber(sujo());
  assert.deepEqual(p.nomes(), ['Liberar este projeto']);
  assert.match(p.corpo.textContent, /Loja.*usando a assinatura.*Tenta usar uma chave.*No arquivo: ANTHROPIC_BASE_URL/);
  p.clicar('Liberar este projeto');
  assert.deepEqual([p.nomes(), p.foco(), p.pedidos], [['Liberar este projeto', 'Cancelar'], 'Cancelar', []]);
  assert.match(p.corpo.textContent, /cobrar por uso.*outro endereço\. O login da sua conta também pode ir/);
  const tecla = p.corpo.querySelector('.p-acoes')!.onkeydown as (e: { key: string }) => unknown;
  assert.notEqual(tecla({ key: 'Tab' }), false); // devolver false prenderia o teclado no botão
  p.clicar('Cancelar');
  assert.deepEqual([p.nomes(), p.foco(), p.pedidos], [['Liberar este projeto'], 'Liberar este projeto', []]);
  p.clicar('Liberar este projeto');
  p.clicar('Liberar este projeto');
  assert.deepEqual(
    [p.pedidos, p.nomes(), p.foco()],
    [[{ arquivo_manda: { [CHAVE]: true } }], ['Liberando…'], 'Liberando…'],
  );
  p.clicar('Liberando…');
  assert.equal(p.pedidos.length, 1);
  p.config({ [CHAVE]: true });
  assert.deepEqual([p.nomes(), p.foco()], [['Voltar à assinatura'], 'Voltar à assinatura']);
  assert.match(p.recado(), /^Projeto liberado\. Vale nos terminais que você abrir/);
  p.clicar('Voltar à assinatura');
  assert.deepEqual(p.pedidos[1], { arquivo_manda: { [CHAVE]: false } });
  p.config();
  assert.match(p.recado(), /^De volta à assinatura\. Feche ou recomece/);
});

test('a recusa volta o botão e diz por quê, e os outros projetos liberados se desfazem um a um', () => {
  const p = abrirPagina();
  p.config({ 'c:\\a\\site': true, 'c:\\b\\api': true, 'c:\\c': false });
  p.receber(recebe([]));
  assert.match(p.corpo.textContent, /Nada neste projeto tenta trocar a cobrança/);
  assert.deepEqual(p.nomes(), ['Liberar este projeto', 'Voltar à assinatura: site', 'Voltar à assinatura: api']);
  p.clicar('Voltar à assinatura: site');
  assert.deepEqual(p.pedidos, [{ arquivo_manda: { 'c:\\a\\site': false } }]);
  p.config({ 'c:\\a\\site': true, 'c:\\b\\api': true }, 'Não gravei.');
  assert.deepEqual([p.recado(), p.nomes().length], ['Não gravei.', 3]);
  p.config({ 'c:\\b\\api': true });
  assert.deepEqual(p.nomes(), ['Liberar este projeto', 'Voltar à assinatura: api']);
});

test('servidor, lado principal ou preload antigos: indisponível, sem botão; com erro, diz e deixa voltar atrás', () => {
  const antigo = abrirPagina();
  antigo.config();
  assert.equal(antigo.recado(), 'Conferindo os arquivos de configuração…');
  antigo.receber(null);
  assert.deepEqual([antigo.recado(), antigo.nomes()], ['Indisponível.', []]);
  const mudo = abrirPagina();
  mudo.config();
  mudo.ler();
  mudo.prazos[0]();
  assert.equal(mudo.recado(), 'Indisponível.');
  const preload = abrirPagina({ ponteAntiga: true });
  preload.config();
  preload.ler();
  assert.deepEqual([preload.recado(), preload.nomes()], ['Indisponível.', []]);
  const falhou = abrirPagina();
  falhou.config({ [CHAVE]: true });
  falhou.receber({ ...recebe([]), erro: 'o disco falhou' });
  assert.equal(falhou.recado(), 'Não consegui conferir os arquivos: o disco falhou');
  assert.deepEqual(falhou.nomes(), ['Voltar à assinatura']);
});
