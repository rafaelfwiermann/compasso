// A página "O que é automático": a lista dela contra o contrato do servidor, as regras e a tela com um DOM de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { Config } from '../comum/ipc';
import { documento, El } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const { R, A } = runInThisContext(`(function (window, document) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-automatico-ajudantes', 'config-automatico-regras', 'config-automatico'].map(ler).join('\n')}
  return { R: ConfigAutomaticoRegras, A: ConfigAutomatico }; })`)({}, documento) as {
  R: typeof ConfigAutomaticoRegras;
  A: typeof ConfigAutomatico;
};

const contrato = (nome: string) =>
  JSON.parse(readFileSync(join(__dirname, `../../../nucleo/testdata/contrato/${nome}.json`), 'utf8'));
const config = contrato('config') as Record<string, unknown>;

/** Liga e desliga: sim ou não, ou um sim ou não por projeto. */
const ligaDesliga = (v: unknown): boolean =>
  typeof v === 'boolean' || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(ligaDesliga));

test('toda opção de ligar e desligar do servidor está na página', () => {
  const naPagina = new Set(R.FUNCOES.map(f => f.campo as string));
  // funciona no servidor, e a tela das contas é a parte seguinte da issue #23; com a linha dela na página, isto acusa, e sai
  const semTela = ['varias_contas'];
  const fora = Object.keys(config).filter(nome => ligaDesliga(config[nome]) && !naPagina.has(nome));
  assert.deepEqual(
    fora,
    semTela,
    `o servidor tem opção que "O que é automático" não mostra: ${fora.join(', ')}. ` +
      'Ponha uma linha para cada uma em FUNCOES (app\\src\\renderer\\config-automatico-regras.ts).',
  );
});

test('nenhuma linha aponta para uma opção que sumiu do servidor', () => {
  const opcoes = contrato('regras').config as Record<string, unknown>;
  for (const f of R.FUNCOES) {
    for (const campo of [f.campo, f.tem, f.precisa, f.ajusta])
      assert.ok(
        !campo || campo in config,
        `"${f.nome}" usa ${campo}, que o servidor não tem mais: tire ou mude a linha em config-automatico-regras.ts.`,
      );
    if (f.valores) for (const v of f.valores) assert.ok((opcoes[f.campo!] as string[]).includes(v), `${f.nome}: ${v}`);
    else if (f.campo && !f.leva) assert.equal(typeof config[f.campo], 'boolean', f.nome);
  }
});

test('cada linha tem nome único, grupo que existe, e diz o que muda desligada ou por que não desliga', () => {
  assert.equal(new Set(R.FUNCOES.map(f => f.nome)).size, R.FUNCOES.length);
  for (const f of R.FUNCOES) {
    assert.ok(!f.nome.includes('"'), f.nome); // o nome vai num seletor de atributo
    assert.ok(
      R.GRUPOS.some(([id]) => id === f.grupo),
      f.nome,
    );
    assert.ok(f.campo ? f.desligada && !f.porque : f.porque && !f.desligada, f.nome);
    assert.ok(!f.pagina || R.PAGINAS[f.pagina[0]], f.nome);
  }
});

const CONFIG = config as unknown as Config;
const achar = (nome: string) => R.FUNCOES.find(f => f.nome === nome)!;

test('servidor antigo não mostra o que não tem; mapa vazio, que o servidor não manda, continua aparecendo', () => {
  const nomes = (c: Partial<Config>) => R.FUNCOES.filter(f => R.existe(f, c as Config)).map(f => f.nome);
  const antigo = nomes({ bypass_orquestrador: true });
  assert.ok(antigo.includes('Trabalhar sem pedir permissão') && antigo.includes('Avisar no sino'));
  assert.ok(!antigo.includes('Ajudantes em Codex') && !antigo.includes('Lembrar entre conversas'));
  assert.ok(!antigo.includes('Copiar a memória uma vez por dia'));
  const semMapas = { ...CONFIG, arquivo_manda: undefined, claude_extras: undefined };
  assert.ok(nomes(semMapas).includes('Usar só a sua assinatura'));
  assert.ok(nomes(semMapas).includes('Skills e MCPs desligados no compasso'));
});

test('a escolha de dois lados liga e desliga com o valor dela', () => {
  const recusa = achar('Recusar o comando que pede permissão');
  assert.deepEqual(R.mudanca(recusa, false), { ajudante_permissao: 'esperar' });
  assert.equal(R.ligada(recusa, { ...CONFIG, ajudante_permissao: 'recusar' }), true);
  assert.deepEqual(R.mudanca(achar('F5 reorganiza a tela'), true), { f5_reorganiza: true });
});

test('a busca da página não olha acento, e o filtro separa o que tem chave e o que saiu do padrão', () => {
  const f5 = achar('F5 reorganiza a tela');
  assert.ok(R.passa(f5, CONFIG, 'TAMANHO', ''));
  assert.ok(R.passa(achar('Trabalhar sem pedir permissão'), CONFIG, 'permissao', ''));
  assert.ok(R.passa(f5, CONFIG, '', 'com') && !R.passa(f5, CONFIG, '', 'sem'));
  assert.ok(!R.passa(f5, { ...CONFIG, f5_reorganiza: true }, '', 'fora'));
  assert.ok(R.passa(f5, { ...CONFIG, f5_reorganiza: false }, '', 'fora'));
  const assinatura = achar('Usar só a sua assinatura');
  assert.ok(R.passa(assinatura, CONFIG, '', 'sem'));
  assert.ok(!R.passa(assinatura, { ...CONFIG, arquivo_manda: undefined }, '', 'fora'));
});

test('a chave grava pelo caminho das outras páginas, e a que depende de outra fica desligada com o motivo', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar, revelar } = A.criar((m: Partial<Config>) => gravado.push(m), 'indisponível', {
    ha: (para: string) => para !== 'cobranca',
    ir: () => {},
  }) as unknown as { pagina: El[]; pintar(c: Config | null, aviso: string): void; revelar(nome: string): void };
  const todos = (sel: string) => pagina.flatMap(n => n.querySelectorAll(sel));
  const chave = (nome: string) =>
    todos('input').find(e => e.getAttribute('role') === 'switch' && e.getAttribute('aria-label') === nome)!;
  pintar({ ...CONFIG, ajudante_codex: false }, '');
  const detalhe = (nome: string) => todos('button').find(b => b.getAttribute('data-ajuste') === nome)!.pai!.pai!;
  const semPagina = detalhe('Usar só a sua assinatura');
  const botaoAbrir = semPagina.querySelectorAll('button').find(b => b.textContent === 'Abrir Cobrança')!;
  assert.equal(botaoAbrir.hidden, true);
  assert.equal(semPagina.querySelectorAll('p').at(-1)!.hidden, false);
  const doParado = () => detalhe('Avisar do ajudante que parou sem entregar').querySelectorAll('button').at(-1)!.hidden;
  assert.equal(doParado(), false);
  pintar({ ...CONFIG, parado_aviso_min: undefined }, '');
  assert.equal(doParado(), true);
  pintar({ ...CONFIG, ajudante_codex: false }, '');
  const teto = chave('Passar para o Codex quando o Claude estiver no teto');
  assert.equal(teto.disabled, true);
  const f5 = chave('F5 reorganiza a tela');
  assert.equal(f5.checked, true);
  f5.checked = false;
  (f5.onchange as () => void)();
  assert.deepEqual(gravado, [{ f5_reorganiza: false }]);
  pintar({ ...CONFIG, f5_reorganiza: false }, '');
  assert.equal(f5.checked, false);
  const outras = todos('button').find(b => b.textContent.includes('Outras chaves'))!;
  assert.equal(outras.getAttribute('aria-expanded'), 'false');
  revelar('Ditado por voz');
  assert.equal(outras.getAttribute('aria-expanded'), 'true');
  assert.ok(A.categoria.ajustes.length === R.FUNCOES.length);
});
