# Executa SQL no banco Firebird de teste do SAT (isql do client Firebird).
# Uso:
#   fbsql.ps1 -Sql "SELECT ... ;"
#   fbsql.ps1 -File C:\caminho\script.sql
#   fbsql.ps1 -Base 2 -Sql "..."          # segunda base (FB_DB_PATH_2)
# Configuracao (variaveis de ambiente ou .env; ver .env.example): FB_HOST, FB_PORT, FB_DB_PATH, FB_DB_PATH_2,
# FB_USER, FB_PASSWORD, FB_CHARSET, FB_CLIENT_DIR. A senha nunca e gravada na skill: vem do ambiente/.env.
# O SQL e gravado em arquivo temporario em ANSI (WIN1252), sem BOM,
# e executado com isql -i. Cada comando precisa terminar com ';'.
param(
    [string]$Sql,
    [string]$File,
    [int]$Base = 1,
    [string]$Database = '',
    [string]$User = '',
    [string]$Password = '',
    [string]$Charset = ''
)

. (Join-Path $PSScriptRoot 'harness-env.ps1')

if (-not $Sql -and -not $File) { throw 'Informe -Sql ou -File.' }
if (-not $User) { $User = Get-HarnessVar 'FB_USER' 'SYSDBA' }
if (-not $Password) { $Password = Get-HarnessVar 'FB_PASSWORD' }
if (-not $Charset) { $Charset = Get-HarnessVar 'FB_CHARSET' 'WIN1252' }
if (-not $Database) {
    $fbHost = Get-HarnessVar 'FB_HOST'
    $port = Get-HarnessVar 'FB_PORT' '3050'
    $path = if ($Base -eq 2) { Get-HarnessVar 'FB_DB_PATH_2' } else { Get-HarnessVar 'FB_DB_PATH' }
    if (-not $fbHost -or -not $path) { throw "Defina FB_HOST e FB_DB_PATH$(if ($Base -eq 2) { '_2' }) no .env (ou passe -Database)." }
    $Database = "$fbHost/${port}:$path"
}
if (-not $Password) { throw 'Defina FB_PASSWORD (variavel de ambiente de usuario ou .env).' }

$isql = Join-Path (Get-HarnessVar 'FB_CLIENT_DIR' 'C:\Program Files\Firebird') 'isql.exe'
if (-not (Test-Path -LiteralPath $isql)) { throw "isql.exe nao encontrado em '$isql'. Instale o client/servidor Firebird 5 ou ajuste FB_CLIENT_DIR." }

$tmp = $null
if ($Sql) {
    $tmp = [IO.Path]::Combine($env:TEMP, "fbsql_$([guid]::NewGuid().ToString('N')).sql")
    [IO.File]::WriteAllText($tmp, $Sql, [Text.Encoding]::GetEncoding(1252))
    $File = $tmp
}

try {
    & $isql -q -user $User -password $Password -ch $Charset -i $File $Database
    exit $LASTEXITCODE
} finally {
    if ($tmp) { Remove-Item $tmp -ErrorAction SilentlyContinue }
}
