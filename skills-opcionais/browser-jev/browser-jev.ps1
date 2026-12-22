# browser-jev.ps1 - Chrome do dono pelo jev-ultrafast (agente de browser, API Jev da TypeSafe). ASCII de proposito (PowerShell 5.1).
# Quem usa: o orquestrador ou uma sessao interativa. Workers NAO usam (o Chrome e um so).
#
#   browser-jev.ps1 abas                              # lista as abas http(s) abertas (sem modelo, sem chave)
#   browser-jev.ps1 capturar <url> [destino.png]      # PNG da viewport numa aba propria (sem modelo, sem chave)
#   browser-jev.ps1 ler <prefixo-url> [destino.png]   # PNG + texto visivel da aba ja aberta, so leitura (sem modelo, sem chave)
#   browser-jev.ps1 aba <prefixo-url> -Meta "..."     # agente NA aba ja aberta e logada (usa chave TypeSafe)
#   browser-jev.ps1 objetivo <url> -Meta "..."        # agente numa aba propria (usa chave TypeSafe)
#
# Qualquer URL http(s) (o dono liberou em 2026-12-09). Nao abre nem inicia o Chrome: se a depuracao remota nao estiver autorizada, avisa e sai.
# As chaves (TypeSafe, LLM de texto) vem do cofre DPAPI, vao para $env: SO deste processo e so em aba/objetivo. Nunca grava .env.
# Variaveis: JEV_ULTRAFAST_DIR, JEV_MODELO, JEV_TEXT_MODEL_BASE_URL, JEV_TEXT_MODEL, JEV_TEXT_MODEL_REASONING (.env do compasso).
param(
    [Parameter(Position = 0)][string]$Cmd = '',
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Args2 = @(),
    [string[]]$Meta = @(),
    [int]$Tempo = 0
)
$ErrorActionPreference = 'Stop'

function Uso {
    @'
browser-jev.ps1 - Chrome do dono pelo jev-ultrafast (qualquer http(s); orquestrador e sessao interativa, nunca worker)
  abas                              lista as abas http(s) abertas (nao chama modelo)
  capturar <url> [destino.png]      PNG da viewport (nao chama modelo); padrao: <projeto>\.compasso\capturas\
  ler <prefixo-url> [destino.png]   PNG + texto (.txt) da aba ja aberta; nao navega nem clica
  aba <prefixo-url> -Meta "..."     agente na aba ja aberta e logada (chama a API Jev; tem custo)
  objetivo <url> -Meta "..."        agente numa aba propria (chama a API Jev; tem custo)
  -Tempo <segundos>                 limite (padrao: 60 abas/capturar/ler, 300 aba/objetivo)
Precisa do Chrome aberto com depuracao remota autorizada (chrome://inspect/#remote-debugging).
'@ | Write-Host
}

function Falha([string]$msg, [int]$codigo = 1) { [Console]::Error.WriteLine($msg); exit $codigo }

if (-not $Cmd -or $Cmd -in @('-h', '--help', 'ajuda', '/?')) { Uso; exit 0 }
if ($Cmd -notin @('abas', 'capturar', 'ler', 'aba', 'objetivo')) { Uso; Falha "subcomando desconhecido: $Cmd" 1 }

# ---- lib: HARNESS_HOME (o instalador grava) e harness-env.ps1 ao lado deste script
$harness = [Environment]::GetEnvironmentVariable('HARNESS_HOME', 'Process')
if (-not $harness) { $harness = [Environment]::GetEnvironmentVariable('HARNESS_HOME', 'User') }
$envLib = Join-Path $PSScriptRoot 'harness-env.ps1'
if (Test-Path -LiteralPath $envLib) { . $envLib }
if (-not (Get-Command Get-HarnessVar -ErrorAction SilentlyContinue)) { function Get-HarnessVar([string]$n, [string]$d = '') { $v = [Environment]::GetEnvironmentVariable($n, 'Process'); if ($v) { $v } else { $d } } }

# ---- qualquer host http(s), sem usuario@ no URL; vale o que o parser de URL le, nao o texto. ler/aba so pegam aba da mesma origem (escolher_aba.py).
function Test-Url([string]$u) {
    $x = $null
    # \ e caractere de controle antes de ?# sao lidos de um jeito por cada parser (.NET, Chrome, Python): recusa
    if ($u -match '^[^?#]*[\\\x00-\x1f]' -or -not [Uri]::TryCreate($u, [UriKind]::Absolute, [ref]$x)) { return $false }
    return ($x.Scheme -in 'http', 'https' -and $x.Host -and -not $x.UserInfo)
}

$precisaUrl = $Cmd -in @('capturar', 'ler', 'aba', 'objetivo')
if ($precisaUrl) {
    if ($Args2.Count -lt 1) { Falha "$Cmd precisa de um URL (ou prefixo de URL)." 1 }
    if (-not (Test-Url $Args2[0])) { Falha "recusado: URL http(s) invalido. Recebido: $($Args2[0])" 2 }
}
if ($Cmd -in @('aba', 'objetivo') -and ($Meta | Where-Object { $_ -and $_.Trim() }).Count -eq 0) { Falha "$Cmd precisa de -Meta ""..."" (objetivo curto)." 1 }

# ---- uv e jev-ultrafast
$dir = [Environment]::ExpandEnvironmentVariables([string](Get-HarnessVar 'JEV_ULTRAFAST_DIR' (Join-Path $env:USERPROFILE 'tools\jev-ultrafast')))
if (-not (Test-Path -LiteralPath (Join-Path $dir 'pyproject.toml'))) { Falha "jev-ultrafast nao encontrado em $dir (JEV_ULTRAFAST_DIR). Rode o instalador do compasso." 3 }
$uv = Join-Path $env:USERPROFILE '.local\bin\uv.exe'
if (-not (Test-Path -LiteralPath $uv)) { $c = Get-Command uv -ErrorAction SilentlyContinue; $uv = if ($c) { $c.Source } else { '' } }
if (-not $uv) { Falha 'uv nao encontrado. Instale: winget install astral-sh.uv' 3 }

# ---- Chrome com depuracao remota acessivel? (so olha porta local; nao abre nem controla o Chrome)
function Test-Porta([int]$p) {
    $c = New-Object Net.Sockets.TcpClient
    try { $a = $c.BeginConnect('127.0.0.1', $p, $null, $null); return ($a.AsyncWaitHandle.WaitOne(500) -and $c.Connected) } catch { return $false } finally { $c.Close() }
}
function Test-ChromeDepuracao {
    if ($env:BU_CDP_WS -or $env:BU_CDP_URL) { return $true }
    $perfis = @('Google\Chrome', 'Google\Chrome SxS', 'Google\Chrome Beta', 'Google\Chrome Dev', 'Chromium', 'Microsoft\Edge')
    foreach ($p in $perfis) {
        $f = Join-Path $env:LOCALAPPDATA "$p\User Data\DevToolsActivePort"
        if (Test-Path -LiteralPath $f) {
            $l = @(Get-Content -LiteralPath $f -TotalCount 1 -ErrorAction SilentlyContinue)
            if ($l.Count -and $l[0] -match '^\d+$' -and (Test-Porta ([int]$l[0]))) { return $true }
        }
    }
    foreach ($p in 9222, 9223) { if (Test-Porta $p) { return $true } }
    return $false
}
if (-not (Test-ChromeDepuracao)) {
    Falha ("Chrome com depuracao remota nao esta acessivel (porta fechada). Peca ao dono para abrir o Chrome e ligar 'Allow remote debugging' em chrome://inspect/#remote-debugging, e aceitar o aviso. Nao abri nem controlei o Chrome.") 4
}

# ---- executa python do jev-ultrafast com limite de tempo (mata a arvore ao estourar)
function Quote-Arg([string]$s) { '"' + (($s -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"' }
function Invoke-Py([string]$Script, [string[]]$PyArgs, [int]$Segundos, [switch]$Captura) {
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $uv; $psi.UseShellExecute = $false; $psi.WorkingDirectory = $dir
    $psi.Arguments = (@('run', '--no-sync', '--project', $dir, 'python', $Script) + $PyArgs | ForEach-Object { Quote-Arg $_ }) -join ' '
    if ($Captura) { $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true }
    $p = [Diagnostics.Process]::Start($psi)
    if ($Captura) { $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync() }
    if (-not $p.WaitForExit($Segundos * 1000)) {
        & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
        Falha "tempo esgotado ($Segundos s): processo encerrado. Se o Chrome mostrou 'Allow remote debugging?', o dono precisa aceitar e rodar de novo. A aba do dono nao e fechada por este script." 5
    }
    $p.WaitForExit()
    $r = [pscustomobject]@{ Codigo = $p.ExitCode; Saida = ''; Erro = '' }
    if ($Captura) { $r.Saida = $o.Result; $r.Erro = $e.Result }
    return $r
}

# ---- destino do PNG (capturar/ler): nome sem pasta vai para <projeto>\.compasso\capturas; devolve caminho absoluto e cria a pasta
function Resolve-DestinoPng([string]$Padrao) {
    $dest = if ($Args2.Count -ge 2) { $Args2[1] } else { $Padrao }
    if ($dest -notmatch '\.png$') { Falha 'destino deve terminar em .png' 1 }
    if (-not [IO.Path]::IsPathRooted($dest) -and -not ($dest -match '[\\/]')) {
        $base = $null
        $pl = if ($harness) { Join-Path $harness 'orquestra\lib\projeto.ps1' } else { '' }
        if ($pl -and (Test-Path -LiteralPath $pl)) { . $pl; $pr = Find-Projeto; if ($pr) { $base = Join-Path $pr '.compasso\capturas' } }
        if (-not $base) { $base = Join-Path ([IO.Path]::GetTempPath()) 'compasso-capturas' }
        $dest = Join-Path $base $dest
    }
    $dest = [IO.Path]::GetFullPath($(if ([IO.Path]::IsPathRooted($dest)) { $dest } else { Join-Path (Get-Location).ProviderPath $dest }))
    New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
    return $dest
}

# ---- chaves: so aba/objetivo; os demais nao decifram nada e ainda limpam as herdadas do ambiente
$nomesChave = 'TYPESAFE_API_KEY', 'TYPESAFE_MODEL', 'TEXT_MODEL_API_KEY', 'TEXT_MODEL_BASE_URL', 'TEXT_MODEL', 'TEXT_MODEL_REASONING'
foreach ($n in $nomesChave) { [Environment]::SetEnvironmentVariable($n, $null, 'Process') }
$usaModelo = $Cmd -in @('aba', 'objetivo')
try {
    if ($usaModelo) {
        $ts = Join-Path $harness 'orquestra\lib\typesafe.ps1'
        if (-not $harness -or -not (Test-Path -LiteralPath $ts)) { Falha 'typesafe.ps1 nao encontrado (HARNESS_HOME). Rode o instalador do compasso.' 3 }
        . $ts
        $k = Get-TypeSafeKey
        if (-not $k) { Falha 'chave TypeSafe nao encontrada no cofre. Rode o instalador do compasso num terminal.' 3 }
        $env:TYPESAFE_API_KEY = $k
        $env:TYPESAFE_MODEL = [string](Get-HarnessVar 'JEV_MODELO' 'jev-latest')
        $t = Get-DpapiSecret 'textmodel'
        if ($t) { $env:TEXT_MODEL_API_KEY = $t } else { [Console]::Error.WriteLine('aviso: chave do LLM de texto ausente; passos TYPE_TEXT vao falhar.') }
        $env:TEXT_MODEL_BASE_URL = [string](Get-HarnessVar 'JEV_TEXT_MODEL_BASE_URL' 'https://openrouter.ai/api/v1')
        $env:TEXT_MODEL = [string](Get-HarnessVar 'JEV_TEXT_MODEL' 'inception/mercury-2.5')
        $env:TEXT_MODEL_REASONING = [string](Get-HarnessVar 'JEV_TEXT_MODEL_REASONING' 'none')
    }

    $rodar = Join-Path $PSScriptRoot 'rodar-na-aba.py'
    switch ($Cmd) {
        'abas' {
            $seg = if ($Tempo -gt 0) { $Tempo } else { 60 }
            $r = Invoke-Py $rodar @('http://localhost') $seg -Captura
            if ($r.Codigo -ne 0) { Falha ("falha ao listar abas: " + (($r.Erro -split "`n" | Select-Object -Last 3) -join ' ')) 6 }
            $linhas = @($r.Saida -split "`r?`n" | Where-Object { $_.Trim() })
            $loc = @($linhas | Where-Object { Test-Url $_ })
            $loc | ForEach-Object { Write-Host $_ }
            Write-Host ("{0} aba(s); {1} outra(s) omitida(s)." -f $loc.Count, ($linhas.Count - $loc.Count))
        }
        'capturar' {
            $seg = if ($Tempo -gt 0) { $Tempo } else { 60 }
            $dest = Resolve-DestinoPng 'tela.png'
            $r = Invoke-Py (Join-Path $PSScriptRoot 'capturar-png.py') @($Args2[0], $dest) $seg
            if ($r.Codigo -ne 0 -or -not (Test-Path -LiteralPath $dest)) { Falha 'captura falhou (veja a saida acima).' 6 }
            Write-Host "PNG: $dest"
        }
        'ler' {
            $seg = if ($Tempo -gt 0) { $Tempo } else { 60 }
            $png = Resolve-DestinoPng 'aba.png'
            $txt = [IO.Path]::ChangeExtension($png, '.txt')
            $r = Invoke-Py (Join-Path $PSScriptRoot 'ler-aba.py') @($Args2[0], $png, $txt) $seg
            if ($r.Codigo -ne 0) { Falha 'leitura falhou (veja a saida acima).' 6 }
            Write-Host "PNG: $png"
            Write-Host "TXT: $txt"
        }
        'aba' {
            $seg = if ($Tempo -gt 0) { $Tempo } else { 300 }
            $pa = @($Args2[0]); foreach ($m in $Meta) { $pa += '--goal'; $pa += $m }
            $r = Invoke-Py $rodar $pa $seg
            exit $r.Codigo
        }
        'objetivo' {
            $seg = if ($Tempo -gt 0) { $Tempo } else { 300 }
            $pa = @('--url', $Args2[0]); foreach ($m in $Meta) { $pa += '--goal'; $pa += $m }
            $r = Invoke-Py (Join-Path $dir 'examples\run.py') $pa $seg
            exit $r.Codigo
        }
    }
} finally {
    foreach ($n in $nomesChave) { [Environment]::SetEnvironmentVariable($n, $null, 'Process') }
}
