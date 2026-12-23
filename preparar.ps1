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

# O app procura o Claude Code assim (acharClaude em app\src\main\ptys.ts): claude.cmd no PATH e o claude.exe do pacote ao lado.
$instalarClaude = 'npm.cmd install -g @anthropic-ai/claude-code'
$cmdClaude = Get-Command claude.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($env:COMPASSO_APP_CLAUDE) {
    Write-Item AVISO "COMPASSO_APP_CLAUDE esta definida: o app usa $($env:COMPASSO_APP_CLAUDE) no lugar do Claude Code"
}
elseif (-not $cmdClaude) {
    Write-Item FALTA "claude.cmd nao esta no PATH. Instale pelo npm (o instalador do site e o do winget nao servem): $instalarClaude"
    $faltas += 'claude'
}
elseif (-not (Test-Path (Join-Path (Split-Path $cmdClaude.Source) 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'))) {
    Write-Item FALTA "o claude.exe nao veio junto do $($cmdClaude.Source). Reinstale: $instalarClaude"
    $faltas += 'claude'
}
else {
    Write-Item OK "claude $("$(& $cmdClaude.Source --version)" -replace ' .*')"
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
