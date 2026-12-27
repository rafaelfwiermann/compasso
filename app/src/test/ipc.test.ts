// Validacao do que chega do renderer pelo IPC. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { validar } from '../comum/ipc';

test('aceita mensagens bem formadas', () => {
  assert.deepEqual(validar('pty-abrir', ['p1', 80, 24]), ['p1', 80, 24]);
  assert.deepEqual(validar('pty-escrever', ['p1', '\x1bv']), ['p1', '\x1bv']);
  assert.deepEqual(validar('pty-redimensionar', ['p1', 0, 0]), ['p1', 0, 0]);
  assert.deepEqual(validar('missao-abrir', ['M2']), ['M2']);
  assert.deepEqual(validar('missao-arquivar', ['M2', false]), ['M2', false]);
  assert.deepEqual(validar('missao-criar', [' Tela nova ', 'linha 1\nlinha 2']), ['Tela nova', 'linha 1\nlinha 2']);
  assert.deepEqual(validar('agente-reabrir', ['abcd-3']), ['abcd-3']);
  assert.deepEqual(validar('agente-fechar', ['abcd-3']), ['abcd-3']);
  assert.deepEqual(validar('agente-abrir-agora', ['abcd-3']), ['abcd-3']);
  assert.deepEqual(validar('sessao-recomecar', ['v1']), ['v1']);
  assert.deepEqual(validar('conversa-copiar', ['abcd-3', true]), ['abcd-3', true]);
  assert.deepEqual(validar('falha-tentar', ['missao:']), ['missao:']);
  assert.deepEqual(validar('falha-fechar', [`nova:${'x'.repeat(200)}`]), [`nova:${'x'.repeat(200)}`]);
  assert.deepEqual(validar('config-ler', []), []);
  assert.deepEqual(validar('config-mudar', [{ bypass_orquestrador: false }]), [{ bypass_orquestrador: false }]);
  for (const s of [10, 1800, 86400])
    assert.deepEqual(validar('config-mudar', [{ pergunta_prazo_ligado: false, pergunta_prazo_s: s }]), [
      { pergunta_prazo_ligado: false, pergunta_prazo_s: s },
    ]);
  for (const v of ['terminais', 'conversa', 'ultima'])
    assert.deepEqual(validar('config-mudar', [{ abrir_missao_em: v }]), [{ abrir_missao_em: v }]);
  assert.deepEqual(validar('config-mudar', [{ limite_continuar: false }]), [{ limite_continuar: false }]);
  assert.deepEqual(validar('config-mudar', [{ limite_avisar: false }]), [{ limite_avisar: false }]);
  const porPasta = { arquivo_manda: { 'C:\\João e cia\\p': true, '\\\\servidor\\p': false } };
  assert.deepEqual(validar('config-mudar', [porPasta]), [porPasta]);
  for (const v of ['arquivo', 'area'] as const)
    assert.deepEqual(validar('config-mudar', [{ colar_imagem: v }]), [{ colar_imagem: v }]);
  for (const v of ['recusar', 'esperar'] as const)
    assert.deepEqual(validar('config-mudar', [{ ajudante_permissao: v }]), [{ ajudante_permissao: v }]);
  assert.deepEqual(validar('config-mudar', [{ f5_reorganiza: false }]), [{ f5_reorganiza: false }]);
  assert.deepEqual(validar('tela-reorganizar', []), []);
  const imagem = { nome: 'a.png', dados: new Uint8Array(1) };
  assert.deepEqual(validar('imagens-guardar', ['v1', [imagem]]), ['v1', [imagem]]);
  for (const [memoria, processador, aviso] of [
    [5, 50, 60],
    [50, 100, 86400],
  ]) {
    const m = { fila_ligada: true, fila_memoria_pct: memoria, fila_processador_pct: processador, fila_aviso_s: aviso };
    assert.deepEqual(validar('config-mudar', [m]), [m]);
  }
  assert.deepEqual(validar('janela-cores', ['#000000', '#A3a3a3']), ['#000000', '#A3a3a3']);
});

const TIME = {
  ...{ chave: 'site', versao: 'ab12', orquestrador: { modelo: 'opus', effort: 'high' } },
  membros: [{ nome: 'Textos', cli: 'claude', modelo: 'sonnet', effort: 'high', depois: false }],
};
test('a missão com um time passa só com o que o servidor lê', () => {
  const sujo = { ...TIME, outro: 1, membros: [{ ...TIME.membros[0], faz: 'x' }] };
  assert.deepEqual(validar('missao-criar-time', [3, ' Padaria ', 'um site', sujo]), [3, 'Padaria', 'um site', TIME]);
});

test('recusa id, tamanho, dados e quantidade de argumentos invalidos', () => {
  const casos: [Parameters<typeof validar>[0], unknown[], RegExp][] = [
    ['pty-abrir', ['../x', 80, 24], /id de sessao invalido/],
    ['pty-abrir', [42, 80, 24], /id de sessao invalido/],
    ['pty-abrir', ['p1', 0, 24], /cols invalido/],
    ['pty-abrir', ['p1', 80.5, 24], /cols invalido/],
    ['pty-abrir', ['p1', 80, 5000], /rows invalido/],
    ['pty-abrir', ['p1', 80], /esperava 3 argumentos/],
    ['pty-escrever', ['p1', { a: 1 }], /dados para o PTY invalidos/],
    ['pty-escrever', ['p1', 'x'.repeat(8 * 1024 * 1024 + 1)], /dados para o PTY invalidos/],
    ['pty-redimensionar', ['p1', -1, 10], /cols invalido/],
    ['missao-abrir', ['minha missao'], /missao invalida/],
    ['missao-abrir', [], /esperava 1 argumentos/],
    ['missao-criar', ['  ', ''], /nome de missao invalido/],
    ['missao-criar', ['a\nb', ''], /nome de missao invalido/],
    ['missao-criar', ['x'.repeat(201), ''], /nome de missao invalido/],
    ['missao-criar', ['ok', 7], /objetivo invalido/],
    ['missao-criar-time', [1, 'ok', ''], /esperava 4 argumentos/],
    ['missao-criar-time', [0, 'ok', '', TIME], /n invalido/],
    ['missao-criar-time', [1, 'a\nb', '', TIME], /nome de missao invalido/],
    ['missao-criar-time', [1, 'ok', 7, TIME], /objetivo invalido/],
    ...[null, { ...TIME, chave: '..\\x' }, { ...TIME, versao: '' }, { ...TIME, membros: [{ nome: 'a' }] }].map(
      (t): [Parameters<typeof validar>[0], unknown[], RegExp] => [
        'missao-criar-time',
        [1, 'ok', 'x', t],
        /time da missao invalido/,
      ],
    ),
    ['missao-arquivar', ['minha missao', true], /missao invalida/],
    ['missao-arquivar', ['M1', 'sim'], /arquivar invalido/],
    ['missao-arquivar', ['M1'], /esperava 2 argumentos/],
    ['agente-reabrir', ['../x'], /id de sessao invalido/],
    ['agente-reabrir', ['ab-2', true], /esperava 1/],
    ['agente-fechar', ['../x'], /id de sessao invalido/],
    ['agente-fechar', [], /esperava 1 argumentos/],
    ['agente-abrir-agora', ['../x'], /id de sessao invalido/],
    ['agente-abrir-agora', [], /esperava 1 argumentos/],
    ['sessao-recomecar', ['../x'], /id de sessao invalido/],
    ['sessao-recomecar', [], /esperava 1 argumentos/],
    ['conversa-copiar', ['../x', true], /id de sessao invalido/],
    ['conversa-copiar', ['abcd-3', 'sim'], /ferramentas invalido/],
    ['falha-tentar', [''], /chave de falha invalida/],
    ['falha-tentar', [7], /chave de falha invalida/],
    ['falha-fechar', ['x'.repeat(211)], /chave de falha invalida/],
    ['config-ler', [1], /esperava 0 argumentos/],
    ['config-mudar', [], /esperava 1 argumentos/],
    ['config-mudar', [null], /configuracao invalida/],
    ['config-mudar', [[true]], /configuracao invalida/],
    ['config-mudar', [{ bypass_orquestrador: 'sim' }], /configuracao invalida: bypass_orquestrador/],
    ['config-mudar', [{ outro: true }], /configuracao invalida: outro/],
    ['config-mudar', [{ constructor: true }], /configuracao invalida: constructor/],
    ['config-mudar', [{ pergunta_prazo_ligado: 1 }], /configuracao invalida: pergunta_prazo_ligado/],
    ['config-mudar', [{ limite_continuar: 'sim' }], /configuracao invalida: limite_continuar/],
    ['config-mudar', [{ limite_avisar: 0 }], /configuracao invalida: limite_avisar/],
    ['config-mudar', [{ colar_imagem: 'sim' }], /configuracao invalida: colar_imagem/],
    ['config-mudar', [{ ajudante_permissao: true }], /configuracao invalida: ajudante_permissao/],
    ['config-mudar', [{ f5_reorganiza: 'sim' }], /configuracao invalida: f5_reorganiza/],
    ...Object.entries({
      claude_ligado: 1,
      ias_ordem: ['claude', 'claude'],
      claude_permissao: 'auto',
      claude_verbose: null,
      claude_idioma: 'fr',
      claude_compactar: '50k',
      claude_assinar: 'nao',
      claude_barra_5h: 0,
      claude_barra_semana: 0,
      claude_barra_fable: 0,
      claude_ultimo_padrao: 'opus',
    }).map(([nome, v]): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'config-mudar',
      [{ [nome]: v }],
      new RegExp(`configuracao invalida: ${nome}`),
    ]),
    ...Object.entries({
      codex_ligado: 1,
      codex_permissao: 'edicoes', // o Codex não tem
      codex_verbose: null,
      codex_idioma: 'fr',
      codex_compactar: '400k', // passa da janela dele
      codex_rapido: 'sim',
      ajudante_codex: 'sim',
      codex_barra_5h: 0,
      codex_barra_semana: 0,
      codex_ultimo_padrao: 'x',
      antigravity_ligado: 1,
      antigravity_permissao: 'auto',
      antigravity_verbose: null,
      antigravity_barra_5h: 0,
      antigravity_barra_semana: 0,
      antigravity_ultimo_padrao: 'x',
      antigravity_idioma: 'pt', // nem o Antigravity
    }).map(([nome, v]): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'config-mudar',
      [{ [nome]: v }],
      new RegExp(`configuracao invalida: ${nome}`),
    ]),
    ...['codex', 'antigravity'].flatMap((ia): [Parameters<typeof validar>[0], unknown[], RegExp][] => [
      ['config-mudar', [{ [`${ia}_teto_5h_pct`]: 49 }], /o teto das 5 horas vai de 50%/],
      ['config-mudar', [{ [`${ia}_teto_semana_pct`]: 101 }], /o teto da semana vai de 50%/],
      ['config-mudar', [{ [`${ia}_modelos`]: { lista: [] } }], /muda pela página do/],
      ['ia-claude', [1, { ia, tipo: 'adicionar-modelo', id: 'x' }], /não há no/],
    ]),
    ['ia-claude', [1, { ia: 'antigravity', tipo: 'diagnostico' }], /não há no antigravity/],
    ['ia-claude', [1, { ia: 'gemini', tipo: 'conta' }], /invalido/],
    ['ia-claude', [1, { ia: null, tipo: 'conta' }], /invalido/],
    ['config-mudar', [{ ias_ordem: ['gemini'] }], /ias_ordem/],
    ['config-mudar', [{ claude_modelos: { lista: [] } }], /muda pela página do Claude/],
    ['ia-claude', [{ tipo: 'atualizar' }], /esperava 2 argumentos/],
    ['ia-claude', [0, { tipo: 'atualizar' }], /n invalido/],
    ...[
      null,
      { tipo: 'outro' },
      { tipo: 'versao' },
      { tipo: ['conta'] },
      { tipo: 'adicionar-modelo', id: 7 },
      { tipo: 'modelos' },
      { tipo: 'modelos', mudanca: { lista: [] } },
      { tipo: 'modelos', mudanca: { ordem: [1] } },
      { tipo: 'modelos', mudanca: { fora: 'sim' } },
      { tipo: 'modelos', mudanca: { constructor: 'x' } },
    ].map((v): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'ia-claude',
      [1, v],
      /pagina de uma IA invalido/,
    ]),
    ...[true, null, ['C:\\p'], { p: true }, { 'C:\\p': 1 }].map(
      (v): [Parameters<typeof validar>[0], unknown[], RegExp] => [
        'config-mudar',
        [{ arquivo_manda: v }],
        /configuracao invalida: a escolha por projeto/,
      ],
    ),
    ['tela-reorganizar', [1], /tela-reorganizar/],
    ['imagens-guardar', ['../x', [{ nome: 'a', dados: new Uint8Array(1) }]], /id de sessao invalido/],
    ['imagens-guardar', ['v1', [{ nome: 'a', dados: 'C:\\x.png' }]], /imagens invalidas/],
    ...['mapa', '', null, ['conversa']].map((v): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'config-mudar',
      [{ abrir_missao_em: v }],
      /configuracao invalida: abrir_missao_em/,
    ]),
    ...[9, 86401, 10.5, '60', null].map((v): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'config-mudar',
      [{ pergunta_prazo_s: v }],
      /de 10 segundos a 24 horas/,
    ]),
    ['config-mudar', [{ fila_ligada: 'sim' }], /configuracao invalida: fila_ligada/],
    ...(
      [
        ['fila_memoria_pct', [4, 51, 10.5, '10'], /vai de 5% a 50%/],
        ['fila_processador_pct', [49, 101, null], /vai de 50% a 100%/],
        ['fila_aviso_s', [59, 86401, 60.5], /de 1 minuto a 24 horas/],
      ] as const
    ).flatMap(([nome, ruins, erro]) =>
      ruins.map((v): [Parameters<typeof validar>[0], unknown[], RegExp] => ['config-mudar', [{ [nome]: v }], erro]),
    ),
    ['janela-cores', ['#000000'], /esperava 2 argumentos/],
    ['janela-cores', ['#000', '#000000'], /cor invalida/],
    ['janela-cores', ['#000000', 'red'], /cor invalida/],
    ['janela-cores', ['#000000', '#00000080'], /cor invalida/],
    ['janela-cores', [0, '#000000'], /cor invalida/],
  ];
  for (const [canal, args, erro] of casos)
    assert.throws(() => validar(canal, args), erro, `${canal} ${String(args[0])}`);
});

test('avulso: so tipo e effort da lista, modelo sem virar opcao, nada de comando ou caminho', () => {
  const p = { tipo: 'claude', modelo: 'claude-opus-5-6[1m]', effort: 'xhigh', missao: 'M1' };
  assert.deepEqual(validar('avulso-abrir', [p]), [p]);
  const vazio = { tipo: 'terminal', modelo: '', effort: '', missao: '' };
  assert.deepEqual(validar('avulso-abrir', [vazio]), [vazio]);
  const codex = { tipo: 'codex', modelo: 'gpt-9', effort: 'persistent', missao: '' };
  assert.deepEqual(validar('avulso-abrir', [codex]), [codex]);
  assert.throws(() => validar('avulso-abrir', [{ ...p, effort: 'ultra' }]), /effort invalido/);
  for (const pedido of [
    { ia: 'codex', tipo: 'conta' },
    { ia: 'antigravity', tipo: 'versao', checar: true },
    { tipo: 'conta' },
  ])
    assert.deepEqual(validar('ia-claude', [1, pedido]), [1, pedido]); // sem ia, o Claude: a tela antiga
  // o menu oferece "nenhum" no Antigravity: passa daqui, e quem recusa, com uma frase, é o servidor
  const nenhum = { tipo: 'antigravity', modelo: '', effort: 'none', missao: '' };
  assert.deepEqual(validar('avulso-abrir', [nenhum]), [nenhum]);
  assert.throws(() => validar('avulso-abrir', [{ ...p, effort: 'none' }]), /effort invalido/);
  assert.deepEqual(validar('avulso-fechar', ['v12']), ['v12']);
  assert.deepEqual(validar('ias-ler', []), []);
  const hostis: [object, RegExp][] = [
    [{ tipo: 'cmd' }, /tipo de avulso invalido/],
    [{ tipo: 'constructor' }, /tipo de avulso invalido/],
    [{ tipo: ['claude'] }, /tipo de avulso invalido/],
    ...['--dangerously-skip-permissions', '-m', 'a b', 'a"&calc', 'a\n', 'x'.repeat(101), 7].map(
      (modelo): [object, RegExp] => [{ modelo }, /modelo invalido/],
    ),
    ...['ultra', '--help', 'HIGH', null].map((effort): [object, RegExp] => [{ effort }, /effort invalido/]),
    [{ missao: 'minha' }, /missao invalida/],
    [{ comando: 'calc.exe' }, /campo comando/],
  ];
  for (const [troca, erro] of hostis) assert.throws(() => validar('avulso-abrir', [{ ...p, ...troca }]), erro);
  assert.throws(() => validar('avulso-abrir', [null]), /pedido de avulso invalido/);
  for (const i of ['p1', 'abcd-3', 'v', '../v1'])
    assert.throws(() => validar('avulso-fechar', [i]), /id de avulso invalido/);
});

test('conversa: posição, partes e nome validados, sem repetir o texto do dono no erro', () => {
  const partes = [{ texto: 'veja\n' }, { texto: 'log', colado: true }];
  assert.deepEqual(validar('conversa-enviar', [7, 'ab-1', partes]), [7, 'ab-1', partes]);
  assert.deepEqual(validar('conversa-ver', ['ab-1']), ['ab-1']);
  assert.deepEqual(validar('conversa-antes', ['ab-1', '5f1c-2:319']), ['ab-1', '5f1c-2:319']);
  assert.deepEqual(validar('conversa-fechar', []), []);
  assert.deepEqual(validar('conversa-rascunho', ['M1', true]), ['M1', true]);
  assert.throws(() => validar('conversa-rascunho', ['M1', 'texto do dono']), /verdadeiro ou falso/);
  assert.throws(() => validar('conversa-rascunho', ['../x', true]));
  assert.deepEqual(validar('conversa-interromper', ['ab-1']), ['ab-1']);
  assert.deepEqual(validar('missao-renomear', ['M1', ' Tela ']), ['M1', 'Tela']);
  assert.throws(() => validar('conversa-antes', ['ab-1', 'a&b=c']), /posicao da conversa invalida/);
  assert.throws(() => validar('conversa-antes', ['ab-1', '']), /posicao da conversa invalida/);
  assert.throws(() => validar('conversa-ver', ['../x']), /id de sessao invalido/);
  assert.throws(() => validar('missao-renomear', ['x', 'Tela']), /missao invalida/);
  assert.throws(() => validar('missao-renomear', ['M1', 'a\nb']), /nome de missao invalido/);
  for (const a of [
    [1, 'ab-1', 'segredo'],
    [1, 'ab-1', []],
    [1, 'ab-1', [{ texto: 7 }]],
    [1, 'ab-1', [{ texto: 'segredo', colado: 'sim' }]],
    [1, 'ab-1', [{ texto: 'a', segredo: 1 }]],
    [1, 'ab-1', [null]],
    [1, 'ab-1', [{ texto: 'segredo'.repeat(200000) }]],
    [1, 'segredo com espaço', partes],
    ['segredo', 'ab-1', partes],
    [0, 'ab-1', partes],
  ])
    assert.throws(
      () => validar('conversa-enviar', a),
      (e: Error) => /^conversa-enviar: esperava/.test(e.message) && !e.message.includes('segredo'),
    );
});
