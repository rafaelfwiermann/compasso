// O recado entre conversas (à mão e automático), a retomada, as preferências entre projetos e as skills, com duas missões abertas.
const fs = require('fs'),
  path = require('path');
(async () => {
  const t = await require('./lab')('recado');
  await t.fim(async () => {
    await t.subir();
    const M = 'mcp__ai-memory__memory_',
      C = 'mcp__compasso-dev__',
      pasta = t.projeto(path.join('a', 'Loja')),
      outra = t.projeto(path.join('b', 'Oficina'));
    t.gravar(path.join(pasta, 'CLAUDE.md'), '# da pessoa\n');
    const inicio = s => JSON.stringify(s.primeiro.corpo.messages) + s.primeiro.sistema;
    const aviso = s => /a pending handoff `([0-9a-f-]+)`/.exec(inicio(s))?.[1];
    const estados = () => t.banco('select summary, state, manual, lineage from handoffs order by created_at');
    const m1 = await t.orq('m1a', pasta),
      E = { workspace: 'default', project: m1.slug };
    t.prova('primeira conversa: sem aviso de recado', !aviso(m1));
    // cada skill carrega, e as que ficaram de fora não
    for (const s of ['retrieval', 'durable-pages', 'handoff', 'messaging', 'learning-maintenance']) {
      const n = t.api.pedidos.length;
      await m1.usar('Skill', { skill: 'memoria:ai-memory-' + s });
      t.prova(
        'skill ' + s + ' carrega',
        JSON.stringify(t.api.pedidos.slice(n).map(x => x.corpo.messages)).includes('ai-memory-managed: routing-skill'),
      );
    }
    t.prova(
      'skill routing-install fora',
      /Unknown skill|not found/i.test(await m1.usar('Skill', { skill: 'memoria:ai-memory-routing-install' })),
    );
    t.prova(
      'ferramenta install_self_routing fora',
      /No such tool|denied/i.test(await m1.usar(M + 'install_self_routing', {})),
    );
    await m1.usar(M + 'write_page', {
      scope: 'profile',
      path: 'tools/pnpm.md',
      body: '# Pnpm\n\nUse pnpm ORNITORRINCO, nunca npm.',
    });
    await m1.usar(M + 'handoff_begin', {
      summary: 'M1: RECADOZEBRA continuar pelo frete',
      next_steps: ['PASSOZEBRA'],
      ...E,
    });
    await m1.digitar('PEDIDO-DA-M1 calcule o frete');
    await t.dormir(1500);
    // outra missão abre com a M1 aberta: o recado à mão é só anunciado, sem o texto, e nada da M1 entra na conversa
    const m2 = await t.orq('m2', pasta, { missao: 'Outra' });
    t.prova(
      'missão ao lado: não recebe o texto do recado nem os pedidos da M1',
      !/RECADOZEBRA|PASSOZEBRA|PEDIDO-DA-M1/.test(inicio(m2)),
      'aviso ' + aviso(m2),
    );
    t.prova(
      'e não o gasta',
      estados().some(h => /RECADOZEBRA/.test(h.summary) && h.state === 'open'),
    );
    // o ajudante vê a lista, mas não aceita
    const id = /id: (\S+)/.exec(await m1.usar(C + 'c-prepare-task', { pedido: 'Conferir o frete' }))[1];
    await m1.usar(C + 'c-delegate', { id, task: '# ' + id, cli: 'claude', modelo: 'haiku', effort: 'low' });
    const ev = await t.ate('abrir o ajudante', () => t.abrir.find(e => e.comando)),
      a = await t.rodar('aj', pasta, ev.ws, ev.agente, ev.comando);
    t.prova('ajudante: a abertura não fala do recado', !/pending handoff|RECADOZEBRA/.test(inicio(a)));
    for (const f of ['handoff_accept', 'handoff_begin', 'handoff_cancel'])
      t.prova(
        'ajudante não tem ' + f,
        /No such tool|denied/i.test(
          await a.usar(M + f, f === 'handoff_begin' ? { summary: 'x', ...E } : { ...E, handoff_id: aviso(m2) }),
        ),
      );
    t.prova(
      'e ele continua aberto',
      estados().some(h => /RECADOZEBRA/.test(h.summary) && h.state === 'open'),
    );
    await a.matar();
    await m1.matar();
    await t.ate('o recado automático da M1', () => estados().some(h => !h.manual && h.lineage === 'M1'), 15000);
    // a conversa seguinte da M1: avisada, lê, aceita uma vez
    const m1b = await t.orq('m1b', pasta, { missao: 'M1', do_zero: true }),
      idr = aviso(m1b);
    t.prova(
      'a conversa seguinte é avisada',
      !!idr,
      (/[^\\]{0,20}a pending handoff[^\\]*/.exec(inicio(m1b)) ?? [''])[0],
    );
    t.prova(
      'a lista mostra o texto sem gastar',
      (await m1b.usar(M + 'handoff_list', E)).includes('RECADOZEBRA') &&
        estados().some(h => /RECADOZEBRA/.test(h.summary) && h.state === 'open'),
    );
    t.prova(
      'aceita e recebe',
      /RECADOZEBRA[\s\S]*PASSOZEBRA/.test(await m1b.usar(M + 'handoff_accept', { ...E, handoff_id: idr })),
    );
    const segunda = await m1b.usar(M + 'handoff_accept', { ...E, handoff_id: idr });
    t.prova('a segunda vez não vem', !/RECADOZEBRA/.test(segunda), segunda.replace(/\s+/g, ' ').slice(0, 120));
    t.log('recados:', JSON.stringify(estados().map(h => ({ ...h, summary: h.summary.slice(0, 90) }))));
    // o automático: só a própria missão o vê
    await m2.matar();
    await t.ate('o recado automático da M2', () => estados().some(h => !h.manual && h.lineage === 'M2'), 15000);
    const autos = Object.fromEntries(
      t
        .banco("select lower(hex(id)) id, lineage from handoffs where manual = 0 and state = 'open'")
        .map(h => [h.lineage, h.id]),
    );
    const m2b = await t.orq('m2b', pasta, { missao: 'M2', do_zero: true });
    t.prova(
      'M2 reaberta só é avisada do automático dela',
      aviso(m2b)?.replace(/-/g, '') === autos.M2,
      JSON.stringify(autos),
    );
    t.prova('e nada da M1 entra', !/RECADOZEBRA|PEDIDO-DA-M1/.test(inicio(m2b)));
    const o = await t.orq('oficina', outra);
    t.prova('a preferência gravada na Loja aparece na Oficina', /ORNITORRINCO/.test(inicio(o)));
    t.prova('o recado da Loja não', !aviso(o));
    // /clear: a conversa nova da mesma missão
    await m2b.digitar('PEDIDO-DA-M2 cor da capa');
    await t.dormir(1500);
    let n = t.api.pedidos.length;
    await m2b.digitar('/clear');
    await t.dormir(2500);
    await m2b.digitar('depois do clear');
    const d = await t.ate('o pedido depois do /clear', () =>
      t.api.pedidos.slice(n).find(x => x.dito.includes('depois do clear')),
    );
    t.log(
      '/clear:',
      (
        JSON.stringify(d?.corpo.messages).match(/pending handoff[^\\]{0,80}|recovery snapshot|PEDIDO-DA-M\d/g) ?? [
          'nada da conversa anterior',
        ]
      ).join(' | '),
    );
    t.prova(
      'nada nosso gravado nos arquivos da pessoa',
      fs.readFileSync(path.join(pasta, 'CLAUDE.md'), 'utf8') === '# da pessoa\n' &&
        !fs.existsSync(path.join(pasta, 'AGENTS.md')) &&
        !fs.existsSync(path.join(pasta, '.claude', 'skills')) &&
        !fs.existsSync(path.join(t.casa, '.claude')) &&
        !fs.existsSync(path.join(t.cfg, 'skills')) &&
        !fs.existsSync(path.join(t.cfg, 'CLAUDE.md')) &&
        !/ai-memory/.test(fs.readFileSync(path.join(t.cfg, 'settings.json'), 'utf8')),
    );
  });
})();
