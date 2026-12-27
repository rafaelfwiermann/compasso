# Hot-reload do canal dev: salvar um .go/.md/.sql recompila e troca o servidor (docs/arquitetura-v2.md, 7).
#   .\dev.ps1 [-Porta 7778] [-Fonte <pasta do go.mod>] [-Uma]     (-Uma: um ciclo so, sai 1 se falhar)
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param(
    [int]$Porta = 7778,
    [string]$Fonte = $PSScriptRoot,
    [switch]$Uma
)
$ErrorActionPreference = 'Stop'
if ($Porta -eq 7777) { throw 'a porta 7777 e do stable: nao ha recarga nele' }
$Fonte = (Resolve-Path $Fonte).Path
$bin = Join-Path $Fonte 'bin'
$exe = Join-Path $bin 'nucleo.exe'
$novo = Join-Path $bin 'nucleo.novo.exe'
New-Item -ItemType Directory -Force $bin | Out-Null
if (-not (Test-Path "$bin\.gitignore")) { Set-Content "$bin\.gitignore" '*' }

function Get-Marca {
    (Get-ChildItem $Fonte -Recurse -File -Include *.go, *.md, *.sql | Where-Object { -not $_.FullName.StartsWith("$bin\") } |
        ForEach-Object { "$($_.FullName)|$($_.LastWriteTimeUtc.Ticks)" }) -join "`n"
}

function Invoke-Ciclo {
    $t = [Diagnostics.Stopwatch]::StartNew()
    Push-Location $Fonte
    # stderr do go nao pode virar excecao
    $ErrorActionPreference = 'Continue'
    try { $saida = & go build -o $novo . 2>&1 | ForEach-Object { "$_" }; $codigo = $LASTEXITCODE }
    finally { Pop-Location; $ErrorActionPreference = 'Stop' }
    if ($codigo -ne 0) {
        Write-Host "ERRO de compilacao (servidor nao trocado):`n$($saida -join "`n")" -ForegroundColor Red
        return $false
    }
    Write-Host "build: $($t.ElapsedMilliseconds) ms"
    # o Windows deixa renomear um exe em execucao, mas nao sobrescrever
    Get-ChildItem $bin -Filter 'nucleo.velho-*.exe' | Remove-Item -ErrorAction SilentlyContinue
    if (Test-Path $exe) {
        try { Move-Item $exe (Join-Path $bin "nucleo.velho-$(Get-Date -Format yyyyMMddHHmmssfff).exe") }
        catch {
            Write-Host "ERRO: nao consegui trocar o nucleo.exe (servidor nao trocado): $($_.Exception.Message)`nO app aberto segura esse arquivo: feche o app e abra com nucleo app -recarga." -ForegroundColor Red
            return $false
        }
    }
    Move-Item $novo $exe
    # o servidor so atende quem traz a chave dele; sem o arquivo, e um servidor antigo, que nao pede
    $arq = Join-Path $env:USERPROFILE ".compasso\dev\servidor-$Porta.chave"
    $h = @{}
    if (Test-Path -LiteralPath $arq) { $h['X-Compasso-Chave'] = [IO.File]::ReadAllText($arq) }
    try {
        $r = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Porta/interno/recarregar" -Headers $h -TimeoutSec 10
        Write-Host "recarga pedida: servidor novo pid $($r.pid)"
        if ($r.exe -ne $exe) { Write-Host "AVISO: o servidor da porta $Porta roda de $($r.exe), nao de $exe. Encerre-o e rode de novo." -ForegroundColor Yellow }
    } catch {
        if ($_.Exception.Response) {
            Write-Host "ERRO: o servidor da porta $Porta recusou a recarga: $($_.Exception.Message)" -ForegroundColor Red
            return $false
        }
        & $exe subir -porta $Porta | Out-Host
        if ($LASTEXITCODE -ne 0) { return $false }
    }
    return $true
}

$marca = Get-Marca
$ok = Invoke-Ciclo
if ($Uma) { if ($ok) { exit 0 } else { exit 1 } }
Write-Host "vigiando $Fonte (Ctrl+C para sair; o servidor continua rodando)"
while ($true) {
    # shortcut: compara datas a cada 200 ms (o FileSystemWatcher sincrono perde o que muda durante o build)
    Start-Sleep -Milliseconds 200
    $agora = Get-Marca
    if ($agora -eq $marca) { continue }
    do { $marca = $agora; Start-Sleep -Milliseconds 300; $agora = Get-Marca } while ($agora -ne $marca)
    try { Invoke-Ciclo | Out-Null } catch { Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red }
}
