# Referência — trechos reais do SAT

Todos os trechos abaixo foram copiados do código existente em `{{SAT_SRC_ROOT}}\sat`.
Use-os como molde, sempre conferindo a versão atual do arquivo antes de copiar.

## 1. Cadastro simples: `UntFrmCadastroTipoAndamento`

### Tela (.pas)
```pascal
type
  TFrmCadastroTipoAndamento = class(TFrmCadastro)
    UniDBEdit1: TUniDBEdit;
    UniLabel1: TUniLabel;
    UniDBText1: TUniDBText;
    DBComboFaseAjuizamento: TUniDBLookupComboBox;
    procedure SpdBtnProcuraClick(Sender: TObject);
    procedure FormCreate(Sender: TObject);
    procedure FormShow(Sender: TObject);
    procedure SpdBtnIncluirClick(Sender: TObject);
  private
    { Private declarations }
   Menu : TUniMenuItem;
  public
    { Public declarations }
  end;

function FrmCadastroTipoAndamento: TFrmCadastroTipoAndamento;

implementation

{$R *.dfm}

uses UntDtMdlCadastroTipoAndamento, UntDtMdlSAT, UntFrmProcuraTipoAndamento;

function FrmCadastroTipoAndamento: TFrmCadastroTipoAndamento;
begin
  Result := TFrmCadastroTipoAndamento(DtMdlSAT.GetFormInstance(TFrmCadastroTipoAndamento));
end;

procedure TFrmCadastroTipoAndamento.FormCreate(Sender: TObject);
begin
  inherited;
  DtMdlCadastro := TDtMdlCadastroTipoAndamento.Create(Self);

  Menu := TUniMenuItem.Create(Self);
  Menu.Tag := 33683;

  MenuItem := Menu;
end;

procedure TFrmCadastroTipoAndamento.FormShow(Sender: TObject);
begin
  inherited;

  LblTitulo.Caption := 'Tipo de Andamento';
end;

procedure TFrmCadastroTipoAndamento.SpdBtnIncluirClick(Sender: TObject);
begin
  inherited;
  UniDBEdit1.JSInterface.JSCall('focus', []);
end;

procedure TFrmCadastroTipoAndamento.SpdBtnProcuraClick(Sender: TObject);
begin
  FrmProcuraTipoAndamento.show;

  FrmProcuraTipoAndamento.DtMdlCadastro := DtMdlCadastro;

  inherited;
end;
```
Alternativa usada em outras telas: `MenuItem := FrmSAT.MnItm132IndexadorEconomico;` (item real do menu).

### Tela (.dfm), resumido
```
inherited FrmCadastroTipoAndamento: TFrmCadastroTipoAndamento
  ClientHeight = 175
  Caption = 'FrmCadastroTipoAndamento'
  ExplicitHeight = 204
  PixelsPerInch = 96
  TextHeight = 13
  inherited PgCntrlCadastro: TUniPageControl
    Height = 93
    TabBarVisible = False
    ExplicitHeight = 93
    inherited TbShtPrincipal: TUniTabSheet
      TabVisible = False
      ...
      object UniDBEdit1: TUniDBEdit
        Left = 82
        Top = 32
        Width = 295
        Height = 22
        Hint = ''
        ShowHint = True
        DataField = 'AJUIZACTIPOANDDESCRICAO'
        DataSource = DtMdlCadastroTipoAndamento.DtSrcTabelaMaster
        TabOrder = 0
      end
      object UniLabel1: TUniLabel
        Left = 82
        Top = 13
        Width = 58
        Height = 13
        Hint = ''
        ShowHint = True
        Caption = 'Descri'#231#227'o'
        ParentFont = False
        Font.Name = 'MS Sans Serif'
        Font.Style = [fsBold]
        TabOrder = 2
      end
      object UniDBText1: TUniDBText      // código exibido (não editável)
        ...
        Font.Color = 12541952
        Font.Style = [fsBold]
      end
      object DBComboFaseAjuizamento: TUniDBLookupComboBox
        ListField = 'AJUIZFASEPROCESSO'
        ListSource = DtMdlCadastroTipoAndamento.DtSrcTipoFase
        KeyField = 'AJUIZFASEPROCESSO'
        DataField = 'AJUIZACTIPOANDFASEPROCESSO'
        DataSource = DtMdlCadastroTipoAndamento.DtSrcTabelaMaster
        AnyMatch = True
        ForceSelection = True
        Style = csDropDown
      end
    end
  end
  inherited PnlInferior: TUniPanel
    Top = 134
    ExplicitTop = 134
  end
end
```
Rótulos: negrito, `MS Sans Serif`, acima do campo. Acentos no DFM ficam como `#231` etc.

### DataModule (.pas / .dfm)
```pascal
type
  TDtMdlCadastroTipoAndamento = class(TDtMdlCadastro)
    ClntDtStTabelaMasterAJUIZACTIPOANDCODIGO: TIntegerField;
    ClntDtStTabelaMasterAJUIZACTIPOANDDESCRICAO: TStringField;
    ...
    procedure ClntDtStTabelaMasterAfterInsert(DataSet: TDataSet);
    procedure DataModuleCreate(Sender: TObject);
  ...
implementation

{%CLASSGROUP 'Vcl.Controls.TControl'}

uses Unt_Rotina;

{$R *.dfm}

procedure TDtMdlCadastroTipoAndamento.ClntDtStTabelaMasterAfterInsert(
  DataSet: TDataSet);
begin
  inherited;

  ClntDtStTabelaMasterAJUIZACTIPOANDCODIGO.AsString := GeraProximoCodigo('AJUIZAMENTO_AC_TIPO_ANDAMENTO');
end;
```
```
inherited DtMdlCadastroTipoAndamento: TDtMdlCadastroTipoAndamento
  OldCreateOrder = True
  inherited SQLDtStTabelaMaster: TSQLDataSet
    CommandText =
      'SELECT * FROM AJUIZAMENTO_AC_TIPO_ANDAMENTO'#13#10'ORDER BY AJUIZAMENT' +
      'O_AC_TIPO_ANDAMENTO.AJUIZACTIPOANDCODIGO'
  end
  inherited ClntDtStTabelaMaster: TClientDataSet
    object ClntDtStTabelaMasterAJUIZACTIPOANDCODIGO: TIntegerField
      FieldName = 'AJUIZACTIPOANDCODIGO'
      Required = True
    end
    ...
  end
  object SQLDtstFase: TSQLDataSet          // lookup: SQL -> Provider -> CDS -> DataSource
    GetMetadata = False
    CommandText = 'select AJUIZFASEPROCESSO from VW_FASE_PROCESSO'
    MaxBlobSize = 1
    Params = <>
    SQLConnection = DtMdlSAT.SQLCnctnBancoDados
  end
  object DtStPrvdrFase: TDataSetProvider
    DataSet = SQLDtstFase
  end
  object ClntDtStFase: TClientDataSet
    ProviderName = 'DtStPrvdrFase'
    ...
  end
  object DtSrcTipoFase: TDataSource
    DataSet = ClntDtStFase
  end
end
```

## 2. Procura correspondente: `UntFrmProcuraTipoAndamento`
```pascal
type
  TFrmProcuraTipoAndamento = class(TFrmProcura)
    procedure FormCreate(Sender: TObject);
    procedure BtBtnIncluirClick(Sender: TObject);
  ...
procedure TFrmProcuraTipoAndamento.BtBtnIncluirClick(Sender: TObject);
begin
  FrmCadastroTipoAndamento.Show;

  DtMdlCadastro := FrmCadastroTipoAndamento.DtMdlCadastro;
  inherited;

end;

procedure TFrmProcuraTipoAndamento.FormCreate(Sender: TObject);
begin
  inherited;
  Caption := 'Procura Tipo de Andamento';
  DtMdlProcura := TDtMdlProcuraTipoAndamento.Create(Self);
  DBGrdResultado.DataSource := DtMdlProcura.DtSrcTabelaMaster;
end;
```
O DataModule da Procura repete o SELECT e os campos do Cadastro e define os `DisplayLabel` no `DataModuleCreate` (são os títulos das colunas do grid):
```pascal
procedure TDtMdlProcuraTipoAndamento.DataModuleCreate(Sender: TObject);
begin
  inherited;
  ClntDtStTabelaMasterAJUIZACTIPOANDCODIGO.DisplayLabel       := 'Código';
  ClntDtStTabelaMasterAJUIZACTIPOANDDESCRICAO.DisplayLabel    := 'Descrição';
  ClntDtStTabelaMasterAJUIZACTIPOANDFASEPROCESSO.DisplayLabel := 'Fase';
end;
```
O `TFrmProcura.BtBtnIncluirClick` (base) "transfere" o registro: reabre o `ClntDtStTabelaMaster` do Cadastro com WHERE pelas chaves `Chv1..6TabelaMaster`.

## 3. Mestre/detalhe: `UntDtMdlCadastroIndexadorEconomico.dfm`
```
  inherited ClntDtStTabelaMaster: TClientDataSet
    object ClntDtStTabelaMasterINDECONCOD: TStringField
      FieldName = 'INDECONCOD'
      ProviderFlags = [pfInUpdate, pfInWhere, pfInKey]
      Required = True
      Size = 10
    end
    ...
    object ClntDtStTabelaMasterSQLDtStTabelaDetail_1: TDataSetField
      FieldName = 'SQLDtStTabelaDetail_1'
    end
  end
  inherited SQLDtStTabelaDetail_1: TSQLDataSet
    CommandText =
      'select * from VALOR_INDEXADOR_ECONOMICO'#13#10'where INDECONCOD = :IND' +
      'ECONCOD'#13#10'order by INDECONCOD, VALINDECONDATA'
    DataSource = DtSrcRelaciona
    Params = <
      item
        DataType = ftString
        Name = 'INDECONCOD'
        ParamType = ptInput
        Size = 11
      end>
  end
  inherited ClntDtStTabelaDetail_1: TClientDataSet
    DataSetField = ClntDtStTabelaMasterSQLDtStTabelaDetail_1
    ProviderName = ''
    ...
  end
  inherited DtSrcTabelaDetail_1: TDataSource
    AutoEdit = True
  end
```
Na tela: `TUniDBGrid` + `TUniDBNavigator` com `DataSource = DtMdlCadastroX.DtSrcTabelaDetail_1`.

## 4. Processo / Demo chamando procedure: `UntDtMdlDemoCalculoDiversos`
```pascal
procedure TDtMdlDemoCalculoDiversos.LancamentoCalculo;
var
  SQL: TSQLDataSet;
  FrmxMensagem: TFrmxMensagem;
  ...
begin
  inherited;
  SQL := TSQLDataSet.Create(nil);
  SQL.SQLConnection := DtMdlSAT.SQLCnctnBancoDados;
  FrmxMensagem := TFrmxMensagem.Create(UniApplication);
  FrmxMensagem.TextoFrm := 'Efetuando calculo, Aguarde...';
  FrmxMensagem.Show;
  try
    TFrmDemoCalculoDiversos(owner).Enabled := False;
    ...
    SQL.Close;
    SQL.CommandText := 'select * from SPD_CALCULO_DIVERSOS(:CalcNome, :IndiceCadastral, :Usucod, :DataExpediente,:reccod)';
    SQL.ParamByName('CalcNome').AsString := CalcNome;
    SQL.ParamByName('UsuCod').AsString := DtMdlSAT.CUsuario;
    SQL.ParamByName('DataExpediente').AsDate := DtMdlSAT.DataSist;
    SQL.Open;
    SQL.First;
    while not SQL.Eof do
    begin
      ...
      if not SQL.FieldByName('Retorno').IsNull then
      begin
        Unt_Rotina.MessageDlg(SQL.FieldByName('MsgRetorno').AsString, mtError, [mbOK]);
        Abort;
      end;
      SQL.Next;
    end;
  finally
    FrmxMensagem.Free;
    SQL.Free;
    ...
    TFrmDemoCalculoDiversos(owner).Enabled := True;
  end;
end;
```
Lookup a partir de uma Demo:
```pascal
  if ExisteFormulario(TFrmProcuraReceita) = nil then
    FrmProcuraReceita.Show;
  FrmProcuraReceita.Campo1 := TDtMdlDemoCalculoDiversos(DtMdlDemo).ClntDtStTabelaMasterReccod;
```

## 5. Abertura pelo menu (`UntFrmSAT.pas`)
```pascal
procedure TFrmSAT.MnItm1215BairroClick(Sender: TObject);
begin
  FrmCadastroBairro.Show;
end;

procedure TFrmSAT.MnItm1216LogradouroClick(Sender: TObject);
begin
 if DtMdlSAT.ModoTela = 'Páginas' then
    begin
      InsereForm(TFrmCadastroLogradouro,0,MnItm1216Logradouro)
    end
  else
    begin
      if (MnItm1216Logradouro.Enabled = True) then
        FrmCadastroLogradouro.Show
      else
        Unt_Rotina.MessageDlg('[ Sem direito de acesso ao módulo ]', mtInformation, [mbOK]);
    end;
end;
```

## 6. Pontos sensíveis no ancestral (não mexer sem necessidade)
- `TFrmCadastro.FormShow`, `SpdBtnGravaOKClick` e `HabilitaDataControls`, e `TDtMdlCadastro.GravaOK` e `ClntDtStTabelaMasterCalcFields`, têm **listas fixas de `Self.Name`/`NomeTabelaMaster`**. São comportamentos especiais (abrir em branco, histórico com processo, campos LABEL) e não devem ser estendidos sem pedido.
- `TFrmCadastro.HabilitaDataControls` habilita e desabilita controles pelo tipo; o `Tag <> 0` exclui o controle dessa regra.
- `TDtMdlCadastro.DataModuleCreate` cria campos de usuário em `ScrollBoxFieldUser` (se existir na tela) e lê as chaves via `RDB$`.

## 7. Consultas de apoio (rodar com a skill firebird-sat)
```sql
-- Configuração de código automático e auditoria da tabela
SET LIST ON;
SELECT * FROM TABELA_SISTEMA WHERE TABSISTNOME = 'NOME_TABELA';

-- Direitos por módulo (número = Tag do item de menu)
SELECT * FROM VW_DIREITO_USUARIO WHERE DIRUSUMODULO = '33683';

-- Auditoria gravada para uma tabela
SELECT FIRST 20 l.LOGTABCHV, l.LOGTABTIPOOPERACAO, l.LOGTABDATAHORA, l.USUCOD
FROM LOG_TABELA l WHERE l.LOGTABNOME = 'NOME_TABELA' ORDER BY l.LOGTABCHV DESC;
SELECT * FROM CAMPO_LOG_TABELA WHERE LOGTABCHV = :chv;
```

## 8. Buscas úteis no código (PowerShell)
```powershell
# Quem herda de uma classe
Select-String {{SAT_SRC_ROOT}}\sat\*.pas -Pattern 'class\(TFrmCadastro\)'
# Onde uma tela é aberta / referenciada
Select-String {{SAT_SRC_ROOT}}\sat\*.pas -Encoding Default -Pattern 'FrmCadastroBairro\b'
# Tela que usa uma tabela
Select-String {{SAT_SRC_ROOT}}\sat\*.dfm -Encoding Default -Pattern 'from NOME_TABELA'
# Tags de menu já usadas
Select-String {{SAT_SRC_ROOT}}\sat\UntFrmSAT.dfm -Pattern '^\s*Tag = '
```
