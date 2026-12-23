// Imagem colada ou arrastada num terminal: manda os bytes ao lado principal, que guarda, e cola o caminho que ele devolve.
// Script comum (sem import), depois de config.js e antes de terminal.js.

type OpcaoColar = import('../comum/config').Config['colar_imagem'];

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a renderer.js
const Imagens = {
  criar(
    ponte: import('../comum/ipc').Ponte,
    abas: Map<string, Aba>,
    avisar: (mensagem: string, ms?: number, tom?: 'erro' | '') => void,
  ) {
    const REABRIR = 'Para guardar imagens, feche e abra o compasso.';
    // os limites de comum/imagens.ts; vai um a mais, e quem recusa e explica é o lado principal
    const MAX_IMAGENS = 10;
    const MAX_BYTES = 20 * 1024 * 1024;
    let opcao: OpcaoColar; // undefined: servidor antigo, ou app sem ele
    ponte.aoConfig(c => (opcao = c?.colar_imagem));

    const prazos = new Map<string, ReturnType<typeof setTimeout>>();
    ponte.aoImagens?.((id, textos, erro) => {
      clearTimeout(prazos.get(id));
      // paste() e não escrever(): marca como colado, e num menu aberto não vira tecla
      for (const t of textos) abas.get(id)?.term.paste(t);
      if (erro) avisar(erro, 8000, 'erro');
    });

    async function mandar(id: string, arquivos: File[]) {
      if (abas.get(id)?.saiu !== null)
        return avisar('Este terminal já fechou: a imagem não foi guardada.', 8000, 'erro');
      const imagens = await Promise.all(
        arquivos.slice(0, MAX_IMAGENS + 1).map(async f => ({
          nome: f.name.slice(0, 1000),
          // pasta ou arquivo que sumiu não se lê: vazio, sai como "não é uma imagem"
          dados: new Uint8Array(
            await f
              .slice(0, MAX_BYTES + 1)
              .arrayBuffer()
              .catch(() => new ArrayBuffer(0)),
          ),
        })),
      );
      clearTimeout(prazos.get(id));
      // lado principal antigo não conhece o pedido: nada responde
      prazos.set(
        id,
        setTimeout(() => avisar(REABRIR, 8000, 'erro'), 20000),
      );
      ponte.guardarImagens!(id, imagens);
    }

    return {
      /** false: quem lê a área de transferência é o programa do terminal. */
      colar(id: string, arquivos: File[]): boolean {
        if (opcao !== 'arquivo' || !ponte.guardarImagens || !arquivos.length) return false;
        void mandar(id, arquivos);
        return true;
      },
      /** Arrastar guarda nas duas opções: não há área de transferência para o programa ler. */
      aceitar(id: string, el: HTMLElement) {
        const temArquivo = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
        el.addEventListener('dragover', e => {
          if (!temArquivo(e)) return;
          e.preventDefault(); // sem isto o navegador não entrega o drop
          e.dataTransfer!.dropEffect = 'copy';
        });
        el.addEventListener('drop', e => {
          if (!temArquivo(e)) return;
          e.preventDefault();
          abas.get(id)?.term.focus();
          const arquivos = [...e.dataTransfer!.files];
          if (!opcao || !ponte.guardarImagens) return avisar(REABRIR, 8000, 'erro');
          if (arquivos.length) void mandar(id, arquivos);
        });
      },
    };
  },
};
