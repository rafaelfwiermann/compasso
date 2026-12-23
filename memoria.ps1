# Baixa o ai-memory na versao fixa de nucleo\memoria-versao.json, confere os sha256 e deixa em nucleo\bin\memoria.
# Nao instala nem configura nada. Se ja esta certo, nao baixa. Sai com 1 quando falha, sem mudar o que havia.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\memoria.ps1
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # no PowerShell 5 a barra de progresso deixa o download muito lento
$bin = "$PSScriptRoot\nucleo\bin"
$destino = "$bin\memoria"
$temp = "$bin\memoria-tmp-$PID"

function Test-Sha([string]$Arquivo, [string]$Sha) {
    (Test-Path -LiteralPath $Arquivo) -and (Get-FileHash -LiteralPath $Arquivo -Algorithm SHA256).Hash -eq $Sha
}

$codigo = 0
try {
    $fixa = Get-Content -LiteralPath "$PSScriptRoot\nucleo\memoria-versao.json" -Raw | ConvertFrom-Json
    if ((Test-Sha "$destino\ai-memory.exe" $fixa.sha256_exe) -and (Test-Path -LiteralPath "$destino\LICENSE")) {
        Write-Host "ai-memory $($fixa.versao) ja esta em $destino"
        exit 0
    }
    if ($fixa.endereco -notlike 'https://*') { throw "o endereco em nucleo\memoria-versao.json nao e https: $($fixa.endereco)" }

    New-Item -ItemType Directory -Force "$temp\nova" | Out-Null
    $zip = "$temp\ai-memory.zip"
    Write-Host "Baixando o ai-memory $($fixa.versao)..."
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $fixa.endereco -OutFile $zip -UseBasicParsing
    }
    catch { throw "nao consegui baixar $($fixa.endereco). Confira a internet e rode de novo. Detalhe: $($_.Exception.Message)" }
    if (-not (Test-Sha $zip $fixa.sha256_zip)) { throw 'o zip baixado nao confere (sha256 diferente): veio cortado ou nao e o arquivo oficial. Rode de novo.' }

    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $aberto = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
            foreach ($nome in 'ai-memory.exe', 'LICENSE') {
                $item = $aberto.GetEntry($nome)
                if (-not $item) { throw "falta $nome dentro dele" }
                [IO.Compression.ZipFileExtensions]::ExtractToFile($item, "$temp\nova\$nome")
            }
        }
        finally { $aberto.Dispose() }
    }
    catch { throw "o zip esta estragado, nao consegui extrair. Detalhe: $($_.Exception.Message)" }
    if (-not (Test-Sha "$temp\nova\ai-memory.exe" $fixa.sha256_exe)) { throw 'o ai-memory.exe extraido nao confere (sha256 diferente do de nucleo\memoria-versao.json).' }

    # troca a pasta inteira por renomeacao; se a nova nao entrar, a antiga volta
    try {
        $havia = Test-Path -LiteralPath $destino
        if ($havia) { [IO.Directory]::Move($destino, "$temp\velha") }
        try { [IO.Directory]::Move("$temp\nova", $destino) }
        catch {
            if ($havia) { [IO.Directory]::Move("$temp\velha", $destino) }
            throw
        }
    }
    catch { throw "nao consegui trocar $destino. Feche o compasso e rode de novo. Detalhe: $($_.Exception.Message)" }
    Write-Host "ai-memory $($fixa.versao) pronto em $destino"
}
catch {
    Write-Host "Nao trouxe o ai-memory: $($_.Exception.Message)" -ForegroundColor Red
    $codigo = 1
}
finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $codigo
