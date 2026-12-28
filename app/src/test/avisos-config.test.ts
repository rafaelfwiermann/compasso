// O aviso do arquivo de configurações com erro: um só entre as páginas e as aberturas do app, até o erro mudar ou sumir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validar, type Config } from '../comum/ipc';
import { documento, El, guardado } from './dom-falso';
import { carregar } from './carregar';

const montar = carregar(
  ['agentes', 'marcas', 'pecas-menu', 'pecas', 'avisos-limite', 'avisos-cobranca', 'avisos'],
  'Avisos',
  ['window', 'document'],
) as (janela: object, d: typeof documento) => typeof Avisos;

const ARQUIVO = 'C:\\Users\\João e cia\\.compasso\\config.json';
const boa: Config = { bypass_orquestrador: false };
const ruim = (motivo = 'não é um objeto JSON'): Config => ({ ...boa, estragado: `${ARQUIVO}: ${motivo}` });

/** Uma página do app. As de um mesmo app dividem o localStorage. */
function pagina(local: Map<string, string>) {
  const [botao, caixa] = [new El('button'), new El('section')];
  const cliques: string[] = [];
  const a = montar({ localStorage: guardado(local), sessionStorage: guardado(new Map()) }, documento).criar(
    botao as unknown as HTMLElement,
    caixa as unknown as HTMLElement,
    v => cliques.push(v.tipo),
  );
  return { a, cliques, caixa, avisos: () => caixa.querySelectorAll('.aviso').map(x => x.textContent) };
}

test('o arquivo com erro avisa uma vez, diz qual é e que nada foi apagado; o clique leva às Configurações', () => {
  const p = pagina(new Map());
  p.a.config(ruim());
  p.a.arquivo(); // antes do primeiro estado: não perde o aviso
  p.a.estado([]);
  for (let i = 0; i < 3; i++) {
    p.a.config(ruim());
    p.a.arquivo();
  }
  const [v, ...resto] = p.avisos();
  assert.equal(resto.length, 0);
  assert.match(v, /O arquivo de configurações está com erro/);
  assert.ok(v.includes(`${ARQUIVO}: não é um objeto JSON. Nada foi apagado.`), v);
  // depois de reiniciar não há "últimas sem erro": o servidor sobe com o padrão
  assert.match(
    v,
    /segue como estava\. Se o compasso já reabriu .* volta ao padrão: .* nas suas contas, nada novo abre\./,
  );
  (p.caixa.querySelector('.aviso')!.onclick as () => void)();
  assert.deepEqual(p.cliques, ['config']);
});

test('só uma página avisa, reabrir o app não repete, outro erro avisa, e corrigido o aviso sai', () => {
  const local = new Map<string, string>();
  const [home, projeto] = [pagina(local), pagina(local)];
  for (const p of [home, projeto]) p.a.estado([]);
  for (const p of [home, projeto]) p.a.config(ruim());
  projeto.a.arquivo(); // é a que está à vista
  home.a.arquivo(); // o dono foi à Home depois
  assert.deepEqual([home.avisos().length, projeto.avisos().length], [0, 1]);

  const reaberto = pagina(local);
  reaberto.a.estado([]);
  reaberto.a.config(ruim());
  reaberto.a.arquivo();
  assert.equal(reaberto.avisos().length, 0);

  projeto.a.config(ruim('fila_aviso_s: esperava um número'));
  projeto.a.arquivo();
  assert.equal(projeto.avisos().length, 1);
  assert.match(projeto.avisos()[0], /fila_aviso_s/);

  for (const p of [home, projeto]) p.a.config(boa); // sem precisar estar à vista
  assert.equal(projeto.avisos().length, 0);
  projeto.a.config(ruim());
  projeto.a.arquivo();
  assert.equal(projeto.avisos().length, 1);
});

test('servidor antigo, sem o campo, não avisa; e a tela não o manda gravar', () => {
  const p = pagina(new Map());
  p.a.estado([]);
  for (const c of [boa, null]) {
    p.a.config(c);
    p.a.arquivo();
  }
  assert.equal(p.avisos().length, 0);
  assert.throws(() => validar('config-mudar', [{ estragado: 'x' }]), /configuracao invalida/);
});
