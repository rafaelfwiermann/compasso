// O recado que aparece embaixo e some sozinho (#aviso, em tema.css), nas páginas do projeto e da Home. Script comum (sem
// import).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js e o home-pagina.js
const avisar = (() => {
  let apagar: ReturnType<typeof setTimeout>;
  return (mensagem: string, ms = 8000, tom: 'erro' | '' = '') => {
    const el = document.getElementById('aviso')!;
    el.dataset.tom = tom; // 'erro': o que o dono pediu não aconteceu
    el.textContent = mensagem;
    clearTimeout(apagar);
    apagar = setTimeout(() => (el.textContent = ''), ms);
  };
})();
