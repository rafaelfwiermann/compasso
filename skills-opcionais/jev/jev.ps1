# jev.ps1 - consulta ao Jev (TypeSafe) para escolhas pequenas. ASCII de proposito (PowerShell 5.1).
#
#   jev.ps1                                   # mostra o uso
#   jev.ps1 status [-Testar]                  # de onde vem a chave (nunca imprime a chave); -Testar faz 1 POST minimo
#   jev.ps1 escolher "<pergunta>" "<op1>" "<op2>" [...]   # JSON: escolha, confianca, decidirSozinho, pDecidirSozinho
#
# A lib (cofre DPAPI + chamada) e a do compasso: orquestra\lib\typesafe.ps1, achada por HARNESS_HOME (variavel de usuario
# que o instalador define) ou, rodando da pasta do repo (skills-opcionais\jev), pelo caminho relativo.
# -Endpoint existe so para teste com servidor falso (a lib aceita https ou loopback).
# Saida: 0 ok; 1 falha (sem chave, recusada, rede); 2 uso errado.
param(
    [Parameter(Position = 0)][string]$Cmd = '',
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Args2 = @(),
    [switch]$Testar,
    [string]$Endpoint = ''
)
$ErrorActionPreference = 'Stop'
# Saida redirecionada (ferramenta Bash/PowerShell do Claude Code): o PS 5.1 escreve em OEM (CP850) e quem le espera UTF-8
if ([Console]::IsOutputRedirected) { try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { } }

function Uso {
    Write-Host 'uso: jev.ps1 status [-Testar]'
    Write-Host '     jev.ps1 escolher "<pergunta com contexto>" "<opcao 1>" "<opcao 2>" [...]'
}

$lib = $null
foreach ($base in @($env:HARNESS_HOME, (Join-Path $PSScriptRoot '..\..'))) {
    if ($base) {
        $c = Join-Path $base 'orquestra\lib\typesafe.ps1'
        if (Test-Path -LiteralPath $c) { $lib = $c; break }
    }
}

if ($Cmd -ne 'status' -and $Cmd -ne 'escolher') { Uso; if ($Cmd) { exit 2 } else { exit 0 } }
if (-not $lib) { [Console]::Error.WriteLine('jev: typesafe.ps1 nao encontrado (HARNESS_HOME nao definida; rode o instalador do compasso)'); exit 1 }
. $lib
if (-not $Endpoint) { $Endpoint = $script:TypeSafeEndpoint }

if ($Cmd -eq 'status') {
    $origem = Get-TypeSafeKeyOrigem
    Write-Host "chave: $origem"
    if ($origem -eq 'nenhuma') { Write-Host 'sem chave TypeSafe: rode o instalador do compasso num terminal para guardar a chave'; exit 1 }
    if ($Testar) {
        $key = Get-TypeSafeKey
        $r = Test-TypeSafeKey -Key $key -Endpoint $Endpoint
        $key = $null
        Write-Host "teste: $r"
        if ($r -ne 'ok') { exit 1 }
    }
    exit 0
}

# escolher
if ($Args2.Count -lt 3) { [Console]::Error.WriteLine('jev: escolher precisa de pergunta e pelo menos 2 opcoes'); Uso; exit 2 }
$pergunta = $Args2[0]
$opcoes = @($Args2[1..($Args2.Count - 1)])
$criteria = [ordered]@{}
for ($i = 0; $i -lt $opcoes.Count; $i++) { $criteria["op$($i + 1)"] = $opcoes[$i] }
$q = @{
    escolha         = @{ type = 'choice'; instructions = 'Escolha a opcao que melhor atende a pergunta, seguindo os padroes e decisoes ja tomados no projeto.'; criteria = $criteria }
    decidir_sozinho = @{ type = 'noul'; instructions = 'Esta escolha e pequena e reversivel o bastante para ser tomada sem consultar o dono (nao e regra de negocio, custo, dado de producao nem decisao de produto)?' }
}
try {
    $r = Invoke-Jev -State @{ pergunta = $pergunta } -Questions $q -Endpoint $Endpoint
    $a = $r.answers
    $idx = [int](([string]$a.escolha.choice) -replace '^op', '') - 1
    if ($idx -lt 0 -or $idx -ge $opcoes.Count) { throw 'jev: resposta com opcao fora da lista' }
    $p = [double]$a.decidir_sozinho.noul
    $saida = [ordered]@{ escolha = $opcoes[$idx]; confianca = $a.escolha.confidence; decidirSozinho = ($p -ge 0.7); pDecidirSozinho = $p }
    ConvertTo-Json -InputObject $saida
} catch {
    [Console]::Error.WriteLine([string]$_.Exception.Message)
    exit 1
}
