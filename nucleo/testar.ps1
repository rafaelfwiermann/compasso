# A bateria do servidor: compila o teste uma vez, roda em partes ao mesmo tempo e mostra so o resumo e as falhas.
#   .\testar.ps1 [-Partes 4] [-Filtro <expressao sobre o nome do teste>]
# Sai com 1 se o teste nao compilar, se algum falhar ou se algum nao rodar. Vale no PowerShell 5.1 e no 7.
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param(
    [ValidateRange(1, 64)][int]$Partes = 4,
    [ValidatePattern('^[^"]*$')][string]$Filtro = '.'
)
$ErrorActionPreference = 'Stop'
$relogio = [Diagnostics.Stopwatch]::StartNew()

function Remove-Pasta([string]$alvo) {
    # o rd nao entra em juncao (o Remove-Item do 5.1 entra e apaga o destino)
    foreach ($i in 1..20) {
        if (-not (Test-Path -LiteralPath $alvo)) { return }
        cmd /c "rd /s /q `"$alvo`" >nul 2>&1"
        Start-Sleep -Milliseconds 250
    }
    Write-Host "AVISO: nao consegui apagar $alvo"
}

# sobra de rodada morta sem chance de limpar (janela fechada, processo encerrado a forca)
Get-ChildItem -LiteralPath $env:TEMP -Directory -Filter 'nucleo-testar-*' |
    Where-Object { $_.Name -match '^nucleo-testar-(\d+)-' -and -not (Get-Process -Id $Matches[1] -ErrorAction SilentlyContinue) } |
    ForEach-Object { Remove-Pasta $_.FullName }

$marca = "nucleo-testar-$PID-$([guid]::NewGuid().ToString('N').Substring(0, 6))"
$pasta = Join-Path $env:TEMP $marca
# os testes exigem um programa chamado nucleo*.exe
$exe = Join-Path $pasta 'nucleo.test.exe'
$vazio = Join-Path $pasta 'entrada'
$abertos = New-Object System.Collections.ArrayList
$antes = @{ TEMP = $env:TEMP; TMP = $env:TMP; Saida = [Console]::OutputEncoding }
$codigo = 1

# Start-Teste abre o programa de teste, da pasta do go.mod, com a saida em arquivo.
function Start-Teste([string]$argumentos) {
    $arq = Join-Path $pasta "saida-$($abertos.Count).txt"
    $p = Start-Process -FilePath $exe -ArgumentList $argumentos -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru `
        -RedirectStandardInput $vazio -RedirectStandardOutput $arq -RedirectStandardError "$arq.erro"
    $null = $p.Handle # sem isto o 5.1 perde o ExitCode
    $aberto = [pscustomobject]@{ Processo = $p; Arquivo = $arq }
    $null = $abertos.Add($aberto)
    return $aberto
}

try {
    New-Item -ItemType Directory -Force (Join-Path $pasta 't') | Out-Null
    New-Item -ItemType File $vazio | Out-Null
    [Console]::OutputEncoding = [Text.Encoding]::UTF8

    Push-Location -LiteralPath $PSScriptRoot
    $ErrorActionPreference = 'Continue' # o stderr do go nao pode virar excecao
    try {
        $pacotes = @(& go list -f '{{if or .TestGoFiles .XTestGoFiles}}{{.ImportPath}}{{end}}' ./... | Where-Object { $_ })
        $compilou = @(& go test -c -o $exe . 2>&1 | ForEach-Object { "$_" })
        $falhaGo = $LASTEXITCODE
    } finally { Pop-Location; $ErrorActionPreference = 'Stop' }
    if ($falhaGo -ne 0) { throw "o teste nao compilou:`n$($compilou -join "`n")" }
    if ($pacotes.Count -ne 1) { throw "ha testes em $($pacotes.Count) pacotes ($($pacotes -join ', ')), e o testar.ps1 so roda o da pasta dele: ensine-o antes" }

    # tudo que os testes criarem em temporario fica dentro da pasta desta rodada, e sai junto com ela
    $env:TEMP = $env:TMP = Join-Path $pasta 't'

    $lista = Start-Teste "`"-test.list=$Filtro`""
    $lista.Processo.WaitForExit()
    $testes = @(Get-Content -LiteralPath $lista.Arquivo -Encoding UTF8 | Where-Object { $_ -cmatch '^(Test|Fuzz|Example)' })
    if ($lista.Processo.ExitCode -ne 0) { throw "filtro recusado: $(Get-Content -LiteralPath $lista.Arquivo, "$($lista.Arquivo).erro" -Raw)" }
    if (-not $testes.Count) { throw "nenhum teste casa com o filtro $Filtro" }

    # Mais pedacos que partes: quem acaba um pega o proximo, e as partes terminam juntas sem precisar saber quanto cada
    # teste leva. Os nomes vao alternados, o que espalha os arquivos demorados.
    $n = [Math]::Min($testes.Count, $Partes * 4)
    $fila = New-Object System.Collections.Queue
    for ($i = 0; $i -lt $n; $i++) {
        $fila.Enqueue(@(for ($j = $i; $j -lt $testes.Count; $j += $n) { $testes[$j] }))
    }
    $rodadas = @()
    $vivos = @()
    while ($fila.Count -or $vivos.Count) {
        while ($fila.Count -and $vivos.Count -lt $Partes) {
            $nomes = $fila.Dequeue()
            $r = Start-Teste "`"-test.run=^($($nomes -join '|'))`$`" -test.v=test2json -test.paniconexit0 -test.timeout=10m"
            $rodadas += $r
            $vivos += $r
        }
        Start-Sleep -Milliseconds 200
        $vivos = @($vivos | Where-Object { -not $_.Processo.HasExited })
    }

    # nomes de teste diferenciam maiuscula: a tabela do PowerShell nao serve
    $fim = New-Object 'System.Collections.Generic.Dictionary[string,string]'
    $texto = New-Object 'System.Collections.Generic.Dictionary[string,System.Text.StringBuilder]'
    $quebradas = @()
    foreach ($r in $rodadas) {
        $atual = ''
        $falhou = $false
        foreach ($linha in Get-Content -LiteralPath $r.Arquivo -Encoding UTF8) {
            # com test2json, so o que o proprio Go escreve sobre o andamento vem marcado com o caractere 22
            $marcada = $linha -cmatch '\x16(=== \S+ +|--- (PASS|FAIL|SKIP): )([^\s/]*)(/\S*)?'
            if ($marcada) {
                $atual = $Matches[3]
                if ($Matches[2] -and -not $Matches[4]) { $fim[$atual] = $Matches[2] }
                if ($Matches[2] -ceq 'FAIL') { $falhou = $true } else { continue }
            } elseif ($linha -cmatch '^\x16?(PASS|FAIL)$') { continue } # o veredito do programa, nao de um teste
            if (-not $texto.ContainsKey($atual)) { $texto[$atual] = New-Object System.Text.StringBuilder }
            $null = $texto[$atual].AppendLine(($linha -replace '[\x0e\x0f\x16]', ''))
        }
        # Panico e prazo estourado saem no stderr: mostra mesmo com teste apontado. E mostra o que o programa disse quando
        # ele sai com erro sem apontar nenhum.
        if ($r.Processo.ExitCode -eq 0) { continue }
        $erro = @(Get-Content -LiteralPath "$($r.Arquivo).erro" -Encoding UTF8)
        $de = 0..$erro.Count | Where-Object { $erro[$_] -cmatch '^(panic:|fatal error:)' } | Select-Object -First 1
        if ($null -ne $de) { $disse = @($erro | Select-Object -Skip $de -First 60) }
        elseif (-not $falhou) { $disse = @(Get-Content -LiteralPath $r.Arquivo -Encoding UTF8 -Tail 20) + @($erro | Select-Object -Last 20) }
        else { continue }
        $quebradas += "`n=== O programa de teste saiu com o codigo $($r.Processo.ExitCode)`n$($disse -join "`n")"
    }

    $falhas = @($testes | Where-Object { $fim.ContainsKey($_) -and $fim[$_] -ceq 'FAIL' })
    $sumidos = @($testes | Where-Object { -not $fim.ContainsKey($_) })
    $pulados = @($testes | Where-Object { $fim.ContainsKey($_) -and $fim[$_] -ceq 'SKIP' })
    foreach ($t in $falhas) { Write-Host "`n=== FALHOU $t"; Write-Host $texto[$t].ToString().TrimEnd() }
    $quebradas | Write-Host
    if ($sumidos.Count) { Write-Host "`n=== NAO RODARAM OU NAO TERMINARAM ($($sumidos.Count)): $($sumidos -join ', ')" }

    $passaram = $testes.Count - $falhas.Count - $sumidos.Count - $pulados.Count
    Write-Host ("`nBateria: {0} testes: {1} passaram, {2} falharam, {3} pulados, {4} sem resultado. {5:n0} s em {6} partes." -f
        $testes.Count, $passaram, $falhas.Count, $pulados.Count, $sumidos.Count, $relogio.Elapsed.TotalSeconds, $Partes)
    if (-not ($falhas.Count -or $sumidos.Count -or $quebradas.Count)) { $codigo = 0 }
} catch {
    Write-Host "ERRO: $($_.Exception.Message)"
} finally {
    $ErrorActionPreference = 'Continue'
    $env:TEMP, $env:TMP = $antes.TEMP, $antes.TMP
    [Console]::OutputEncoding = $antes.Saida
    # so o que e desta rodada: o que abri (com os filhos) e o que sobrou rodando de dentro da pasta dela
    foreach ($r in $abertos) {
        if (-not $r.Processo.HasExited) { taskkill /T /F /PID $r.Processo.Id 2>&1 | Out-Null }
    }
    Get-CimInstance Win32_Process |
        Where-Object { $_.ProcessId -ne $PID -and "$($_.ExecutablePath) $($_.CommandLine)".Contains($marca) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Remove-Pasta $pasta
}
exit $codigo
