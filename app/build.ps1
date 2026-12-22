<#
.SYNOPSIS
  Build reproduzivel do app do compasso: dependencias do lockfile, lint, formatacao, compilacao e testes.
.PARAMETER Autoteste
  Depois do build, roda o checklist do spike no app real com o Claude Code (janela fora da tela, sem prompt ao modelo).
  Resultado em out\autoteste\autoteste.json.
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File app\build.ps1 [-Autoteste]
#>
param([switch]$Autoteste)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-Passo([string]$Nome, [scriptblock]$Comando) {
    Write-Host "== $Nome" -ForegroundColor Cyan
    & $Comando
    if ($LASTEXITCODE -ne 0) { throw "Falhou: $Nome (codigo $LASTEXITCODE). Veja a saida acima." }
}

Push-Location $PSScriptRoot
try {
    $versaoNode = [version]((node --version) -replace '^v', '')
    if ($versaoNode.Major -lt 22) { throw "Node $versaoNode encontrado; o app precisa do Node 22 ou mais novo." }

    Invoke-Passo 'Dependencias (npm ci, do package-lock.json)' { npm ci }
    # o Electron 45 nao baixa o binario no install (so no 1o uso): baixa aqui para o build sair completo
    Invoke-Passo 'Binario do Electron' { npm run electron:baixar }
    Invoke-Passo 'Lint, formatacao e compilacao' { npm run build }
    Invoke-Passo 'Testes' { npm test }
    if ($Autoteste) { Invoke-Passo 'Autoteste no app real (Claude Code)' { npm run autoteste } }
    Write-Host "Pronto. Abrir o app: cd $PSScriptRoot; npm start  (ou: npx electron . --pasta <pasta do projeto>)" -ForegroundColor Green
}
finally {
    Pop-Location
}
