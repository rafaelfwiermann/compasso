# Confere o que o compasso precisa neste PC, diz o que falta e compila o servidor e o app.
# Nao instala programa e nao muda configuracao fora desta pasta. Rode com o compasso FECHADO. Passo a passo: docs\outro-pc.md
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\preparar.ps1                so assim roda com scripts bloqueados
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\preparar.ps1 -SoConferir    confere e nao compila
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param([switch]$SoConferir)
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
$faltas = @()

function Write-Item([string]$Estado, [string]$Texto) {
    $cor = @{ OK = 'Green'; FALTA = 'Red'; AVISO = 'Yellow' }[$Estado]
    Write-Host ('{0,-6} {1}' -f $Estado, $Texto) -ForegroundColor $cor
}

# Confere um programa do PATH; com $Minima, tambem a versao que "$Nome $Pergunta" responde.
function Test-Programa([string]$Nome, [string]$Pergunta, [string]$Minima, [string]$Instalar) {
    $achado = Get-Command $Nome -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $achado) {
        Write-Item FALTA "$Nome nao encontrado. Instale: $Instalar"
        $script:faltas += $Nome
        return
    }
    $versao = ''
    try { if ("$(& $achado.Source ($Pergunta -split ' '))" -match '\d+\.\d+(\.\d+)?') { $versao = $Matches[0] } } catch {}
    if ($Minima -and (-not $versao -or [version]$versao -lt [version]$Minima)) {
        Write-Item FALTA "$Nome $versao e antigo; precisa do $Minima ou mais novo. Instale: $Instalar"
        $script:faltas += $Nome
        return
    }
    Write-Item OK "$Nome $versao"
}

$goMinimo = (Select-String -Path "$raiz\nucleo\go.mod" -Pattern '^go (\S+)').Matches[0].Groups[1].Value

Test-Programa git '--version' '' 'winget install -e --id Git.Git'
Test-Programa go 'version' $goMinimo 'winget install -e --id GoLang.Go'
Test-Programa node '--version' '22.13' 'winget install -e --id OpenJS.NodeJS.22'
Test-Programa npm.cmd '--version' '' 'vem junto com o Node: winget install -e --id OpenJS.NodeJS.22'

# A mesma ordem do app (acharClaude em app\src\main\claude.ts): mudou la, mude aqui.
function Find-Claude {
    if ($env:COMPASSO_APP_CLAUDE) {
        if (Test-Path -LiteralPath $env:COMPASSO_APP_CLAUDE -PathType Leaf) { return $env:COMPASSO_APP_CLAUDE }
        return
    }
    $noPath = Get-Command claude -CommandType Application -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -in '.exe', '.cmd', '.bat' } | Select-Object -First 1
    if ($noPath) {
        $doNpm = Join-Path (Split-Path $noPath.Source) 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'
        if ($noPath.Extension -ne '.exe' -and (Test-Path -LiteralPath $doNpm -PathType Leaf)) { return $doNpm }
        return $noPath.Source
    }
    @(
        "$env:USERPROFILE\.local\bin\claude.exe"
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\claude.exe"
        "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\claude.exe"
    ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}

$claudeMinimo = '2.1.139' # abaixo disso os hooks do compasso nao funcionam
$instalarClaude = 'irm https://claude.ai/install.ps1 | iex  (ou winget install -e --id Anthropic.ClaudeCode, ou npm.cmd install -g @anthropic-ai/claude-code)'
$claude = Find-Claude
if (-not $claude) {
    if ($env:COMPASSO_APP_CLAUDE) { Write-Item FALTA "COMPASSO_APP_CLAUDE aponta para $($env:COMPASSO_APP_CLAUDE), que nao existe. Corrija ou apague a variavel." }
    else { Write-Item FALTA "Claude Code nao encontrado (PATH, instalador do site e winget). Instale pelo PowerShell: $instalarClaude" }
    $faltas += 'claude'
}
else {
    if ($env:COMPASSO_APP_CLAUDE) { Write-Item AVISO "COMPASSO_APP_CLAUDE esta definida: o app usa $claude no lugar do Claude Code" }
    $versao = ''
    try { if ("$(& $claude --version)" -match '\d+\.\d+\.\d+') { $versao = $Matches[0] } } catch {}
    if (-not $versao) { Write-Item AVISO "claude em $claude nao respondeu a versao" }
    elseif ([version]$versao -lt [version]$claudeMinimo) {
        Write-Item AVISO "claude $versao e antigo: o compasso precisa do $claudeMinimo ou mais novo. Atualize com: claude update (ou o mesmo comando que instalou)"
    }
    else { Write-Item OK "claude $versao ($claude)" }
}

if (Get-Command gh -CommandType Application -ErrorAction SilentlyContinue) { Write-Item OK 'gh (GitHub CLI)' }
else { Write-Item AVISO 'gh nao encontrado: sem ele o compasso abre, mas voce nao abre PR por linha de comando (winget install -e --id GitHub.cli)' }

if ($faltas) {
    Write-Host ''
    Write-Host "Falta: $($faltas -join ', '). Instale, abra um PowerShell NOVO (para o PATH atualizar) e rode de novo. Nada foi mudado." -ForegroundColor Red
    exit 1
}
if ($SoConferir) {
    Write-Host 'Tudo certo para compilar.' -ForegroundColor Green
    exit 0
}

# compilar apaga o node_modules: com o compasso desta pasta aberto, ele quebraria no meio do trabalho
$abertos = @(Get-Process nucleo, electron -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and ($_.Path.StartsWith("$raiz\nucleo\", 'OrdinalIgnoreCase') -or $_.Path.StartsWith("$raiz\app\", 'OrdinalIgnoreCase')) })
if ($abertos) {
    Write-Host "O compasso desta pasta esta aberto (PID $($abertos.Id -join ', ')). Feche o app e rode de novo. Nada foi mudado." -ForegroundColor Red
    exit 1
}

try {
    Write-Host '== Servidor (go build)' -ForegroundColor Cyan
    Push-Location "$raiz\nucleo"
    try {
        go build -o bin\nucleo.exe .
        if ($LASTEXITCODE -ne 0) { throw "Falhou: go build (codigo $LASTEXITCODE). Veja a saida acima." }
    }
    finally { Pop-Location }
    & "$raiz\app\build.ps1"
}
catch {
    Write-Host ''
    Write-Host "Nao terminei: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'As saidas provaveis estao em docs\outro-pc.md, secao "Problemas provaveis".'
    exit 1
}

Write-Host '== Memoria entre conversas (ai-memory)' -ForegroundColor Cyan
& "$raiz\memoria.ps1"
if ($LASTEXITCODE -ne 0) { Write-Item AVISO 'sem o ai-memory o compasso funciona, so nao guarda memoria. Para tentar de novo: .\memoria.ps1' }

Write-Host ''
Write-Host 'Compilado. Para abrir o compasso nesta pasta:' -ForegroundColor Green
Write-Host "  & `"$raiz\nucleo\bin\nucleo.exe`" app -projeto `"$raiz`" -app `"$raiz\app`""
