// O que entra na lateral sem janela por cima: um campo no lugar da linha de uma missão (renomear) e uma nota embaixo dela
// (a pergunta e o desfazer do arquivar). Quem diz o que vai ali é menu-missao.ts e missoes-lista.ts; a lateral só
// redesenha e chama desenhar(). Script comum (sem import), antes de lateral.js; os estilos estão em lateral.css.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o lateral.js
const LateralLugar = {
  criar(refazer: () => void) {
    let campo: { codigo: string; el: HTMLElement } | undefined;
    let nota: { codigo: string; el: HTMLElement; posicao: number } | undefined;
    let ordem: string[] = []; // as missões do último desenho: a nota da que saiu fica onde ela estava
    let raiz: HTMLElement | undefined;
    const linhas = () => [...(raiz?.querySelectorAll<HTMLElement>('.missao') ?? [])];
    const linha = (codigo: string) => linhas().find(b => b.dataset.missao === codigo);

    return {
      /** el: o que fica no lugar da linha; null: a linha volta. */
      campo(codigo: string, el: HTMLElement | null) {
        campo = el ? { codigo, el } : undefined;
        refazer();
      },
      /** el: a nota da missão; null: tira a que houver. */
      nota(codigo: string, el: HTMLElement | null) {
        nota = el ? { codigo, el, posicao: ordem.indexOf(codigo) } : undefined;
        refazer();
      },
      /** O teclado na linha da missão; sem ela, na primeira. */
      focar(codigo: string) {
        (linha(codigo) ?? linhas()[0])?.focus();
      },
      /** A lateral acabou de se desenhar. */
      desenhar(rolo: HTMLElement) {
        raiz = rolo;
        const todas = linhas();
        ordem = todas.map(b => b.dataset.missao!);
        if (nota) {
          const dela = linha(nota.codigo)?.parentElement;
          const ramo = dela?.nextElementSibling;
          if (dela) (ramo?.matches('.ramo') ? ramo : dela).after(nota.el);
          else {
            const depois = todas[nota.posicao]?.parentElement;
            if (depois) depois.before(nota.el);
            else rolo.append(nota.el);
          }
        }
        if (campo) linha(campo.codigo)?.replaceWith(campo.el);
      },
    };
  },
};
