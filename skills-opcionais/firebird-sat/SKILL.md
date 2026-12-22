---
name: firebird-sat
description: Conectar e executar SQL no banco Firebird 5 de teste/debug do SAT (servidor {{FB_HOST}}:{{FB_PORT}}, base {{FB_DB_FILE}}, cliente {{SAT_CLIENT_NAME}}). Use sempre que precisar consultar dados, inspecionar estrutura (tabelas, campos, procedures, triggers, generators) ou alterar dados/metadados do banco do projeto Delphi/uniGUI em {{SAT_SRC_ROOT}}\sat.
---

# Banco Firebird do SAT (teste/debug)

## Conexão

| Item | Valor |
|---|---|
| Servidor | `{{FB_HOST}}`, porta `{{FB_PORT}}` |
| Arquivo (base 1) | `{{FB_DB_PATH}}` |
| Arquivo (base 2, se houver) | `{{FB_DB_PATH_2}}` |
| Connection string | `{{FB_HOST}}/{{FB_PORT}}:{{FB_DB_PATH}}` |
| Usuário | `{{FB_USER}}` |
| Senha | variável `FB_PASSWORD` (ambiente do usuário ou `.env`). **Nunca** grave a senha em arquivo versionado nem a repita nas respostas |
| Charset | `{{FB_CHARSET}}` |
| Versão | Firebird 5.0.x, ODS 13, dialeto 3 |
| Client local | `{{FB_CLIENT_DIR}}\` (`isql.exe`, `fbclient.dll` 5.0) |

Os `{{...}}` acima são preenchidos com os valores do `.env` ao copiar esta skill para `~\.claude\skills\firebird-sat\`. Se mudarem, edite a cópia instalada.

É um **banco de teste/debug**: pode consultar e alterar dados e estrutura livremente para desenvolver features e corrigir bugs.
Mesmo assim, antes de DDL grande ou DELETE/UPDATE em massa, diga ao usuário o que vai rodar.

Atenção: um `fbclient.dll` 2.5 (por exemplo, o que acompanha instalações antigas do SAT) **não** conecta em Firebird 5. Use sempre o client de `{{FB_CLIENT_DIR}}\`.

## Como executar SQL

Use o script auxiliar (resolve o problema do BOM que o PowerShell coloca ao fazer pipe para o isql):

```powershell
& "{{CLAUDE_DIR}}\skills\firebird-sat\fbsql.ps1" -Sql @'
SET LIST ON;
SELECT FIRST 5 * FROM ALGUMA_TABELA;
'@
```

Ou com arquivo: `fbsql.ps1 -File C:\caminho\script.sql`. Segunda base: `fbsql.ps1 -Base 2 -Sql '...'`.

Regras:
- Todo comando termina com `;`.
- Não faça `$sql | isql.exe` direto no PowerShell: o BOM gera `Token unknown - line 1, column 1`.
- `SET LIST ON;` mostra um campo por linha, melhor para tabelas largas.
- Use `FIRST n` / `ROWS n` para limitar resultados (há tabelas grandes).
- Alterações: o isql roda com autocommit de DDL; para DML, termine com `COMMIT;`.
- PSQL (procedure, trigger, EXECUTE BLOCK) precisa trocar o terminador:
  ```sql
  SET TERM ^ ;
  CREATE OR ALTER PROCEDURE ... AS BEGIN ... END^
  SET TERM ; ^
  COMMIT;
  ```
- Nomes de objetos em maiúsculas (o projeto usa nomes sem aspas).

## Consultas de metadados úteis

Tabelas de usuário:
```sql
SELECT TRIM(RDB$RELATION_NAME) FROM RDB$RELATIONS
WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$VIEW_BLR IS NULL ORDER BY 1;
```

Busca de tabela por parte do nome:
```sql
SELECT TRIM(RDB$RELATION_NAME) FROM RDB$RELATIONS
WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 AND RDB$RELATION_NAME CONTAINING 'BOLETO';
```

Campos de uma tabela (tipo, tamanho, nulo):
```sql
SELECT TRIM(rf.RDB$FIELD_NAME) AS CAMPO,
       CASE f.RDB$FIELD_TYPE
         WHEN 7 THEN 'SMALLINT' WHEN 8 THEN 'INTEGER' WHEN 16 THEN 'BIGINT'
         WHEN 10 THEN 'FLOAT' WHEN 27 THEN 'DOUBLE' WHEN 12 THEN 'DATE'
         WHEN 13 THEN 'TIME' WHEN 35 THEN 'TIMESTAMP' WHEN 14 THEN 'CHAR'
         WHEN 37 THEN 'VARCHAR' WHEN 261 THEN 'BLOB' WHEN 23 THEN 'BOOLEAN'
         ELSE f.RDB$FIELD_TYPE END AS TIPO,
       f.RDB$CHARACTER_LENGTH AS TAM, f.RDB$FIELD_PRECISION AS PREC,
       -f.RDB$FIELD_SCALE AS ESCALA,
       IIF(rf.RDB$NULL_FLAG = 1, 'NOT NULL', '') AS NULO,
       TRIM(rf.RDB$FIELD_SOURCE) AS DOMINIO
FROM RDB$RELATION_FIELDS rf
JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
WHERE rf.RDB$RELATION_NAME = 'NOME_DA_TABELA'
ORDER BY rf.RDB$FIELD_POSITION;
```
(Tipos 7/8/16 com escala negativa são NUMERIC/DECIMAL.)

Chave primária, FKs e índices:
```sql
SELECT TRIM(rc.RDB$CONSTRAINT_TYPE), TRIM(rc.RDB$CONSTRAINT_NAME), TRIM(s.RDB$FIELD_NAME)
FROM RDB$RELATION_CONSTRAINTS rc
JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
WHERE rc.RDB$RELATION_NAME = 'NOME_DA_TABELA' ORDER BY 1, 2, s.RDB$FIELD_POSITION;
```

Procedures / triggers / generators:
```sql
SELECT TRIM(RDB$PROCEDURE_NAME) FROM RDB$PROCEDURES WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY 1;
SELECT TRIM(RDB$TRIGGER_NAME), TRIM(RDB$RELATION_NAME) FROM RDB$TRIGGERS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY 2, 1;
SELECT TRIM(RDB$GENERATOR_NAME) FROM RDB$GENERATORS WHERE COALESCE(RDB$SYSTEM_FLAG,0)=0 ORDER BY 1;
```

Código-fonte de procedure ou trigger (use `SET LIST ON;` e `SET BLOB ALL;`):
```sql
SET LIST ON; SET BLOB ALL;
SELECT RDB$PROCEDURE_SOURCE FROM RDB$PROCEDURES WHERE RDB$PROCEDURE_NAME = 'NOME';
SELECT RDB$TRIGGER_SOURCE   FROM RDB$TRIGGERS   WHERE RDB$TRIGGER_NAME   = 'NOME';
```

Valor atual de um generator: `SELECT GEN_ID(NOME_GEN, 0) FROM RDB$DATABASE;`

Estrutura completa (DDL) de uma tabela, pelo isql: `SHOW TABLE NOME_DA_TABELA;`

Quem/qual nó/exe atendeu (`LOG_ACESSO`; colunas confirmadas: `LOGACCOD`, `USUCOD` usuário, `LOGACNOMEMODULO`,
`LOGACDESCRICAOMODULO`, `LOGACNUMEROMODULO`, `LOGACDATAHORA`, `LOGACNUMEROIP`, `LOGACEXENOME`, `LOGACVARIAVEIS`,
`LOGACNODEID`, `CONTRIBCODWEB`). Troque a data pelo dia/hora que interessa:
```sql
SELECT FIRST 50 LOGACDATAHORA, USUCOD, LOGACNODEID, LOGACEXENOME, LOGACNOMEMODULO, LOGACNUMEROMODULO
FROM LOG_ACESSO WHERE LOGACDATAHORA >= '2000-01-01 09:00' /* AND LOGACNOMEMODULO CONTAINING 'FRMX' */
ORDER BY LOGACDATAHORA DESC;
-- 1º registro de cada nó (compare com a hora do build; nó anterior ao build = binário antigo):
SELECT LOGACNODEID, LOGACEXENOME, MIN(LOGACDATAHORA) AS PRIMEIRO, MAX(LOGACDATAHORA) AS ULTIMO, COUNT(*) AS QTD
FROM LOG_ACESSO WHERE LOGACDATAHORA >= '2000-01-01 00:00' GROUP BY 1, 2 ORDER BY 3;
```
Se após abrir a tela não há linha de `LOGACNOMEMODULO` do form, a falha foi na criação do form (DFM/`Create`), antes do `FormShow`.

O banco mudou numa janela? `LOG_TABELA` é a linha do tempo de alterações (só das tabelas com histórico 'Sim'): filtre pelas
tabelas de direito/menu (`USUARIO`, `DIREITO_USUARIO`...) para provar que nada mudou entre dois horários.

## Ferramentas extras na mesma pasta do Firebird (`{{FB_CLIENT_DIR}}`)
- `gbak.exe`: backup/restore (`gbak -b -user <usuario> -password <senha> <conn> arquivo.fbk`)
- `gstat.exe`, `gfix.exe`, `fbsvcmgr.exe`: estatística e manutenção
