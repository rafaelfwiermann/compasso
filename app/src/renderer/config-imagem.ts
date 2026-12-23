// Os cartões da página "Terminal" das Configurações (config.ts) que mudam o servidor: "Ao colar imagem" e "F5
// reorganiza a tela". Script comum (sem import), depois de pecas.js e antes de config.js.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a config.js
const ConfigImagem = (() => {
  const AJUSTE = 'Ao colar imagem';
  const F5 = 'F5 reorganiza a tela';

  function criar(gravar: (m: Partial<ConfigServidor>) => unknown) {
    const { h, cartao, escolha, chave } = Pecas;
    const opcoes = escolha<NonNullable<ConfigServidor['colar_imagem']>>(
      [
        {
          valor: 'arquivo',
          titulo: 'Guardar na missão e escrever o caminho (Padrão)',
          frase:
            'A imagem fica na pasta de prints da missão, e o orquestrador pode passá-la aos ajudantes. Sem missão, na do projeto.',
        },
        {
          valor: 'area',
          titulo: 'Deixar o programa ler a área de transferência',
          frase: 'O compasso manda Alt+V. No Claude Code, o arquivo fica numa pasta temporária dele.',
        },
      ],
      'arquivo',
      v => gravar({ colar_imagem: v }),
      AJUSTE,
    );
    opcoes.dataset.ajuste = AJUSTE;
    const recado = h('p', { class: 'config-estado', role: 'status' });
    const opcao = cartao(
      AJUSTE,
      {
        frase:
          'Vale na hora. Arrastar uma imagem para o terminal sempre guarda e escreve o caminho. PNG, JPG, GIF ou WebP, ' +
          'até 10 por vez, de até 20 MB cada. O compasso não apaga as imagens guardadas.',
      },
      opcoes,
    );

    const f5 = chave(
      F5,
      false,
      v => gravar({ f5_reorganiza: v }),
      'Vem ligado (Padrão): F5 redesenha a tela e acerta o tamanho dos terminais, sem parar ninguém. Desligado, o F5 vai ' +
        'para o programa de dentro do terminal, e “Reorganizar a tela” continua no menu “…” da missão. Vale na hora.',
      { disabled: true },
    );
    f5.dataset.ajuste = F5;
    const teclado = cartao('Teclado', {}, f5);

    /** aviso: por que a última mudança não valeu. */
    function pintar(c: ConfigServidor | null, aviso: string) {
      // servidor antigo: a opção não faria nada, então não aparece
      opcao.hidden = !c?.colar_imagem;
      for (const r of opcoes.querySelectorAll('input')) {
        r.disabled = opcao.hidden;
        r.checked = r.value === c?.colar_imagem;
      }
      recado.textContent = aviso;
      teclado.hidden = c?.f5_reorganiza === undefined;
      const liga = f5.querySelector('input')!;
      liga.disabled = teclado.hidden;
      liga.checked = !!c?.f5_reorganiza;
    }
    pintar(null, '');
    return { recado, opcao, teclado, pintar };
  }

  const ajustes: [string, string][] = [
    [AJUSTE, 'print foto arrastar alt+v área de transferência'],
    [F5, 'recarregar atualizar layout teclado terminais'],
  ];
  return { ajustes, criar };
})();
