// Um projeto do começo ao fim: consulta, escrita, c-delegate, c-continue, avisos, /clear, fechar, conversa nova.
const fs = require('fs'),
  path = require('path');
(async () => {
  const t = await require('./lab')('fluxo');
  await t.fim(async () => {
    await t.subir();
    const pasta = t.projeto(path.join('a', 'Aplicação da loja 文')),
      M = 'mcp__ai-memory__memory_',
      C = 'mcp__compasso-dev__';
    const o = await t.orq('orq', pasta),
      E = { workspace: 'default', project: o.slug };
    t.log(
      'orquestrador: servidor',
      o.servidor,
      'ms (memória fria), claude até o 1º pedido',
      o.abrir,
      'ms; projeto',
      o.slug,
      JSON.stringify(await t.memoria(o.ws)),
    );
    t.prova(
      'o texto do orquestrador chega ao modelo com o nome do projeto',
      o.primeiro.sistema.includes(`project=\\\\\\"${o.slug}`) ||
        (o.primeiro.sistema.includes(o.slug) && o.primeiro.sistema.includes('Memória entre conversas')),
    );
    t.prova('orquestrador consulta', /"?hits"?/.test(await o.usar(M + 'query', { query: 'ornitorrinco', ...E })));
    const esc = await o.usar(M + 'write_page', {
      path: 'decisions/frete.md',
      body: '# Frete\nO frete ornitorrinco é grátis acima de 200.',
      ...E,
    });
    t.prova(
      'orquestrador grava',
      t.paginas().some(p => p.projeto === o.slug && p.pagina === 'decisions/frete.md'),
      esc.slice(0, 90).replace(/\s+/g, ' '),
    );

    const id = /id: (\S+)/.exec(await o.usar(C + 'c-prepare-task', { pedido: 'Conferir o frete' }))[1];
    await o.usar(C + 'c-delegate', { id, task: '# ' + id, cli: 'claude', modelo: 'haiku', effort: 'low' });
    const ev = await t.ate('o pedido de abrir o ajudante', () => t.abrir.find(e => e.comando));
    const a = await t.rodar('aj', pasta, ev.ws, ev.agente, ev.comando);
    t.log('ajudante: claude até o 1º pedido', a.abrir, 'ms');
    let n = t.api.pedidos.length;
    t.api.projeto = o.slug;
    const cont = o.usar(C + 'c-continue', { id, recado: 'PROCURE-O-FRETE' });
    const acordou = await t.ate('o c-continue acordar o ajudante', () =>
      t.api.pedidos.slice(n).find(x => x.resultados.length && x.resultados.join().includes('decisions/frete.md')),
    );
    t.prova('c-continue acorda com os hooks novos, e o ajudante consulta e acha', !!acordou);
    t.prova('resposta do c-continue', /voltou a trabalhar/.test(await cont));
    t.prova('c-my-task diz o projeto da memória', (await a.usar(C + 'c-my-task', {})).includes(`project="${o.slug}"`));
    const neg = await a.usar(M + 'write_page', { path: 'decisions/do-ajudante.md', body: '# x', ...E });
    t.prova(
      'ajudante não grava',
      /No such tool|denied/i.test(neg) && !t.paginas().some(p => /do-ajudante/.test(p.pagina)),
      neg.slice(0, 90),
    );
    n = t.api.pedidos.length;
    await a.usar(C + 'c-deliver', { estado: 'done', resumo: 'conferi o frete', nao_conferi: 'nada' });
    t.prova(
      'o aviso da entrega acorda o orquestrador',
      !!(await t.ate(
        'o aviso',
        () => t.api.pedidos.slice(n).find(x => x.sistema.includes('ORQUESTRADOR') && /conferi o frete/.test(x.dito)),
        20000,
      )),
    );
    await t.dormir(1000);
    await o.usar(C + 'c-close', { id });

    const sessoes = () => t.paginas().filter(p => /^sessions\//.test(p.pagina));
    const antes = sessoes().length;
    await o.digitar('/clear');
    await t.ate('a página da conversa antes do /clear', () => sessoes().length === antes + 1);
    t.prova(
      '/clear cria a página da conversa velha',
      sessoes().length === 1 && sessoes()[0].texto.includes('ref'),
      'antes ' + antes,
    );
    await t.dormir(1500);
    await o.usar(M + 'query', { query: 'girafa listrada', ...E });
    await a.matar();
    const de = Date.now();
    await o.matar();
    await t.ate('a página da conversa atual', () => sessoes().length === 2);
    t.prova(
      'fechar cria a página da conversa atual, no projeto certo',
      sessoes().every(p => p.projeto === o.slug) && sessoes().some(p => p.texto.includes('girafa')),
      Date.now() - de + ' ms depois de matar',
    );
    t.prova('nenhuma página do ajudante', !sessoes().some(p => /Voce e o A1/.test(p.texto)));

    const o2 = await t.orq('orq2', pasta, { do_zero: true });
    t.prova(
      'conversa nova acha o que a anterior gravou',
      (await o2.usar(M + 'query', { query: 'ornitorrinco', ...E })).includes('decisions/frete.md'),
    );
    await o2.matar();
    await t.ate('a terceira página', () => sessoes().length === 3);
    const o3 = await t.orq('orq3', pasta, {}).catch(e => (t.log(e.message), null));
    if (o3?.primeiro) t.log('a retomada veio com pergunta');
    await o3?.matar();
    t.log(
      'projetos na memória:',
      t
        .banco('select name from projects')
        .map(p => p.name)
        .join(' '),
    );
    t.prova(
      'só o projeto certo existe',
      t.banco('select name from projects').every(p => p.name === o.slug || /^(_global|default|scratch)$/.test(p.name)),
    );

    // recarga, com a memória aberta
    const pid = t.aberta().pid;
    await t.chamar('/interno/recarregar', {});
    await t.dormir(2500);
    t.prova('a recarga mantém a memória', t.aberta()?.pid === pid && (await t.memoria()).modo === 'nossa');
  });
})();
