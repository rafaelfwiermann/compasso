# Substitui um trecho exato em arquivo Delphi (.pas/.dfm/.dpr) preservando
# a codificacao Windows-1252, CRLF e a ausencia de BOM.
# Uso:
#   fsedit.ps1 -Path <arquivo> -Old <texto atual> -New <texto novo> [-All]
#   fsedit.ps1 -Path <arquivo> -OldFile <a.txt> -NewFile <b.txt> [-All]
# Regras:
#   - Falha se o arquivo estiver somente-leitura (o usuario precisa liberar).
#   - Falha se -Old nao existir, ou existir mais de uma vez (sem -All).
#   - Quebras de linha em -Old/-New sao normalizadas para CRLF.
#   - -OldFile/-NewFile sao lidos como UTF-8 (escreva-os com a ferramenta Write).
param(
    [Parameter(Mandatory = $true)][string]$Path,
    [string]$Old,
    [string]$New,
    [string]$OldFile,
    [string]$NewFile,
    [switch]$All
)

$enc = [Text.Encoding]::GetEncoding(1252)

if ($OldFile) { $Old = [IO.File]::ReadAllText($OldFile, [Text.Encoding]::UTF8) }
if ($NewFile) { $New = [IO.File]::ReadAllText($NewFile, [Text.Encoding]::UTF8) }
if ($null -eq $Old -or $Old -eq '') { throw 'Informe -Old ou -OldFile.' }
if ($null -eq $New) { $New = '' }

$item = Get-Item -LiteralPath $Path
if ($item.IsReadOnly) { throw "Arquivo somente-leitura (nao liberado): $Path" }

$bytes = [IO.File]::ReadAllBytes($item.FullName)
if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    throw "Arquivo tem BOM UTF-8; nao e Win-1252. Verifique antes de editar: $Path"
}
$text = $enc.GetString($bytes)

$norm = { param($s) ($s -replace "`r`n", "`n") -replace "`n", "`r`n" }
$Old = & $norm $Old
$New = & $norm $New

# Garante que o texto novo cabe em Win-1252 (sem caracteres perdidos)
if ($enc.GetString($enc.GetBytes($New)) -ne $New) { throw 'Texto novo contem caracteres que nao existem em Win-1252.' }

$count = ([regex]::Matches($text, [regex]::Escape($Old))).Count
if ($count -eq 0) { throw "Trecho -Old nao encontrado em $Path" }
if ($count -gt 1 -and -not $All) { throw "Trecho -Old aparece $count vezes em $Path. Use mais contexto ou -All." }

$result = $text.Replace($Old, $New)
[IO.File]::WriteAllBytes($item.FullName, $enc.GetBytes($result))
"OK: $count substituicao(oes) em $Path"
