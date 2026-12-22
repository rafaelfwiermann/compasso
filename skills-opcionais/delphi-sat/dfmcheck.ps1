<#
.SYNOPSIS
  Checagem estatica de propriedades de DFM (uniGUI 1.90) para pegar EReadError antes do runtime.

.DESCRIPTION
  Para cada .dfm texto informado em -Dfm, extrai os pares Classe|Propriedade (propriedade completa, ex.
  LayoutConfig.Cls). Lista os pares que NAO aparecem em nenhum outro .dfm sob -Raiz (os "novos no projeto")
  e, para cada um, verifica se a propriedade (raiz antes do ponto) e published na classe (ou num ancestral)
  no fonte do uniGUI (-UniGui\*.pas, pasta Source\Components).

  Configuracao (.env, ver .env.example): SAT_SRC_ROOT = raiz dos fontes Delphi (padrao de -Raiz);
  UNIGUI_DIR = instalacao do uniGUI (-UniGui = <UNIGUI_DIR>\Source\Components).

  Uso:
    .\dfmcheck.ps1 -Dfm <SAT_SRC_ROOT>\sat\UntFrmX.dfm [, outro.dfm]
    .\dfmcheck.ps1 -Dfm a.dfm -Todos      # lista tambem os pares ja usados em outros DFMs
  Saida: tabela (Par, NovoNoProjeto, Published = sim | nao | nao verificado | sim (base), Onde, Arquivo).
  Exit code 1 se algum par ficar com Published = nao.

  Regra de published: sobe a cadeia de ancestrais ENQUANTO a classe estiver no fonte indexado; achou
  "property X" na secao published de algum nivel -> sim. A propriedade so conta se algum nivel a publica
  (protected/public no ancestral nao conta).

  Limitacoes:
   - Classes fora do fonte do uniGUI (VCL, terceiros, formularios do SAT) -> "nao verificado".
   - As classes-base do uniGUI (TUniControl, TUniForm...) sao DCU fechado. Se a cadeia indexada termina sem
     achar a propriedade, o resultado e "nao" (pode ser falso positivo se a base fechada a publica); as
     propriedades comuns (Name, Left, Top, Width, Height, Visible, Enabled, Align, Anchors, Caption, Color,
     Font, Hint, TabOrder...) viram "sim (base)" sem verificacao. O sinal "nao" e forte quando a classe
     republica "property X;" por classe (padrao do uniGUI) e a classe tem fonte.
   - Parser de fonte por texto: ignora {$IFDEF}, genericos e classes declaradas em varios lugares (vale a
     ultima encontrada). Secao inicial sem visibilidade e tratada como published.
   - Novidade e por nome exato Classe|Propriedade; DFM binario (TPF0/0xFF) e avisado e ignorado.
   - Nao confere valores, tipos, eventos inexistentes no PAS, nem colecoes (items de < >).
#>
param(
  [Parameter(Mandatory = $true)][string[]]$Dfm,
  [string]$Raiz = '',
  [string]$UniGui = '',
  [switch]$Todos
)

$ErrorActionPreference = 'Stop'
$sw = [Diagnostics.Stopwatch]::StartNew()
. (Join-Path $PSScriptRoot 'harness-env.ps1')
if (-not $Raiz) { $Raiz = Get-HarnessVar 'SAT_SRC_ROOT' }
if (-not $UniGui) { $ug = Get-HarnessVar 'UNIGUI_DIR'; if ($ug) { $UniGui = Join-Path $ug 'Source\Components' } }
if (-not $Raiz -or -not (Test-Path -LiteralPath $Raiz)) { Write-Error "Raiz dos fontes nao encontrada ('$Raiz'). Defina SAT_SRC_ROOT no .env ou passe -Raiz."; exit 2 }
if (-not $UniGui -or -not (Test-Path -LiteralPath $UniGui)) { Write-Error "Fonte do uniGUI nao encontrado ('$UniGui'). Defina UNIGUI_DIR no .env ou passe -UniGui."; exit 2 }

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

public class DfmCls {
  public string Name; public string Parent; public string File; public int Line;
  public Dictionary<string,int> Published = new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);
}

public static class DfmCheckLib {
  static Regex reObj = new Regex(@"^(object|inherited|inline)\s+(?:[\w\.]+\s*:\s*)?(\w+)", RegexOptions.Compiled);
  static Regex reProp = new Regex(@"^([\w\.]+)\s*=\s*(.*)$", RegexOptions.Compiled);
  static Regex reClass = new Regex(@"^(\s*)(\w+)\s*=\s*class\s*(?:(?:abstract|sealed)\s*)?(?:\(\s*([\w\.]+)\s*[,)]?.*)?$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
  static Regex reVis = new Regex(@"^\s*(?:strict\s+)?(private|protected|public|published|automated)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);
  static Regex reProperty = new Regex(@"^\s*(?:class\s+)?property\s+(\w+)", RegexOptions.Compiled | RegexOptions.IgnoreCase);
  static Regex reBlk = new Regex(@"\{[^}]*\}|\(\*.*?\*\)", RegexOptions.Compiled);

  public static bool IsBinary(string path) {
    byte[] b = new byte[4];
    using (FileStream f = File.OpenRead(path)) { if (f.Read(b, 0, 4) < 4) return false; }
    return b[0] == 0xFF || (b[0] == (byte)'T' && b[1] == (byte)'P' && b[2] == (byte)'F' && b[3] == (byte)'0');
  }

  // Retorna pares "Classe|Prop" (todos, com repeticao removida).
  public static HashSet<string> ParseDfm(string path) {
    HashSet<string> res = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    string[] L = File.ReadAllLines(path, Encoding.GetEncoding(1252));
    Stack<string> st = new Stack<string>();
    for (int i = 0; i < L.Length; i++) {
      string t = L[i].Trim();
      if (t.Length == 0) continue;
      Match m = reObj.Match(t);
      if (m.Success) { st.Push(m.Groups[2].Value); continue; }
      if (t == "end") { if (st.Count > 0) st.Pop(); continue; }
      if (st.Count == 0) continue;
      Match p = reProp.Match(t);
      if (!p.Success) continue;
      string name = p.Groups[1].Value, v = p.Groups[2].Value.Trim();
      res.Add(st.Peek() + "|" + name);
      if (v == "<") {                       // colecao multilinha
        int d = 1;
        while (d > 0 && ++i < L.Length) {
          string u = L[i].Trim();
          if (u == "end>") d--; else if (u.EndsWith("<")) d++;
        }
      } else if (v.StartsWith("(") && !v.EndsWith(")")) {
        while (++i < L.Length && !L[i].TrimEnd().EndsWith(")")) { }
      } else if (v.StartsWith("{") && !v.EndsWith("}")) {
        while (++i < L.Length && !L[i].TrimEnd().EndsWith("}")) { }
      } else {
        string cur = v;
        while (cur.EndsWith("+") && i + 1 < L.Length) { i++; cur = L[i].Trim(); }
      }
    }
    return res;
  }

  public static Dictionary<string,DfmCls> ParseSource(string dir) {
    Dictionary<string,DfmCls> map = new Dictionary<string,DfmCls>(StringComparer.OrdinalIgnoreCase);
    foreach (string f in Directory.GetFiles(dir, "*.pas")) {
      string[] L = File.ReadAllLines(f, Encoding.GetEncoding(1252));
      for (int i = 0; i < L.Length; i++) {
        string line = reBlk.Replace(L[i], "");
        int c = line.IndexOf("//"); if (c >= 0) line = line.Substring(0, c);
        Match m = reClass.Match(line);
        if (!m.Success) continue;
        string tl = line.TrimEnd();
        string parent = m.Groups[3].Success ? m.Groups[3].Value : null;
        if (parent == null && tl.EndsWith(";")) continue;                 // forward
        DfmCls k = new DfmCls(); k.Name = m.Groups[2].Value; k.Parent = parent; k.File = Path.GetFileName(f); k.Line = i + 1;
        bool noBody = tl.EndsWith(";");
        if (!noBody) {
          int indent = m.Groups[1].Value.Length;
          string vis = "published";
          for (int j = i + 1; j < L.Length; j++) {
            string s = reBlk.Replace(L[j], "");
            int cc = s.IndexOf("//"); if (cc >= 0) s = s.Substring(0, cc);
            if (Regex.IsMatch(s, @"^\s*end;\s*$") && s.Length - s.TrimStart().Length == indent) break;
            Match v = reVis.Match(s);
            if (v.Success) { vis = v.Groups[1].Value.ToLower(); continue; }
            if (vis != "published") continue;
            Match pr = reProperty.Match(s);
            if (pr.Success && !k.Published.ContainsKey(pr.Groups[1].Value)) k.Published[pr.Groups[1].Value] = j + 1;
          }
        }
        map[k.Name] = k;
      }
    }
    return map;
  }
}
'@

$alvos = @()
foreach ($d in $Dfm) {
  if (-not (Test-Path -LiteralPath $d)) { Write-Error "DFM nao encontrado: $d"; exit 2 }
  $alvos += (Resolve-Path -LiteralPath $d).Path
}
$alvoSet = @{}
foreach ($a in $alvos) { $alvoSet[$a.ToLower()] = $true }

# Pares dos alvos
$pares = @{}   # par -> lista de arquivos alvo
foreach ($a in $alvos) {
  if ([DfmCheckLib]::IsBinary($a)) { Write-Warning "DFM binario (nao verificado): $a"; continue }
  foreach ($p in [DfmCheckLib]::ParseDfm($a)) {
    if (-not $pares.ContainsKey($p)) { $pares[$p] = New-Object System.Collections.ArrayList }
    [void]$pares[$p].Add((Split-Path $a -Leaf))
  }
}

# Indice do resto do projeto (so os pares dos alvos interessam)
$usados = @{}
$bin = 0
foreach ($f in [IO.Directory]::EnumerateFiles($Raiz, '*.dfm', [IO.SearchOption]::AllDirectories)) {
  if ($alvoSet.ContainsKey($f.ToLower())) { continue }
  if ([DfmCheckLib]::IsBinary($f)) { $bin++; continue }
  foreach ($p in [DfmCheckLib]::ParseDfm($f)) { if ($pares.ContainsKey($p)) { $usados[$p] = $true } }
}
if ($bin -gt 0) { Write-Warning "$bin DFM(s) binario(s) ignorado(s) no indice do projeto." }

$src = [DfmCheckLib]::ParseSource($UniGui)
$comuns = @('Name','Tag','Left','Top','Width','Height','Visible','Enabled','Align','Anchors','Caption','Color','Font','Hint','ShowHint','TabOrder','TabStop','Cursor','PopupMenu','ParentFont','ParentColor','Constraints','Margins','Action','Text','Images','Padding','ParentShowHint','Alignment','Enabled','Style','ClientHeight','ClientWidth')

function Test-Published($cls, $prop) {
  $raiz = ($prop -split '\.')[0]
  if (-not $src.ContainsKey($cls)) { return @('nao verificado', 'classe fora do fonte uniGUI') }
  $cur = $cls; $visto = @{}
  while ($cur -and $src.ContainsKey($cur) -and -not $visto.ContainsKey($cur)) {
    $visto[$cur] = $true
    $k = $src[$cur]
    if ($k.Published.ContainsKey($raiz)) { return @('sim', ('{0}:{1} ({2})' -f $k.File, $k.Published[$raiz], $cur)) }
    $cur = $k.Parent
  }
  if ($comuns -contains $raiz) { return @('sim (base)', 'propriedade comum de base fechada') }
  return @('nao', ('cadeia {0} sem published de {1}; sai em {2}' -f (($visto.Keys | Sort-Object) -join ','), $raiz, $cur))
}

$linhas = @()
foreach ($par in ($pares.Keys | Sort-Object)) {
  $novo = -not $usados.ContainsKey($par)
  if (-not $novo -and -not $Todos) { continue }
  $cls, $prop = $par.Split('|', 2)
  $r = Test-Published $cls $prop
  $linhas += [pscustomobject]@{
    Par = $par; NovoNoProjeto = $(if ($novo) { 'sim' } else { 'nao' })
    Published = $r[0]; Onde = $r[1]; Arquivo = (($pares[$par] | Select-Object -Unique) -join ',')
  }
}

if ($linhas.Count -eq 0) { Write-Host 'Nenhum par novo no projeto.' } else { $linhas | Format-Table -AutoSize -Wrap | Out-String -Width 250 | Write-Host }
$sw.Stop()
Write-Host ('Pares nos DFMs: {0}; listados: {1}; tempo: {2:N1}s' -f $pares.Count, $linhas.Count, $sw.Elapsed.TotalSeconds)
$nao = @($linhas | Where-Object { $_.Published -eq 'nao' })
if ($nao.Count -gt 0) { Write-Host ('ATENCAO: {0} par(es) com Published = nao' -f $nao.Count) -ForegroundColor Red; exit 1 }
exit 0
