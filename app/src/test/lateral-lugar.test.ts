// Renomear e arquivar missão sem janela (menu-missao.ts, missoes-lista.ts e lateral-lugar.ts): o campo na linha, a
// pergunta e o "Desfazer" embaixo dela, o teclado, e o que acontece quando a situação muda no meio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AvulsoTela } from '../comum/ipc';
import { carregar } from './carregar';
import { documento, focar, El } from './dom-falso';

const abrirTela = carregar(
  ['agentes', 'marcas', 'copiar', 'pecas-menu', 'pecas', 'lateral-lugar', 'lateral', 'missoes-lista', 'menu-missao'],
  '{ LateralLugar, MenuMissao }',
  ['document', 'Lado', 'window'],
  { campos: true },
) as (...v: unknown[]) => { LateralLugar: typeof LateralLugar; MenuMissao: typeof MenuMissao };

const orquestrador = { id: 'o1', codigo: 'O1', papel: 'orquestrador', anterior: false } as AgenteTela;
const missao = (codigo: string, nome = `Missão ${codigo}`, agentes: AgenteTela[] = []) =>
  ({ codigo, nome, agentes }) as MissaoTela;
const assentar = () => new Promise(setImmediate);

/** A lateral de mentira: uma linha por missão do último estado, redesenhada como a de verdade. */
function montar(missoes = [missao('M1'), missao('M2')]) {
  focar(null);
  documento.body.replaceChildren();
  const tela = abrirTela(documento, { REABRIR: 'reabra' }, { localStorage: { getItem: () => null, setItem() {} } });
  const feito: string[] = [];
  const agora = { missoes, arquivadas: [] as MissaoTela[], avulsos: [] as AvulsoTela[], vivo: false };
  const rolo = documento.createElement('div');
  const origem = documento.createElement('button'); // o "⋯" de onde o menu abriu
  documento.body.append(origem, rolo);
  const lugar = tela.LateralLugar.criar(() => desenhar());
  function desenhar() {
    rolo.replaceChildren(
      ...agora.missoes.map(m => {
        const caixa = documento.createElement('div');
        caixa.className = 'missao-linha';
        const b = documento.createElement('button');
        b.className = 'missao';
        b.dataset.missao = m.codigo;
        b.textContent = m.nome;
        caixa.append(b);
        return caixa;
      }),
    );
    lugar.desenhar(rolo as unknown as HTMLElement);
  }
  let erro = () => {};
  const menu = tela.MenuMissao.criar(
    {
      aoConfig() {},
      aoErro: f => (erro = () => f('não')),
      renomearMissao: (m, nome) => void feito.push(`renomear ${m} ${nome}`),
      arquivarMissao: (m, sim) => void feito.push(`arquivar ${m} ${sim}`),
    },
    {
      ...{ lugar, vivo: () => agora.vivo, informacoes() {}, mapa() {}, abrirTerminal: () => [], guardarTime() {} },
      ...{ redesenhar() {}, aVista: () => 'M1', ver: (m: string) => void feito.push(`ver ${m}`) },
      avisar: m => void feito.push(m),
    },
  );
  const estado = () => {
    const { missoes, arquivadas, avulsos } = agora;
    menu.estado({ projeto: 'p', caminho: 'c', arquiva: true, missoes, arquivadas, avulsos });
    desenhar();
  };
  estado();
  const fazer = (item: string, m = agora.missoes[0]) => {
    origem.focus();
    (menu.itens(m).find(i => typeof i === 'object' && 'texto' in i && i.texto === item) as { fazer(): void }).fazer();
  };
  const botao = (texto: string) =>
    rolo.querySelectorAll('button').find(b => b.textContent === texto || b.getAttribute('aria-label') === texto)!;
  const clicar = (texto: string) => (botao(texto).onclick as () => void)();
  const comFoco = () => documento.activeElement?.textContent || documento.activeElement?.getAttribute('aria-label');
  const nota = () => rolo.querySelector('.lateral-nota')?.querySelector('p')?.textContent;
  const campo = () => rolo.querySelector('input');
  /** A tecla onde o teclado está, subindo até quem a ouve. */
  const tecla = (key: string) => {
    const alvo = documento.activeElement!;
    let el: El | null = alvo;
    while (el && !el.onkeydown) el = el.parentElement;
    (el!.onkeydown as (e: object) => void)({ key, target: alvo, preventDefault() {}, stopPropagation() {} });
  };
  /** O servidor arquivou a primeira. */
  const arquivou = () => {
    agora.arquivadas = [agora.missoes[0]];
    agora.missoes = agora.missoes.slice(1);
    estado();
  };
  const semJanela = () => assert.deepEqual(documento.querySelectorAll('dialog'), []);
  const de = { agora, feito, origem, rolo, fazer, clicar, botao, comFoco, nota, campo, tecla, estado };
  return { ...de, arquivou, semJanela, erro: () => erro() };
}

test('renomear: o campo na linha; Enter pede, Esc e o × desistem, e o teclado volta para onde estava', () => {
  const m = montar();
  m.fazer('Renomear');
  assert.deepEqual([m.campo()!.value, documento.activeElement], ['Missão M1', m.campo()]);
  assert.equal(m.rolo.querySelectorAll('.missao').length, 1); // o campo no lugar da linha
  m.semJanela();
  m.estado(); // um estado igual não tira o campo nem o que se digitou
  m.campo()!.value = '  ';
  m.tecla('Enter');
  assert.match(m.rolo.querySelector('.p-erro')!.textContent, /Escreva um nome/);
  assert.equal(m.campo()!.getAttribute('aria-invalid'), '');
  m.tecla('Escape');
  assert.deepEqual([m.campo(), documento.activeElement, m.feito], [null, m.origem, []]);

  m.fazer('Renomear');
  m.clicar('Desistir de renomear');
  assert.deepEqual([m.campo(), documento.activeElement], [null, m.origem]);

  m.fazer('Renomear');
  m.campo()!.value = 'Cobrança';
  m.tecla('Enter');
  assert.deepEqual([m.campo(), documento.activeElement, m.feito], [null, m.origem, ['renomear M1 Cobrança']]);
});

test('renomear: o nome mudou ou a missão saiu no meio, o campo some com aviso', () => {
  const m = montar();
  m.fazer('Renomear');
  m.agora.missoes = [missao('M1', 'Outro nome'), missao('M2')];
  m.estado();
  assert.deepEqual([m.campo(), m.feito], [null, ['O nome da M1 mudou: nada foi feito.']]);
  m.fazer('Renomear');
  m.agora.missoes = [missao('M2')];
  m.estado();
  assert.deepEqual([m.campo(), m.feito.at(-1)], [null, 'A M1 saiu da lista: o nome não mudou.']);
});

test('arquivar sem ninguém aberto: arquiva na hora, e o "Desfazer" fica onde a linha estava, com o teclado', async () => {
  const m = montar();
  m.fazer('Arquivar');
  assert.deepEqual(m.feito, ['Arquivando Missão M1…', 'arquivar M1 true']);
  assert.equal(m.nota(), undefined); // ainda não arquivou
  m.arquivou();
  await assentar();
  assert.deepEqual([m.nota(), m.comFoco()], ['Arquivei Missão M1.', 'Desfazer']);
  assert.equal(m.rolo.children[0].className, 'lateral-nota p-tela'); // no lugar da que saiu
  m.semJanela();

  m.clicar('Desfazer');
  m.clicar('Desfazer'); // um pedido só
  assert.deepEqual(m.feito.slice(2), ['arquivar M1 false']);
  m.agora.missoes = [missao('M1'), missao('M2')];
  m.agora.arquivadas = [];
  m.estado();
  await assentar();
  // a que estava à vista volta a ela, com o teclado na linha
  assert.deepEqual([m.nota(), m.feito.at(-1), m.comFoco()], [undefined, 'ver M1', 'Missão M1']);
});

test('arquivar com o orquestrador aberto: diz antes o que fecha, na linha, com o teclado em ficar', async () => {
  const m = montar([missao('M1', 'Cobrança', [orquestrador]), missao('M2')]);
  m.agora.vivo = true;
  m.fazer('Arquivar');
  assert.equal(m.nota(), 'Arquivar Cobrança? O O1 está aberto e será fechado. A conversa fica guardada.');
  assert.deepEqual([m.comFoco(), m.feito], ['Manter na lista', []]);
  m.semJanela();
  m.tecla('Escape');
  assert.deepEqual([m.nota(), documento.activeElement, m.feito], [undefined, m.origem, []]);

  m.fazer('Arquivar');
  m.clicar('Manter na lista');
  assert.deepEqual([m.nota(), documento.activeElement], [undefined, m.origem]);

  // o orquestrador fechou no meio: a pergunta some
  m.fazer('Arquivar');
  m.agora.vivo = false;
  m.estado();
  assert.deepEqual([m.nota(), m.feito], [undefined, ['A situação da M1 mudou: nada foi arquivado.']]);

  m.feito.length = 0;
  m.agora.vivo = true;
  m.fazer('Arquivar');
  m.clicar('Arquivar');
  assert.deepEqual([m.nota(), m.feito.at(-1)], [undefined, 'arquivar M1 true']);
  m.arquivou();
  await assentar();
  assert.equal(m.nota(), 'Arquivei Cobrança.');
  m.clicar('Fechar o aviso');
  assert.equal(m.nota(), undefined);
});

test('arquivar: com avulso aberto nela, recusa dizendo qual fechar; o servidor recusou, sem "Desfazer" depois', () => {
  const m = montar();
  const avulso = (titulo: string, missao: string) => ({ titulo, missao }) as AvulsoTela;
  m.agora.avulsos = [avulso('Claude 1', 'M1'), avulso('PowerShell 2', 'M1'), avulso('Codex 3', 'M2')];
  m.estado();
  m.fazer('Arquivar');
  assert.deepEqual(m.feito, [
    'Não dá para arquivar a M1: feche antes Claude 1, PowerShell 2 (o × na lateral) e arquive de novo.',
  ]);
  m.agora.avulsos = [];
  m.estado();
  m.fazer('Arquivar');
  m.erro();
  m.arquivou(); // arquivada depois por outro caminho: a tela não diz que foi ela
  assert.equal(m.nota(), undefined);
});
