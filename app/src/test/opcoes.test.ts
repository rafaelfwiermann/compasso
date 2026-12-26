// O menu "⋯" de cada terminal: o que aparece em cada tipo, os detalhes e o que se diz antes de recomeçar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'copiar', 'abrir', 'busca', 'opcoes'].map(ler).join('\n');
const t = runInThisContext(
  `(function (window, ponte) {${fonte}
return { podeNoTerminal, itensDoTerminal, detalhesDoTerminal, avisoRecomecar, contaBusca, textoDoTerminal, Opcoes }; })`,
)({}, {}) as {
  podeNoTerminal: typeof podeNoTerminal;
  itensDoTerminal: typeof itensDoTerminal;
  detalhesDoTerminal: typeof detalhesDoTerminal;
  avisoRecomecar: typeof avisoRecomecar;
  contaBusca: typeof contaBusca;
  textoDoTerminal: typeof textoDoTerminal;
  Opcoes: typeof Opcoes;
};

const agente = (p: Partial<AgenteTela> = {}) =>
  ({
    id: 'ws-2',
    codigo: 'A1',
    papel: 'ajudante',
    situacao: 'trabalhando',
    aberto: '2026-12-23T12:00:00Z',
    ...p,
  }) as AgenteTela;
const avulso = (tipo: AvulsoTela['tipo'], p: Partial<AvulsoTela> = {}): AvulsoTela => ({
  ...{ id: 'v1', tipo, titulo: 'x', missao: '', vivo: true, modelo: '', effort: '', desde: '2026-12-23T12:00:00Z' },
  ...p,
});

test('copiar a conversa e recomeçar só onde funcionam', () => {
  const pode = (d: DonoTerminal, vivo = true) => {
    const p = t.podeNoTerminal(d, vivo);
    return [!!p.conversa, !!p.recomecar];
  };
  assert.deepEqual(pode({ agente: agente() }), [true, true]);
  assert.deepEqual(pode({ agente: agente({ papel: 'orquestrador' }) }), [true, true]);
  assert.deepEqual(pode({ agente: agente() }, false), [true, false], 'encerrado: a conversa segue gravada');
  assert.deepEqual(pode({ agente: agente({ situacao: 'abrindo' }) }), [true, false]);
  assert.deepEqual(pode({ avulso: avulso('claude') }), [true, true]);
  assert.deepEqual(pode({ avulso: avulso('claude') }, false), [false, false]);
  for (const tipo of ['codex', 'antigravity', 'terminal'] as const)
    assert.deepEqual(pode({ avulso: avulso(tipo) }), [false, false], tipo);
  // a tela recarregou antes do lado principal: ele não manda os campos novos nem conhece os pedidos
  assert.deepEqual(pode({ agente: agente({ aberto: undefined }) }), [false, false]);
  assert.deepEqual(pode({ avulso: avulso('claude', { desde: undefined }) }), [false, false]);
  assert.deepEqual(pode({}), [false, false]);
});

const nomes = (itens: ItemMenu[]) =>
  itens.map(i => (i === 'divisa' ? '—' : 'titulo' in i ? `[${i.titulo}]` : i.texto)).join(' ');

test('o menu de cada tipo de terminal', () => {
  const nada = () => {};
  const janela: ItemMenu[] = [{ texto: 'Ampliar' }];
  const ia = { buscar: nada, copiarTudo: nada, copiarConversa: nada, detalhes: nada, recomecar: nada };
  assert.equal(
    nomes(t.itensDoTerminal(ia, [{ texto: 'Fixar na lateral' }, ...janela])),
    '[Conversa] Buscar neste terminal Copiar a conversa Copiar com ferramentas — [Quem faz] Detalhes — ' +
      '[Janela] Fixar na lateral Ampliar — [Avançado] Recomeçar a sessão',
  );
  assert.equal(
    nomes(t.itensDoTerminal({ buscar: nada, copiarTudo: nada, detalhes: nada }, janela)),
    '[Texto] Buscar neste terminal Copiar tudo — [Quem faz] Detalhes — [Janela] Ampliar',
  );
  const pedidos: boolean[] = [];
  for (const i of t.itensDoTerminal({ ...ia, copiarConversa: f => pedidos.push(f) }, janela))
    if (typeof i === 'object' && 'texto' in i && i.texto.startsWith('Copiar')) i.fazer!();
  assert.deepEqual(pedidos, [false, true]);
});

test('detalhes: o terminal de um comando do Claude Code diz Claude Code', () => {
  const avulso = { id: 'v1', tipo: 'terminal' as const, titulo: 'x', missao: '', vivo: true, comando: true };
  const d = Object.fromEntries(t.detalhesDoTerminal({ avulso }, 'C:\\exemplo'));
  assert.deepEqual([d.IA, d.Modelo], ['Claude Code', undefined]);
});

test('detalhes: só o que se sabe, em português', () => {
  const agora = Date.parse('2026-12-23T14:30:00Z');
  const linhas = (d: DonoTerminal) => Object.fromEntries(t.detalhesDoTerminal(d, 'C:\\exemplo', agora));
  const a = linhas({ agente: agente({ modelo: 'sonnet', effort: 'high', task: '012-fotos-da-loja' }) });
  assert.match(a['Aberto desde'], /^23\/12,? \d\d:\d\d \(há 2 h\)$/);
  delete a['Aberto desde'];
  assert.deepEqual(a, {
    IA: 'Claude Code',
    Modelo: 'Sonnet',
    Esforço: 'Alto',
    Task: 'fotos da loja',
    Pasta: 'C:\\exemplo',
  });
  assert.deepEqual(Object.keys(linhas({ agente: agente({ aberto: undefined, modelo: '', effort: '' }) })), [
    'IA',
    'Modelo',
    'Esforço',
    'Pasta',
  ]);
  const c = linhas({ avulso: avulso('codex') });
  assert.deepEqual([c.IA, c.Modelo, c['Esforço']], ['Codex', 'Padrão', 'Padrão']);
  const p = linhas({ avulso: avulso('terminal') });
  assert.deepEqual(
    [p.IA, p.Modelo, p['Esforço']],
    ['nenhuma: terminal de comandos (PowerShell)', undefined, undefined],
  );
  // o login e a atualização do Claude não rodam na pasta do projeto
  const login = linhas({ avulso: { ...avulso('terminal'), pasta: 'C:\\Users\\exemplo' } });
  assert.deepEqual([p.Pasta, login.Pasta], ['C:\\exemplo', 'C:\\Users\\exemplo']);
  // o ajudante numa cópia de trabalho; sem o campo (servidor antigo), a do projeto, como acima
  assert.equal(linhas({ agente: agente({ pasta: 'C:\\exemplo\\cópia' }) }).Pasta, 'C:\\exemplo\\cópia');
});

test('antes de recomeçar: quem trabalha é interrompido, e só o ajudante com task continua sozinho', () => {
  const frase = (p: Partial<AgenteTela>) => t.avisoRecomecar({ agente: agente(p) });
  assert.match(frase({}), /^Ele está trabalhando: .*interrompido.*e continua a task de onde parou\./);
  assert.doesNotMatch(frase({ reaberto: true }), /continua a task/);
  assert.doesNotMatch(frase({ papel: 'orquestrador' }), /continua a task/);
  assert.doesNotMatch(frase({ papel: 'orquestrador', parado: true }), /interrompido/);
  assert.match(t.avisoRecomecar({ avulso: avulso('claude') }), /^Se ele estiver trabalhando/);
});

test('quantos a busca achou', () => {
  assert.equal(t.contaBusca(-1, 0, 1000), 'nada achado');
  assert.equal(t.contaBusca(2, 12, 1000), '3 de 12');
  assert.equal(t.contaBusca(999, 1000, 1000), '1000 de 1000 ou mais');
  assert.equal(t.contaBusca(-1, 1000, 1000), '1000 ou mais');
});

test('copiar tudo leva o terminal inteiro, sem o vazio do fim, e solta a seleção', () => {
  let marcado = false;
  const texto = t.textoDoTerminal({
    selectAll: () => void (marcado = true),
    getSelection: () => (marcado ? 'PS> dir   \r\n  ação\r\n\r\n   \r\n' : ''),
    clearSelection: () => void (marcado = false),
  });
  assert.deepEqual([texto, marcado], ['PS> dir\n  ação', false]);
});

test('recomeçar: um pedido por vez, e o terminal que volta é reposto uma vez só', t2 => {
  t2.mock.timers.enable({ apis: ['setTimeout'] });
  const feito: string[] = [];
  let confirmar = () => {};
  const janela = { confirmar: (_t: string, _x: string, _a: string, fazer: () => void) => (confirmar = fazer) };
  const fonteComJanela = `(function (window, ponte, janela) {${fonte}\nObject.assign(Pecas, janela); return Opcoes; })`;
  const opcoes = (runInThisContext(fonteComJanela)({}, {}, janela) as typeof Opcoes).criar({
    ponte: { recomecar: (id: string) => feito.push(`pediu ${id}`) },
    abas: new Map(),
    paineis: { mostrar: () => {}, quadro: () => null, guardarLugar: (id: string) => () => feito.push(`repôs ${id}`) },
    estado: () => ({ missoes: [{ agentes: [agente()] }] }),
    avulsoDe: () => undefined,
    vivo: () => true,
    avisar: (m: string) => feito.push(m),
  } as unknown as TelaOpcoes);
  const pedir = () => {
    const item = opcoes
      .itens('ws-2', [])
      .find(i => typeof i === 'object' && 'texto' in i && /^Recomeçar/.test(i.texto));
    (item as { fazer(): void }).fazer();
  };
  pedir();
  assert.deepEqual(feito, [], 'nada antes de confirmar');
  confirmar();
  confirmar();
  assert.deepEqual(feito, ['Recomeçando A1…', 'pediu ws-2']);
  assert.equal(opcoes.trocando('ws-9'), undefined, 'outro terminal que abre não é recomeço');
  opcoes.trocando('ws-2')!();
  assert.equal(opcoes.trocando('ws-2'), undefined);
  t2.mock.timers.tick(60000);
  assert.deepEqual(feito.slice(2), ['repôs ws-2'], 'voltou: o prazo não reclama');

  feito.length = 0;
  pedir();
  confirmar();
  t2.mock.timers.tick(40000);
  assert.match(feito[2], /^A1 não abriu de novo/);
  confirmar();
  opcoes.erro('Não recomecei. O servidor não respondeu.');
  t2.mock.timers.tick(60000);
  assert.equal(feito.length, 5, 'o erro já disse: o prazo não repete');

  feito.length = 0;
  pedir();
  confirmar();
  opcoes.erro('Não copiei a conversa.'); // de outra coisa
  opcoes.trocando('ws-2')!();
  assert.deepEqual(feito.slice(2), ['repôs ws-2'], 'o recomeço em curso segue guardando o lugar');
});
