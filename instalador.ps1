# Monta o instalador do compasso (Windows x64, por usuario, sem administrador) e confere o que vai dentro.
# Sai em .compasso\instalador\Compasso Setup.exe. Nao executa o instalador e nao instala nada neste computador.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\instalador.ps1
#   ... -File .\instalador.ps1 -ConferirPacote <pasta win-unpacked>     so confere um pacote ja montado
#   ... -File .\instalador.ps1 -ConferirPrograma <exe>                  so as DLLs que um programa pede (atualizar-memoria.mjs)
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param([string]$ConferirPacote, [string]$ConferirPrograma)
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot

# Nomes das DLLs que um .exe, .dll ou .node pede para carregar (tabela de importacao do formato PE).
function Get-DllPedida([string]$Arquivo) {
    $b = [IO.File]::ReadAllBytes($Arquivo)
    $pe = [BitConverter]::ToInt32($b, 60)
    if ([BitConverter]::ToUInt32($b, $pe) -ne 0x4550) { throw "$Arquivo nao e um programa do Windows." }
    $opcional = $pe + 24
    $tabelaSecoes = $opcional + [BitConverter]::ToUInt16($b, $pe + 20)
    $secoes = for ($i = 0; $i -lt [BitConverter]::ToUInt16($b, $pe + 6); $i++) {
        $s = $tabelaSecoes + 40 * $i + 8
        , @(0, 4, 8, 12 | ForEach-Object { [BitConverter]::ToUInt32($b, $s + $_) }) # tamanho, endereco, tamanho no disco, posicao
    }
    $posicao = {
        param($rva)
        foreach ($s in $secoes) {
            if ($rva -ge $s[1] -and $rva -lt $s[1] + [Math]::Max($s[0], $s[2])) { return [int]($rva - $s[1] + $s[3]) }
        }
        throw "$Arquivo esta danificado: endereco fora das secoes."
    }
    $diretorios = $opcional + $(if ([BitConverter]::ToUInt16($b, $opcional) -eq 0x20b) { 112 } else { 96 })
    $rva = [BitConverter]::ToUInt32($b, $diretorios + 8)
    if (-not $rva) { return }
    for ($d = & $posicao $rva; ; $d += 20) {
        $nome = [BitConverter]::ToUInt32($b, $d + 12)
        if (-not $nome) { break }
        $inicio = & $posicao $nome
        [Text.Encoding]::ASCII.GetString($b, $inicio, [Array]::IndexOf($b, [byte]0, $inicio) - $inicio)
    }
}

# Estar no System32 nao basta: esta maquina pode ter o Visual C++ (vcruntime140.dll) que a do usuario nao tem.
function Test-DllDoWindows([string]$Nome) {
    if ($Nome -match '^(api|ext)-ms-') { return $true }
    $dll = Join-Path "$env:SystemRoot\System32" $Nome
    (Test-Path -LiteralPath $dll) -and (Get-Item -LiteralPath $dll).VersionInfo.ProductName -match 'Windows'
}

# Devolve o que um programa pede e nao vem no Windows nem ao lado dele (nada = bom).
function Get-DllEstranha([string]$Arquivo) {
    $exe = Get-Item -LiteralPath $Arquivo
    $pedidas = @(Get-DllPedida $exe.FullName)
    # sem isto, uma falha do leitor aprovaria qualquer programa
    if ($pedidas -notcontains 'kernel32.dll') { "Nao consegui ler as DLLs de $($exe.Name)." }
    foreach ($dll in $pedidas) {
        if ((Test-Path -LiteralPath (Join-Path $exe.DirectoryName $dll)) -or (Test-DllDoWindows $dll)) { continue }
        "$($exe.Name) pede $dll, que nao vem no Windows nem ao lado dele."
    }
}

# Devolve o que esta errado no pacote desempacotado (nada = pacote bom).
function Test-Pacote([string]$Pasta) {
    $Pasta = (Resolve-Path -LiteralPath $Pasta).ProviderPath.TrimEnd('\')
    $soltos = Join-Path $Pasta 'resources\app.asar.unpacked'

    if (-not (Test-Path -LiteralPath "$soltos\node_modules\node-pty-nativo\prebuilds\win32-x64\conpty.node")) {
        'O node-pty-nativo nao entrou no pacote. Apague app\node_modules, rode de novo e confira o package.json.'
    }
    if (-not (Test-Path -LiteralPath "$Pasta\resources\nucleo\nucleo.exe")) {
        'Falta o nucleo.exe em resources\nucleo. O servidor nao foi compilado ou o electron-builder.json nao o inclui.'
    }

    # cada linha que o patch acrescenta tem de estar no arquivo que vai no pacote
    $patch = Get-ChildItem -LiteralPath "$raiz\app\patches" -Filter 'node-pty+*.patch' -ErrorAction SilentlyContinue | Select-Object -First 1
    $semPatch = @()
    if (-not $patch) { $semPatch = @('app\patches') }
    else {
        $alvo = $null
        foreach ($linha in Get-Content -LiteralPath $patch.FullName -Encoding UTF8) {
            if ($linha -match '^\+\+\+ b/(.+)$') {
                $alvo = $Matches[1].Trim()
                $arquivo = Join-Path $soltos $alvo
                $texto = if (Test-Path -LiteralPath $arquivo) { [IO.File]::ReadAllText($arquivo) } else { '' }
            }
            elseif ($alvo -and $linha.StartsWith('+') -and -not $texto.Contains($linha.Substring(1).Trim())) { $semPatch += $alvo }
        }
    }
    if ($semPatch) {
        "O patch do node-pty nao esta aplicado no pacote ($(($semPatch | Select-Object -Unique) -join ', ')). Rode npm ci em app e veja se o patch-package avisou erro."
    }

    # a memoria entre conversas: o programa, a DLL que ele pede e a licenca, nas versoes de memoria-versao.json
    $fixa = Get-Content -LiteralPath "$raiz\nucleo\memoria-versao.json" -Raw | ConvertFrom-Json
    $memoria = @{ 'ai-memory.exe' = $fixa.sha256_exe; 'vcruntime140.dll' = $fixa.sha256_dll; 'LICENSE' = '' }
    foreach ($nome in $memoria.Keys) {
        $arquivo = "$Pasta\resources\nucleo\memoria\$nome"
        if (-not (Test-Path -LiteralPath $arquivo)) { "Falta o $nome em resources\nucleo\memoria. Rode .\memoria.ps1 e confira o electron-builder.json." }
        elseif ($memoria[$nome] -and (Get-FileHash -LiteralPath $arquivo -Algorithm SHA256).Hash -ne $memoria[$nome]) {
            "O $nome do pacote nao e o fixado em nucleo\memoria-versao.json (sha256 diferente)."
        }
    }

    # DLL aceita: do Windows, ou do pacote na pasta do proprio arquivo (.dll e .node tambem acham na pasta do Compasso.exe)
    $programas = @(Get-ChildItem -LiteralPath $Pasta -Recurse -File | Where-Object { '.exe', '.dll', '.node' -contains $_.Extension })
    $lidos = @{}
    foreach ($p in $programas) {
        $pedidas = @(Get-DllPedida $p.FullName)
        $lidos[$p.FullName.Substring($Pasta.Length + 1)] = $pedidas
        foreach ($dll in $pedidas) {
            if ((Test-Path -LiteralPath (Join-Path $p.DirectoryName $dll)) -or
                ($p.Extension -ne '.exe' -and (Test-Path -LiteralPath (Join-Path $Pasta $dll))) -or
                (Test-DllDoWindows $dll)) { continue }
            "$($p.FullName.Substring($Pasta.Length + 1)) pede $dll, que nao vem no Windows nem no pacote."
        }
    }
    # prova de que o leitor funciona: sem isto, uma falha dele aprovaria qualquer pacote
    foreach ($principal in 'Compasso.exe', 'resources\nucleo\nucleo.exe', 'resources\nucleo\memoria\ai-memory.exe') {
        if ($lidos.ContainsKey($principal) -and $lidos[$principal] -notcontains 'kernel32.dll') {
            "Nao consegui ler as DLLs de $principal (o kernel32.dll nao apareceu): a conferencia de DLLs nao vale."
        }
    }
    if (-not $lidos.ContainsKey('Compasso.exe')) { "Falta o Compasso.exe em $Pasta." }
}

# mesma conta do preparar.ps1, so para o que o instalador usa (o Claude Code nao entra aqui)
function Test-Programa([string]$Nome, [string]$Pergunta, [string]$Minima) {
    $achado = Get-Command $Nome -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $achado) { throw "$Nome nao encontrado. Veja como instalar em docs\outro-pc.md, secao 1." }
    if ($Minima -and ("$(& $achado.Source $Pergunta)" -notmatch '\d+\.\d+(\.\d+)?' -or [version]$Matches[0] -lt [version]$Minima)) {
        throw "$Nome e antigo; precisa do $Minima ou mais novo. Veja docs\outro-pc.md, secao 1."
    }
}

function Invoke-Passo([string]$Nome, [string]$Pasta, [scriptblock]$Comando) {
    Write-Host "== $Nome" -ForegroundColor Cyan
    Push-Location -LiteralPath $Pasta
    try {
        & $Comando
        if ($LASTEXITCODE -ne 0) { throw "Falhou: $Nome (codigo $LASTEXITCODE). Veja a saida acima." }
    }
    finally { Pop-Location }
}

function Assert-Pacote([string]$Pasta) {
    Write-Host '== Conferindo o pacote' -ForegroundColor Cyan
    $erros = @(Test-Pacote $Pasta)
    if ($erros) { throw "O pacote esta incompleto:`n  - $($erros -join "`n  - ")" }
    Write-Host 'Pacote conferido: node-pty-nativo, patch do node-pty, nucleo.exe, memoria e DLLs.' -ForegroundColor Green
}

$saida = Join-Path $raiz '.compasso\instalador'
$instalador = Join-Path $saida 'Compasso Setup.exe'
try {
    if ($ConferirPrograma) {
        $erros = @(Get-DllEstranha $ConferirPrograma)
        if ($erros) { throw ($erros -join "`n") }
        exit 0
    }

    if ($ConferirPacote) {
        Assert-Pacote $ConferirPacote
        exit 0
    }

    $goMinimo = (Select-String -LiteralPath "$raiz\nucleo\go.mod" -Pattern '^go (\S+)').Matches[0].Groups[1].Value
    Test-Programa go 'version' $goMinimo
    Test-Programa node '--version' '22.13'
    Test-Programa npm.cmd '--version' ''

    # o npm ci apaga o node_modules: com o compasso desta pasta aberto, ele quebraria no meio do trabalho
    $abertos = @(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$raiz\app\", 'OrdinalIgnoreCase') })
    if ($abertos) { throw "O compasso desta pasta esta aberto (PID $($abertos.Id -join ', ')). Feche o app e rode de novo." }

    Invoke-Passo 'Memoria entre conversas (memoria.ps1)' $raiz { & "$raiz\memoria.ps1" }

    # nada de uma montagem anterior pode entrar nesta, nem sobrar como se fosse o resultado dela
    foreach ($velho in $saida, "$raiz\app\dist") {
        if (Test-Path -LiteralPath $velho) { Remove-Item -LiteralPath $velho -Recurse -Force }
    }

    # -trimpath: sem ele o exe leva os caminhos deste computador dentro
    $env:GOOS = 'windows'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
    Invoke-Passo 'Servidor (go build, canal stable)' "$raiz\nucleo" { go build -trimpath -ldflags '-X main.canal=stable' -o "$saida\montagem\nucleo.exe" . }
    Invoke-Passo 'Dependencias (npm ci)' "$raiz\app" { npm.cmd ci }
    Invoke-Passo 'Binario do Electron' "$raiz\app" { npm.cmd run electron:baixar }
    Invoke-Passo 'Tela (tsc)' "$raiz\app" { npm.cmd run compilar }
    Invoke-Passo 'Instalador (electron-builder)' "$raiz\app" { npx.cmd --no-install electron-builder --win --x64 --config electron-builder.json }

    try { Assert-Pacote "$saida\win-unpacked" }
    catch {
        # instalador de pacote reprovado nao fica para ser distribuido por engano
        if (Test-Path -LiteralPath $instalador) { Remove-Item -LiteralPath $instalador -Force }
        throw
    }
    if (-not (Test-Path -LiteralPath $instalador)) { throw "O electron-builder terminou sem gerar $instalador." }

    Write-Host ''
    Write-Host 'Instalador pronto:' -ForegroundColor Green
    Write-Host "  $instalador"
    Write-Host ('  tamanho: {0:N1} MB' -f ((Get-Item -LiteralPath $instalador).Length / 1MB))
    Write-Host "  sha256:  $((Get-FileHash -LiteralPath $instalador -Algorithm SHA256).Hash.ToLower())"
}
catch {
    Write-Host ''
    Write-Host "Nao terminei: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
