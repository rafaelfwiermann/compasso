// A pergunta antes de fechar o app. Quem conta, escreve e fecha é o main/saida.ts; aqui só se mostra e responde. Script
// comum (sem import), depois de pecas.js; vale na tela do projeto e em "Vamos começar".

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js e o primeira.js
const Saida = {
  ouvir(ponte: Pick<import('../comum/ipc').Ponte, 'saida' | 'aoSaida'>) {
    let aberta: HTMLDialogElement | null = null;
    ponte.aoSaida?.(aviso => {
      if (!aviso) return aberta?.close();
      ponte.saida?.('vista');
      const acao = aviso.acao ?? 'Fechar';
      if (aberta) {
        aberta.querySelector('.p-janela-corpo p')!.textContent = aviso.texto;
        aberta.querySelector('.p-botao.perigo')!.textContent = acao;
        return;
      }
      let resposta: import('../comum/ipc').PassoSaida = 'cancelar';
      aberta = Pecas.confirmar(aviso.titulo, aviso.texto, acao, () => (resposta = 'fechar'));
      aberta.addEventListener('close', () => {
        aberta = null;
        ponte.saida?.(resposta);
      });
    });
  },
};
