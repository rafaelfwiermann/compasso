// A pergunta antes de fechar o app. Quem conta, escreve e fecha é o main/saida.ts; aqui só se mostra e responde. Script
// comum (sem import), depois de pecas.js; vale na tela do projeto e em "Vamos começar".

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js e o primeira.js
const Saida = {
  ouvir(ponte: Pick<import('../comum/ipc').Ponte, 'saida' | 'aoSaida'>) {
    let aberta: HTMLDialogElement | null = null;
    ponte.aoSaida?.(aviso => {
      if (!aviso) return aberta?.close();
      ponte.saida?.('vista');
      if (aberta) return void (aberta.querySelector('.p-janela-corpo p')!.textContent = aviso.texto);
      let resposta: import('../comum/ipc').PassoSaida = 'cancelar';
      aberta = Pecas.confirmar(aviso.titulo, aviso.texto, 'Fechar', () => (resposta = 'fechar'));
      aberta.addEventListener('close', () => {
        aberta = null;
        ponte.saida?.(resposta);
      });
    });
  },
};
