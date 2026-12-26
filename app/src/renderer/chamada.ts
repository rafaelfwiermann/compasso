// "Precisa de você" na barra: quantos esperam e a pergunta do próximo, que é para onde o clique vai; a agulha da marca
// aponta junto (bussola.ts). Script comum (sem import), depois de bussola.js e antes de renderer.js.

interface TelaChamada {
  aSeguir(): ReturnType<typeof proximoQuePrecisa>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro' | 'aVista'>;
  /** Há algo na frente do terminal dele (as Configurações, um arquivo): a agulha aponta para a barra. */
  coberto(id: string): boolean;
  ir(missao: string, id: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
const Chamada = {
  /** Devolve o desenhar. */
  criar({ aSeguir, paineis, coberto, ir }: TelaChamada): () => void {
    const chamada = document.getElementById('chamada')!;
    const bussola = Bussola.criar(document.getElementById('marca')!, chamada, document.getElementById('paineis')!);
    chamada.onclick = () => {
      const p = aSeguir();
      if (p) ir(p.missao.codigo, p.a.id);
    };
    return () => {
      const p = aSeguir();
      chamada.hidden = !p;
      bussola.apontar(p && !coberto(p.primeiro.id) ? paineis.quadro(p.primeiro.id) : null);
      if (!p) return;
      const onde = p.missao.codigo === paineis.aVista() ? '' : ` em ${p.missao.nome}`;
      const pergunta = p.a.pergunta || nomeAgente(p.a);
      const quantos = novo('b', '');
      const total = `${p.total} ${p.total > 1 ? 'precisam' : 'precisa'} de você`;
      // o resto do texto cede o lugar ao nome das abas na janela estreita (config.css)
      const resto = novo('span', 'chamada-resto', total.slice(String(p.total).length));
      quantos.append(icone('precisa', 12), String(p.total), resto);
      chamada.replaceChildren(quantos, novo('span', '', `${p.a.codigo}${onde}: ${pergunta}`));
      chamada.title = `${p.total > 1 ? 'Ir para o próximo' : 'Ir para ele'}: ${pergunta}`;
      chamada.setAttribute('aria-label', `${total}. ${chamada.title}`);
    };
  },
};
