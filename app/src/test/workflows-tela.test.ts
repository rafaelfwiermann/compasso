// A página dos workflows, os botões da pausa e o "Usar", com um DOM de mentira e um servidor de mentira.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { MissaoTela } from '../comum/ipc';
import type { WorkflowTela } from '../comum/workflows';
import { documento, type El } from './dom-falso';
import {
  abrir,
  avisos,
  deixados,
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

const campoDe = (de: El) => de.todos().find(e => e.tag === 'textarea')!;
const escape = (de: El) =>
  (de.onkeydown as (e: object) => void)({ key: 'Escape', preventDefault() {}, stopPropagation() {} });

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

test('recusar: o campo abre na própria barra, e a recusa do servidor não apaga o que foi escrito', async () => {
  let falhar = true;
  const t = abrir(p =>
    p.tipo === 'ler' ? lista([TESTE], [proposta()]) : falhar ? { erro: 'sem disco', mudou: false } : { feito: true },
  );
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.clicar('Recusar');
  const barra = () => t.raiz.querySelector('.wf-barra')!;
  assert.deepEqual([janelas.length, t.botao('Aprovar'), documento.activeElement?.tag], [0, undefined, 'textarea']);
  // desistir devolve os botões, com o teclado em quem abriu
  escape(barra().querySelector('.decisao-nao')!);
  assert.ok(t.botao('Aprovar'));
  assert.equal(documento.activeElement?.textContent, 'Recusar');
  await t.clicar('Recusar');
  const campo = campoDe(barra());
  campo.value = ' falta a pausa ';
  await t.clicar('Recusar', barra());
  await passar();
  assert.equal(campoDe(barra()), campo); // o mesmo nó, com o texto
  assert.match(barra().textContent, /sem disco/);
  falhar = false;
  await t.clicar('Recusar', barra());
  await passar();
  assert.match(t.raiz.textContent, /Proposta recusada/);
  assert.equal(documento.activeElement?.tag, 'h1');
  const [, ultimo] = t.pedidos.filter(p => p.tipo === 'proposta');
  assert.deepEqual([ultimo.ok, ultimo.resposta, janelas.length], [false, 'falta a pausa', 0]);
});

test('apagar vale na hora e dá para desfazer; o do compasso não tem apagar nem histórico', async () => {
  let itens = [wf('Jornal'), TESTE];
  const t = abrir(p => {
    if (p.tipo === 'ler') return lista(itens);
    if (p.tipo === 'historico') return { copias: [{ id: '2', quando: '2026-12-20T10:00:00Z', texto: 'nome: Antes' }] };
    itens = p.tipo === 'apagar' ? [TESTE] : [wf('Jornal'), TESTE];
    return { feito: true };
  });
  await t.ler();
  await t.clicar('Ver Teste rápido');
  assert.deepEqual([t.botao('Apagar'), t.botao('Histórico')], [undefined, undefined]);
  await t.clicar('Workflows');
  await t.clicar('Ver Jornal');
  await t.clicar('Apagar');
  await passar();
  assert.match(t.raiz.textContent, /"Jornal" apagado/);
  assert.equal(documento.activeElement?.textContent, 'Desfazer');
  await t.clicar('Desfazer');
  await passar();
  assert.equal(t.raiz.querySelector('h1')?.textContent, 'Jornal');
  assert.deepEqual(
    t.pedidos.filter(p => p.tipo === 'desfazer' || p.tipo === 'apagar'),
    [
      { tipo: 'apagar', origem: 'dono', nome: 'Jornal', versao: 'a1' },
      { tipo: 'desfazer', origem: 'dono', nome: 'Jornal', versao: '', id: '2' }, // '' = tinha sido apagado
    ],
  );
  assert.equal(janelas.length, 0);
});

test('voltar versão: o texto se vê na linha, e voltar não abre janela', async () => {
  const t = abrir(p => {
    if (p.tipo === 'ler') return lista([wf('Jornal'), TESTE]);
    if (p.tipo === 'historico') return { copias: [{ id: '2', quando: '2026-12-20T10:00:00Z', texto: 'nome: Antes' }] };
    return { feito: true };
  });
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.clicar('Histórico');
  const k = (chave: string) => t.raiz.todos().find(e => e.dataset.k === chave)!;
  const textos = () => t.raiz.querySelectorAll('.wf-arquivo').map(e => e.textContent);
  assert.deepEqual(textos(), []);
  k('texto 2').focus();
  await t.clicar(k('texto 2').getAttribute('aria-label')!);
  assert.deepEqual([textos(), documento.activeElement?.dataset.k], [['nome: Antes'], 'texto 2']);
  assert.equal(k('texto 2').getAttribute('aria-expanded'), 'true');
  await t.clicar(k('copia 2').getAttribute('aria-label')!);
  assert.deepEqual(
    t.pedidos.filter(p => p.tipo === 'desfazer'),
    [{ tipo: 'desfazer', origem: 'dono', nome: 'Jornal', versao: 'a1', id: '2' }],
  );
  await passar();
  assert.deepEqual([janelas.length, documento.activeElement?.tag], [0, 'h1']);
});

test('o com erro não volta depois de apagado: a página pergunta antes, com o teclado em "Cancelar"', async () => {
  const ruim = wf('sementes', { erros: [{ linha: 2, pergunta: 0, passo: 0, texto: 'ruim' }] });
  let itens = [ruim, TESTE];
  const t = abrir(p => {
    if (p.tipo === 'ler') return lista(itens);
    itens = [TESTE];
    return { feito: true };
  });
  await t.ler();
  await t.clicar('Ver sementes');
  await t.clicar('Apagar');
  const pergunta = () => t.raiz.querySelector('.p-pergunta');
  assert.match(pergunta()!.textContent, /não consegue trazê-lo de volta/);
  assert.equal(documento.activeElement?.textContent, 'Cancelar');
  await t.clicar('Cancelar');
  assert.deepEqual([pergunta(), documento.activeElement?.dataset.k], [null, 'apagar']);
  await t.clicar('Apagar');
  await t.clicar('Apagar', pergunta()!, 2); // o 2º de um duplo clique não confirma
  assert.ok(!t.pedidos.some(p => p.tipo === 'apagar'));
  // mudou por fora no meio: a pergunta sai, e a tela diz
  itens = [{ ...ruim, versao: 'c3' }, TESTE];
  await t.ler();
  assert.deepEqual([pergunta(), avisos], [null, ['O workflow mudou: confira antes de apagar.']]);
  await t.clicar('Apagar');
  await t.clicar('Apagar', pergunta()!);
  await passar();
  assert.match(t.raiz.textContent, /"sementes" apagado/);
  assert.deepEqual([t.botao('Desfazer'), janelas.length], [undefined, 0]);
});

test('pausa: o clique responde uma vez só, em todos os lugares em que ela aparece', async () => {
  const t = abrir(() => ({ feito: true }));
  const m = missao();
  const p = pergunta('P2', 'pausa');
  const [a, b] = [1, 2].map(() => t.s.PerguntaOk.botoes(m, p, 'lateral') as unknown as El);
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
  const novo = t.s.PerguntaOk.botoes(m, p, 'lateral') as unknown as El;
  assert.equal(t.botao('Pode seguir: P2', novo)!.getAttribute('aria-disabled'), 'true');
  const fechada = pergunta('P5', 'pausa');
  const c = t.s.PerguntaOk.botoes({ ...m, aberta: false }, fechada, 'lateral') as unknown as El;
  await t.clicar('Pode seguir: P5', c);
  assert.match(avisos[1], /está fechado: ele segue quando você abrir a missão/);
});

test('pausa respondida em outro lugar: diz a frase do servidor, e o que foi escrito fica', async () => {
  const frase = 'P2 não espera mais resposta';
  const t = abrir(() => ({ erro: frase, mudou: true }));
  const g = t.s.PerguntaOk.botoes(missao(), pergunta('P2', 'pausa'), 'lateral') as unknown as El;
  documento.body.append(g);
  await t.clicar('Pode seguir: P2', g);
  assert.deepEqual(avisos, [`Não respondi a P2: ${frase}`]);
  assert.deepEqual(
    [t.botao('Pode seguir: P2', g)!.textContent, t.botao('Pode seguir: P2', g)!.getAttribute('aria-disabled')],
    ['Pode seguir', null],
  );
  await t.clicar('Ainda não: P2', g);
  const campo = campoDe(g);
  campo.value = 'falta o título';
  await t.clicar('Enviar', g);
  await passar();
  assert.equal(campoDe(g), campo);
  assert.ok(g.textContent.includes(frase));
});

test('"Ainda não": o campo abre embaixo da pergunta, aguenta o redesenho e, respondido, devolve o teclado', async () => {
  const t = abrir(() => ({ feito: true }));
  const [m, p] = [missao(), pergunta('P2', 'pausa')];
  const desenhar = (onde: string) => {
    const g = t.s.PerguntaOk.botoes(m, p, onde) as unknown as El;
    documento.body.append(g);
    return g;
  };
  const lateral = desenhar('lateral');
  await t.clicar('Ainda não: P2', lateral);
  const campo = campoDe(lateral);
  assert.deepEqual([janelas.length, documento.activeElement], [0, campo]);
  campo.value = 'falta o título';
  lateral.remove();
  const nova = desenhar('lateral'); // a lateral se redesenhou
  assert.equal(campoDe(nova), campo);
  assert.equal(campoDe(desenhar('mapa')), undefined); // o campo é de onde o dono clicou
  escape(nova.querySelector('.decisao-nao')!);
  assert.equal(campoDe(nova), undefined);
  assert.equal(documento.activeElement, t.botao('Ainda não: P2', nova));
  await t.clicar('Ainda não: P2', nova);
  assert.equal(campoDe(nova).value, ''); // desistiu: começa de novo
  campoDe(nova).value = ' falta o título ';
  await t.clicar('Enviar', nova);
  await passar();
  assert.deepEqual(t.pedidos, [
    { tipo: 'pergunta', missao: 'M1', codigo: 'P2', ok: false, resposta: 'falta o título' },
  ]);
  assert.equal(campoDe(nova), undefined);
  assert.equal(documento.activeElement, t.botao('Ainda não: P2', nova));
  assert.deepEqual(deixados, []);
});

test('a pergunta saiu com o campo aberto: a tela diz, e o escrito vai para a caixa da Conversa', async () => {
  const t = abrir(() => ({ feito: true }));
  const p = pergunta('P2', 'pausa');
  const g = t.s.PerguntaOk.botoes(missao([p]), p, 'missao') as unknown as El;
  documento.body.append(g);
  await t.clicar('Ainda não: P2', g);
  campoDe(g).value = 'falta o título';
  t.estado(missao([p]));
  assert.deepEqual([avisos, deixados], [[], []]); // ainda aberta: nada acontece
  t.estado(missao());
  assert.deepEqual(deixados, [['M1', 'falta o título']]);
  assert.match(avisos[0], /A P2 não espera mais resposta\. O que você escreveu está na caixa da Conversa/);
  t.estado(missao());
  assert.equal(avisos.length, 1);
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
  const u = criar();
  /** O formulário que a página poria na tela, com o que mandar e o que ele pede para fechar. */
  function formulario(w: WorkflowTela) {
    let fechado = 0;
    const el = u.formulario(w, () => void fechado++) as unknown as El;
    const enviar = () => (el.onsubmit as (e: object) => void)({ preventDefault() {} });
    const [quer, resposta] = el.todos().filter(e => e.tag === 'textarea' || e.tag === 'input');
    return { el, enviar, quer, resposta, fechado: () => fechado };
  }
  return { tela, feito, criar, u, formulario, fim: (a: string, b = '') => fim(a, b) };
}
const JORNAL = wf('Jornal', { perguntas: [{ pergunta: 'Qual mês?', padrao: 'O último.' }] });

test('usar: as perguntas com o padrão, e o pedido vai ao orquestrador aberto', async () => {
  const x = usar(missao());
  const f = x.formulario(JORNAL);
  for (const parte of [
    'O que você quer?',
    'Vai para o orquestrador de "Horta"',
    'Qual mês?',
    'Em branco, vale: O último.',
  ])
    assert.ok(f.el.textContent.includes(parte), parte);
  f.quer.value = 'com fotos';
  f.resposta.value = 'maio';
  f.enviar();
  assert.deepEqual([f.fechado(), janelas.length], [1, 0]);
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
  x.formulario(JORNAL).enviar();
  assert.deepEqual(x.feito, [
    ['ver', 'M1'],
    ['abrir', 'M1'],
  ]);
  const outro = x.formulario(JORNAL); // um segundo pedido não passa por cima do que espera
  outro.enviar();
  assert.equal(outro.fechado(), 0);
  assert.match(outro.el.textContent, /ainda espera o orquestrador abrir/);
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
  assert.equal(
    nada.u.formulario(JORNAL, () => {}),
    undefined,
  );
  assert.equal(nada.feito.length, 0);
  assert.match(avisos[0], /Abra ou crie uma missão antes/);
  const chamando = usar(missao([], { agentes: [orquestrador({ precisa: true })] }));
  const f = chamando.formulario(JORNAL);
  f.enviar();
  assert.match(f.el.textContent, /espera uma resposta sua no terminal/);
  prazos.length = 0;
  const x = usar(missao([], { aberta: false }));
  x.formulario(JORNAL).enviar();
  prazos.at(-1)!.f();
  assert.deepEqual(x.feito.at(-1), ['deixar', 'M1', 'Use o workflow "Jornal".', 'fechado']);
  assert.match(avisos.at(-1)!, /não abriu\. O pedido está na caixa/);
});

test('usar: o que foi escrito volta ao reabrir o formulário, por workflow, e sai ao começar', async () => {
  const x = usar(missao());
  const escrever = (campo: El, texto: string) => {
    campo.value = texto;
    (campo.oninput as () => void)();
  };
  const antes = x.formulario(JORNAL);
  escrever(antes.quer, 'com fotos');
  escrever(antes.resposta, 'maio');
  assert.equal(x.formulario(wf('Outro')).quer.value, '');
  const depois = x.formulario(JORNAL);
  assert.deepEqual([depois.quer.value, depois.resposta.value], ['com fotos', 'maio']);
  // a pergunta mudou: a resposta antiga não entra na nova
  const mudado = x.formulario({ ...JORNAL, perguntas: [{ pergunta: 'Qual ano?', padrao: '' }] });
  assert.deepEqual([mudado.quer.value, mudado.resposta.value], ['com fotos', '']);
  depois.enviar();
  const novo = x.formulario(JORNAL);
  assert.deepEqual([novo.quer.value, novo.resposta.value], ['', '']);
});

test('"Usar" na página: o formulário abre embaixo do botão, e Esc, Cancelar e a mudança por fora o tiram', async () => {
  let itens = [wf('Jornal'), TESTE];
  const x = usar(missao());
  const t = abrir(() => lista(itens), { usar: (w, fechar) => x.u.formulario(w, fechar) });
  await t.ler();
  const form = () => t.raiz.querySelector('.wf-usar');
  const botao = () => t.botao('Usar Jornal')!;
  await t.clicar('Usar Jornal');
  assert.equal(form()!.parentElement!.className, 'wf-linha');
  assert.deepEqual([janelas.length, documento.activeElement?.tag], [0, 'textarea']);
  assert.equal(botao().getAttribute('aria-expanded'), 'true');
  campoDe(form()!).value = 'com fotos';
  const no = form();
  await t.ler(); // uma leitura no meio não troca o nó nem tira o teclado
  assert.deepEqual([form() === no, documento.activeElement?.tag], [true, 'textarea']);
  escape(form()!);
  assert.deepEqual([form(), documento.activeElement], [null, botao()]);
  await t.clicar('Usar Jornal');
  await t.clicar('Cancelar', form()!);
  assert.deepEqual([form(), documento.activeElement], [null, botao()]);
  // aberto o workflow, o formulário entra embaixo do título
  await t.clicar('Ver Jornal');
  await t.clicar('Usar');
  assert.ok(form());
  itens = [wf('Jornal', { versao: 'c3' }), TESTE];
  await t.ler();
  assert.equal(form(), null);
  assert.match(avisos.at(-1)!, /"Jornal" mudou ou saiu/);
});

test('usar: o workflow que não vale não tem o botão, nem na lista nem aberto', async () => {
  const t = abrir(() => lista([wf('sementes', { encoberto: 'projeto' }), TESTE]));
  await t.ler();
  assert.match(t.raiz.textContent, /não vale/);
  assert.equal(t.botao('Usar sementes'), undefined);
  await t.clicar('Ver sementes');
  assert.equal(t.botao('Usar'), undefined);
});
