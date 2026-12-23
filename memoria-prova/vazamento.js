// Nada do que as ferramentas mostram pode ficar na memória: marcas únicas em arquivo lido, saída de comando (que dá certo, que
// falha e em segundo plano), arquivo citado com @ e comando !; o "modelo" ainda as repete nas respostas e no resumo do /compact.
// O projeto tem um .ai-memory.toml que pede a importação da transcrição. A proteção contra ela depende de um efeito do
// ai-memory que não é promessa dele: rode a cada troca de versão. SEM_LINHAGEM=1 a tira, para ver a busca achar.
const fs = require('fs'),
  path = require('path'),
  zlib = require('zlib');
(async () => {
  const t = await require('./lab')('vazamento');
  await t.fim(async () => {
    await t.subir();
    const pasta = t.projeto('Loja nova');
    t.gitInit(pasta);
    const m = n => 'MARCA' + n + Math.random().toString(36).slice(2, 10),
      marcas = {};
    const arq = nome => {
      marcas[nome] = m(nome);
      return t.gravar(path.join(pasta, nome + '.txt'), marcas[nome] + '\n');
    };
    t.gravar(path.join(pasta, '.ai-memory.toml'), '[workstream]\nattach_direct_launches = true\n');
    const lido = arq('LIDO'),
      comando = arq('COMANDO'),
      falha = arq('FALHA'),
      fundo = arq('FUNDO');
    arq('CITADO');
    arq('SHELL');
    const orig = t.rodar;
    if (process.env.SEM_LINHAGEM)
      t.rodar = (r, p, w, a, c) =>
        orig(r, p, w, a, { ...c, env: c.env.filter(e => !e.startsWith('AI_MEMORY_LINEAGE')) });
    const o = await t.orq('orq', pasta);
    const cat = f => ({ command: `cat "${path.basename(f)}"`, description: 'mostrar' });
    t.prova('leu o arquivo', (await o.usar('Read', { file_path: lido })).includes(marcas.LIDO));
    t.prova('rodou o comando', (await o.usar('Bash', cat(comando))).includes(marcas.COMANDO));
    t.prova(
      'comando que falha',
      (await o.usar('Bash', { command: cat(falha).command + '; exit 3', description: 'falhar' })).includes(
        marcas.FALHA,
      ),
    );
    let n = t.api.pedidos.length;
    await o.usar('Bash', {
      command: `sleep 2; cat FUNDO.txt`,
      description: 'em segundo plano',
      run_in_background: true,
    });
    const acorda = await t.ate(
      'o aviso do segundo plano',
      () => t.api.pedidos.slice(n).find(x => /<task-notification>/.test(x.dito)),
      15000,
    );
    if (acorda) t.log('aviso do segundo plano:', acorda.dito.slice(0, 500).replace(/\s+/g, ' '));
    // o orquestrador abre sem subagente (comando.go). Se voltar a ter, ponha aqui a marca numa nota que ele leia: a
    // resposta dele chega como se fosse um pedido, e já foi gravada assim
    t.prova(
      'o orquestrador segue sem subagente',
      /No such tool|denied|not available/i.test(await o.usar('Agent', { description: 'x', prompt: 'x' })),
    );
    await t.dormir(1000);
    n = t.api.pedidos.length;
    await o.digitar('CONTROLEPEDIDO veja @CITADO.txt ');
    t.prova(
      'o arquivo citado com @ chegou ao modelo',
      !!(await t.ate('@', () =>
        t.api.pedidos.slice(n).find(x => JSON.stringify(x.corpo.messages).includes(marcas.CITADO)),
      )),
    );
    await t.dormir(1500);
    o.p.write('!');
    await t.dormir(300);
    o.p.write('cat SHELL.txt');
    await t.dormir(300);
    o.p.write('\r');
    t.prova('o ! rodou', !!(await t.ate('!', () => o.tela().includes(marcas.SHELL), 10000)));
    await t.dormir(1500);
    o.p.write('\x1b');
    await t.dormir(500);
    n = t.api.pedidos.length;
    await o.digitar('/compact');
    const compactou = await t.ate('compactar', () => /Compacted|compacted/.test(o.tela()), 10000);
    if (!t.prova('compactou', !!compactou)) console.log(o.tela().split('\n').slice(-22).join('\n'));
    await t.dormir(2500);
    n = t.api.pedidos.length;
    await o.digitar('reload context e siga');
    const recap = await t.ate('o pedido depois de compactar', () =>
      t.api.pedidos
        .slice(n)
        .find(x => x.principal && JSON.stringify(x.corpo.messages).includes('reload context e siga')),
    );
    const msgs = JSON.stringify(recap?.corpo.messages ?? '');
    t.prova(
      'a retomada depois de compactar chega',
      /ai-memory: (post-compaction anchor|compaction recap)/i.test(msgs),
      JSON.stringify(msgs.match(/ai-memory: (post-compaction anchor|compaction recap)[^"]{0,200}/gi)),
    );
    await t.dormir(1000);
    await o.digitar('DEMORE por favor');
    await t.ate('o pedido que demora', () => t.api.demorando, 10000);
    await t.dormir(500);
    o.p.write('\x1b');
    await t.dormir(1500);
    await o.matar();
    await t.ate(
      'a página da conversa',
      () => t.paginas().some(p => /^sessions\//.test(p.pagina) && p.texto.includes('CONTROLEPEDIDO')),
      15000,
    );
    await t.dormir(2500);
    // a busca: todos os arquivos (banco, logs, filas), os objetos do Git e as cópias descompactados
    let presos;
    const achar = () => {
      const onde = {},
        dirs = [t.dados, t.dados + '-copias'];
      let arquivos = 0;
      const anda = d => {
        if (fs.existsSync(d))
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) {
              anda(f);
              continue;
            }
            arquivos++;
            let b;
            try {
              b = fs.readFileSync(f);
            } catch (e) {
              (presos ??= new Set()).add(e.code + ' ' + path.relative(t.dados, f));
              continue;
            }
            const partes = [b];
            try {
              partes.push(zlib.inflateSync(b));
            } catch {}
            try {
              partes.push(zlib.gunzipSync(b));
            } catch {}
            for (const [k, v] of [...Object.entries(marcas), ['CONTROLE', 'CONTROLEPEDIDO']])
              if (partes.some(p => p.includes(v) || p.includes(Buffer.from(v, 'utf16le'))))
                (onde[k] ??= []).push(path.relative(path.dirname(t.dados), f));
          }
      };
      dirs.forEach(anda);
      return { arquivos, onde };
    };
    const ver = quando => {
      const { arquivos, onde } = achar(),
        { CONTROLE, ...vazou } = onde;
      t.prova(
        quando + ': nenhuma marca em ' + arquivos + ' arquivos',
        !Object.keys(vazou).length,
        JSON.stringify(vazou),
      );
      t.prova(quando + ': o controle (o pedido digitado) é achado', !!CONTROLE?.length, JSON.stringify(CONTROLE));
    };
    ver('aberta');
    t.log('observações:', JSON.stringify(t.banco('select kind, count(*) n from observations group by kind')));
    for (const l of t.banco(
      "select kind, title, substr(body,1,900) b from observations where kind not in ('session-start') order by rowid",
    ))
      t.log('  ', l.kind, '|', l.title, '|', String(l.b).replace(/\s+/g, ' '));
    t.prova(
      'o Esc é gravado como fim do turno',
      t.banco("select 1 from observations where title='interrupt'").length === 1,
    );
    await t.config({ memoria_ligada: false });
    await t.ate('fechar', () => !t.aberta(), 8000);
    ver('fechada');
    t.log('não deu para ler com ela aberta:', [...(presos ?? [])].join(', ') || 'nada');
  });
})();
