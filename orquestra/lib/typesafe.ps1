# typesafe.ps1 - cofre DPAPI de segredos e chamada ao Jev (TypeSafe). ASCII de proposito (PowerShell 5.1).
# Uso:  . "<caminho>\typesafe.ps1"
#   Get-TypeSafeKeyOrigem                        # 'processo' | 'compasso' | 'kit' | 'nenhuma'
#   Get-TypeSafeKey                              # chave em texto ou $null (so em memoria; nunca imprima)
#   Save-DpapiSecret -Name typesafe -Secret $ss  # grava <cofre>\typesafe.dpapi ($ss = SecureString)
#   Get-DpapiSecret  -Name textmodel             # le <cofre>\textmodel.dpapi ou $null
#   Test-TypeSafeKey -Key $k                     # 'ok' | 'recusada' | 'status N' | 'falha de rede'
#   Invoke-Jev -State $s -Questions $q           # objeto com answers e usage; erro curto sem a chave
#   Restrict-Acl -Path $p [-Diretorio]           # so o usuario atual
# Ordem da chave: variavel de PROCESSO TYPESAFE_API_KEY > cofre do compasso > cofre do kit (so leitura).
# A variavel de USUARIO TYPESAFE_API_KEY (legado, texto claro) fica de fora de proposito.
# A chave so existe em variaveis locais e no header da requisicao: nunca em argumento de processo, log ou excecao.
# Testes: COMPASSO_COFRE_DIR e COMPASSO_COFRE_KIT_DIR trocam as pastas do cofre (padrao: %USERPROFILE%).
$script:TypeSafeEndpoint = 'https://api.typesafe.ai/v1/systemone'

function Get-CofreDir {
    $d = [Environment]::GetEnvironmentVariable('COMPASSO_COFRE_DIR', 'Process')
    if ([string]::IsNullOrEmpty($d)) { $d = Join-Path $env:USERPROFILE '.compasso-segredos' }
    return $d
}

function Get-CofreKitDir {
    $d = [Environment]::GetEnvironmentVariable('COMPASSO_COFRE_KIT_DIR', 'Process')
    if ([string]::IsNullOrEmpty($d)) { $d = Join-Path $env:USERPROFILE '.harness-kit-segredos' }
    return $d
}

function Restrict-Acl([string]$Path, [switch]$Diretorio) {
    $eu = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $Path
    $regras = @($acl.Access)
    # Ja esta certo: nao reescreve (Set-Acl num objeto novo pede SeSecurityPrivilege a partir da 2a vez).
    if ($acl.AreAccessRulesProtected -and $regras.Count -eq 1 -and $regras[0].IdentityReference.Translate([Security.Principal.SecurityIdentifier]) -eq $eu) { return }
    $flags = if ($Diretorio) { 'ContainerInherit, ObjectInherit' } else { 'None' }
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($r in @($acl.Access)) { $null = $acl.RemoveAccessRule($r) }
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($eu, 'FullControl', $flags, 'None', 'Allow')))
    Set-Acl -LiteralPath $Path -AclObject $acl -ErrorAction Stop
}

function Assert-SegredoNome([string]$Name) {
    if ($Name -notmatch '^[a-z0-9_-]+$') { throw "nome de segredo invalido: use letras minusculas, digitos, '-' e '_'" }
}

function Save-DpapiSecret([string]$Name, [Security.SecureString]$Secret) {
    Assert-SegredoNome $Name
    if ($null -eq $Secret -or $Secret.Length -eq 0) { throw 'segredo vazio' }
    $dir = Get-CofreDir
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Restrict-Acl $dir -Diretorio
    $arq = Join-Path $dir ($Name + '.dpapi')
    # DPAPI (usuario atual): so este usuario, nesta maquina, decifra.
    $blob = ConvertFrom-SecureString -SecureString $Secret
    [IO.File]::WriteAllText($arq, $blob, (New-Object Text.UTF8Encoding($false)))
    Restrict-Acl $arq
    return $arq
}

# Le um .dpapi qualquer; $null se faltar, estiver vazio ou nao for decifravel por este usuario.
function Read-DpapiFile([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    $ss = $null; $b = [IntPtr]::Zero
    try {
        $txt = ([IO.File]::ReadAllText($Path)).Trim()
        if (-not $txt) { return $null }
        $ss = ConvertTo-SecureString $txt
        $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss)
        $v = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)
        if ([string]::IsNullOrEmpty($v)) { return $null }
        return $v
    } catch {
        return $null
    } finally {
        if ($b -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
        if ($ss) { $ss.Dispose() }
    }
}

function Get-DpapiSecret([string]$Name) {
    Assert-SegredoNome $Name
    return (Read-DpapiFile (Join-Path (Get-CofreDir) ($Name + '.dpapi')))
}

# Devolve @{ Origem; Key } pela ordem do plano; um cofre ilegivel passa para a proxima fonte.
function Resolve-TypeSafeKey {
    $v = [Environment]::GetEnvironmentVariable('TYPESAFE_API_KEY', 'Process')
    if (-not [string]::IsNullOrEmpty($v)) { return @{ Origem = 'processo'; Key = $v } }
    $v = Read-DpapiFile (Join-Path (Get-CofreDir) 'typesafe.dpapi')
    if ($v) { return @{ Origem = 'compasso'; Key = $v } }
    $v = Read-DpapiFile (Join-Path (Get-CofreKitDir) 'typesafe.dpapi')
    if ($v) { return @{ Origem = 'kit'; Key = $v } }
    return @{ Origem = 'nenhuma'; Key = $null }
}

function Get-TypeSafeKeyOrigem { return (Resolve-TypeSafeKey).Origem }

function Get-TypeSafeKey { return (Resolve-TypeSafeKey).Key }

# A chave so segue para https, ou para loopback (endpoint de teste).
function Assert-TypeSafeEndpoint([string]$Endpoint) {
    $u = $null
    if (-not [Uri]::TryCreate($Endpoint, [UriKind]::Absolute, [ref]$u)) { throw 'jev: endpoint invalido' }
    if ($u.Scheme -ne 'https' -and -not ($u.Scheme -eq 'http' -and $u.IsLoopback)) { throw 'jev: endpoint precisa ser https (ou loopback)' }
}

# POST JSON com a chave no header. Nunca lanca: devolve @{ Status; Resposta } (Status 0 = sem resposta HTTP).
function Send-TypeSafePost([string]$Endpoint, [string]$Key, [string]$Json, [int]$TimeoutSec) {
    Assert-TypeSafeEndpoint $Endpoint
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $bytes = (New-Object Text.UTF8Encoding($false)).GetBytes($Json)
    try {
        $r = Invoke-RestMethod -Uri $Endpoint -Method Post -ContentType 'application/json; charset=utf-8' `
            -Headers @{ Authorization = "Bearer $Key" } -Body $bytes -TimeoutSec $TimeoutSec -ErrorAction Stop
        return @{ Status = 200; Resposta = $r }
    } catch {
        $c = 0
        try { $c = [int]$_.Exception.Response.StatusCode } catch {}
        return @{ Status = $c; Resposta = $null }
    }
}

# POST minimo (mesmo do kit): 401/403 = recusada.
function Test-TypeSafeKey([string]$Key, [string]$Endpoint = $script:TypeSafeEndpoint) {
    $json = '{"state":{"teste":"ok"},"model":"jev-latest","questions":{"ok":{"type":"noul","instructions":"Este texto diz ok?"}}}'
    $r = Send-TypeSafePost $Endpoint $Key $json 20
    if ($r.Status -eq 200) { return 'ok' }
    if ($r.Status -eq 401 -or $r.Status -eq 403) { return 'recusada' }
    if ($r.Status) { return "status $($r.Status)" }
    return 'falha de rede'
}

# $State: texto ou objeto (hashtable/PSCustomObject); $Questions: hashtable nome -> definicao (type choice|noul).
function Invoke-Jev($State, $Questions, [int]$TimeoutSec = 20, [string]$Endpoint = $script:TypeSafeEndpoint, [string]$Model = 'jev-latest') {
    $key = Get-TypeSafeKey
    if (-not $key) { throw 'jev: sem chave TypeSafe (rode o instalador do compasso num terminal)' }
    $json = ConvertTo-Json -Compress -Depth 10 -InputObject @{ state = $State; model = $Model; questions = $Questions }
    $r = Send-TypeSafePost $Endpoint $key $json $TimeoutSec
    $key = $null
    if ($r.Status -eq 401 -or $r.Status -eq 403) { throw "jev: chave recusada (status $($r.Status))" }
    if ($r.Status -ne 200) {
        if ($r.Status) { throw "jev: status $($r.Status)" }
        throw 'jev: falha de rede ou timeout'
    }
    if ($null -eq $r.Resposta -or $null -eq $r.Resposta.PSObject.Properties['answers']) { throw 'jev: resposta sem answers' }
    return $r.Resposta
}
