// A pergunta antes de fechar um projeto com alguém no meio de algo. Quem conta, escreve e fecha é o lado principal; aqui só
// se mostra e responde, como no aviso de sair (saida.ts). Script comum (sem import), depois de pecas.js e barra.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js e o home-pagina.js
const FecharProjeto = {
  ouvir(ponte: PonteTela, barra: Pick<ReturnType<typeof Barra.criar>, 'soltar' | 'respondeu'>) {
    type Como = import('../comum/projetos').ComoFechar;
    /** dispensada: quem tirou da tela foi o lado principal, e ele não espera resposta. */
    let aberta: { d: HTMLDialogElement; texto: HTMLElement; ws: string; dispensada: boolean } | null = null;

    ponte.aoFechando?.(aviso => {
      barra.soltar();
      if (!aviso) {
        if (aberta) aberta.dispensada = true;
        return aberta?.d.close();
      }
      if (aberta && !aberta.dispensada) {
        const { d, texto } = aberta;
        aberta.ws = aviso.ws;
        d.querySelector('h2')!.textContent = aviso.titulo;
        texto.textContent = aviso.texto;
        d.querySelector('.perigo')!.textContent = aviso.acao;
        return;
      }
      let como: Como = 'cancelar';
      const texto = Pecas.h('p', null, aviso.texto);
      const d = Pecas.janela(aviso.titulo, texto, [
        { texto: aviso.acao, classe: 'perigo', fazer: () => (como = 'encerrar') },
        { texto: 'Manter trabalhando', fazer: () => (como = 'manter') },
      ]);
      const esta = (aberta = { d, texto, ws: aviso.ws, dispensada: false });
      d.querySelector<HTMLElement>('[data-cancela]')!.focus();
      d.addEventListener('close', () => {
        if (aberta === esta) aberta = null;
        if (!esta.dispensada) ponte.fecharProjeto?.(esta.ws, como);
        barra.respondeu(como === 'cancelar' ? '' : esta.ws, esta.ws);
      });
    });
  },
};
