---
name: delphi-sat
description: Guia para trabalhar no sistema SAT (Delphi {{DELPHI_VERSION}} + uniGUI {{UNIGUI_VERSION}} + Firebird) em {{SAT_SRC_ROOT}}\sat — hierarquia de telas (Cadastro/Procura/Demo/FrmxC/FrmxD), padrões de código e DFM, permissão, auditoria, checklist de tela nova e como editar fontes Win-1252 somente-leitura. Use sempre que for analisar, planejar, criar ou alterar telas, DataModules, SQL ou regras desse projeto.
---

# Sistema SAT — Delphi / uniGUI

Sistema legado em produção. **Objetivo: trabalhar dentro do padrão existente, nunca modernizar.**
Detalhes, trechos de código reais e consultas de apoio: [referencia.md](referencia.md).
Banco de teste: use a skill **firebird-sat**.

## Ambiente

| Item | Valor |
|---|---|
| Fontes | `{{SAT_SRC_ROOT}}\sat` (centenas de .pas na raiz, `rep\`, e units de `..\GIS\`) |
| Projeto | `SAT_Unigui.dpr` / `.dproj` (Win32) |
| Delphi | {{DELPHI_VERSION}} — `{{DELPHI_DIR}}` |
| uniGUI | {{UNIGUI_VERSION}}, Ext JS 7.0.0, uniSF — `{{UNIGUI_DIR}}` |
| Outros | EurekaLog, FastReport 6, ACBr, Devart dbExpress |
| Build Debug | DCU `{{SAT_DCU_DIR}}`, exe `{{SAT_WEBAPPS_DIR}}\SAT_Unigui.exe` |
| Conexão runtime | `{{SAT_DBX_INI}}` (UTF-8 com BOM, CRLF). O padrão é a seção `CnxSATUnigui_1/_2`; para trocar de base, comenta-se a linha ativa e descomenta-se outra (`--DataBase=`). Seções `Cnx<SIGLA>_1/_2` são escolhidas por `?cnx_1=...&cnx_2=...` na URL |
| Banco de teste no app | Seções `{{SAT_CNX_TEST_1}}` / `{{SAT_CNX_TEST_2}}` (bases `{{FB_DB_FILE}}` / `{{FB_DB_FILE_2}}`, servidor `{{FB_HOST}}:{{FB_PORT}}`, cliente {{SAT_CLIENT_NAME}}) |
| Client Firebird do app | `dbxdrivers.ini` → `VendorLib=fbclient.dll`, na pasta `{{SAT_WEBAPPS_DIR}}`. Para Firebird 5 use o `fbclient.dll` **5.0.x x86** (oficial), mantendo o 2.5 antigo renomeado (ex.: `fbclient-2.5.7.dll`), com as dependências 32 bits *app-local* `msvcp140.dll`, `vcruntime140.dll` e `zlib1.dll` do pacote oficial Firebird 5 windows-x86. O exe é **Win32**: o client e as dependências têm que ser x86 |

## Regras de trabalho (obrigatórias)

1. **Fase 1, Entender:** achar a tela semelhante, o ancestral, as telas irmãs, a referência, o DFM, os nomes, os eventos e o acesso a banco.
2. **Fase 2, Planejar:** informar ao usuário a tela, o ancestral, a referência, as tabelas/procedures e a menor solução, e **LISTAR TODOS OS ARQUIVOS** que serão criados ou alterados. O usuário libera os arquivos no versionamento. **Não editar arquivo não liberado.**
3. **Fase 3, Implementar:** seguir o padrão encontrado.
4. **Fase 4, Revisar:** compilação, uses, DFM x PAS, inherited, eventos, SQL, transações, Free/try-finally, regressões.
5. **Alterar o mínimo:**
   - Sem refatorar, renomear, reformatar ou trocar SQL consolidado.
   - Não mexer em Search Path/packages sem investigar.
   - Não mexer em métodos centrais (`TFrmCadastro`/`TDtMdlCadastro`, `CreateFormulario*`, `InsereForm`, `GetFormInstance`, `Unt_Rotina`) sem provar a necessidade.
   - Preferir o descendente. Se tocar no ancestral, listar antes as telas impactadas.
6. **Não inventar** tabela, campo, classe, unit, método ou API. Pesquisar no código e no banco. Não usar recurso de uniGUI mais novo que 1.90.
7. **Nunca dar `git push` por conta própria.** O versionador dos fontes do SAT é o JEDI VCS (ver seção abaixo); no repositório do harness (`{{REPO}}`), o `push` {{GIT_PUSH_REGRA}}.
8. **Relatório final:** ALTERADO / REFERÊNCIA UTILIZADA / FLUXO / TESTE (passos exatos; diga se a tela foi aberta em runtime, senão escreva **NÃO TESTADO EM RUNTIME** em destaque e cite o risco de DFM) / RISCO.

## Editando fontes: Win-1252 e somente-leitura

- Os `.pas`/`.dfm` estão em **Windows-1252, CRLF, sem BOM, sem TAB**. As ferramentas Edit/Write **recusam** esses arquivos e não devem ser contornadas.
- Quase todos são **somente-leitura**; só ficam graváveis os liberados pelo usuário.
- Ler: ferramenta `Read`, ou `Get-Content <arq> -Encoding Default`.
- Editar: sempre com o script, que faz substituição exata, recusa trecho ambíguo e arquivo não liberado:
  ```powershell
  & "{{CLAUDE_DIR}}\skills\delphi-sat\fsedit.ps1" -Path <arq> -Old '<trecho atual>' -New '<trecho novo>'
  ```
  Para trechos grandes ou com aspas, grave `old.txt`/`new.txt` no scratchpad com a ferramenta Write e use `-OldFile`/`-NewFile`.
- Arquivo **novo** (unit nova): gravar em Win-1252 com CRLF, por exemplo `[IO.File]::WriteAllText(<arq>, <texto CRLF>, [Text.Encoding]::GetEncoding(1252))`.
- Nunca regravar o arquivo inteiro para mudar poucas linhas.

## Arquitetura (herança rasa: cada tela tem tela + DataModule)

| Uso | Tela | DataModule | Qtde |
|---|---|---|---|
| CRUD de tabela | `TFrmCadastro` (`UntFrmCadastro`) | `TDtMdlCadastro` | 128 |
| Pesquisa / lista em grid | `TFrmProcura` (`UntFrmProcura`) | `TDtMdlProcura` | 133 |
| Processo, cálculo, consulta, emissão | `TFrmDemo` (`UntFrmDemo`) | `TDtMdlDemo` | 188 |
| Diálogo auxiliar (cadastro) | `TFrmxC` | — | 25 |
| Diálogo auxiliar (processo) | `TFrmxD` | — | 61 |

- Todas as telas herdam direto de `TUniForm`; os DataModules herdam de `TDataModule`.
- O MainModule é `TDtMdlSAT` (`UntDtMdlSAT`), um por sessão. Ele guarda as conexões `SQLCnctnBancoDados` (base _1) e `SQLCnctnBancoDados_2` (base _2) e as variáveis de sessão `CUsuario`, `DUsuario`, `DataSist`, `VarAux_1..4` e `ModoTela`.
- O menu principal fica em `TFrmSAT` (`UntFrmSAT`, cerca de 6 mil linhas). As rotinas globais ficam em `Unt_Rotina` (cerca de 10 mil linhas) e as mensagens em `UntMsgConst`.

## Padrão de uma tela de cadastro

- **Tela (`TFrmCadastroX`):**
  - Herda `PnlSuperior`/`LblTitulo`, `PgCntrlCadastro`/`TbShtPrincipal`, `PnlInferior` com `SpdBtnSetaAcm/Esq/Dir/Abx`, `SpdBtnIncluir/Alterar/Excluir/Procura/Imprime/GravaOK/Cancela` e `ImageList`.
  - A filha só adiciona controles dentro de `TbShtPrincipal` (ou de abas novas).
  - O `FormCreate` faz `inherited;`, depois `DtMdlCadastro := TDtMdlCadastroX.Create(Self);` e depois `MenuItem := FrmSAT.MnItmXXX;` (ou um `TUniMenuItem` criado com o `Tag` do módulo).
  - O `SpdBtnProcuraClick` faz `FrmProcuraX.Show; FrmProcuraX.DtMdlCadastro := DtMdlCadastro;`.
- **DataModule (`TDtMdlCadastroX`):**
  - O `SQLDtStTabelaMaster.CommandText` (`select * from TABELA order by ...`) define o `NomeTabelaMaster`, extraído do FROM.
  - Campos persistentes `ClntDtStTabelaMaster<CAMPO>`, com `ProviderFlags` incluindo `pfInKey` na chave.
  - Gerar código no `ClntDtStTabelaMasterAfterInsert` com `inherited;` + `GeraProximoCodigo('TABELA')`.
- **Mestre/detalhe:** `SQLDtStTabelaDetail_N` com `DataSource = DtSrcRelaciona` e parâmetro da chave. O detalhe vira `TDataSetField` no mestre, e `ClntDtStTabelaDetail_N.DataSetField` aponta para ele (com `ProviderName = ''`).
- **Fluxo CRUD:** `SpdBtnXxxClick` (verifica `DireitoUsuario`) → `DtMdlCadastro.Incluir/Alterar/Excluir/GravaOK/Cancela`. O `GravaOK` chama `GravaTabela` (StartTransaction → `ApplyUpdates(0)` → Commit; em erro, Rollback + CancelUpdates). Só `GravaOK` e `Cancela` são `virtual`. Os botões habilitam e desabilitam via `DtSrcTabelaMasterStateChange` → `HabilitaDesabilitaSpeedButtons`.

## Permissão, auditoria e código automático

- **Menu (`TFrmSAT.HabilitaMenus`):** desabilita todo item com `Tag > 0`. `TUsuario = 'Administrador'`
  habilita tudo. Para os demais, habilita conforme `VW_DIREITO_USUARIO.DIRUSUMODULO`, que aceita **curinga `*`**:
  `3*` libera todo módulo que começa com 3. Vários usuários costumam ter `3*`, então um item novo sob
  Financeiro aparece para eles automaticamente (confira com `select count(*) from VW_DIREITO_USUARIO where DIRUSUMODULO = '3*'`).
- **Usuários de suporte (prefixo `759`):** regra `copy(DtMdlSAT.CUsuario,1,3) = '759'` no `UntFrmSAT`. Itens em
  liberação gradual ficam ocultos para os demais no bloco `if ((copy( DtMdlSAT.CUsuario,1,3) <> '759')) then`
  (depois de `CriaMenus; HabilitaMenus;`), com `MnItmX.Visible := False;`. `HabilitaMenus` só mexe em `Enabled` (item sem direito fica cinza, **não some**); item que SOME = `Visible := False` neste bloco ou binário sem o item. Liberar para todos = remover o item do bloco.
- **Permissão:**
  - `AbrirTabela` → `VerificaDireitoUsuario(CUsuario, NomeTabelaMaster, MenuItem.Tag)` → `VW_DIREITO_USUARIO` (que junta `DIREITO_USUARIO` e `PERFIL_DIREITO`/`USUARIO_PERFIL`, por `DIRUSUMODULO` = número do módulo).
  - Sem `MenuItem`, a tela abre sem controle de direito.
- **Auditoria:**
  - Genérica, no Delphi: o `DtStPrvdrTabelaMasterUpdateData` chama `IncluirHistoricoCadastral`, que grava em `LOG_TABELA`, `CHAVE_LOG_TABELA` (campos `pfInKey`) e `CAMPO_LOG_TABELA`.
  - Só liga se `TABELA_SISTEMA` tiver `TABSISTINCLUSAOHISTCAD`/`TABSISTALTERACAOHISTCAD`/`TABSISTEXCLUSAOHISTCAD` = 'Sim' para a tabela.
  - As triggers `*_HIST` do banco só registram operações da web.
- **Código automático:** `GeraProximoCodigo` usa `TABELA_SISTEMA` (`TABSISTCODIGOAUTOMATICO`, `TABSISTMASCARATAMANHOCODIGO`, `TABSISTPROXIMOCODIGO`, `TABSISTINTERVALO`).
- **Log de acesso:** `GravaAcesso` no `FormShow` grava em `LOG_ACESSO`. Já vem herdado.
- **Bloqueio de suporte (`TRG_BLOQ_USU759_N`):**
  - Existe uma trigger BEFORE INSERT/UPDATE/DELETE por tabela, que barra usuários cujo código começa com `759` (usuários de suporte), exceto nas tabelas listadas em `BLOQUEIO_SUPORTE_EXCECAO`.
  - Quem cria, apaga, ativa e desativa essas triggers é a procedure `SPD_GERA_BLOQUEIO_USU759(PACAO, PTABELA)`, com `PACAO` = `create` | `drop` | `active` | `inactive`.
  - **Tabela nova:** depois de criar a tabela, rodar `select * from SPD_GERA_BLOQUEIO_USU759('create', null);`. Ela recria as triggers de **todas** as tabelas, incluindo a nova, e renumera `N`; nenhum código referencia esses nomes. As triggers nascem **ativas**, então em seguida restaurar o estado do ambiente com `('inactive', null)` ou `('active', null)`. Antes de rodar, conferir o estado atual: `select rdb$trigger_inactive, count(*) from rdb$triggers where rdb$trigger_name starting with 'TRG_BLOQ_USU759_' group by 1`.
  - **Banco de teste (`{{FB_DB_FILE}}`):** essas triggers ficam sempre **inativas** (ou nem existem). Ao criar uma tabela nova, gerar seguindo o padrão: `('create', null)` e logo em seguida `('inactive', null)`, na mesma sessão. Fora de uma tabela nova, não rodar a procedure só para cobrir tabelas antigas sem trigger.
  - Validado com rollback: `('create', null)` gera uma trigger por tabela (nenhuma faltando), todas ativas, em poucos segundos; `('inactive', null)` desativa todas. Tabelas criadas desde o último `create` ficam sem trigger até a próxima execução.
  - Um `PACAO` inválido não faz nada, mas retorna "executado com sucesso". Conferir a grafia.
  - **NUNCA chamar `('create', 'TABELA')`** para uma tabela só. A numeração reinicia em 1 a cada transação, então a chamada **move** a `TRG_BLOQ_USU759_1` de outra tabela para a nova, já ativa. Isso foi confirmado em teste com rollback.

## Emissão de boleto/guia: dois caminhos distintos (não misturar, não duplicar)

- **Desktop (Delphi):** `Unt_RotinaFinanceiro.GeraDamem` → `GravaDamem` (grava `DAM_EMITIDA`/`PARCELA_DAM_EMITIDA`
  pelo próprio Delphi) → `ImprimeDamem` (`BoletoWeb` ou `GuiaRecolhimento`). Telas usam direto (Custo de Processo)
  ou abrem a tela padrão `FrmDemoEmissaoDamem` com `DtMdlSAT.ED_*` + grid de parcelas com campo `IMPRIME`
  (Lançamento Manual de Débitos).
- **Web/lote (banco):** `SPD_BOLETO_WEB` (exige `FINANCEIRO` já gravado, `DAMNUMERO`/`DAMNUMEROID` gerados antes).
  As ~19 procedures que a usam **repetem** a numeração e o update `PARCFINDAM*`. Não crie mais uma cópia.
- **Débito avulso:** `SPD_GRAVA_LANCAMENTO` (grupo, código, receita, valor, vencimento).
- **Regra de trabalho:** reaproveitar rotinas existentes; nada de procedure que reimplemente
  comportamento já existente, porque uma mudança teria que ser feita em mais de um lugar.

## Como as telas são abertas

- Toda unit de tela expõe uma função global: `function FrmX: TFrmX; begin Result := TFrmX(DtMdlSAT.GetFormInstance(TFrmX)); end;`.
- **Pelo menu, em `TFrmSAT.MnItm...Click`:**
  - `FrmX.Show;`
  - Se `DtMdlSAT.ModoTela = 'Páginas'`: `InsereForm(TFrmX, 0, MnItmXXX)`, que abre como aba.
  - Nas Demos: `FrmX.CreateFormulario1(FrmSAT, (Sender as TUniMenuItem)).Show;`.
- InsereForm cria a aba (TUniTabSheet) **antes** do form e só define o Caption depois: aba vazia sem título = exceção na criação do form (DFM/Create), não problema de menu ou direito.
- **Procura como lookup:** `FrmProcuraX.Show; FrmProcuraX.Campo1 := <TField destino>;`.

## Padrões de código

- **Nomes:**
  - **Framework e dados:** prefixos abreviados, como `SpdBtn`, `Pnl`, `Lbl`, `PgCntrl`, `TbSht`, `SQLDtSt`, `DtStPrvdr`, `ClntDtSt`, `DtSrc`, `DBGrd`, `BtBtn`, `CmBx`, `ChckBx`, `Edt`.
  - **Controles visuais nas telas filhas:** normalmente mantêm o nome padrão (`DBEdit1`, `Label3`, `UniDBEdit1`). Seguir o que a tela vizinha usa.
  - **Units e classes:** `UntFrm<Tipo><Nome>`, `UntDtMdl<Tipo><Nome>`, `TFrm…`, `TDtMdl…`.
  - **Banco:** procedures `SPD_…`, generators `GEN_…`.
- **Formatação:**
  - 2 espaços; `begin` em linha própria; `end else`.
  - Comentários `(* Obs.: … *)` e `//`.
  - `inherited;` na primeira linha dos eventos sobrescritos.
  - Não "corrigir" vícios legados (`;;`, `Open;;`, código comentado).
- **SQL:**
  - Usar `TSQLDataSet` com `GetMetadata := False`, parâmetros `:Nome` via `ParamByName`, criado e liberado em `try/finally`.
  - Processos: `select * from SPD_X(:p1, ...)`, verificando os campos de retorno (`Retorno`/`MsgRetorno`).
  - Não concatenar entrada do usuário. Código legado que concatena não deve ser copiado.
- **Mensagens:** `Unt_Rotina.MessageDlg(...)` ou `uniGUIDialogs.MessageDlg(..., procedure(Sender: TComponent; Res: Integer) ...)` para confirmação. Constantes de mensagem em `UntMsgConst`.

## DFM herdado

- A raiz é `inherited FrmX: TFrmX`.
- Só sobrescrever as propriedades necessárias dos componentes herdados (`inherited PgCntrlCadastro`, `inherited TbShtPrincipal`, `inherited PnlInferior`), incluindo as `Explicit*`.
- Componentes novos entram como `object` dentro do container herdado.
- Os controles de dados apontam para o DataModule pelo nome: `DataSource = DtMdlCadastroX.DtSrcTabelaMaster`.
- Nunca recriar um componente herdado nem apagar propriedade herdada sem entender o efeito.
- Manter PAS e DFM consistentes (todo `object` com campo publicado de mesmo nome e tipo; eventos existentes nos dois).

## DFM: o build NÃO valida propriedades (erro só em runtime)

- Propriedade inexistente na classe compila e gera `EReadError` ("Property X does not exist") na criação do form:
  `InsereForm` já criou a aba e o `Ts.Caption` só é posto depois, então o sintoma é **aba vazia, sem título, só com "×"**.
  `FormShow`/`GravaAcesso` nunca roda (nenhuma linha nova em `LOG_ACESSO` para o módulo).
- Não copie `LayoutConfig.Cls`, `BorderStyle`, `Font.Pitch` etc. de outro componente: confirme que é `published` na CLASSE
  EXATA em `{{UNIGUI_DIR}}\Source\Components\<unit>.pas`. No uniGUI 1.90:
  `TUniDBEdit`, `TUniEdit`, `TUniNumberEdit`, `TUniLabel`, `TUniDBText`, `TUniGroupBox`, `TUniDBDateTimePicker` têm
  `LayoutConfig`; `TUniDBNumberEdit` e `TUniDBFormattedNumberEdit` **não** têm.
- Alternativa barata: o par `Classe|Propriedade` já existe em outro DFM do projeto? Rode
  `{{CLAUDE_DIR}}\skills\delphi-sat\dfmcheck.ps1 -Dfm <arquivo.dfm>`; se for inédito, prove pelo fonte do uniGUI.
- Tela nova ou DFM alterado só é "pronto" depois de abrir a tela no app e ver uma linha nova em `LOG_ACESSO`
  (`LOGACNOMEMODULO` = form, `LOGACNODEID`/`LOGACEXENOME` = quem atendeu). Sem isso, o relatório final diz
  **NÃO TESTADO EM RUNTIME**.

## Checklist: nova tela de cadastro

1. **Referência:** um cadastro parecido (ver tabela abaixo). Ancestrais: `TFrmCadastro`/`TDtMdlCadastro` e `TFrmProcura`/`TDtMdlProcura`.
2. **Banco** (skill firebird-sat):
   - tabela com PK, seguindo o padrão de nomes de campos da área;
   - linha em `TABELA_SISTEMA` (tipo `CAD`, histórico 'Sim', código automático);
   - número do módulo livre e direitos em `DIREITO_USUARIO`/`PERFIL_DIREITO`;
   - triggers de bloqueio de suporte: rodar `SPD_GERA_BLOQUEIO_USU759('create', null)` e depois restaurar o estado (`'inactive'`/`'active'`), conforme a seção de permissão e auditoria.
3. **Units novas (.pas + .dfm, Win-1252):** `UntFrmCadastroX`, `UntDtMdlCadastroX`, `UntFrmProcuraX`, `UntDtMdlProcuraX`.
4. **Arquivos existentes:** `SAT_Unigui.dpr` + `.dproj` (registrar as units) e `UntFrmSAT.pas` + `.dfm` (item de menu com `Tag` = módulo e handler). O `UntFrmSAT` é sensível, então alterar só o necessário.
5. Listar tudo isso ao usuário **antes** de editar e aguardar a liberação dos arquivos.

## Telas de referência

| Caso | Referência |
|---|---|
| Cadastro simples (lookup, código automático, Procura) | `UntFrmCadastroTipoAndamento` + `UntDtMdlCadastroTipoAndamento` + `UntFrmProcuraTipoAndamento` |
| Cadastro mestre/detalhe (grid de detalhe + navigator) | `UntFrmCadastroIndexadorEconomico` + `UntDtMdlCadastroIndexadorEconomico` |
| Processo/Demo (CDS em memória, SPD, progresso, relatório) | `UntFrmDemoCalculoDiversos` + `UntDtMdlDemoCalculoDiversos` |

## Compilação (confirmar no primeiro uso nesta máquina)

- O build Debug **sobrescreve** `{{SAT_WEBAPPS_DIR}}\SAT_Unigui.exe` e falha se o servidor estiver rodando. Avisar o usuário antes.
- Comando provável, a confirmar no primeiro uso:
  ```
  cmd /c "call ""{{DELPHI_DIR}}\bin\rsvars.bat"" && msbuild {{SAT_SRC_ROOT}}\sat\SAT_Unigui.dproj /t:Build /p:Config=Debug /p:Platform=Win32"
  ```
- Se não der para compilar, fazer uma revisão estática rigorosa e informar ao usuário exatamente o que validar no Delphi.

## Publicar e testar no HyperServer (aplicação `{{SAT_HYPERSERVER_APP}}`, URL `{{SAT_HYPERSERVER_URL}}`)

- **Publicar = reciclar TODOS os nós.** Sem isso, um login pode cair num nó antigo e parecer que "o menu sumiu".
- `FileVersion` costuma ficar fixo no .dproj (`VerInfo_Build`): não distingue builds. Identifique o build por **tamanho em
  bytes + `Get-FileHash`** do `{{SAT_WEBAPPS_DIR}}\SAT_Unigui.exe`. A data/nome do exe no servidor difere porque o usuário copia o
  arquivo para outro lugar antes de publicar.
- Prova de "qual nó/exe atendeu este login" e de "o form chegou ao FormShow": `LOG_ACESSO.LOGACNODEID`, `LOGACEXENOME`,
  `LOGACNOMEMODULO` (a linha de módulo vem do `GravaAcesso` em `TFrmDemo.FormShow`). Se o 1º registro do nó é anterior à hora
  do build, o nó roda binário antigo. Consulta pronta: skill firebird-sat.
- "Menu/tela sumiu" depois de publicar: primeiro confirme binário/nós/usuário (perguntas ao usuário), depois suspeite do código.

## JEDI VCS (versionador)

- **Só conferência, e só quando o usuário pedir.** Nunca `-checkin`, `-checkout`, `-undocheckout`, `-getmodule`,
  `-syncproject`, `-syncprojectgroup`, `-labelproject` nem nada que grave no servidor ou na pasta local.
- Use o wrapper `{{CLAUDE_DIR}}\skills\delphi-sat\jvcs-consulta.ps1`, que só aceita `-listprojects`, `-listproject <proj> [diffonly|newonly|oldonly]`,
  `-listlocks <usuario|all_users>` e `-help` (recusa o resto sem executar), tem timeout e nunca imprime a senha.
  Ex.: `jvcs-consulta.ps1 -listlocks all_users`, `jvcs-consulta.ps1 -listproject sat_unigui.dpr diffonly`.
- Credenciais: `JVCS_SERVER`, `JVCS_USER`, `JVCS_PASSWORD` (variáveis de ambiente de **usuário**, de preferência, ou `.env`). Nunca escrever a senha em arquivo versionado nem nesta skill.
- Projeto do SAT web: `{{JVCS_PROJECT}}`. Colunas do `-listproject`: `Version` (versão no servidor), `Out`/`Owner` (`*` + quem tem o
  checkout), `Stamp`/`CRC` (`*` = o arquivo local difere do servidor). No `-listlocks`, `Locked` é desde quando. Arquivo local gravável
  (não read-only) costuma indicar checkout aberto ou alteração sem checkin.
- **`SAT_Unigui.dpr`, `SAT_Unigui.dproj` e `SAT_Unigui.res` NÃO recebem checkin** (convenção da equipe): cada dev adiciona as units
  novas ao projeto **à mão**, pela IDE do Delphi (Project › Add to Project). Ao sincronizar uma tela nova de outro dev, adicionar a unit
  ao projeto local. Na conferência, esses arquivos aparecerem como diferentes no `diffonly` é normal; não acusar como pendência.

## Orquestrando tasks SAT (regras para o orquestrador)

Estas regras complementam a skill `orquestrador` quando o trabalho é no SAT:
- **Liberar arquivos antes de despachar:** tasks de edição só depois de o usuário liberar os arquivos (regra de trabalho 2).
  O worker só edita o que estiver em "Arquivos liberados" (o atalho `` `.dfm` `` vale para o mesmo nome-base do `.pas` anterior).
- **Critérios de pronto de tela/DFM** (entram automaticamente no `task.md` pelo `_MODELO.delphi-sat.md`): `dfmcheck.ps1` sem
  pares novos desconhecidos e tela aberta no ambiente de teste com linha nova em `LOG_ACESSO`; senão o resultado diz **NÃO TESTADO EM RUNTIME**.
- **Regressão relatada ("sumiu", "parou de funcionar"): fatos ANTES de despachar worker.** Em uma mensagem, peça ao usuário só o que
  o worker não consegue ver:
  1. Qual exe/versão/hora o painel do servidor mostra e o tamanho em bytes do exe implantado? (hash local: `Get-FileHash <exe>`)
  2. O servidor foi reciclado (todos os nós) depois da última publicação? O exe publicado tem o mesmo tamanho/hash do compilado?
  3. Mesmo usuário e mesma URL de antes? Reproduz em aba anônima?
  Só depois: um único worker `sonnet/high` (ou `haiku`), SOMENTE leitura, com a hipótese "código x binário x ambiente" já separada
  (prova de nó/exe: `LOG_ACESSO`, ver skill firebird-sat). Se o primeiro worker concluir "o código não explica", **NÃO suba de
  nível**: pergunte ao usuário o dado que falta. Publicar = reciclar TODOS os nós; o build se identifica por tamanho + hash.
- **Roteamento típico:** busca/levantamento (onde a tela X é aberta, quais units usam SPD_Y) = `haiku/low`; resumo de procedure/DFM = `haiku|sonnet/medium`;
  tela nova com molde = `sonnet/medium`; tela Demo completa ou procedure nova = `sonnet/high`; fluxo de débito/boleto/regressão em ancestral =
  `opus/high`; revisão final antes de entregar = `opus/xhigh`; comparação mecânica DFM/PAS/banco = `sonnet/high`.

## Pendências desta skill (aprimorar com a primeira tela nova)

- Validar o comando de compilação.
- Validar o app conectando em `{{SAT_CNX_TEST_1}}/_2` e confirmar como o client 5 é usado (troca do `fbclient.dll` na pasta?).
- Confirmar como registrar um módulo novo: origem do número do `Tag` e de onde vêm os direitos para um usuário de teste. Observação: o módulo 33683 (Tipo de Andamento) pode não ter nenhuma linha em `VW_DIREITO_USUARIO` num banco de teste, então o acesso provavelmente vem de usuário administrador (`VerificaAdministrador`). Confirmar.
- Registrar a sequência real dos passos usados na primeira tela criada.
