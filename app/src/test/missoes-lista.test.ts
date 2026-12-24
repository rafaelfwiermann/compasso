// Arquivar e fixar missão na tela (missoes-lista.ts): o que sai da lista, a ordem das fixadas e o que se pede ao lado
// principal. O desenho e o teclado são conferidos na tela de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { AvulsoTela, EstadoTela, MissaoTela } from '../comum/ipc';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const carregar = runInThisContext(
  `(function (window, Pecas, Lado) {${['agentes', 'lateral', 'missoes-lista'].map(ler).join('\n')}\nreturn MissoesLista; })`,
) as (janela: object, pecas: object, lado: object) => typeof MissoesLista;

interface Janela {
  titulo: string;
  texto: string;
  acoes: { texto: string; fazer: () => unknown }[];
}
function montar() {
  const guardado = new Map<string, string>();
  const janelas: Janela[] = [];
  const passos: string[] = [];
  const localStorage = {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => void guardado.set(k, v),
  };
  const pecas = {
    h: (_tag: string, _props: unknown, texto: string) => texto,
    janela: (titulo: string, texto: string, acoes: Janela['acoes']) => void janelas.push({ titulo, texto, acoes }),
  };
  const lista = carregar({ localStorage }, pecas, { REABRIR: 'reabra' });
  const ponte = { arquivarMissao: (m: string, sim: boolean) => void passos.push(`${m} ${sim}`) };
  const avisar = (m: string) => void passos.push(m);
  return { lista, guardado, janelas, passos, ponte, avisar };
}

const missao = (codigo: string, arquivada?: boolean) =>
  ({ codigo, nome: `Missão ${codigo}`, ...(arquivada && { arquivada }) }) as MissaoTela;
const codigos = (ms: { codigo: string }[] = []) => ms.map(m => m.codigo);
const avulso = (titulo: string, missao: string) => ({ titulo, missao }) as AvulsoTela;
const estado = (missoes: MissaoTela[], avulsos?: AvulsoTela[]): EstadoTela => ({
  projeto: 'p',
  caminho: 'C:\\p',
  missoes,
  avulsos,
});

test('a arquivada sai da lista; com terminal avulso nela, só depois que ele fechar', () => {
  const { lista } = montar();
  const todas = [missao('M1'), missao('M2', true), missao('M3', true)];
  const s = lista.separar(estado(todas, [avulso('Claude 1', 'M3')]));
  assert.deepEqual(codigos(s.missoes), ['M1', 'M3']);
  assert.deepEqual(codigos(s.arquivadas), ['M2']);
  // todas arquivadas, e estado de um lado principal antigo (sem o campo)
  assert.deepEqual(codigos(lista.separar(estado([missao('M1', true)])).missoes), []);
  assert.deepEqual(codigos(lista.separar(estado([missao('M1')])).missoes), ['M1']);
});

test('fixadas primeiro, na ordem em que foram fixadas; sumida ou de outro projeto não atrapalha', () => {
  const { lista } = montar();
  const todas = [missao('M1'), missao('M2'), missao('M3'), missao('M4')];
  const ordem = (caminho = 'C:\\p') => codigos(lista.ordenar(todas, caminho));
  lista.fixar('C:\\p', 'M9'); // não existe mais
  lista.fixar('C:\\p', 'M3');
  lista.fixar('C:\\p', 'M2');
  lista.fixar('C:\\outro', 'M4');
  assert.deepEqual(ordem(), ['M3', 'M2', 'M1', 'M4']);
  lista.fixar('C:\\p', 'M3'); // soltar
  assert.deepEqual(ordem(), ['M2', 'M1', 'M3', 'M4']);
  assert.equal(lista.fixada('C:\\p', 'M2'), true);
  assert.equal(lista.fixada('C:\\p', 'M3'), false);
});

test('guardado estragado: nenhuma fixada, e dá para fixar de novo', () => {
  for (const ruim of ['{', '{}', 'null', '3', '"x"', '[1,null,{}]']) {
    const { lista, guardado } = montar();
    guardado.set('compasso.missoes.fixadas', ruim);
    assert.deepEqual(codigos(lista.ordenar([missao('M1'), missao('M2')], 'C:\\p')), ['M1', 'M2'], ruim);
    lista.fixar('C:\\p', 'M2');
    assert.equal(guardado.get('compasso.missoes.fixadas'), '["C:\\\\p|M2"]', ruim);
  }
});

test('arquivar pede confirmação numa frase; com avulso aberto nela, recusa dizendo qual fechar', () => {
  const m = montar();
  const avulsos = [avulso('Claude 1', 'M2'), avulso('PowerShell 2', 'M2'), avulso('Codex 3', 'M1')];
  m.lista.arquivar(m.ponte, missao('M2'), avulsos, m.avisar);
  assert.equal(m.janelas.length, 0);
  assert.deepEqual(m.passos, [
    'Não dá para arquivar a M2: feche antes Claude 1, PowerShell 2 (o × na lateral) e arquive de novo.',
  ]);
  m.passos.length = 0;
  m.lista.arquivar(m.ponte, missao('M2'), [avulso('Codex 3', 'M1')], m.avisar);
  assert.equal(m.janelas[0].texto, 'Ela sai da lista. Nada é apagado, e você pode trazer de volta.');
  assert.deepEqual(m.passos, []); // só depois de confirmar
  m.janelas[0].acoes[0].fazer();
  assert.deepEqual(m.passos, ['M2 true']);
});

test('trazer de volta pede ao lado principal; o antigo não sabe, e o dono é avisado', () => {
  const m = montar();
  m.lista.trazer(m.ponte, 'M2', m.avisar);
  m.lista.trazer({}, 'M2', m.avisar);
  assert.deepEqual(m.passos, ['M2 false', 'reabra']);
});

test('criar com o nome de uma arquivada: a frase do servidor e o botão de trazer de volta', () => {
  const m = montar();
  const voltou: string[] = [];
  const oferecer = (frase: string) => m.lista.oferecer(frase, [missao('M2', true)], c => void voltou.push(c));
  assert.equal(oferecer('a M12 está arquivada: desarquive antes'), false);
  assert.equal(oferecer('já tem O1 vivo'), false);
  assert.equal(oferecer('a M2 está arquivada: desarquive antes'), true);
  assert.equal(m.janelas[0].texto, 'a M2 está arquivada: desarquive antes');
  assert.equal(m.janelas[0].acoes[0].texto, 'Trazer de volta');
  m.janelas[0].acoes[0].fazer();
  assert.deepEqual(voltou, ['M2']);
});
