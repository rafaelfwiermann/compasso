// As contas a mais do Claude e do Codex na tela: a página da IA, a escolha por projeto, a barra e o quadro dos limites. Com o
// DOM e a ponte de mentira de pagina-ia-falsa.ts; o que a tela manda passa pela validação de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { levadoDoServidor } from '../comum/contas';
import type { ContaClaude, PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import type { Config, IaTela } from '../comum/ipc';
import { usoTela, type UsoTela } from '../comum/uso';
import { documento, El } from './dom-falso';
import { abrir, CONFIG, IAS, uso } from './pagina-ia-falsa';

const COM: IaTela[] = IAS.map(i => ({ ...i, instalada: true, pagina: true, contas: true }));
const LOJA = 'C:\\Projetos\\Loja';
const SITE = 'C:\\Projetos\\site-novo';
const uma: Config = { ...CONFIG, varias_contas: {} };
const duas: Config = {
  ...uma,
  contas: { claude: [{ id: 'claude-2-7f3a', nome: 'Pessoal' }] },
  contas_do_programa: { claude: 'Empresa' },
  conta_do_projeto: { [SITE.toLowerCase()]: { claude: 'claude-2-7f3a' } },
};
const conta = (outra: Partial<NonNullable<ContaClaude['outras']>[number]> = {}): RespostaIaClaude => ({
  pedido: 'conta',
  ok: {
    ...{ situacao: 'assinatura', plano: 'max', pasta: 'C:\\x\\.claude' },
    outras: [
      {
        ...{
          conta: 'claude-2-7f3a',
          situacao: 'assinatura',
          plano: 'pro',
          pasta: 'C:\\x\\contas\\claude-2-7f3a',
          repetida: false,
        },
        ...outra,
      },
    ],
  },
});
const assentar = () => new Promise(ok => setImmediate(ok));
const missao = (contas?: object) => ({ codigo: 'M3', aberta: true, contas });

/** A página com duas contas, já conferidas, e dois projetos. */
async function comDuas(outra = {}, config = duas, leva = false) {
  const t = abrir({ ias: COM, config });
  const lida = conta(outra) as { pedido: 'conta'; ok: ContaClaude };
  t.respostas.conta = { pedido: 'conta', ok: { ...lida.ok, ...(leva && { leva }) } };
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  t.respostas.entrar = { pedido: 'entrar', ok: true };
  t.estado({ projeto: 'Loja', caminho: LOJA, missoes: [] });
  t.projetos([
    { nome: 'Loja', caminho: LOJA },
    { nome: 'site-novo', caminho: SITE },
  ]);
  t.p.procurar();
  await assentar();
  t.pedidos.length = 0;
  return t;
}
type Tela = Awaited<ReturnType<typeof comDuas>>;
const escrever = (t: Tela, k: string, valor: string) => {
  const e = t.k(k)!;
  e.value = valor;
  (e.oninput as (ev: object) => void)({ target: e });
};
const enviar = async (t: Tela, k: string) => {
  const form = t.k(k)!.closest('form')!;
  (form.onsubmit as (ev: object) => void)({ preventDefault: () => {} });
  for (let i = 0; i < 5; i++) await assentar();
};
const contas = (t: Tela) => t.pedidos.flatMap((p: PedidoIaClaude) => (p.tipo === 'contas' ? [p.mudanca] : []));

test('uma conta: nada muda na página, fora o item no "⋯"; servidor ou lado principal antigo não mostram nem ele', async () => {
  const hoje = abrir({ config: CONFIG });
  const nova = abrir({ ias: COM.map((i, n) => (n ? IAS[n] : i)), config: uma });
  assert.equal(nova.texto(), hoje.texto());
  await nova.apertar('mais');
  assert.deepEqual(nova.menus(), ['Adicionar outra conta…', 'Descer na ordem das IAs', 'Desligar o Claude Code']);
  for (const t of [hoje, abrir({ config: uma }), abrir({ ias: COM, config: CONFIG }), abrir({ config: duas })]) {
    await t.apertar('mais');
    assert.ok(!t.menus().some(m => /conta/i.test(m)));
    assert.doesNotMatch(t.texto(), /Pessoal|Conta de cada projeto|Usar mais de uma conta/);
  }
});

test('a primeira vez: dá nome às duas, adiciona e leva ao login; o nome recusado fica no campo, com o que foi escrito', async () => {
  const t = abrir({ ias: COM, config: uma }) as Tela;
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  t.respostas.entrar = { pedido: 'entrar', ok: true };
  await t.apertar('mais');
  t.menu('Adicionar outra conta…')!.fazer!();
  assert.match(t.texto(), /não vê a senha/);
  escrever(t, 'conta-atual', 'Empresa');
  escrever(t, 'conta-nova', ' empresa ');
  await enviar(t, 'conta-nova');
  assert.match(t.texto(), /nomes diferentes/);
  assert.deepEqual(contas(t), []);
  escrever(t, 'conta-nova', 'eu@casa.com');
  t.gancho.aoPedir = p => {
    if (p.tipo !== 'contas') return;
    if (p.mudanca.fazer === 'renomear') t.p.pintar({ ...uma, contas_do_programa: { claude: 'Empresa' } }, '');
    t.respostas.contas =
      p.mudanca.fazer === 'adicionar' && p.mudanca.nome.includes('@')
        ? { pedido: 'contas', erro: 'Não pode ser um e-mail.', campo: 'nome' }
        : { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  };
  await enviar(t, 'conta-nova');
  assert.match(t.texto(), /Não pode ser um e-mail/);
  assert.deepEqual([t.k('conta-nova')!.value, t.k('conta-atual')], ['eu@casa.com', undefined]); // o primeiro nome já valeu
  escrever(t, 'conta-nova', 'Pessoal');
  await enviar(t, 'conta-nova');
  assert.deepEqual(contas(t), [
    { fazer: 'renomear', conta: 'claude', nome: 'Empresa' },
    { fazer: 'adicionar', nome: 'eu@casa.com' },
    { fazer: 'adicionar', nome: 'Pessoal' },
  ]);
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'entrar', conta: 'claude-2-7f3a' });
});

test('duas contas: nome, plano, marcas, os limites e o teto de cada uma; o alto da página fala da conta do projeto', async () => {
  const t = await comDuas();
  t.uso(
    uso({
      contas: [
        { ia: 'claude', janelas: [{ nome: 'semana', usado: 38 }], teto5h: 90, tetoSemana: 85 },
        { ia: 'claude', conta: 'claude-2-7f3a', janelas: [{ nome: 'semana', usado: 21 }], teto5h: 90, tetoSemana: 85 },
      ],
    }),
  );
  assert.match(t.texto(), /Empresa +Plano Max +este projeto +padrão.*38%.*Pessoal +Plano Pro.*21%/);
  assert.match(t.texto(), /Abrir terminal em +?Empresa|Abrir terminal em Empresa/);
  assert.doesNotMatch(t.texto(), /Limites da conta|Conectado com a sua assinatura/);
  t.escolher('conta-teto-0:claude', '75');
  assert.deepEqual(t.gravou, [{ uso_teto_5h_pct: 75 }]); // o da conta do programa é o da IA
  t.escolher('conta-teto-1:claude-2-7f3a', '60');
  await assentar();
  assert.deepEqual(contas(t), [{ fazer: 'tetos', conta: 'claude-2-7f3a', teto_5h_pct: 0, teto_semana_pct: 60 }]);
  await t.apertar('conta-mais:claude');
  assert.deepEqual(t.menus(), ['Renomear', 'Entrar de novo']); // a do programa não se tira
  await t.apertar('conta-mais:claude-2-7f3a');
  assert.deepEqual(t.menus(), ['Renomear', 'Tornar padrão', 'Entrar de novo', 'Tirar conta…']);
});

test('a conta de cada projeto: manda a escolha, e diz da missão aberta que segue na outra', async () => {
  const t = await comDuas();
  const k = `conta-projeto:${LOJA}`;
  assert.deepEqual([t.k(k)!.value, t.k(`conta-projeto:${SITE}`)!.value], ['', 'claude-2-7f3a']);
  t.escolher(k, 'claude-2-7f3a');
  await assentar();
  assert.deepEqual(contas(t), [{ fazer: 'projeto', projeto: LOJA, conta: 'claude-2-7f3a' }]);
  const escolhido = { ...duas, conta_do_projeto: { [LOJA.toLowerCase()]: { claude: 'claude-2-7f3a' } } };
  t.p.pintar(escolhido, '');
  t.estado({ projeto: 'Loja', caminho: LOJA, missoes: [missao({ claude: 'claude', codex: 'codex' })] });
  assert.match(t.texto(), /A M3 segue na Empresa, onde a conversa dela começou/);
  assert.match(t.texto(), /Abrir terminal em Pessoal/);
  t.p.pintar({ ...escolhido, varias_contas: { claude: false } }, '');
  assert.doesNotMatch(t.texto(), /Conta de cada projeto|Adicionar conta/);
  assert.match(t.texto(), /Desligada: tudo o que é novo abre em Empresa/);
  t.escolher('conta-ligar', true);
  await assentar();
  assert.deepEqual(contas(t).at(-1), { fazer: 'ligar', ligado: true });
});

test('sem login ou repetida: nada abre nela, a tela diz por quê, e a repetida não pode ser escolhida', async () => {
  const doProjeto = { ...duas, conta_do_projeto: { [LOJA.toLowerCase()]: { claude: 'claude-2-7f3a' } } };
  const fora = await comDuas({ situacao: 'fora' }, doProjeto);
  assert.match(fora.texto(), /falta entrar.*Nada abre nesta conta até você entrar/);
  assert.ok(fora.k('abrir')!.disabled);
  await fora.apertar('entrar:claude-2-7f3a');
  assert.deepEqual(fora.pedidos.at(-1), { tipo: 'entrar', conta: 'claude-2-7f3a' });
  const login = (vivo: boolean) =>
    fora.estado({
      projeto: 'Loja',
      caminho: LOJA,
      missoes: [],
      avulsos: [{ vivo, comando: true, conta: 'claude-2-7f3a' }],
    });
  login(true);
  fora.ias(COM); // outra coisa pediu a lista, com o login ainda aberto: a tela não diz que acabou
  await assentar();
  assert.doesNotMatch(fora.texto(), /Ninguém entrou/);
  login(false);
  fora.respostas.conta = conta({ repetida: true });
  fora.ias(COM); // o terminal do login fechou
  await assentar();
  assert.match(fora.texto(), /O login de Pessoal já é o de outra conta da lista/);
  // o projeto já a usava: o servidor segue abrindo nela, e a página diz na conta e no projeto
  assert.match(fora.texto(), /repetida.*de outra conta da lista\. Ainda abrem nele: Loja\..*entre com a conta certa/);
  assert.match(fora.texto(), /Loja +aberto agora +repetida.*é nele que tudo abre\. Entre de novo, com a conta certa/);
  assert.doesNotMatch(fora.texto(), /fica sem uso/);
  const semUso = await comDuas({ repetida: true }, { ...duas, conta_do_projeto: {} });
  assert.match(semUso.texto(), /repetida.*Por isso ela fica sem uso/);
  semUso.p.pintar({ ...duas, conta_do_projeto: {}, conta_padrao: { claude: 'claude-2-7f3a' } }, '');
  assert.match(semUso.texto(), /Ainda abrem nele: os projetos sem conta escolhida\./);
  assert.ok(fora.k('abrir')!.disabled);
  const opcoes = (t: Tela, projeto: string) => t.k(`conta-projeto:${projeto}`)!.children.map(o => o.textContent);
  assert.deepEqual(opcoes(fora, SITE), ['Padrão (Empresa)', 'Empresa']);
  assert.deepEqual(opcoes(fora, LOJA), ['Padrão (Empresa)', 'Empresa', 'Pessoal']); // já estava escolhida
  await fora.apertar('conta-mais:claude-2-7f3a');
  assert.ok(!fora.menus().includes('Tornar padrão'));
});

test('tirar: pergunta na página, diz quais projetos passam à padrão, Esc desiste, e o logout que falhou aparece', async () => {
  const t = await comDuas();
  await t.apertar('conta-mais:claude-2-7f3a');
  t.menu('Tirar conta…')!.fazer!();
  assert.match(t.texto(), /Tirar Pessoal\?.*site-novo passa para a padrão, Empresa.*C:\\x\\contas\\claude-2-7f3a/);
  assert.deepEqual(contas(t), []);
  const caixa = t.k('conta-tirar')!.closest('.ia-confirmar')!;
  (caixa.onkeydown as (e: object) => void)({ key: 'Escape', preventDefault: () => {} });
  assert.equal(t.k('conta-tirar'), undefined);
  t.menu('Tirar conta…')!.fazer!();
  t.respostas.contas = { pedido: 'contas', erro: 'Feche antes: Claude 1 (Loja).', campo: '' };
  await t.apertar('conta-tirar');
  assert.match(t.texto(), /Tirar Pessoal\?.*Feche antes: Claude 1/); // a pergunta continua, com o motivo
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: 'Tirei Pessoal, mas o login ficou.' } };
  t.gancho.aoPedir = p => {
    if (p.tipo !== 'contas') return;
    assert.match(t.texto(), /Vendo se há terminal aberto nela em cada projeto.*Tirando…/);
    t.p.pintar({ ...duas, contas: { claude: [{ id: 'claude-2-7f3a', nome: 'Pessoal', tirada: true }] } }, '');
  };
  await t.apertar('conta-tirar');
  assert.match(t.texto(), /Tirei Pessoal, mas o login ficou/);
  assert.doesNotMatch(t.texto(), /saiu do compasso e do login/);
  delete t.gancho.aoPedir;
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  const porDeVolta = async () => {
    t.pedidos.length = 0;
    await t.apertar('mais');
    t.menu('Adicionar outra conta…')!.fazer!();
    await t.apertar('conta-volta:claude-2-7f3a');
    for (let i = 0; i < 5; i++) await assentar();
    assert.deepEqual(contas(t), [{ fazer: 'voltar', conta: 'claude-2-7f3a' }]);
    return t.pedidos.filter(p => p.tipo === 'entrar');
  };
  // o logout falhou: ela volta com o login, e nenhum terminal se abre para impedir de tirar outra vez
  assert.deepEqual(await porDeVolta(), []);
  t.respostas.conta = conta({ situacao: 'fora' }); // saiu do login: volta abrindo o login
  assert.deepEqual(await porDeVolta(), [{ tipo: 'entrar', conta: 'claude-2-7f3a' }]);
});

test('tirar com terminais abertos: a lista na própria pergunta, ir até um deles, ou fechar tudo e tirar', async () => {
  const t = await comDuas();
  const abertos = [
    { ws: 'ws-1', id: 'ws1-3', agente: 3, nome: 'A1 da M1 (loja)', semEntrega: true as const },
    { ws: 'ws-2', id: 'v1', nome: 'Claude 1 · Pessoal (site)' },
  ];
  const perguntar = async () => {
    await t.apertar('conta-mais:claude-2-7f3a');
    t.menu('Tirar conta…')!.fazer!();
    t.respostas.contas = { pedido: 'contas', erro: 'Ainda há terminal aberto. Feche antes: x.', campo: '', abertos };
    await t.apertar('conta-tirar');
  };
  await perguntar();
  assert.match(t.texto(), /Ainda está aberto nesta conta: ?A1 da M1 \(loja\) · ainda não entregou.*Claude 1/);
  assert.match(t.texto(), /A conversa de cada um fica guardada.*Fechar tudo e tirar/);
  assert.doesNotMatch(t.texto(), /Feche antes/); // a lista toma o lugar da frase
  assert.deepEqual(contas(t), [{ fazer: 'tirar', conta: 'claude-2-7f3a' }]);
  await t.apertar('conta-ir:ws-2 v1');
  assert.deepEqual([t.irAte, t.k('conta-tirar')], [[['ws-2', 'v1']], undefined]);
  await perguntar();
  t.pedidos.length = 0;
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  await t.apertar('conta-tirar');
  const fechar = [
    { ws: 'ws-1', id: 'ws1-3', agente: 3 },
    { ws: 'ws-2', id: 'v1' },
  ];
  assert.deepEqual(contas(t), [{ fazer: 'tirar', conta: 'claude-2-7f3a', fechar }]);
  assert.match(t.texto(), /saiu do compasso e do login/);
});

test('o mesmo login em duas contas: as duas linhas, o projeto e o Início dizem com os dois nomes, sem apontar uma', async () => {
  const iguais = (): RespostaIaClaude => {
    const r = conta({ repetida: true, mesmo: ['claude'] }) as { pedido: 'conta'; ok: ContaClaude };
    return { ...r, ok: { ...r.ok, mesmo: ['claude-2-7f3a'] } };
  };
  const t = await comDuas();
  t.respostas.conta = iguais();
  t.p.procurar();
  await assentar();
  const tela = t.texto();
  const frase = /Empresa e Pessoal estão com o mesmo login/g;
  assert.equal(tela.match(frase)!.length, 4); // as duas linhas e os dois projetos
  assert.match(tela, /Empresa +Plano Max +mesmo login.*Pessoal +mesmo login/); // a marca, nas duas
  assert.doesNotMatch(tela, /repetida|de outra conta da lista/);
  assert.match(tela, /Ainda abrem nele: site-novo\./); // só a que não é a do programa fica fora de uso
  assert.match(tela, /saia da outra no navegador/);
  await t.apertar('conta-mais:claude');
  assert.ok(t.menus().includes('Entrar de novo'));

  const pedidos: PedidoIaClaude[] = [];
  const i = daBarra.InicioContas.criar(
    () => {},
    async p => (pedidos.push(p), iguais()),
  );
  i.config(duas);
  i.estado({ caminho: LOJA, missoes: [] }); // a Loja abre na do programa
  await assentar();
  assert.match(
    (i.bloco as unknown as El).textContent,
    /Claude Code: Empresamesmo loginEmpresa e Pessoal estão com o mesmo login.*Entrar de novo fica em Mudar/,
  );
});

test('"Entrar de novo" avisa antes de abrir: saia da outra conta no navegador; Esc desiste', async () => {
  const t = await comDuas();
  const pedir = async () => {
    await t.apertar('conta-mais:claude');
    t.menu('Entrar de novo')!.fazer!();
  };
  await pedir();
  assert.deepEqual(t.pedidos, []);
  assert.match(t.texto(), /Entrar de novo em Empresa\?.*Se ela já estiver com a outra conta, saia dela antes/);
  const caixa = t.k('reentrar:claude')!.closest('.conta-inteira')!;
  (caixa.onkeydown as (e: object) => void)({ key: 'Escape', preventDefault: () => {} });
  assert.equal(t.k('reentrar:claude'), undefined);
  await pedir();
  await t.apertar('reentrar:claude');
  assert.deepEqual(t.pedidos, [{ tipo: 'entrar', conta: 'claude' }]);
  assert.equal(t.k('reentrar:claude'), undefined);
  // o login novo caiu no da outra: a frase de quando o terminal fecha também diz as duas
  const login = (vivo: boolean) =>
    t.estado({ projeto: 'Loja', caminho: LOJA, missoes: [], avulsos: [{ vivo, comando: true, conta: 'claude' }] });
  login(true);
  const r = conta({ repetida: true, mesmo: ['claude'] }) as { pedido: 'conta'; ok: ContaClaude };
  t.respostas.conta = { ...r, ok: { ...r.ok, mesmo: ['claude-2-7f3a'] } };
  login(false);
  t.ias(COM);
  for (let n = 0; n < 5; n++) await assentar();
  assert.match(t.texto(), /O login de Empresa terminou: Empresa e Pessoal estão com o mesmo login\./);
});

test('a frase da conta de cada projeto: os terminais do Claude e do Codex seguem; o de comandos não', async () => {
  const t = await comDuas();
  assert.match(t.texto(), /terminais do Claude e do Codex seguem a do projeto; o terminal de comandos, não\./);
});

test('a pasta e o diagnóstico são os da conta do projeto', async () => {
  const t = await comDuas({}, { ...duas, conta_padrao: { claude: 'claude-2-7f3a' } });
  t.respostas.pasta = { pedido: 'pasta', ok: true };
  assert.match(t.texto(), /Da conta Pessoal: C:\\x\\contas\\claude-2-7f3a/);
  await t.apertar('pasta');
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'pasta', conta: 'claude-2-7f3a' });
  await t.apertar('diagnostico');
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'diagnostico', conta: 'claude-2-7f3a' });
});

test('em lugar nenhum a tela sugere trocar de conta por causa do limite, nem fala em OAuth', async () => {
  const t = await comDuas();
  const cheia = (id?: string) => ({
    ia: 'claude',
    ...(id && { conta: id }),
    janelas: [{ nome: '5 horas', usado: 99 }],
  });
  t.uso(uso({ contas: [cheia(), cheia('claude-2-7f3a')] }));
  assert.match(t.texto(), /no teto/);
  assert.match(t.texto(), /nunca troca de conta por causa do limite, nem sugere isso/);
  assert.doesNotMatch(t.texto(), /oauth|tem folga|use a outra|troque para/i);
});

// ---------- levar o que já se configurou
const item = (nome: string, estado: string, mais: object = {}) => ({
  ...{ nome, tipo: 'arquivo', estado, motivo: '', leva: [], fora: [] },
  ...mais,
});
const levado = (...itens: object[]) =>
  ({
    pedido: 'contas',
    ok: { conta: 'claude-2-7f3a', aviso: '', levado: { erro: '', itens } },
  }) as RespostaIaClaude;
/** Duas contas, num servidor que sabe levar. */
const comLevar = () => comDuas({}, duas, true);
const adicionar = async (t: Tela) => {
  await t.apertar('conta-abrir-form');
  escrever(t, 'conta-nova', 'Casa');
  await enviar(t, 'conta-nova');
};

test('sem o servidor saber levar, não há caixa, nem item no "⋯", nem pedido com levar', async () => {
  const t = await comDuas();
  await t.apertar('conta-mais:claude-2-7f3a');
  assert.ok(!t.menus().some(m => /Levar/.test(m)));
  await adicionar(t);
  assert.equal(t.k('conta-levar'), undefined);
  assert.deepEqual(contas(t), [{ fazer: 'adicionar', nome: 'Casa' }]);
  assert.doesNotMatch(t.texto(), /Levar o que|O que foi/);
});

test('adicionar: a caixa vem marcada, o que foi e o que não foi aparecem, e a lista inteira a um clique', async () => {
  const t = await comLevar();
  t.respostas.contas = levado(
    item('CLAUDE.md', 'levado'),
    item('settings.json', 'levado', { leva: ['theme'], fora: [{ campo: 'apiKeyHelper', motivo: 'É de login.' }] }),
    item('keybindings.json', 'fica', { motivo: 'Não está na lista.' }),
  );
  await t.apertar('conta-abrir-form');
  assert.equal(t.k('conta-levar')!.getAttribute('checked'), '');
  const senha = /hook, plugin, linha de status, MCP ou proxy vai junto, neste computador; o login nunca vai/;
  assert.match(t.texto(), senha);
  escrever(t, 'conta-nova', 'Casa');
  await enviar(t, 'conta-nova');
  assert.deepEqual(contas(t), [{ fazer: 'adicionar', nome: 'Casa', levar: true }]);
  assert.match(
    t.texto(),
    /O que foi para +Pessoal.*Foi: +CLAUDE\.md e settings\.json\..*Não foi:.*keybindings\.json: Não está na lista\./,
  );
  assert.doesNotMatch(t.texto(), /apiKeyHelper/);
  await t.apertar('levar-tudo');
  assert.match(t.texto(), /Leva: +theme +\..*Fica de fora: apiKeyHelper\. É de login\./);
  await t.apertar('levar-fechar');
  assert.doesNotMatch(t.texto(), /O que foi para/);

  await t.apertar('conta-abrir-form');
  t.escolher('conta-levar', false);
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } };
  escrever(t, 'conta-nova', 'Outra');
  await enviar(t, 'conta-nova');
  assert.deepEqual(contas(t).at(-1), { fazer: 'adicionar', nome: 'Outra' });
  assert.doesNotMatch(t.texto(), /O que foi para/);
});

test('adicionar sem nada levado: a conta segue, e a tela diz o que fazer', async () => {
  const t = await comLevar();
  const erro = { erro: 'o disco está cheio', itens: [] };
  t.respostas.contas = { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '', levado: erro } };
  await adicionar(t);
  assert.match(t.texto(), /nada foi levado: o disco está cheio.*Para tentar de novo.*no "⋯" desta conta/);
  t.respostas.contas = levado(item('CLAUDE.md', 'nao_da', { motivo: 'Não li o seu.' }));
  await adicionar(t);
  assert.match(t.texto(), /Nada foi levado\. Resolva o motivo abaixo.*CLAUDE\.md: Não li o seu\./);
});

test('levar de novo: diz antes o que iria, só troca o arquivo marcado, e Esc desiste sem gravar', async () => {
  const t = await comLevar();
  const difere = (estado: string) => item('settings.json', estado, { motivo: 'A conta já tem um diferente.' });
  const previa = (marcado: boolean) =>
    levado(item('CLAUDE.md', 'levaria'), difere(marcado ? 'levaria' : 'diferente'), item('.claude.json', 'diferente'));
  t.gancho.aoPedir = p => {
    if (p.tipo === 'contas' && p.mudanca.fazer === 'levar' && p.mudanca.trocar.length && !p.mudanca.gravar)
      assert.equal(t.k('levar-fazer')!.getAttribute('aria-disabled'), 'true'); // conferindo o que se marcou
    if (p.tipo === 'contas' && p.mudanca.fazer === 'levar')
      t.respostas.contas = p.mudanca.gravar
        ? levado(item('CLAUDE.md', 'levado'), item('settings.json', 'levado'), difere('diferente'))
        : previa(p.mudanca.trocar.includes('settings.json'));
  };
  const abrirPainel = async () => {
    await t.apertar('conta-mais:claude-2-7f3a');
    t.menu('Levar o que eu já configurei…')!.fazer!();
    await assentar();
  };
  await t.apertar('conta-mais:claude');
  assert.ok(!t.menus().some(m => /Levar/.test(m))); // é dela que as coisas vão
  await abrirPainel();
  assert.match(t.texto(), /Levar para +Pessoal.*Vai: +CLAUDE\.md\./);
  assert.match(t.texto(), /Trocar o settings\.json da conta.*guardado ao lado, como settings-1\.json/);
  assert.match(t.texto(), /MCP ou proxy vai junto, neste computador; o login nunca vai/);
  assert.match(t.texto(), /Trocar o \.claude\.json da conta.*não fica guardado, porque tem o e-mail/);
  const painel = t.k('levar-fechar')!.closest('.conta-levar')!;
  (painel.onkeydown as (e: object) => void)({ key: 'Escape', preventDefault: () => {} });
  assert.equal(t.k('levar-fazer'), undefined);
  const pedido = { fazer: 'levar', conta: 'claude-2-7f3a', gravar: false, trocar: [] as string[] };
  assert.deepEqual(contas(t), [pedido]);

  await abrirPainel();
  t.escolher('levar-trocar:settings.json', true);
  await assentar();
  assert.equal(t.k('levar-trocar:settings.json')!.getAttribute('checked'), ''); // marcado, segue na tela para desmarcar
  await t.apertar('levar-fazer');
  assert.deepEqual(contas(t).at(-1), { ...pedido, gravar: true, trocar: ['settings.json'] });
  assert.match(t.texto(), /Levado para Pessoal\..*Foi: +CLAUDE\.md e settings\.json\./);
  assert.equal(t.k('levar-fazer'), undefined);
});

test('levar de novo: sem nada novo não há o que mandar, e a recusa aparece no lugar', async () => {
  const t = await comLevar();
  const abrirPainel = async () => {
    await t.apertar('conta-mais:claude-2-7f3a');
    t.menu('Levar o que eu já configurei…')!.fazer!();
    await assentar();
  };
  t.respostas.contas = levado(item('CLAUDE.md', 'igual'));
  await abrirPainel();
  assert.match(t.texto(), /Nada novo: a conta já tem o que dá para levar\..*Já está igual: +CLAUDE\.md\./);
  assert.equal(t.k('levar-fazer'), undefined);
  t.respostas.contas = levado(item('CLAUDE.md', 'diferente'), item('skills', 'igual'));
  await abrirPainel();
  assert.match(t.texto(), /Sem marcar um arquivo abaixo, nada muda na conta\./);
  assert.equal(t.k('levar-fazer'), undefined);
  t.respostas.contas = levado();
  await abrirPainel();
  assert.match(t.texto(), /Não há nada seu para levar\./);
  t.respostas.contas = { pedido: 'contas', erro: 'A pasta desta conta sumiu.', campo: '' };
  await abrirPainel();
  assert.match(t.texto(), /A pasta desta conta sumiu\./);
  assert.doesNotMatch(t.texto(), /Conferindo o que iria/);
  assert.ok(t.k('levar-fechar'));
});

test('pode ter senha: a marca no item e no campo, o aviso do servidor uma vez no lugar da frase, e valor nenhum', async () => {
  const t = await comLevar();
  const AVISO = 'Login nunca vai. A senha que você escreveu vai junto, neste computador.';
  const bruto = (estado: string) => ({
    aviso: AVISO,
    valor: 'SEGREDO-0',
    itens: [
      item('settings.json', estado, {
        leva: ['env', 'hooks', 'theme'],
        pode_ter_senha: ['env.HTTPS_PROXY', 'hooks'],
        valores: { hooks: 'SEGREDO-1', 'env.HTTPS_PROXY': 'http://eu:SEGREDO-2@proxy' },
      }),
      item('.claude.json', estado, { leva: ['correio'], pode_ter_senha: ['correio'], env: 'SEGREDO-3' }),
      item('CLAUDE.md', estado),
    ],
  });
  const responder = (estado: string, mais: object = {}) =>
    ({
      pedido: 'contas',
      ok: { conta: 'claude-2-7f3a', aviso: '', levado: levadoDoServidor({ ...bruto(estado), ...mais }) },
    }) as RespostaIaClaude;
  const vezes = (re: RegExp) => t.texto().match(re)?.length ?? 0;
  const fixa = /Senha que você escreveu dentro de hook/g;
  const conferir = async () => {
    assert.equal(vezes(/Login nunca vai\. A senha/g), 1);
    assert.equal(vezes(fixa), 0);
    if (t.k('levar-tudo')!.getAttribute('aria-expanded') === 'false') {
      assert.equal(vezes(/pode ter senha/g), 0); // a marca é da lista inteira
      await t.apertar('levar-tudo');
    }
    const texto = t.texto().replace(/ +/g, ' ');
    assert.match(texto, /settings\.json pode ter senha · /);
    assert.match(texto, /Leva: env \( HTTPS_PROXY pode ter senha \) , hooks pode ter senha , theme \./);
    assert.match(texto, /\.claude\.json pode ter senha · .*Leva: correio pode ter senha \./);
    assert.match(texto, /CLAUDE\.md · /);
    assert.equal(vezes(/pode ter senha/g), 5);
    assert.doesNotMatch(texto, /SEGREDO/);
  };
  const abrirPainel = async () => {
    await t.apertar('conta-mais:claude-2-7f3a');
    t.menu('Levar o que eu já configurei…')!.fazer!();
    await assentar();
  };

  t.respostas.contas = responder('levaria');
  await abrirPainel();
  await conferir();
  t.respostas.contas = responder('levado');
  await t.apertar('levar-fazer');
  await conferir();
  await t.apertar('levar-fechar');
  await adicionar(t); // ao adicionar, o aviso vem junto do que foi
  await conferir();
  // servidor que não manda o aviso: a frase de sempre
  t.respostas.contas = responder('levaria', { aviso: undefined });
  await abrirPainel();
  assert.equal(vezes(fixa), 1);
});

// ---------- a barra, o quadro e o sino
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const daBarra = runInThisContext(`(function (window, document) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'contas-regras', 'uso', 'avisos-limite', 'inicio-contas'].map(ler).join('\n')}
  return { Uso, juntarTeto, InicioContas, noMenu: usoNoMenu }; })`)({}, documento) as {
  Uso: typeof Uso;
  juntarTeto: typeof juntarTeto;
  InicioContas: typeof InicioContas;
  noMenu: typeof usoNoMenu;
};
const janela = (usado: number) => [{ nome: '5 horas', usado }];
const LIMITES: UsoTela = usoTela({
  ligado: true,
  ias: [
    { ia: 'claude', janelas: janela(44) },
    { ia: 'codex', janelas: janela(10) },
  ],
  contas: [
    { ia: 'claude', janelas: janela(44) },
    { ia: 'claude', conta: 'claude-2-7f3a', janelas: janela(95) },
  ],
});
function barra() {
  const botao = new El('button');
  const quadro = Object.assign(new El('section'), { addEventListener() {}, matches: () => false, hidePopover() {} });
  const u = daBarra.Uso.criar(botao as never, quadro as never, { atualizar() {}, ajustar() {} });
  return { u, botao, quadro };
}

test('a barra e o quadro mostram a conta da missão; sem missão, a do projeto; com uma conta, nenhum nome', () => {
  const { u, botao, quadro } = barra();
  u.config(uma);
  u.mostrar(usoTela({ ligado: true, ias: LIMITES.ias }));
  assert.ok(!botao.querySelector('.uso-nome'));
  assert.match(quadro.textContent, /Ajustar tetos/);

  u.config({ ...duas, varias_contas: undefined }); // servidor de antes
  u.mostrar(LIMITES);
  assert.ok(!botao.querySelector('.uso-nome'));
  u.config({ ...duas, conta_do_projeto: { [LOJA.toLowerCase()]: { claude: 'claude-2-7f3a' } } });
  u.mostrar(LIMITES);
  const nomes = () => botao.querySelectorAll('.uso-nome').map(n => n.textContent);
  assert.deepEqual(nomes(), ['Empresa']); // só na IA com mais de uma
  u.lugar(LOJA, undefined);
  assert.deepEqual(nomes(), ['Pessoal']);
  assert.match(botao.getAttribute('aria-label')!, /Claude Code: no teto, usou 95% das 5 horas, conta Pessoal/);
  assert.match(quadro.textContent, /Claude CodePessoalno teto/);
  assert.match(quadro.textContent, /Ver em Suas IAs/);
  u.lugar(LOJA, { claude: 'claude', codex: 'codex' }); // a missão começou na outra, e segue nela
  assert.deepEqual(nomes(), ['Empresa']);
  assert.match(daBarra.noMenu('claude').textContent, /95%/); // um terminal novo abre na do projeto
  u.lugar(LOJA, { claude: 'claude-9-7f3a', codex: 'codex' }); // a conta dela foi tirada: ninguém a lê
  assert.match(botao.textContent, /–/);
});

test('o teto avisado é o da conta à vista, com o nome dela, e trocar de missão não repete o aviso', () => {
  const { u } = barra();
  u.config(duas);
  u.mostrar(LIMITES);
  const agora = Date.now();
  let r = { tetos: {}, lista: [] as Aviso[] };
  const ver = (claude: string) => {
    u.lugar(LOJA, { claude, codex: 'codex' });
    r = daBarra.juntarTeto(r.tetos, r.lista, u.naTela()!, { avisar: true, agora });
    return r.lista.map(a => a.titulo);
  };
  assert.deepEqual(ver('claude'), []);
  const avisou = ['Claude Code (Pessoal) no teto das 5 horas'];
  assert.deepEqual(ver('claude-2-7f3a'), avisou);
  assert.deepEqual(ver('claude'), avisou);
  assert.deepEqual(ver('claude-2-7f3a'), avisou);
});

test('Início: só mostra a IA com mais de uma conta, e o botão leva à página dela', () => {
  const idas: string[] = [];
  const i = daBarra.InicioContas.criar(
    ia => idas.push(ia),
    async () => null,
  );
  const bloco = i.bloco as unknown as El;
  i.config(uma);
  i.estado({ caminho: SITE, missoes: [missao({ claude: 'claude', codex: 'codex' })] as MissaoTela[] });
  assert.ok(bloco.hidden);
  i.config(duas);
  assert.ok(!bloco.hidden);
  assert.match(bloco.textContent, /Claude Code: PessoalA M3 segue na Empresa/);
  assert.doesNotMatch(bloco.textContent, /Codex/);
  (bloco.querySelector('button')!.onclick as () => void)();
  assert.deepEqual(idas, ['claude']);
});

test('Início: a conta repetida ou sem login aparece com o que fazer; confere uma vez, e de novo depois do login', async () => {
  const pedidos: PedidoIaClaude[] = [];
  let resposta = conta({ repetida: true });
  const i = daBarra.InicioContas.criar(
    () => {},
    async p => (pedidos.push(p), resposta),
  );
  const texto = () => (i.bloco as unknown as El).textContent;
  const estado = (avulsos: object[] = [], caminho = SITE) =>
    i.estado({ caminho, missoes: [], avulsos } as unknown as Parameters<typeof i.estado>[0]);
  i.config(uma);
  estado();
  i.config(duas);
  await assentar();
  assert.deepEqual(pedidos, [{ ia: 'claude', tipo: 'conta' }]); // com uma conta só, nada tinha sido perguntado
  assert.match(
    texto(),
    /Claude Code: PessoalrepetidaO login desta conta é o de outra.*Entre de novo, com a conta certa\. O botão Entrar fica em Mudar/,
  );
  const login = { vivo: true, comando: true, conta: 'claude-2-7f3a' };
  estado([login]);
  estado([login]);
  await assentar();
  assert.equal(pedidos.length, 1);
  resposta = conta({ situacao: 'fora' });
  estado([{ ...login, vivo: false }]);
  await assentar();
  assert.equal(pedidos.length, 2);
  assert.match(texto(), /falta entrarFalta entrar nesta conta: nada novo abre com ela/);
  estado([], LOJA); // este segue a do programa, que também se confere, e está bem
  await assentar();
  assert.equal(pedidos.length, 3);
  assert.doesNotMatch(texto(), /falta entrar|repetida/);
});
