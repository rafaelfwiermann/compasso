# Baixa o ai-memory e a DLL do Visual C++ que ele pede, nas versoes fixas de nucleo\memoria-versao.json, confere os
# sha256 (e a assinatura da Microsoft na DLL) e deixa em nucleo\bin\memoria.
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

# Baixa um zip (o .vsix da Microsoft tambem e um), confere o sha256 e tira dele os arquivos pedidos para $temp\nova.
# Cada pedido e um padrao do -like que tem de achar um item so.
function Get-Conferido([string]$Endereco, [string]$Sha, [string[]]$Pedidos) {
    if ($Endereco -notlike 'https://*') { throw "o endereco em nucleo\memoria-versao.json nao e https: $Endereco" }
    $zip = "$temp\baixado.zip"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $Endereco -OutFile $zip -UseBasicParsing
    }
    catch { throw "nao consegui baixar $Endereco. Confira a internet e rode de novo. Detalhe: $($_.Exception.Message)" }
    if (-not (Test-Sha $zip $Sha)) { throw "o que veio de $Endereco nao confere (sha256 diferente): veio cortado ou nao e o arquivo oficial. Rode de novo." }

    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $aberto = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
            foreach ($pedido in $Pedidos) {
                $itens = @($aberto.Entries | Where-Object { $_.FullName -like $pedido })
                if ($itens.Count -ne 1) { throw "esperava um $pedido dentro dele, achei $($itens.Count)" }
                [IO.Compression.ZipFileExtensions]::ExtractToFile($itens[0], "$temp\nova\$($itens[0].Name)")
            }
        }
        finally { $aberto.Dispose() }
    }
    catch { throw "o arquivo de $Endereco esta estragado, nao consegui extrair. Detalhe: $($_.Exception.Message)" }
}

$codigo = 0
try {
    $fixa = Get-Content -LiteralPath "$PSScriptRoot\nucleo\memoria-versao.json" -Raw | ConvertFrom-Json
    if ((Test-Sha "$destino\ai-memory.exe" $fixa.sha256_exe) -and (Test-Sha "$destino\vcruntime140.dll" $fixa.sha256_dll) -and
        (Test-Path -LiteralPath "$destino\LICENSE")) {
        Write-Host "ai-memory $($fixa.versao) ja esta em $destino"
        exit 0
    }

    New-Item -ItemType Directory -Force "$temp\nova" | Out-Null
    Write-Host "Baixando o ai-memory $($fixa.versao)..."
    Get-Conferido $fixa.endereco $fixa.sha256_zip 'ai-memory.exe', 'LICENSE'
    if (-not (Test-Sha "$temp\nova\ai-memory.exe" $fixa.sha256_exe)) { throw 'o ai-memory.exe extraido nao confere (sha256 diferente do de nucleo\memoria-versao.json).' }

    # o ai-memory.exe pede vcruntime140.dll, que nao vem no Windows: vai ao lado dele, do pacote oficial da Microsoft
    Write-Host "Baixando o Visual C++ Runtime $($fixa.vc_versao), da Microsoft..."
    Get-Conferido $fixa.vc_endereco $fixa.vc_sha256_pacote '*/x64/*.CRT/vcruntime140.dll'
    $dll = "$temp\nova\vcruntime140.dll"
    if (-not (Test-Sha $dll $fixa.sha256_dll)) { throw 'a vcruntime140.dll extraida nao confere (sha256 diferente do de nucleo\memoria-versao.json).' }
    $assinatura = Get-AuthenticodeSignature -LiteralPath $dll
    if ($assinatura.Status -ne 'Valid' -or $assinatura.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
        throw "a vcruntime140.dll nao tem assinatura valida da Microsoft ($($assinatura.Status))."
    }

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
