// A página dos workflows, os botões da pausa e o "Usar", com um DOM de mentira e um servidor de mentira.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { MissaoTela } from '../comum/ipc';
import { documento, type El } from './dom-falso';
import {
  abrir,
  avisos,
  janelas,
  limpar,
  lista,
  missao,
  orquestrador,
  passar,
  passo,
  pergunta,
  prazos,
  proposta,
  sessao,
  TESTE,
  wf,
} from './workflows-falso';

beforeEach(limpar);

test('servidor antigo, lado principal antigo ou preload antigo: a categoria não aparece', async () => {
  const antigo = abrir(() => null);
  await antigo.ler();
  assert.deepEqual([antigo.categoria.oculta, antigo.sumiu], [true, [true]]);
  const mudo = abrir(() => undefined);
  await mudo.ler();
  assert.equal(mudo.categoria.oculta, true);
  prazos.forEach(p => p.f());
  await passar();
  assert.equal(mudo.categoria.oculta, true);
  sessao.set('compasso.config.categoria', 'workflows');
  assert.equal(abrir(() => null, { ponteAntiga: true }).categoria.oculta, true);
});

test('vazia: diz o que é, mostra o Teste rápido e como criar', async () => {
  const t = abrir(() => lista([TESTE]));
  await t.ler();
  assert.equal(t.categoria.oculta, false);
  const texto = t.raiz.textContent;
  for (const parte of ['Um trabalho que se repete', 'ainda não tem workflows', 'Peça ao orquestrador para criar'])
    assert.ok(texto.includes(parte), parte);
  await t.clicar('Usar Teste rápido');
  assert.deepEqual(t.usados, ['Teste rápido']);
});

test('com erro: a frase aparece, sem "Usar", nem na lista nem aberto', async () => {
  const ruim = wf('sementes', { erros: [{ linha: 2, pergunta: 0, passo: 0, texto: 'o campo "pasos" não existe' }] });
  const t = abrir(() => lista([ruim, TESTE]));
  await t.ler();
  assert.match(t.raiz.textContent, /Linha 2 do arquivo: o campo "pasos" não existe/);
  assert.equal(t.botao('Usar sementes'), undefined);
  await t.clicar('Ver sementes');
  assert.equal(t.botao('Usar'), undefined);
  assert.equal(t.raiz.querySelector('.wf-arquivo')?.textContent, 'nome: sementes'); // é o que se corrige
});

test('aberto: passos, pausa e arquivo só quando pedido; volta à lista e sobrevive à recarga', async () => {
  const t = abrir(() => lista([wf('Jornal'), TESTE]));
  await t.ler();
  await t.clicar('Ver Jornal');
  assert.match(t.raiz.textContent, /Para e espera o seu okPosso\?/);
  assert.equal(t.raiz.querySelector('.wf-arquivo'), null);
  await t.clicar('Ver o arquivo');
  assert.equal(t.raiz.querySelector('.wf-arquivo')?.textContent, 'nome: Jornal');
  const recarregada = abrir(() => lista([wf('Jornal'), TESTE]));
  await recarregada.ler();
  assert.equal(recarregada.raiz.querySelector('h1')?.textContent, 'Jornal');
  recarregada.pagina.inicio();
  assert.equal(recarregada.raiz.querySelector('h1')?.textContent, 'Workflows');
  // apagado por fora: a página diz, e volta à lista
  sessao.set('compasso.config.workflow', JSON.stringify({ tela: 'item', origem: 'dono', nome: 'Jornal' }));
  const depois = abrir(() => lista([TESTE]));
  await depois.ler();
  assert.match(depois.raiz.textContent, /"Jornal" não existe mais/);
});

test('texto malicioso entra só como texto: nem elemento, nem link, nem HTML', async () => {
  const mau = '<img src=x onerror=alert(1)> [aqui](https://exemplo.invalid) https://exemplo.invalid';
  const passos = [passo(mau, { area: mau, faz: mau, entrega: mau, pronto: [mau], skills: [mau], pausa: mau })];
  const w = wf(mau, { origem: 'projeto', entrega: mau, texto: mau, passos });
  w.perguntas = [{ pergunta: mau, padrao: mau }];
  const p = proposta({ ...w, versaoAtual: '', avisos: [{ linha: 0, pergunta: 0, passo: 1, texto: mau }] });
  const t = abrir(() => lista([w, TESTE], [p]));
  await t.ler();
  const limpa = () => {
    for (const e of t.raiz.todos()) {
      assert.ok(!['img', 'a', 'script', 'iframe'].includes(e.tag), e.tag);
      if (e.innerHTML) assert.match(e.innerHTML, /^<svg [^>]*>(<(path|circle|rect|line) [^>]*>|<\/[a-z]+>)+$/);
    }
    assert.ok(t.raiz.textContent.includes(mau));
  };
  limpa();
  t.pagina.verPergunta('M1', pergunta('P4', 'workflow', 'x'));
  await passar();
  assert.ok(t.botao('Aprovar'));
  await t.clicar('Ver o arquivo');
  limpa();
});

test('proposta: diz quem, o que muda e o aviso; aprovar manda o que foi lido e abre o workflow', async () => {
  let valendo = [wf('Jornal'), TESTE];
  let props = [proposta()];
  const t = abrir(p => {
    if (p.tipo === 'ler') return lista(valendo, props);
    valendo = [{ ...proposta() }, TESTE];
    props = [];
    return { feito: true };
  });
  t.estado(missao([pergunta('P4', 'workflow')]));
  await t.ler();
  t.pagina.verPergunta('M1', pergunta('P4', 'workflow'));
  await passar();
  const texto = t.raiz.textContent;
  for (const parte of [
    'O ajudante A3 da missão "Horta" propôs uma mudança',
    'Passo 2: grava sem o seu ok',
    '"Um", pausa: você deixa de ser consultado',
    'Passo novo: "Gravar"',
  ])
    assert.ok(texto.includes(parte), parte);
  await t.clicar('Aprovar');
  assert.deepEqual(
    t.pedidos.filter(p => p.tipo !== 'ler'),
    [
      {
        ...{ tipo: 'proposta', origem: 'dono', nome: 'Jornal', versao: 'b2', versaoAtual: 'a1' },
        ...{ ok: true, resposta: '' },
      },
    ],
  );
  assert.match(t.raiz.textContent, /Aprovado\. Já dá para usar/);
  assert.ok(t.botao('Usar'));
});

test('proposta que envelheceu: mostra a frase do servidor e lê a de agora; a decidida em outro lugar sai', async () => {
  const frase = 'o workflow mudou desde que você leu: recarregue e faça a mudança de novo';
  let versaoAtual = 'a1';
  let props = true;
  const t = abrir(p => {
    if (p.tipo === 'ler')
      return lista([wf('Jornal', { versao: versaoAtual })], props ? [proposta({ versaoAtual })] : []);
    versaoAtual = 'c3';
    return { erro: frase, mudou: true };
  });
  await t.ler();
  await t.clicar('Ver Jornal', t.raiz.querySelector('.wf-lista')!);
  await t.clicar('Aprovar');
  const barra = t.raiz.querySelector('.wf-barra')!;
  assert.ok(barra.textContent.includes(frase));
  await t.clicar('Aprovar');
  const enviados = t.pedidos.filter(p => p.tipo === 'proposta');
  assert.deepEqual(
    enviados.map(p => p.versaoAtual),
    ['a1', 'c3'], // o segundo sim é sobre o que a tela mostrou depois
  );
  props = false;
  await t.ler();
  assert.match(t.raiz.textContent, /A proposta "Jornal" já foi decidida/);
});

test('recusar: leva o que falta, e a recusa do servidor não apaga o que foi escrito', async () => {
  let falhar = true;
  const t = abrir(p =>
    p.tipo === 'ler' ? lista([TESTE], [proposta()]) : falhar ? { erro: 'sem disco', mudou: false } : { feito: true },
  );
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.clicar('Recusar');
  const [j] = janelas;
  const campo = j.el.todos().find(e => e.tag === 'textarea')!;
  campo.value = ' falta a pausa ';
  assert.equal(j.acoes[0].fazer(), false); // a janela espera a resposta
  await passar();
  assert.deepEqual([j.aberta, campo.value], [true, ' falta a pausa ']);
  assert.match(j.el.textContent, /sem disco/);
  falhar = false;
  j.acoes[0].fazer();
  await passar();
  await passar();
  assert.equal(j.aberta, false);
  const [, ultimo] = t.pedidos.filter(p => p.tipo === 'proposta');
  assert.deepEqual([ultimo.ok, ultimo.resposta], [false, 'falta a pausa']);
});

test('apagar confirma e dá para desfazer; o histórico volta a uma cópia; o do compasso não tem nenhum dos dois', async () => {
  let itens = [wf('Jornal'), TESTE];
  const t = abrir(p => {
    if (p.tipo === 'ler') return lista(itens);
    if (p.tipo === 'historico') return { copias: [{ id: '2', quando: '2026-12-20T10:00:00Z', texto: 'nome: Jornal' }] };
    itens = p.tipo === 'apagar' ? [TESTE] : [wf('Jornal'), TESTE];
    return { feito: true };
  });
  await t.ler();
  await t.clicar('Ver Teste rápido');
  assert.deepEqual([t.botao('Apagar'), t.botao('Histórico')], [undefined, undefined]);
  await t.clicar('Workflows');
  await t.clicar('Ver Jornal');
  await t.clicar('Histórico');
  await t.clicar(
    t.raiz
      .todos()
      .find(e => e.dataset.k === 'copia 2')!
      .getAttribute('aria-label')!,
  );
  janelas[0].acoes[0].fazer();
  await passar();
  await t.clicar('Apagar');
  assert.equal(
    t.pedidos.some(p => p.tipo === 'apagar'),
    false,
  ); // só depois de confirmar
  janelas[1].acoes[0].fazer();
  await passar();
  assert.match(t.raiz.textContent, /"Jornal" apagado/);
  await t.clicar('Desfazer');
  await passar();
  assert.equal(t.raiz.querySelector('h1')?.textContent, 'Jornal');
  assert.deepEqual(
    t.pedidos.filter(p => p.tipo === 'desfazer' || p.tipo === 'apagar'),
    [
      { tipo: 'desfazer', origem: 'dono', nome: 'Jornal', versao: 'a1', id: '2' },
      { tipo: 'apagar', origem: 'dono', nome: 'Jornal', versao: 'a1' },
      { tipo: 'desfazer', origem: 'dono', nome: 'Jornal', versao: '', id: '2' }, // '' = tinha sido apagado
    ],
  );
});

test('pausa: o clique responde uma vez só, em todos os lugares em que ela aparece', async () => {
  const t = abrir(() => ({ feito: true }));
  const m = missao();
  const p = pergunta('P2', 'pausa');
  const [a, b] = [1, 2].map(() => t.s.PerguntaOk.botoes(m, p) as unknown as El);
  documento.body.append(a, b);
  assert.equal(t.botao('Ver os passos: P2', a), undefined); // é só da proposta
  await t.clicar('Pode seguir: P2', a, 2); // o 2º de um duplo clique
  assert.equal(t.pedidos.length, 0);
  await t.clicar('Pode seguir: P2', a);
  await t.clicar('Pode seguir: P2', b);
  await t.clicar('Ainda não: P2', b);
  assert.deepEqual(t.pedidos, [{ tipo: 'pergunta', missao: 'M1', codigo: 'P2', ok: true, resposta: '' }]);
  assert.equal(janelas.length, 0);
  assert.equal(t.botao('Pode seguir: P2', b)!.textContent, 'Enviando…'); // até ela sair da tela
  assert.match(avisos[0], /P2 respondida/);
  // o redesenho da lateral no meio da espera não devolve o botão
  const novo = t.s.PerguntaOk.botoes(m, p) as unknown as El;
  assert.equal(t.botao('Pode seguir: P2', novo)!.getAttribute('aria-disabled'), 'true');
  const fechada = pergunta('P5', 'pausa');
  const c = t.s.PerguntaOk.botoes({ ...m, aberta: false }, fechada) as unknown as El;
  await t.clicar('Pode seguir: P5', c);
  assert.match(avisos[1], /está fechado: ele segue quando você abrir a missão/);
});

test('pausa respondida em outro lugar: diz a frase do servidor, e o que foi escrito fica', async () => {
  const frase = 'P2 não espera mais resposta';
  const t = abrir(() => ({ erro: frase, mudou: true }));
  const g = t.s.PerguntaOk.botoes(missao(), pergunta('P2', 'pausa')) as unknown as El;
  documento.body.append(g);
  await t.clicar('Pode seguir: P2', g);
  assert.deepEqual(avisos, [`Não respondi a P2: ${frase}`]);
  assert.deepEqual(
    [t.botao('Pode seguir: P2', g)!.textContent, t.botao('Pode seguir: P2', g)!.getAttribute('aria-disabled')],
    ['Pode seguir', null],
  );
  await t.clicar('Ainda não: P2', g);
  const campo = janelas[0].el.todos().find(e => e.tag === 'textarea')!;
  campo.value = 'falta o título';
  janelas[0].acoes[0].fazer();
  await passar();
  assert.deepEqual([janelas[0].aberta, campo.value], [true, 'falta o título']);
  assert.ok(janelas[0].el.textContent.includes(frase));
});

/** O "Usar" com a conversa de mentira. */
function usar(m: MissaoTela | undefined) {
  const { s } = abrir(() => null);
  const feito: unknown[][] = [];
  let fim: (situacao: string, motivo: string) => void = () => {};
  const tela = {
    agora: m,
    missao: () => tela.agora,
    missaoDe: () => tela.agora,
    abrirMissao: (c: string) => void feito.push(['abrir', c]),
    ver: (c: string) => void feito.push(['ver', c]),
    conversa: {
      mandar: (c: string, id: string, texto: string, f: typeof fim) => {
        fim = f;
        feito.push(['mandar', c, id, texto]);
      },
      deixar: (...a: unknown[]) => void feito.push(['deixar', ...a]),
    },
    avisar: (x: string) => void avisos.push(x),
  };
  const criar = () => s.UsarWorkflow.criar(tela);
  return { tela, feito, criar, u: criar(), fim: (a: string, b = '') => fim(a, b) };
}
const JORNAL = wf('Jornal', { perguntas: [{ pergunta: 'Qual mês?', padrao: 'O último.' }] });

test('usar: as perguntas com o padrão, e o pedido vai ao orquestrador aberto', async () => {
  const x = usar(missao());
  x.u.abrir(JORNAL);
  const [j] = janelas;
  for (const parte of [
    'O que você quer?',
    'Vai para o orquestrador de "Horta"',
    'Qual mês?',
    'Em branco, vale: O último.',
  ])
    assert.ok(j.el.textContent.includes(parte), parte);
  j.el.todos().find(e => e.tag === 'textarea')!.value = 'com fotos';
  j.el.todos().find(e => e.tag === 'input')!.value = 'maio';
  j.acoes[0].fazer();
  await passar();
  const texto = 'Use o workflow "Jornal".\nO que eu quero: com fotos\nRespostas às perguntas dele, na ordem:\n1. maio';
  assert.deepEqual(x.feito, [
    ['ver', 'M1'],
    ['mandar', 'M1', 'ab-1', texto],
  ]);
  x.fim('enviada');
  x.fim('recusada', 'digitado');
  assert.match(avisos[0], /recebeu o pedido/);
  assert.match(avisos[1], /Pode haver texto .* O pedido está na caixa da Conversa\.$/);
});

test('usar com o orquestrador fechado: abre, espera ficar pronto e sobrevive à recarga da tela', async () => {
  const fechada = missao([], { aberta: false, agentes: [orquestrador({ situacao: 'encerrado' })] });
  const x = usar(fechada);
  x.u.abrir(JORNAL);
  janelas[0].acoes[0].fazer();
  await passar();
  assert.deepEqual(x.feito, [
    ['ver', 'M1'],
    ['abrir', 'M1'],
  ]);
  x.u.abrir(JORNAL); // um segundo pedido não passa por cima do que espera
  assert.equal(janelas[1].acoes[0].fazer(), false);
  assert.match(janelas[1].el.textContent, /ainda espera o orquestrador abrir/);
  const recarregada = x.criar();
  x.tela.agora = missao([], { agentes: [orquestrador({ situacao: 'abrindo' })] });
  recarregada.tentar();
  assert.equal(x.feito.length, 2);
  x.tela.agora = missao();
  recarregada.tentar();
  recarregada.tentar();
  assert.deepEqual(x.feito.slice(2), [['mandar', 'M1', 'ab-1', 'Use o workflow "Jornal".']]);
});

test('usar: sem missão, com pergunta no terminal e com o orquestrador que não abre', async () => {
  const nada = usar(undefined);
  nada.u.abrir(JORNAL);
  assert.deepEqual([janelas.length, nada.feito.length], [0, 0]);
  assert.match(avisos[0], /Abra ou crie uma missão antes/);
  const chamando = usar(missao([], { agentes: [orquestrador({ precisa: true })] }));
  chamando.u.abrir(JORNAL);
  assert.equal(janelas[0].acoes[0].fazer(), false);
  assert.match(janelas[0].el.textContent, /espera uma resposta sua no terminal/);
  prazos.length = 0;
  const x = usar(missao([], { aberta: false }));
  x.u.abrir(JORNAL);
  janelas[1].acoes[0].fazer();
  await passar();
  prazos.at(-1)!.f();
  assert.deepEqual(x.feito.at(-1), ['deixar', 'M1', 'Use o workflow "Jornal".', 'fechado']);
  assert.match(avisos.at(-1)!, /não abriu\. O pedido está na caixa/);
});

test('usar: o que foi escrito volta ao reabrir a janela, por workflow, e sai ao começar', async () => {
  const x = usar(missao());
  const abrirJanela = (w = JORNAL) => {
    x.u.abrir(w);
    const j = janelas.at(-1)!;
    const [quer, resposta] = j.el.todos().filter(e => e.tag === 'textarea' || e.tag === 'input');
    return { j, quer, resposta };
  };
  const escrever = (campo: El, texto: string) => {
    campo.value = texto;
    (campo.oninput as () => void)();
  };
  const antes = abrirJanela();
  escrever(antes.quer, 'com fotos');
  escrever(antes.resposta, 'maio');
  antes.j.el.todos(); // fechada por Esc, × ou Cancelar: nada mais roda
  const outro = abrirJanela(wf('Outro'));
  assert.equal(outro.quer.value, '');
  const depois = abrirJanela();
  assert.deepEqual([depois.quer.value, depois.resposta.value], ['com fotos', 'maio']);
  // a pergunta mudou: a resposta antiga não entra na nova
  const mudado = abrirJanela({ ...JORNAL, perguntas: [{ pergunta: 'Qual ano?', padrao: '' }] });
  assert.deepEqual([mudado.quer.value, mudado.resposta.value], ['com fotos', '']);
  depois.j.acoes[0].fazer();
  await passar();
  const novo = abrirJanela();
  assert.deepEqual([novo.quer.value, novo.resposta.value], ['', '']);
});

test('usar: o workflow que não vale não tem o botão, nem na lista nem aberto', async () => {
  const t = abrir(() => lista([wf('sementes', { encoberto: 'projeto' }), TESTE]));
  await t.ler();
  assert.match(t.raiz.textContent, /não vale/);
  assert.equal(t.botao('Usar sementes'), undefined);
  await t.clicar('Ver sementes');
  assert.equal(t.botao('Usar'), undefined);
});
