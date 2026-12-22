# jev.teste.ps1 - auto-checagem de jev.ps1 SEM rede externa e SEM tocar no cofre real. ASCII (PowerShell 5.1).
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File jev.teste.ps1
# Cofre temporario (COMPASSO_COFRE_DIR/_KIT_DIR), chave ficticia, endpoint falso em 127.0.0.1.
$ErrorActionPreference = 'Stop'
$jev = Join-Path $PSScriptRoot 'jev.ps1'
$falhas = 0
function Check([string]$Nome, [bool]$Cond) {
    if ($Cond) { Write-Host "  ok    $Nome" } else { Write-Host "  FALHA $Nome"; $script:falhas++ }
}
# Roda jev.ps1 em processo filho (herda o ambiente); devolve @{ Code; Out; Err }
function Roda([string[]]$a) {
    $po = [IO.Path]::GetTempFileName(); $pe = [IO.Path]::GetTempFileName()
    $quoted = $a | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }
    $p = Start-Process powershell -ArgumentList (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$jev`"") + $quoted) `
        -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $po -RedirectStandardError $pe
    $r = @{ Code = $p.ExitCode; Out = [IO.File]::ReadAllText($po); Err = [IO.File]::ReadAllText($pe) }
    Remove-Item $po, $pe -Force
    return $r
}

$bomKey = 'chave-ficticia-boa-0001'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('jev-teste-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$salvo = @{}
foreach ($n in 'COMPASSO_COFRE_DIR', 'COMPASSO_COFRE_KIT_DIR', 'TYPESAFE_API_KEY', 'HARNESS_HOME') { $salvo[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
$listener = $null; $ps = $null
try {
    $env:COMPASSO_COFRE_DIR = Join-Path $tmp 'cofre'
    $env:COMPASSO_COFRE_KIT_DIR = Join-Path $tmp 'kit'
    $env:TYPESAFE_API_KEY = $null
    $env:HARNESS_HOME = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

    Write-Host 'Uso e status'
    $r = Roda @()
    Check 'sem argumentos mostra uso, saida 0' ($r.Code -eq 0 -and $r.Out -like '*uso:*')
    $r = Roda @('xyz')
    Check 'subcomando desconhecido: uso, saida 2' ($r.Code -eq 2 -and $r.Out -like '*uso:*')
    $r = Roda @('status')
    Check 'status sem chave: "nenhuma", saida 1' ($r.Code -eq 1 -and $r.Out -like '*chave: nenhuma*')
    $r = Roda @('escolher', 'pergunta', 'so uma')
    Check 'escolher com 1 opcao recusa (saida 2)' ($r.Code -eq 2 -and $r.Err -like '*pelo menos 2*')

    Write-Host 'Contra endpoint falso'
    $tcp = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0)
    $tcp.Start(); $porta = $tcp.LocalEndpoint.Port; $tcp.Stop()
    $base = "http://127.0.0.1:$porta/"
    $listener = New-Object Net.HttpListener
    $listener.Prefixes.Add($base); $listener.Start()
    $ps = [PowerShell]::Create()
    $null = $ps.AddScript({
        param($l, $bom)
        while ($true) {
            $c = $l.GetContext(); $req = $c.Request; $res = $c.Response
            $rd = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8); $corpo = $rd.ReadToEnd(); $rd.Dispose()
            if ($req.Url.AbsolutePath -eq '/stop') { $res.Close(); break }
            if ($req.Headers['Authorization'] -ne ('Bearer ' + $bom)) { $res.StatusCode = 401; $txt = '{"erro":"auth"}' }
            elseif ($corpo -like '*"escolha"*') { $res.StatusCode = 200; $txt = '{"answers":{"escolha":{"type":"choice","choice":"op2","confidence":0.83},"decidir_sozinho":{"type":"noul","noul":0.9}},"usage":{"total_tokens":5}}' }
            else { $res.StatusCode = 200; $txt = '{"answers":{"ok":{"type":"noul","noul":0.9}}}' }
            $b = [Text.Encoding]::UTF8.GetBytes($txt)
            $res.ContentType = 'application/json'; $res.OutputStream.Write($b, 0, $b.Length); $res.Close()
        }
    }).AddArgument($listener).AddArgument($bomKey)
    $h = $ps.BeginInvoke()

    $env:TYPESAFE_API_KEY = $bomKey
    $r = Roda @('status')
    Check 'status com chave de processo: saida 0, sem imprimir a chave' ($r.Code -eq 0 -and $r.Out -like '*chave: processo*' -and -not $r.Out.Contains($bomKey))
    $r = Roda @('status', '-Testar', '-Endpoint', $base)
    Check 'status -Testar: teste ok' ($r.Code -eq 0 -and $r.Out -like '*teste: ok*')
    $r = Roda @('escolher', '-Endpoint', $base, 'Qual usar?', 'opcao A', 'opcao B', 'opcao C')
    Write-Host $r.Out
    $j = $null; try { $j = $r.Out | ConvertFrom-Json } catch {}
    Check 'escolher: JSON com escolha/confianca/decidirSozinho' ($r.Code -eq 0 -and $j -and $j.escolha -eq 'opcao B' -and $j.confianca -eq 0.83 -and $j.decidirSozinho -eq $true)
    $env:TYPESAFE_API_KEY = 'outra-chave-ficticia'
    $r = Roda @('escolher', '-Endpoint', $base, 'Qual usar?', 'A', 'B')
    Check 'chave recusada: saida 1, erro curto sem a chave' ($r.Code -eq 1 -and $r.Err -like '*recusada*' -and -not $r.Err.Contains('outra-chave'))

    $null = Invoke-RestMethod -Uri ($base + 'stop') -Method Post -Body '{}' -TimeoutSec 5
    $null = $ps.EndInvoke($h)
} finally {
    foreach ($n in $salvo.Keys) { [Environment]::SetEnvironmentVariable($n, $salvo[$n], 'Process') }
    if ($listener) { try { $listener.Close() } catch {} }
    if ($ps) { $ps.Dispose() }
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($falhas) { Write-Host "$falhas FALHA(S)"; exit 1 }
Write-Host 'tudo ok'
