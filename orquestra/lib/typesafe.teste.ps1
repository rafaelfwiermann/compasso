# typesafe.teste.ps1 - auto-checagem de typesafe.ps1 SEM rede externa e SEM tocar no cofre real. ASCII (PowerShell 5.1).
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File typesafe.teste.ps1
# Cofre temporario via COMPASSO_COFRE_DIR / COMPASSO_COFRE_KIT_DIR; chaves ficticias; endpoint falso em 127.0.0.1.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'typesafe.ps1')

$falhas = 0
function Check([string]$Nome, [bool]$Cond) {
    if ($Cond) { Write-Host "  ok    $Nome" } else { Write-Host "  FALHA $Nome"; $script:falhas++ }
}
function Lanca([scriptblock]$Bloco) {
    try { & $Bloco | Out-Null; return $null } catch { return [string]$_.Exception.Message }
}

$bomKey = 'chave-ficticia-boa-0001'
$malKey = 'chave-ficticia-ruim-0002'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('typesafe-teste-' + [guid]::NewGuid().ToString('N'))
$cofre = Join-Path $tmp 'cofre'
$kit = Join-Path $tmp 'kit'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

# Cofre real: so existencia (nao le nada), para provar que o teste nao o cria nem muda.
$real = Join-Path $env:USERPROFILE '.compasso-segredos'
$realAntes = Test-Path -LiteralPath $real
$realStamp = if ($realAntes) { (Get-Item -LiteralPath $real).LastWriteTimeUtc.Ticks } else { 0 }

$salvo = @{}
foreach ($n in 'COMPASSO_COFRE_DIR', 'COMPASSO_COFRE_KIT_DIR', 'TYPESAFE_API_KEY') { $salvo[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
$listener = $null; $ps = $null
try {
    $env:COMPASSO_COFRE_DIR = $cofre
    $env:COMPASSO_COFRE_KIT_DIR = $kit
    $env:TYPESAFE_API_KEY = $null

    Write-Host 'Cofre e ACL'
    Check 'sem nada: origem nenhuma' ((Get-TypeSafeKeyOrigem) -eq 'nenhuma')
    Check 'sem nada: chave $null' ($null -eq (Get-TypeSafeKey))
    $arq = Save-DpapiSecret -Name 'typesafe' -Secret (ConvertTo-SecureString $bomKey -AsPlainText -Force)
    Check 'arquivo no cofre temporario' ($arq -eq (Join-Path $cofre 'typesafe.dpapi') -and (Test-Path -LiteralPath $arq))
    Check 'blob nao contem a chave em claro' (-not ([IO.File]::ReadAllText($arq)).Contains($bomKey))
    $eu = [Security.Principal.WindowsIdentity]::GetCurrent().User
    foreach ($p in @($cofre, $arq)) {
        $acl = Get-Acl -LiteralPath $p
        $regras = @($acl.Access)
        $soEu = ($regras.Count -eq 1) -and ($regras[0].IdentityReference.Translate([Security.Principal.SecurityIdentifier]) -eq $eu)
        Check ("ACL so o usuario, sem heranca: " + (Split-Path $p -Leaf)) ($acl.AreAccessRulesProtected -and $soEu)
    }
    Check 'ida e volta DPAPI' ((Get-TypeSafeKey) -eq $bomKey)
    Check 'origem compasso' ((Get-TypeSafeKeyOrigem) -eq 'compasso')
    $null = Save-DpapiSecret -Name 'textmodel' -Secret (ConvertTo-SecureString 'texto-ficticio-xyz' -AsPlainText -Force)
    Check 'Get-DpapiSecret textmodel' ((Get-DpapiSecret -Name 'textmodel') -eq 'texto-ficticio-xyz')
    Check 'Get-DpapiSecret inexistente = $null' ($null -eq (Get-DpapiSecret -Name 'nao-existe'))
    Check 'nome invalido recusado' ($null -ne (Lanca { Save-DpapiSecret -Name '..\x' -Secret (ConvertTo-SecureString 'a' -AsPlainText -Force) }))
    Check 'segredo vazio recusado' ($null -ne (Lanca { Save-DpapiSecret -Name 'vazio' -Secret (New-Object Security.SecureString) }))

    Write-Host 'Ordem de origem'
    New-Item -ItemType Directory -Force -Path $kit | Out-Null
    $kitSs = ConvertTo-SecureString 'chave-ficticia-kit' -AsPlainText -Force
    [IO.File]::WriteAllText((Join-Path $kit 'typesafe.dpapi'), (ConvertFrom-SecureString $kitSs))
    Check 'compasso vence o kit' ((Get-TypeSafeKeyOrigem) -eq 'compasso')
    $env:TYPESAFE_API_KEY = 'chave-ficticia-processo'
    Check 'processo vence tudo' (((Get-TypeSafeKeyOrigem) -eq 'processo') -and ((Get-TypeSafeKey) -eq 'chave-ficticia-processo'))
    $env:TYPESAFE_API_KEY = $null
    Remove-Item -LiteralPath $arq -Force
    Check 'sem compasso: kit' (((Get-TypeSafeKeyOrigem) -eq 'kit') -and ((Get-TypeSafeKey) -eq 'chave-ficticia-kit'))
    Check 'kit nao foi alterado pela lib' ((Get-ChildItem -LiteralPath $kit).Count -eq 1)
    Remove-Item -LiteralPath (Join-Path $kit 'typesafe.dpapi') -Force
    Check 'tudo vazio: nenhuma' ((Get-TypeSafeKeyOrigem) -eq 'nenhuma')
    [IO.File]::WriteAllText($arq, 'lixo-que-nao-e-dpapi')
    Check 'cofre ilegivel nao quebra: nenhuma' ((Get-TypeSafeKeyOrigem) -eq 'nenhuma')
    Remove-Item -LiteralPath $arq -Force

    Write-Host 'Invoke-Jev contra endpoint falso'
    $tcp = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0)
    $tcp.Start(); $porta = $tcp.LocalEndpoint.Port; $tcp.Stop()
    $base = "http://127.0.0.1:$porta/"
    $listener = New-Object Net.HttpListener
    $listener.Prefixes.Add($base)
    $listener.Start()
    $shared = [hashtable]::Synchronized(@{ Body = $null })
    $ps = [PowerShell]::Create()
    $null = $ps.AddScript({
        param($l, $bom, $shared)
        while ($true) {
            $c = $l.GetContext()
            $req = $c.Request; $res = $c.Response
            $rd = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
            $shared.Body = $rd.ReadToEnd(); $rd.Dispose()
            $p = $req.Url.AbsolutePath
            $auth = $req.Headers['Authorization']
            if ($p -eq '/stop') { $res.Close(); break }
            if ($p -eq '/erro') { $res.StatusCode = 500; $txt = '{"erro":"x"}' }
            elseif ($p -eq '/vazio') { $res.StatusCode = 200; $txt = '{"outra":1}' }
            elseif ($auth -ne ('Bearer ' + $bom)) { $res.StatusCode = 401; $txt = '{"erro":"auth"}' }
            else { $res.StatusCode = 200; $txt = '{"answers":{"q1":{"type":"noul","probability":0.9}},"usage":{"total_tokens":3}}' }
            $b = [Text.Encoding]::UTF8.GetBytes($txt)
            $res.ContentType = 'application/json'
            $res.OutputStream.Write($b, 0, $b.Length); $res.Close()
        }
    }).AddArgument($listener).AddArgument($bomKey).AddArgument($shared)
    $h = $ps.BeginInvoke()

    $q = @{ q1 = @{ type = 'noul'; instructions = 'Isto e um teste?' } }
    $env:TYPESAFE_API_KEY = $bomKey
    $r = Invoke-Jev -State @{ texto = 'acao com acento: nao' } -Questions $q -Endpoint ($base + 'ok') -TimeoutSec 10
    Check 'resposta com answers' ($null -ne $r.answers -and $r.answers.q1.probability -eq 0.9)
    Check 'resposta com usage' ($r.usage.total_tokens -eq 3)
    $corpo = $shared.Body | ConvertFrom-Json
    Check 'corpo tem state/model/questions' (($corpo.model -eq 'jev-latest') -and ($null -ne $corpo.state) -and ($null -ne $corpo.questions.q1))
    Check 'corpo nao carrega a chave' (-not $shared.Body.Contains($bomKey))

    $env:TYPESAFE_API_KEY = $malKey
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint ($base + 'ok') -TimeoutSec 10 }
    Check '401 vira erro "recusada"' ($m -like '*recusada*401*')
    Check 'erro nao contem a chave' (-not $m.Contains($malKey))
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint ($base + 'erro') -TimeoutSec 10 }
    Check '500 vira "jev: status 500"' ($m -eq 'jev: status 500')
    $env:TYPESAFE_API_KEY = $bomKey
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint ($base + 'vazio') -TimeoutSec 10 }
    Check 'resposta sem answers recusada' ($m -like '*sem answers*')
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint "http://127.0.0.1:$($porta + 1)/ok" -TimeoutSec 5 }
    Check 'conexao recusada = falha de rede' ($m -like '*falha de rede*')
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint 'http://exemplo.invalid/ok' }
    Check 'http fora de loopback recusado antes de enviar' ($m -like '*https*' -and -not $m.Contains($bomKey))
    $env:TYPESAFE_API_KEY = $null
    $m = Lanca { Invoke-Jev -State 'x' -Questions $q -Endpoint ($base + 'ok') }
    Check 'sem chave: erro curto' ($m -like 'jev: sem chave*')

    Write-Host 'Test-TypeSafeKey'
    Check 'chave boa = ok' ((Test-TypeSafeKey -Key $bomKey -Endpoint ($base + 'ok')) -eq 'ok')
    Check 'chave ruim = recusada' ((Test-TypeSafeKey -Key $malKey -Endpoint ($base + 'ok')) -eq 'recusada')
    Check '500 = status 500' ((Test-TypeSafeKey -Key $bomKey -Endpoint ($base + 'erro')) -eq 'status 500')
    Check 'sem servidor = falha de rede' ((Test-TypeSafeKey -Key $bomKey -Endpoint "http://127.0.0.1:$($porta + 1)/ok") -eq 'falha de rede')

    $null = Invoke-RestMethod -Uri ($base + 'stop') -Method Post -Body '{}' -TimeoutSec 5
    $null = $ps.EndInvoke($h)

    Write-Host 'Cofre real'
    $realDepois = Test-Path -LiteralPath $real
    $stampDepois = if ($realDepois) { (Get-Item -LiteralPath $real).LastWriteTimeUtc.Ticks } else { 0 }
    Check 'cofre real nao criado nem alterado' (($realAntes -eq $realDepois) -and ($realStamp -eq $stampDepois))
} finally {
    if ($listener) { try { $listener.Close() } catch {} }
    if ($ps) { $ps.Dispose() }
    foreach ($n in $salvo.Keys) { [Environment]::SetEnvironmentVariable($n, $salvo[$n], 'Process') }
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if ($falhas) { Write-Host "`n$falhas falha(s)"; exit 1 }
Write-Host "`ntudo ok"
