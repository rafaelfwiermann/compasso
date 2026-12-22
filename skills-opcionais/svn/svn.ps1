# svn.ps1 - SVN como o dono, respeitando os locks da equipe. ASCII de proposito (PowerShell 5.1).
# Quem usa: o orquestrador (ou uma sessao normal). Workers so leem (checar, meus): o worker-guard nega svn.ps1
# travar/soltar/sincronizar/entregar e, como segunda camada, este script recusa esses subcomandos com COMPASSO_DISPATCH
# (definida so no run.ps1 do worker).
#
#   svn.ps1 checar      <arquivos...>              # estado local, needs-lock e dono do lock no servidor
#   svn.ps1 meus        [pastas...]                # locks meus (nesta copia e em outras) - padrao: pasta atual
#   svn.ps1 travar      <arquivos...> [-Mensagem]  # update + confere dono + svn lock (tudo ou nada)
#   svn.ps1 soltar      <arquivos...>              # svn unlock so dos meus locks, so de arquivo sem alteracao
#   svn.ps1 sincronizar [caminhos...]              # svn update; para e mostra se houver conflito
#   svn.ps1 entregar    <arquivos...> -Mensagem "..." [-Confirmar]   # sem -Confirmar so mostra o que iria
#
# Nunca usa --force (nao rouba nem quebra lock de ninguem) e sempre --non-interactive (credencial ja salva).
param(
    [Parameter(Position = 0)][ValidateSet('checar', 'meus', 'travar', 'soltar', 'sincronizar', 'entregar')][string]$Cmd = 'meus',
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Caminhos = @(),
    [string]$Mensagem = '',
    [switch]$Confirmar
)
$ErrorActionPreference = 'Stop'
if ($env:COMPASSO_DISPATCH -and $Cmd -notin 'checar', 'meus') { throw "svn.ps1 $Cmd e do orquestrador; worker do compasso so le (checar, meus). Se faltar lock, conclua a task com -Estado blocked." }
$svnExe = (Get-Command svn -ErrorAction SilentlyContinue).Source
if (-not $svnExe) { $svnExe = 'C:\Program Files\TortoiseSVN\bin\svn.exe' }
if (-not (Test-Path $svnExe)) { throw 'svn.exe nao encontrado (instale o TortoiseSVN com "command line client tools").' }

function Svn([string[]]$a) {
    $ErrorActionPreference = 'Continue'   # PS 5.1: stderr de exe nativo com 2>&1 viraria excecao com Stop
    $out = & $svnExe @a --non-interactive 2>&1
    $err = @($out | Where-Object { $_ -is [Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
    $txt = @($out | Where-Object { $_ -isnot [Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
    [pscustomobject]@{ Ok = ($LASTEXITCODE -eq 0); Saida = ($txt -join "`n"); Erro = ($err -join "`n") }
}
function SvnXml([string[]]$a) { $r = Svn $a; if (-not $r.Saida) { return $null }; [xml]$r.Saida }
function Full($p) { $p = $p -replace '/', '\'; if (-not [IO.Path]::IsPathRooted($p)) { $p = Join-Path (Get-Location).ProviderPath $p }; [IO.Path]::GetFullPath($p) }

$script:Usuarios = $null
function Get-Usuarios {
    # usuarios com credencial salva (svn auth), por realm "<svn://host:porta>"
    if ($null -ne $script:Usuarios) { return $script:Usuarios }
    $script:Usuarios = @{}; $realm = $null
    foreach ($l in ((Svn @('auth')).Saida -split "`n")) {
        if ($l -match '^Authentication realm:\s*<([^>]+)>') { $realm = $Matches[1] }
        elseif ($l -match '^Username:\s*(\S+)' -and $realm) { $script:Usuarios[$realm] = $Matches[1] }
    }
    $script:Usuarios
}
function Get-Eu($url) {
    # dono "eu" = usuario salvo para o servidor do arquivo (svn://host -> realm svn://host:3690)
    $u = [uri]$url; $porta = if ($u.Port -gt 0) { $u.Port } elseif ($u.Scheme -eq 'svn') { 3690 } else { $null }
    $chave = "$($u.Scheme)://$($u.Host):$porta"
    $us = Get-Usuarios
    foreach ($k in $us.Keys) { if ($k -like "$chave*" -or $k -like "*$($u.Host)*") { return $us[$k] } }
    return $env:USERNAME
}

function Get-Estado([string[]]$arqs) {
    # Uma linha por arquivo: Caminho, Url, Item (normal/modified/...), NeedsLock, Dono (servidor), MeuToken (lock nesta copia)
    $arqs = @($arqs | ForEach-Object { Full $_ })
    # info/propget param o XML no primeiro alvo invalido: so recebem os que existem e estao versionados
    $st = SvnXml (@('status', '-v', '--depth', 'empty', '--xml') +@($arqs | Where-Object { Test-Path -LiteralPath $_ }))
    $itens = @{}; if ($st) { foreach ($e in $st.status.target.entry) { $itens[(Full $e.path)] = $e.'wc-status'.item } }
    $vers = @($arqs | Where-Object { $itens[$_] -and @('unversioned', 'none', 'ignored', 'external') -notcontains $itens[$_] })
    $info = if ($vers) { SvnXml (@('info', '--xml') + $vers) } else { $null }
    $nl = if ($vers) { SvnXml (@('propget', 'svn:needs-lock', '--xml') + $vers) } else { $null }
    $needs = @{}; if ($nl) { foreach ($t in $nl.properties.target) { $needs[(Full $t.path)] = $true } }
    $linhas = @()
    $vistos = @{}
    if ($info) {
        $urls = @($info.info.entry | ForEach-Object { $_.url })
        $srv = if ($urls) { SvnXml (@('info', '--xml') + $urls) } else { $null }
        $donos = @{}; if ($srv) { foreach ($e in $srv.info.entry) { if ($e.lock) { $donos[$e.url] = $e.lock } } }
        foreach ($e in $info.info.entry) {
            $p = Full $e.path; $vistos[$p] = $true
            $lk = $donos[$e.url]
            $linhas += [pscustomobject]@{
                Caminho = $p; Url = $e.url; Item = $itens[$p]
                NeedsLock = [bool]$needs[$p]; Dono = $(if ($lk) { [string]$lk.owner } else { '' })
                Desde = $(if ($lk) { ([string]$lk.created).Substring(0, 10) } else { '' })
                MeuToken = [bool]($e.lock -and $e.lock.token); Eu = (Get-Eu $e.url)
            }
        }
    }
    foreach ($p in $arqs) { if (-not $vistos[$p]) { $linhas += [pscustomobject]@{ Caminho = $p; Url = ''; Item = $(if (Test-Path $p) { 'nao versionado' } else { 'nao existe' }); NeedsLock = $false; Dono = ''; Desde = ''; MeuToken = $false; Eu = '' } } }
    $linhas
}
function Situacao($l) {
    if (-not $l.Url) { return $l.Item }
    if ($l.Dono -and $l.Dono -ne $l.Eu) { return "TRAVADO por $($l.Dono) desde $($l.Desde)" }
    if ($l.Dono -and $l.MeuToken) { return 'travado por mim (esta copia)' }
    if ($l.Dono) { return 'travado por mim em OUTRA copia de trabalho' }
    if ($l.NeedsLock) { return 'livre (precisa de lock para editar)' }
    return 'livre'
}
function Mostrar($linhas) {
    $linhas | ForEach-Object { [pscustomobject]@{ Arquivo = $(if (Test-Path -LiteralPath $_.Caminho) { Resolve-Path -Relative -LiteralPath $_.Caminho } else { $_.Caminho }); Local = $_.Item; NeedsLock = $(if ($_.NeedsLock) { 'sim' } else { '-' }); Lock = (Situacao $_) } } |
        Format-Table -AutoSize -Wrap | Out-String -Width 220
}
function Exigir-Caminhos { if (-not $Caminhos -or $Caminhos.Count -eq 0) { throw "Informe os arquivos: svn.ps1 $Cmd <arquivo> [<arquivo>...]" } }

switch ($Cmd) {
    'checar' { Exigir-Caminhos; Mostrar (Get-Estado $Caminhos) }
    'meus' {
        $raizes = if ($Caminhos) { $Caminhos } else { @('.') }
        $achados = @()
        foreach ($r in $raizes) {
            $x = SvnXml @('status', '-u', '--xml', (Full $r))
            if (-not $x) { continue }
            foreach ($e in $x.status.target.entry) {
                $wl = $e.'wc-status'.lock; $rl = $e.'repos-status'.lock
                if ($wl -or $rl) { $achados += (Full $e.path) }
            }
        }
        $meus = @(if ($achados) { Get-Estado $achados | Where-Object { $_.Dono -and $_.Dono -eq $_.Eu -or $_.MeuToken } })
        if ($meus.Count -eq 0) { 'Nenhum lock seu nessas pastas.' } else { Mostrar $meus }
    }
    'travar' {
        Exigir-Caminhos
        $up = Svn (@('update') + @($Caminhos | ForEach-Object { Full $_ }))
        if (-not $up.Ok) { throw "svn update falhou: $($up.Erro)" }
        if ($up.Saida -match '(?m)^\s*C\s') { throw "Conflito no update; resolva antes de travar:`n$($up.Saida)" }
        $l = @(Get-Estado $Caminhos)
        $ruins = @($l | Where-Object { -not $_.Url -or ($_.Dono -and $_.Dono -ne $_.Eu) -or ($_.Dono -and -not $_.MeuToken) })
        if ($ruins.Count) { Mostrar $l; throw "Nada foi travado: $($ruins.Count) arquivo(s) sem como travar (de outra pessoa, seu em outra copia, ou nao versionado). Nao use --force." }
        $falta = @($l | Where-Object { -not $_.MeuToken } | ForEach-Object { $_.Caminho })
        if ($falta.Count) {
            $m = if ($Mensagem) { $Mensagem } else { 'em edicao' }
            $r = Svn (@('lock', '-m', $m) + $falta)
            if (-not $r.Ok -or $r.Erro -match 'W160035|E160035|warning') { Mostrar (Get-Estado $Caminhos); throw "svn lock nao travou tudo: $($r.Erro)" }
        }
        "Travados: $($l.Count) arquivo(s) ($($falta.Count) novo(s), $($l.Count - $falta.Count) ja eram seus)."
        Mostrar (Get-Estado $Caminhos)
    }
    'soltar' {
        Exigir-Caminhos
        $l = @(Get-Estado $Caminhos)
        $mod = @($l | Where-Object { $_.MeuToken -and $_.Item -ne 'normal' })
        if ($mod.Count) { Mostrar $mod; throw 'Arquivo(s) com alteracao local: faca entregar (commit) ou svn revert antes de soltar.' }
        $meus = @($l | Where-Object { $_.MeuToken } | ForEach-Object { $_.Caminho })
        if (-not $meus.Count) { 'Nenhum desses arquivos tem lock seu nesta copia.'; return }
        $r = Svn (@('unlock') + $meus)
        if (-not $r.Ok) { throw "svn unlock falhou: $($r.Erro)" }
        "Soltos: $($meus.Count) arquivo(s)."
    }
    'sincronizar' {
        $alvos = if ($Caminhos) { @($Caminhos | ForEach-Object { Full $_ }) } else { @((Get-Location).ProviderPath) }
        $r = Svn (@('update') + $alvos)
        $r.Saida
        if (-not $r.Ok) { throw "svn update falhou: $($r.Erro)" }
        if ($r.Saida -match '(?m)^\s*C\s|Summary of conflicts|Resumo dos conflitos') { throw 'Conflito no update: mostre ao dono e pergunte como resolver (nao escolha theirs/mine sozinho).' }
    }
    'entregar' {
        Exigir-Caminhos
        if (-not $Mensagem) { throw 'Informe -Mensagem "..." (texto do commit).' }
        $l = @(Get-Estado $Caminhos)
        $semAlter = @($l | Where-Object { $_.Item -eq 'normal' })
        $alheio = @($l | Where-Object { $_.Dono -and $_.Dono -ne $_.Eu })
        $semLock = @($l | Where-Object { $_.NeedsLock -and -not $_.MeuToken -and $_.Item -ne 'added' })
        $fora = @($l | Where-Object { @('unversioned', 'nao versionado', 'nao existe', 'conflicted') -contains $_.Item })
        Mostrar $l
        if ($alheio.Count) { throw 'Ha arquivo travado por outra pessoa: nao entregue.' }
        if ($semLock.Count) { throw "Arquivo(s) com svn:needs-lock sem lock seu: rode travar antes (ou confira se outra pessoa mexeu)." }
        if ($fora.Count) { throw 'Ha arquivo nao versionado, inexistente ou em conflito (svn add / resolva antes).' }
        if ($semAlter.Count) { "Aviso: $($semAlter.Count) arquivo(s) sem alteracao: o commit so solta o lock deles." }
        (Svn (@('diff', '--summarize') + @($l | ForEach-Object { $_.Caminho }))).Saida
        if (-not $Confirmar) { "Previa apenas. Para commitar estes $($l.Count) arquivo(s) com a mensagem acima, rode de novo com -Confirmar."; return }
        $r = Svn (@('commit', '-m', $Mensagem) + @($l | ForEach-Object { $_.Caminho }))
        if (-not $r.Ok) { throw "svn commit falhou: $($r.Erro)" }
        $r.Saida
        'Entregue. Os locks desses arquivos foram soltos pelo commit.'
    }
}
