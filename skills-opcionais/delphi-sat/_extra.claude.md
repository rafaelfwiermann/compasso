## Sistema SAT (Delphi / uniGUI / Firebird) — uso OBRIGATÓRIO das skills

Sempre que a tarefa envolver o sistema SAT, qualquer arquivo em `{{SAT_SRC_ROOT}}\` (sat, GIS, rep), o
`{{SAT_DBX_INI}}` ou o banco Firebird do SAT, é **obrigatório** carregar as skills
abaixo **antes** de ler código, planejar, consultar o banco ou alterar qualquer coisa:

1. **`delphi-sat`**: padrões do projeto, hierarquia de telas, regras de trabalho (fases Entender →
   Planejar → Implementar → Revisar), edição de fontes Win-1252 com `fsedit.ps1`, permissão, auditoria,
   triggers de bloqueio e checklist de tela nova.
2. **`firebird-sat`**: conexão e execução de SQL no banco de teste (`fbsql.ps1`).

Regras que não podem ser puladas:
- Não editar fontes sem antes listar ao usuário os arquivos que serão alterados ou criados e aguardar a
  liberação deles no versionamento.
- Não editar `.pas`/`.dfm`/`.dpr` com Edit/Write; usar o `fsedit.ps1` da skill `delphi-sat`.
- Os fontes do SAT são versionados no JEDI VCS (só consulta, ver skill).
