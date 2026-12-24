// PROVISÓRIA: a lista de projetos com botões sem estilo, só para provar o lado principal. Sai, com o home.html, quando a
// Home de verdade chegar (issue #27).
{
  const raiz = document.getElementById('home')!;
  const caixa = (id: string) => raiz.appendChild(Object.assign(document.createElement('div'), { id }));
  const [erro, falhas, abas, projetos, pastaNova, fechando] = 'erro falhas abas projetos pasta-nova fechando'
    .split(' ')
    .map(caixa);
  const texto = (t: string) => Object.assign(document.createElement('p'), { textContent: t });
  const botao = (t: string, onclick: () => void) =>
    Object.assign(document.createElement('button'), { type: 'button', textContent: t, onclick });

  ponte.aoErro(m => erro.replaceChildren(texto(m)));
  ponte.aoFalhas?.(f =>
    falhas.replaceChildren(
      ...f.itens.flatMap(i => [
        texto(`${i.nome}: ${i.motivo}`),
        botao('Tentar de novo', () => ponte.tentarFalha?.(i.chave)),
      ]),
    ),
  );
  ponte.aoAbas?.(l =>
    abas.replaceChildren(
      ...l.flatMap(a => [
        botao(`Ir para ${a.nome}`, () => ponte.irProjeto?.(a.ws)),
        botao(`Fechar ${a.nome}`, () => ponte.fecharProjeto?.(a.ws, 'perguntar')),
      ]),
    ),
  );
  ponte.aoProjetos?.(l =>
    projetos.replaceChildren(
      botao('Abrir pasta', () => ponte.escolherProjeto?.()),
      ...(l ?? []).flatMap(p => [
        texto(
          `${p.nome} | ${p.caminho} | ${p.pasta || JSON.stringify(p.contas)}${p.daUltimaVez ? ' | última vez' : ''}`,
        ),
        botao(`Abrir ${p.nome}`, () => ponte.irProjeto?.(p.ws)),
        botao(`Procurar ${p.nome}`, () => ponte.procurarProjeto?.(p.ws)),
        botao(`Tirar ${p.nome}`, () => ponte.esquecerProjeto?.(p.ws)),
      ]),
    ),
  );
  ponte.aoPastaNova?.(p => {
    if (!p) return pastaNova.replaceChildren();
    const grava = p.grava.map(g => `${g.como} ${g.arquivo}`).join(', ');
    pastaNova.replaceChildren(
      texto(`Pasta nova: ${p.caminho}. Grava: ${grava}`),
      botao('Gravar e abrir', () => ponte.gravarProjeto?.(p.n)),
    );
  });
  ponte.aoFechando?.(a => {
    if (!a) return fechando.replaceChildren();
    fechando.replaceChildren(
      texto(`${a.titulo} ${a.texto}`),
      botao('Cancelar', () => ponte.fecharProjeto?.(a.ws, 'cancelar')),
      botao('Manter trabalhando', () => ponte.fecharProjeto?.(a.ws, 'manter')),
      botao(a.acao, () => ponte.fecharProjeto?.(a.ws, 'encerrar')),
    );
  });
  ponte.aoF5(() => ponte.reorganizarTela());
  Saida.ouvir(ponte);
  ponte.lerProjetos?.();
}
