# Protocolo do WORKER — regras do sistema SAT (extensão)

Extensão instalada pela skill opcional `delphi-sat`. Vale além do `protocolo-worker.md`. Se a task envolver o SAT
(Delphi, `{{SAT_SRC_ROOT}}`, banco Firebird), carregue as skills **delphi-sat** e **firebird-sat** antes de qualquer coisa.

## Regras
- **Banco:** só altere o banco se a task disser explicitamente; caso contrário apenas SELECT (`fbsql.ps1` da skill firebird-sat).
- **fsedit:** passe `-Path` com o caminho literal (a guarda resolve `$var = '...'` simples, mas nada além disso). Fontes
  `.pas`/`.dfm`/`.dpr` são Win-1252: edite só com `{{CLAUDE_DIR}}\skills\delphi-sat\fsedit.ps1`, nunca com Edit/Write.
- **DFM:** o build NÃO valida propriedades de DFM (erro só em runtime: `EReadError`). Para cada propriedade nova ou copiada
  de outro componente, confirme que ela é `published` na CLASSE EXATA do componente em
  `{{UNIGUI_DIR}}\Source\Components\<unit>.pas`, ou que o mesmo par classe|propriedade já
  existe em outro DFM de `{{SAT_SRC_ROOT}}` (rode `{{CLAUDE_DIR}}\skills\delphi-sat\dfmcheck.ps1 -Dfm <arquivo.dfm>`). Subclasses NÃO herdam
  a visibilidade published de forma automática (ex.: `TUniDBNumberEdit` não tem `LayoutConfig` no uniGUI 1.90).
- **Runtime:** tela nova ou DFM alterado só é "pronto" depois de abrir a tela no ambiente de teste e ver uma linha nova em
  `LOG_ACESSO`. Se não foi testada, o resultado diz **NÃO TESTADO EM RUNTIME** em destaque.
- **JEDI VCS:** só consulta, pelo wrapper `{{CLAUDE_DIR}}\skills\delphi-sat\jvcs-consulta.ps1`. Nunca checkin/checkout/sync.
