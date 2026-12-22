# harness-env.ps1 - le o .env do harness. ASCII de proposito (PowerShell 5.1).
# Uso:  . "<caminho>\harness-env.ps1"
#       Get-HarnessVar 'FB_HOST' ['padrao']     # um valor
#       Get-HarnessList 'ORQ_ADD_DIRS'          # lista separada por ';'
# Ordem de precedencia: variavel de ambiente (processo, depois usuario) > arquivo .env > padrao informado.
# Isso permite guardar senhas so em variaveis de ambiente de usuario e deixar o .env sem segredo.
# Onde procura o .env (o primeiro que existir):
#   1) $env:HARNESS_ENV_FILE   2) $env:HARNESS_HOME\.env (o instalador grava HARNESS_HOME no usuario)
#   3) <repo>\.env quando este arquivo esta em <repo>\orquestra\lib   4) .env ao lado deste arquivo
# Formato do .env: CHAVE=valor, uma por linha; '#' no inicio da linha e comentario; aspas externas opcionais;
# %VAR% e expandido. Sem comentario no fim da linha.
$script:HarnessLibDir = $PSScriptRoot
$script:HarnessEnvCache = $null
$script:HarnessEnvPath = $null

function Get-HarnessRawEnv([string]$Name) {
    $v = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrEmpty($v)) { $v = [Environment]::GetEnvironmentVariable($Name, 'User') }
    return $v
}

function Find-HarnessEnvFile {
    $cand = @()
    $f = Get-HarnessRawEnv 'HARNESS_ENV_FILE'; if ($f) { $cand += $f }
    $h = Get-HarnessRawEnv 'HARNESS_HOME'; if ($h) { $cand += (Join-Path $h '.env') }
    $cand += (Join-Path $script:HarnessLibDir '..\..\.env')
    $cand += (Join-Path $script:HarnessLibDir '.env')
    foreach ($c in $cand) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return (Resolve-Path -LiteralPath $c).Path }
    }
    return $null
}

function Read-HarnessEnvFile([string]$Path) {
    $map = @{}
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $map }
    $txt = [IO.File]::ReadAllText($Path, (New-Object Text.UTF8Encoding($false)))
    foreach ($line in ($txt -split "`r?`n")) {
        $l = $line.Trim([char]0xFEFF).Trim()
        if (-not $l -or $l.StartsWith('#')) { continue }
        $i = $l.IndexOf('=')
        if ($i -lt 1) { continue }
        $k = $l.Substring(0, $i).Trim()
        $v = $l.Substring($i + 1).Trim()
        if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) { $v = $v.Substring(1, $v.Length - 2) }
        $map[$k] = [Environment]::ExpandEnvironmentVariables($v)
    }
    return $map
}

function Get-HarnessEnvMap {
    if ($null -eq $script:HarnessEnvCache) {
        $script:HarnessEnvPath = Find-HarnessEnvFile
        $script:HarnessEnvCache = Read-HarnessEnvFile $script:HarnessEnvPath
    }
    return $script:HarnessEnvCache
}

function Get-HarnessEnvPath { $null = Get-HarnessEnvMap; return $script:HarnessEnvPath }

function Reset-HarnessEnv { $script:HarnessEnvCache = $null; $script:HarnessEnvPath = $null }

function Get-HarnessVar([string]$Name, [string]$Default = '') {
    $v = Get-HarnessRawEnv $Name
    if (-not [string]::IsNullOrEmpty($v)) { return $v }
    $map = Get-HarnessEnvMap
    if ($map.ContainsKey($Name) -and -not [string]::IsNullOrEmpty($map[$Name])) { return $map[$Name] }
    return $Default
}

function Get-HarnessList([string]$Name) {
    $v = Get-HarnessVar $Name ''
    return @($v -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
