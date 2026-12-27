// O "Usar" de um time na Home: ali não há missão, então o dono diz o projeto, e a página dele abre no Início com o time
// escolhido. Cada projeto é uma página à parte, e o recado vai pelo localStorage, como a aparência (config.ts). Script comum
// (sem import), depois de pecas.js.

const UsarTime = (() => {
  const CHAVE = 'compasso.time.usar';
  const VALE_MS = 120000; // o projeto que não abriu a tempo não deixa um time escolhido para outro dia
  const mesma = (a: string, b: string) =>
    a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

  /** O recado, se é para este projeto e ainda vale. Pura. */
  function paraCa(guardado: string | null, caminho: string, agora: number): string {
    try {
      const r = JSON.parse(guardado ?? '') as { caminho: string; chave: string; ate: number };
      return mesma(r.caminho, caminho) && agora < r.ate && typeof r.chave === 'string' ? r.chave : '';
    } catch {
      return '';
    }
  }

  return {
    paraCa,
    naHome(ponte: PonteTela, avisar: (texto: string) => void) {
      let projetos: import('../comum/projetos').ProjetoTela[] = [];
      ponte.aoProjetos?.(ps => (projetos = ps ?? []));
      const ir = (ws: string, caminho: string, chave: string) => {
        window.localStorage.setItem(CHAVE, JSON.stringify({ caminho, chave, ate: Date.now() + VALE_MS }));
        ponte.irProjeto?.(ws);
      };
      return (i: ItemTime, ancora: HTMLElement) => {
        const so = i.time.projeto;
        const servem = projetos.filter(p => !p.pasta && (!so || mesma(p.caminho, so)));
        if (!servem.length)
          return avisar(
            so
              ? `Este time é só de ${so}, e esse projeto não está na lista ou a pasta não abre.`
              : 'Abra um projeto primeiro: o time trabalha numa missão dele.',
          );
        if (so) return ir(servem[0].ws, servem[0].caminho, i.chave);
        Pecas.menu(ancora, [
          { titulo: 'Em qual projeto?' },
          ...servem.map(p => ({
            ...{ texto: p.nome, icone: 'pasta' as const, dica: p.caminho },
            fazer: () => ir(p.ws, p.caminho, i.chave),
          })),
        ]);
      };
    },
    /** Na página de um projeto: devolve o que chamar quando se souber a pasta dela. */
    noProjeto(usar: (chave: string) => void) {
      let caminho = '';
      const conferir = () => {
        const chave = caminho && paraCa(window.localStorage.getItem(CHAVE), caminho, Date.now());
        if (!chave) return;
        window.localStorage.removeItem(CHAVE);
        usar(chave);
      };
      window.addEventListener('storage', e => e.key === CHAVE && conferir());
      return (pasta: string) => {
        if (caminho) return;
        caminho = pasta;
        conferir();
      };
    },
  };
})();
Object.assign(window, { UsarTime });
