# Atualiza o compasso para a main do GitHub num comando so. Se qualquer passo falhar, tudo volta ao que era e a versao
# anterior abre. Rode com o app FECHADO (ou dois cliques no atualizar.cmd).
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1            baixa, monta, confere, troca e abre
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1 -Voltar    repoe a versao de antes da ultima
#                                                    atualizacao, codigo inclusive; o banco so volta se mudou de formato
# -Projeto, -Usuario e -Porta servem para rodar de outra pasta ou testar numa copia. -Vigiar, -Etapa e -Registro sao de
# uso interno.
#
# A versao nova e montada e conferida em .compasso\atualizando, sem tocar na atual. So no fim entra no lugar, por
# renomeacao (rapida, e desfazer nao pede espaco em disco): o que sai vai para a copia, de onde o -Voltar traz de volta.
# .compasso\atualizando.json (a marca) existe enquanto ha algo a concluir ou desfazer, e diz em que momento parou:
#   trocando   as pecas estao mudando de lugar: desfaz
#   abrindo    a troca acabou e a versao nova foi aberta: se ela esta inteira no lugar, conclui; senao, desfaz
#   voltando   (vale mais que os outros dois) as pecas de antes estao voltando: termina de voltar
# Se este processo morrer (janela fechada, Ctrl+C), um vigia escondido faz isso; se o PC desligar, a proxima rodada faz,
# antes de comecar. Script antigo le e escreve a marca sem o voltando: os outros nomes nao mudam.
# Desfazer que tiraria da tela trabalho feito na versao nova so acontece com o sim do dono.
#
# Quem monta e confere e o codigo da versao que chega; quem guarda, troca e desfaz e este, o de antes. O contrato entre os
# dois nao pode mudar, porque quem chama e sempre uma versao mais velha:
#   powershell -File .compasso\atualizando\atualizar.ps1 -Etapa <nome> -Registro <log>
#     dependencias  deixa app\node_modules pronto, com a marca .compasso-dependencias. Pode ja vir o de hoje, copiado; so
#                   troca o que esta em uso se a marca for outra
#     montar        deixa nucleo.exe e app\dist prontos
#     conferir      testa os dois; teste-servidor\projeto e teste-servidor\casa ja trazem uma copia dos bancos
#     abriu         depois da troca: o app de -Projeto, -Usuario e -Porta (so ela os recebe) abriu de verdade?
#   Deu certo: sai com 0. Senao, sai com outro codigo e escreve no stderr a frase que o dono vai ler. Passou do prazo, conta
#   como falha. No fim de cada etapa, tudo o que ela abriu e encerrado.
#   Tambem nao mudam: os lugares de nucleo\bin\nucleo.exe, app\dist e app\node_modules, e o comando com que este abre a
#   versao nova, nucleo.exe app -projeto <pasta> -app <pasta>\app [-porta <n>].
# Versao sem -Etapa (mais velha que isto): este script monta e confere do jeito dele.
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param(
    [string]$Projeto = $PSScriptRoot,
    [string]$Usuario = "$env:USERPROFILE\.compasso\dev",
    [int]$Porta = 7778,
    [switch]$Voltar,
    [int]$Vigiar,
    [string]$Etapa,
    [string]$Registro
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}   # git e npm escrevem em UTF-8
$env:GIT_TERMINAL_PROMPT = '0'   # sem login salvo, o git falha em vez de esperar uma senha
$env:GCM_INTERACTIVE = 'never'
# aberto de um PowerShell 7 pelo atualizar.cmd, herdaria os modulos dele, e o Get-FileHash deste sumiria
$env:PSModulePath = "$env:ProgramFiles\WindowsPowerShell\Modules;$PSHOME\Modules"

$Projeto = (Resolve-Path -LiteralPath $Projeto).ProviderPath.TrimEnd('\')
$app = "$Projeto\app"
$exe = "$Projeto\nucleo\bin\nucleo.exe"
$electron = "$app\node_modules\electron\dist\electron.exe"
$dados = "$Projeto\.compasso"
$obra = if ($Etapa) { $PSScriptRoot } else { "$dados\atualizando" }   # a versao nova sendo montada; descartavel
$nova = "$obra\app"
$exeNovo = "$obra\nucleo.exe"
$marca = "$dados\atualizando.json"
$instalada = "$dados\versao-instalada.txt"
$log = if ($Registro) { $Registro } else { "$dados\atualizar.log" }
$banco = "$dados\dev\compasso.db"
# o que se troca: nome na copia -> lugar no projeto
$pecas = [ordered]@{ 'nucleo.exe' = $exe; 'dist' = "$app\dist"; 'node_modules' = "$app\node_modules" }
$relogio = [Diagnostics.Stopwatch]::StartNew()

# ---------- tela e registro ----------

function Write-Log([string]$Texto) {
    try { [IO.File]::AppendAllText($log, "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Texto`r`n") } catch {}
}

function Write-Tela([string]$Texto, [string]$Cor = 'Gray') {
    Write-Host $Texto -ForegroundColor $Cor
    Write-Log $Texto
}

function Stop-Troca([string]$Msg) {
    Write-Host $Msg -ForegroundColor Red
    if (Test-Path -LiteralPath $dados) { Write-Log $Msg }
    exit 1
}

function Format-Tempo($T) {
    if ($T.TotalSeconds -lt 60) { return '{0:n0} s' -f $T.TotalSeconds }
    '{0} min {1} s' -f [math]::Floor($T.TotalMinutes), $T.Seconds
}

$script:passo = 0
function Invoke-Passo([string]$Nome, [scriptblock]$Comando) {
    $script:passo++
    $t = [Diagnostics.Stopwatch]::StartNew()
    Write-Host "[$($script:passo)/7] $Nome... " -NoNewline
    Write-Log "[$($script:passo)/7] $Nome"
    try { & $Comando }
    catch { Write-Host 'falhou' -ForegroundColor Red; throw }
    Write-Host "ok ($(Format-Tempo $t.Elapsed))" -ForegroundColor Green
    Write-Log "ok ($(Format-Tempo $t.Elapsed))"
}

# Roda um programa, guarda a saida no registro e a devolve. Falha com as ultimas linhas se o codigo passar de $Aceita.
# O stderr dele nao pode virar excecao no PowerShell 5.
function Invoke-Programa([string]$Pasta, [scriptblock]$Comando, [int]$Aceita = 0) {
    Push-Location -LiteralPath $Pasta
    $ErrorActionPreference = 'Continue'
    try {
        $global:LASTEXITCODE = 1
        $saida = @(& $Comando 2>&1 | ForEach-Object {
                $linha = "$_" -replace '^System\.Management\.Automation\.RemoteException$'   # linha vazia do stderr
                Write-Log "  $linha"
                $linha
            })
    }
    finally { Pop-Location }
    if ($global:LASTEXITCODE -gt $Aceita -or $global:LASTEXITCODE -lt 0) {
        Write-Log "  falhou com codigo $($global:LASTEXITCODE): $("$Comando".Trim())"
        throw "o programa $("$Comando".Trim() -replace '\s.*') respondeu com erro:`n$(($saida | Where-Object { $_.Trim() } | Select-Object -Last 8) -join "`n")"
    }
    $saida
}

# ---------- arquivos ----------

# Renomeia, nunca copia: ou acontece inteiro ou nao acontece. Tenta de novo porque o antivirus segura arquivo recem-criado.
function Move-Peca([string]$De, [string]$Para) {
    New-Item -ItemType Directory -Force (Split-Path $Para) | Out-Null
    for ($i = 1; ; $i++) {
        try { [IO.Directory]::Move($De, $Para); return }
        catch { if ($i -ge 20) { throw "nao consegui mover $De para ${Para}: $($_.Exception.InnerException.Message)" } }
        Start-Sleep -Milliseconds 500
    }
}

function Copy-Pasta([string]$De, [string]$Para) {
    # /XJ: nao segue atalho de pasta para fora da copia
    try { Invoke-Programa $dados { robocopy $De $Para /E /XJ /MT:8 /R:2 /W:1 /NFL /NDL /NP /NJH /NJS } 7 | Out-Null }
    catch {
        # o texto do robocopy chega com os acentos quebrados: procura o arquivo preso e diz qual e
        $preso = Get-ChildItem -LiteralPath $De -Recurse -File -Force | Where-Object {
            try { [IO.File]::Open($_.FullName, 'Open', 'Read', 'ReadWrite, Delete').Close(); $false } catch { $true }
        } | Select-Object -First 1
        if ($preso) { throw "nao consegui copiar o arquivo $($preso.FullName). Feche o programa que esta com ele aberto e rode de novo" }
        throw
    }
}

function Remove-Pasta([string]$Pasta) {
    if (Test-Path -LiteralPath $Pasta) { Remove-Item -LiteralPath $Pasta -Recurse -Force }
}

function Save-Marca($Conteudo) {
    [IO.File]::WriteAllText("$marca.tmp", ($Conteudo | ConvertTo-Json))
    Move-Item -LiteralPath "$marca.tmp" $marca -Force
}

# copia o banco (com -wal e -shm) para uma pasta, sem abrir o original
function Copy-Banco([string]$De, [string]$Para) {
    New-Item -ItemType Directory -Force $Para | Out-Null
    foreach ($suf in '', '-wal', '-shm') {
        if (Test-Path -LiteralPath "$De$suf") { Copy-Item -LiteralPath "$De$suf" $Para }
    }
}

# Roda os SQL no SQLite do Windows e devolve o numero (ou o texto) da primeira coluna do ultimo (0 ou nada sem linha). Abrir
# e fechar tambem junta o -wal no arquivo do banco.
function Invoke-Sql([string]$Db, [string[]]$Sql, [switch]$Texto) {
    if (-not ('Compasso.Sqlite' -as [type])) {
        Add-Type -Namespace Compasso -Name Sqlite -MemberDefinition @'
[DllImport("winsqlite3.dll", CharSet = CharSet.Unicode)] public static extern int sqlite3_open16(string arquivo, out IntPtr db);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int n, out IntPtr st, IntPtr resto);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_step(IntPtr st);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_column_int(IntPtr st, int coluna);
[DllImport("winsqlite3.dll")] public static extern IntPtr sqlite3_column_text16(IntPtr st, int coluna);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_finalize(IntPtr st);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_close(IntPtr db);
'@
    }
    $h = [IntPtr]::Zero
    $st = [IntPtr]::Zero
    try {
        $rc = [Compasso.Sqlite]::sqlite3_open16($Db, [ref]$h)
        if ($rc -ne 0) { throw "nao consegui ler o banco $Db (SQLite $rc)" }
        foreach ($um in $Sql) {
            [void][Compasso.Sqlite]::sqlite3_finalize($st)
            $st = [IntPtr]::Zero
            $rc = [Compasso.Sqlite]::sqlite3_prepare_v2($h, [Text.Encoding]::UTF8.GetBytes("$um`0"), -1, [ref]$st, [IntPtr]::Zero)
            if ($rc -eq 0) { $rc = [Compasso.Sqlite]::sqlite3_step($st) }
            if ($rc -notin 100, 101) { throw "nao consegui ler o banco $Db (SQLite $rc)" }
        }
        if ($Texto) { return $(if ($rc -eq 100) { [Runtime.InteropServices.Marshal]::PtrToStringUni([Compasso.Sqlite]::sqlite3_column_text16($st, 0)) }) }
        if ($rc -eq 100) { return [Compasso.Sqlite]::sqlite3_column_int($st, 0) }
        return 0
    }
    finally {
        [void][Compasso.Sqlite]::sqlite3_finalize($st)
        [void][Compasso.Sqlite]::sqlite3_close($h)
    }
}

# ---------- app aberto, abrir e fechar ----------

function Get-Abertos {
    @(Get-Process nucleo, electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe -or $_.Path -eq $electron })
}

function Open-Compasso {
    $linha = "app -projeto `"$Projeto`" -app `"$app`""
    if ($Porta -ne 7778) { $linha += " -porta $Porta" }
    Start-Process -FilePath $exe -ArgumentList $linha
}

# Dados: a pasta de dados do servidor, onde fica a chave que ele pede (o de uma versao antiga nao tem, nem pede)
function Get-Pagina([string]$Url, [string]$Dados) {
    $p = [Net.WebRequest]::Create($Url)
    $chave = Join-Path $Dados "servidor-$($p.RequestUri.Port).chave"
    if (Test-Path -LiteralPath $chave) { $p.Headers.Add('X-Compasso-Chave', [IO.File]::ReadAllText($chave)) }
    $p.Proxy = $null
    $p.Timeout = 15000
    $r = $p.GetResponse()
    try { (New-Object IO.StreamReader($r.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd() } finally { $r.Close() }
}

# Aberto de verdade: o servidor responde e a janela existe, e os dois continuam assim 3 s depois. Sem Electron nenhum
# depois de 20 s, ele ja saiu com erro (o nucleo.exe fica de pe so com a caixa de aviso).
function Test-Abriu {
    for ($t = [Diagnostics.Stopwatch]::StartNew(); $t.Elapsed.TotalSeconds -lt 60; Start-Sleep -Milliseconds 500) {
        $ok = $true
        foreach ($espera in 0, 3) {
            Start-Sleep -Seconds $espera
            $ok = $ok -and @(Get-Abertos | Where-Object { $_.Path -eq $electron -and $_.MainWindowHandle -ne 0 }).Count
            if ($ok) { try { [void](Get-Pagina "http://127.0.0.1:$Porta/api/arvore?projeto=$([uri]::EscapeDataString($Projeto))" $Usuario) } catch { $ok = $false } }
        }
        if ($ok) { return $true }
        if ($t.Elapsed.TotalSeconds -gt 20 -and -not (Get-Abertos | Where-Object { $_.Path -eq $electron })) { return $false }
    }
    $false
}

# So os processos desta pasta. Chamar so depois de o script abrir a versao nova: antes disso, quem abriu foi o dono.
function Close-Compasso {
    for ($i = 0; $i -lt 20; $i++) {
        $ps = Get-Abertos
        if (-not $ps) { return }
        $ps | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch {} }
        Start-Sleep -Milliseconds 500
    }
    throw 'nao consegui fechar a versao nova'
}

function Open-EEspera([string]$Qual = 'a versao de antes') {
    if (-not (Test-Path -LiteralPath $exe)) { return }
    Write-Tela "Abrindo $Qual..."
    try { if (-not (Get-Abertos)) { Open-Compasso } } catch { Write-Tela "Nao abriu: $($_.Exception.Message)" Red; return }
    if (Test-Abriu) { Write-Tela 'Aberto.' Green }
    else { Write-Tela "O compasso esta inteiro no lugar, mas demorou a abrir. Tente pelo atalho; o registro esta em $log." Yellow }
}

# ---------- voltar ----------

# Poe os dois bancos numa pasta descartavel, para ler sem abrir os de verdade.
function Copy-Par([string]$Agora, [string]$Copia) {
    $preparo = "$obra\bancos-$(Get-Random)"
    Copy-Banco $Agora "$preparo\agora"
    Copy-Banco $Copia "$preparo\copia"
    "$preparo\agora\compasso.db", "$preparo\copia\compasso.db"
}

# O banco so volta se mudou de formato depois da copia: o nucleo.exe anterior nao abre o formato novo.
function Test-BancoMudou([string]$Agora, [string]$Copia) {
    if (-not (Test-Path -LiteralPath $Agora) -or -not (Test-Path -LiteralPath $Copia)) { return $false }
    $par = Copy-Par $Agora $Copia
    (Invoke-Sql $par[0] 'PRAGMA user_version') -gt (Invoke-Sql $par[1] 'PRAGMA user_version')
}

# Linhas de agora que a copia nao tem, ou tem diferentes. Compara $Colunas, ou todas as que a copia tinha: o formato novo
# pode ter mais.
function Get-LinhasNovas($Par, [string]$Tabela, [string]$Colunas) {
    $havia = Invoke-Sql $Par[1] "SELECT group_concat(name) FROM pragma_table_info('$Tabela')" -Texto
    if (-not $havia) { return Invoke-Sql $Par[0] "SELECT count(*) FROM $Tabela" }
    if (-not $Colunas) { $Colunas = $havia }
    Invoke-Sql $Par[0] "ATTACH '$($Par[1] -replace "'", "''")' AS antes",
        "SELECT count(*) FROM (SELECT $Colunas FROM main.$Tabela EXCEPT SELECT $Colunas FROM antes.$Tabela)"
}

function Format-Quando([string]$Copia) {
    $nome = Split-Path $Copia -Leaf
    if ($nome -notmatch 'copia-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)') { return $nome }
    "$($Matches[3])/$($Matches[2])/$($Matches[1]) as $($Matches[4]):$($Matches[5])"
}

# Voltar um banco que mudou de formato tira da tela o que foi feito depois da copia: pergunta antes, dizendo quanto. Sem
# trabalho novo so pergunta se foi o dono quem pediu para voltar ($Pedido). O vigia nao tem a quem perguntar: conta como nao.
function Confirm-VoltaBanco([string]$Copia, [switch]$Pedido) {
    # de sessao e workspace so o id: abrir o app ja muda o resto da linha
    $projetoTem = [ordered]@{ missao = ''; task = ''; entrega = ''; frente = ''; etapa = ''; pergunta = ''; sessao = 'id' }
    $usuarioTem = [ordered]@{ config = ''; workspace = 'id' }
    $mudou = $false
    $novas = 0
    $some = @{ missao = 0; task = 0 }
    foreach ($b in @($banco, "$Copia\compasso.db", $projetoTem), @("$Usuario\compasso.db", "$Copia\usuario\compasso.db", $usuarioTem)) {
        if (-not (Test-BancoMudou $b[0] $b[1])) { continue }
        $mudou = $true
        try {
            $par = Copy-Par $b[0] $b[1]
            foreach ($t in $b[2].Keys) {
                $novas += Get-LinhasNovas $par $t $b[2][$t]
                if ($some.ContainsKey($t)) { $some[$t] = Get-LinhasNovas $par $t 'id' }
            }
        }
        catch { Write-Log "nao contei o trabalho novo: $($_.Exception.Message)"; $some = $null; break }   # na duvida, ha
    }
    if (-not $mudou -or ($some -and -not $novas -and -not $Pedido)) { return $true }
    $quanto = if ($some) { "Missoes criadas depois disso, que deixam de aparecer: $($some.missao). Tasks: $($some.task)." } else { 'As missoes e tasks criadas depois disso deixam de aparecer (nao consegui contar quantas).' }
    Write-Tela "`nO banco mudou de formato, e a versao de antes nao abre o banco novo. Para voltar, o banco tambem volta a ser o de $(Format-Quando $Copia)." Yellow
    Write-Tela "$quanto Saem da tela tambem as mudancas, entregas, mensagens e conversas desde entao." Yellow
    Write-Tela "Nada e apagado: o banco de agora fica guardado em $dados\banco-guardado-<data>, e os arquivos em .compasso\dev\missoes nao sao tocados."
    Write-Tela 'Outros projetos abertos pela versao nova tambem nao abrem na anterior, e este script nao mexe neles.'
    if ($Vigiar) { return $false }
    $resposta = try { Read-Host 'Voltar assim mesmo? Digite s para confirmar' } catch {}   # sem console: conta como nao
    "$resposta".Trim() -match '^(s|sim)$'
}

function Restore-Banco([string]$Agora, [string]$Copia) {
    if (-not (Test-BancoMudou $Agora $Copia)) { return }
    $guardado = "$dados\banco-guardado-$(Get-Date -Format yyyyMMdd-HHmmss-fff)"
    Copy-Banco $Agora "$guardado.parcial"
    Rename-Item -LiteralPath "$guardado.parcial" (Split-Path $guardado -Leaf)   # so ganha o nome final depois de completo
    # junta o -wal no banco em uso: dai a troca e de um arquivo por outro. Se alguem o usa, para aqui.
    [void](Invoke-Sql $Agora 'PRAGMA user_version')
    if (Test-Path -LiteralPath "$Agora-wal") { throw "o banco $Agora esta em uso por outro programa" }
    # preparado ao lado do banco (mesmo disco), num arquivo so
    $novo = "$Agora.volta"
    Remove-Pasta $novo
    Copy-Banco $Copia $novo
    [void](Invoke-Sql "$novo\compasso.db" 'PRAGMA user_version')
    Remove-Item -LiteralPath "$Agora-shm" -Force -ErrorAction SilentlyContinue
    # troca de uma vez: em qualquer momento existe um banco inteiro no lugar
    [IO.File]::Replace("$novo\compasso.db", $Agora, [NullString]::Value)
    Remove-Pasta $novo
    Write-Tela "O banco voltou ao formato de antes. O que estava em uso ficou guardado em $guardado"
}

# Um merge ou reset que para no meio (arquivo preso por outro programa, PC desligado) deixa arquivos ja trocados com o HEAD
# no lugar, e dai em diante o git os recusa como mudanca do dono. Devolve os que estao iguais aos do outro commit da troca;
# o que nao bate com ele e do dono.
function Get-MeioTrocados($V) {
    $trava = "$Projeto\.git\index.lock"   # sobra de um git morto; um vivo a solta logo
    for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $trava); $i++) { Start-Sleep -Milliseconds 500 }
    Remove-Item -LiteralPath $trava -Force -ErrorAction SilentlyContinue
    $aqui = Invoke-Programa $Projeto { git rev-parse HEAD }
    $outro = if ($aqui -eq $V.commit) { $V.commitNovo } else { $V.commit }
    Invoke-Programa $Projeto { git read-tree $outro } | Out-Null
    Invoke-Programa $Projeto { git update-index -q --refresh } 1 | Out-Null   # 1 = ha diferencas
    $diferentes = @(Invoke-Programa $Projeto { git -c core.quotepath=off diff-files --name-only })
    $mudados = @(Invoke-Programa $Projeto { git -c core.quotepath=off diff --name-only --no-renames --diff-filter=d $aqui $outro })
    $apagados = @(Invoke-Programa $Projeto { git -c core.quotepath=off diff --name-only --no-renames --diff-filter=D $aqui $outro })
    Invoke-Programa $Projeto { git read-tree $aqui } | Out-Null
    Invoke-Programa $Projeto { git update-index -q --refresh } 1 | Out-Null
    $mudados | Where-Object { $_ -notin $diferentes }
    $apagados | Where-Object { -not (Test-Path -LiteralPath "$Projeto\$_") }
}

# Repoe os que pararam no meio; a mudanca do dono fica. Pode ser repetida.
function Repair-Codigo($V) {
    $trocados = @(Get-MeioTrocados $V)
    if (-not $trocados) { return }
    [IO.File]::WriteAllLines("$dados\repor.txt", [string[]]$trocados)
    Invoke-Programa $Projeto { git --literal-pathspecs restore --source=HEAD --staged --worktree "--pathspec-from-file=$dados\repor.txt" } | Out-Null
    Remove-Item -LiteralPath "$dados\repor.txt" -Force
}

# Repoe codigo, exe, dist, node_modules e banco. Pode ser repetida: interrompida no meio, a proxima completa.
function Restore-Versao([string]$De) {
    $origem = $De
    if (Test-Path -LiteralPath "$De\versao.json") {
        $v = Get-Content -LiteralPath "$De\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json
        Repair-Codigo $v
        # --keep: recusa, em vez de apagar, se houver mudanca local no caminho. Por isso vem primeiro.
        if ((Invoke-Programa $Projeto { git rev-parse HEAD }) -ne $v.commit) {
            Invoke-Programa $Projeto { git reset --keep $v.commit } | Out-Null
        }
    }
    else {
        # copia do script antigo: nao diz o commit, e aqui so se usa uma copia dela
        $origem = "$obra\volta"
        Remove-Pasta $origem
        New-Item -ItemType Directory -Force $origem | Out-Null
        foreach ($nome in 'nucleo.exe', 'dist') {
            if (Test-Path -LiteralPath "$De\$nome") { Copy-Item -LiteralPath "$De\$nome" $origem -Recurse }
        }
    }
    foreach ($nome in $pecas.Keys) {
        if (-not (Test-Path -LiteralPath "$origem\$nome")) { continue }   # nao saiu do lugar, ou ja voltou
        if (Test-Path -LiteralPath $pecas[$nome]) { Move-Peca $pecas[$nome] "$obra\lixo\$nome-$(Get-Random)" }
        Move-Peca "$origem\$nome" $pecas[$nome]
    }
    Restore-Banco $banco "$De\compasso.db"
    Restore-Banco "$Usuario\compasso.db" "$De\usuario\compasso.db"
}

function Read-Marca { Get-Content -LiteralPath $marca -Raw -Encoding UTF8 | ConvertFrom-Json }

# A troca acabou, e nada comecou a voltar? O script antigo nao marcava a volta, entao confere os rastros dela: o codigo volta
# primeiro, e cada peca nova que sai do lugar vai para o lixo da obra.
function Test-NovaInteira($M) {
    if (-not $M.abrindo -or $M.voltando -or (Test-Path -LiteralPath "$obra\lixo")) { return $false }
    foreach ($f in "$($M.copia)\versao.json", $exe, "$app\dist\main\index.js", $electron) {
        if (-not (Test-Path -LiteralPath $f)) { return $false }
    }
    $v = Get-Content -LiteralPath "$($M.copia)\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    if (Invoke-Programa $Projeto { git log --oneline "HEAD..$($v.commitNovo)" }) { return $false }
    -not (Get-MeioTrocados $v)
}

# Desfaz o que a marca diz que ficou pela metade. Com erro a marca fica, e rodar de novo tenta outra vez. $JaPerguntou: o dono
# ja disse que o banco pode voltar, ou ja se viu que nao ha trabalho novo.
function Undo-Pendente([switch]$JaPerguntou) {
    if (-not (Test-Path -LiteralPath $marca)) { return }
    $m = Read-Marca
    if (Test-Path -LiteralPath $m.copia) {
        if ($m.trocando) {
            if ($m.abrindo) { Close-Compasso }
            if (-not $JaPerguntou -and -not (Confirm-VoltaBanco $m.copia)) {
                $fazer = if (Test-NovaInteira $m) { 'Rode o atualizar.cmd de novo: ele conclui a atualizacao, e o trabalho continua na tela.' }
                else { 'O compasso pode nao abrir assim. Rode o atualizar.cmd de novo e responda s para voltar, ou peca ajuda ao orquestrador antes.' }
                Stop-Troca "Nao desfiz a atualizacao, porque o trabalho feito na versao nova sairia da tela. Ele esta inteiro no banco de agora.`n${fazer}`nRegistro: $log"
            }
            # disco cheio nao impede de voltar: sem isto na marca, valem os rastros que Test-NovaInteira confere
            try { Save-Marca ($m | Add-Member -NotePropertyMembers @{ voltando = $true } -Force -PassThru) } catch { Write-Log "marca: $($_.Exception.Message)" }
            Restore-Versao $m.copia
        }
        if ($m.acao -eq 'voltar') {
            Remove-Item -LiteralPath $instalada -Force -ErrorAction SilentlyContinue
            if (Test-Path -LiteralPath "$($m.copia)\versao.json") { Set-Content -LiteralPath "$($m.copia)\voltou.txt" (Get-Date) }
        }
        else { try { Remove-Pasta $m.copia } catch { Write-Log "sobrou $($m.copia): $($_.Exception.Message)" } }   # igual ao que esta em uso
    }
    Remove-Item -LiteralPath $marca -Force
    try { Remove-Pasta $obra } catch { Write-Log "sobrou ${obra}: $($_.Exception.Message)" }
}

function Start-Vigia {
    $linha = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Projeto `"$Projeto`" -Usuario `"$Usuario`" -Porta $Porta -Vigiar $PID"
    Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $linha -WindowStyle Hidden
}

# ---------- conferir a versao nova ----------

# Abre um programa escondido, com o ambiente ajustado (valor vazio tira a variavel). Devolve o processo e o stderr dele; o
# stdout e lido e descartado, para nao aparecer no meio do andamento.
function Start-Escondido([string]$Arquivo, [string]$Linha, [string]$Pasta, $Ambiente) {
    $i = New-Object Diagnostics.ProcessStartInfo $Arquivo, $Linha
    $i.WorkingDirectory = $Pasta
    $i.UseShellExecute = $false
    $i.CreateNoWindow = $true
    $i.RedirectStandardError = $true
    $i.RedirectStandardOutput = $true
    foreach ($k in $Ambiente.Keys) { if ($Ambiente[$k]) { $i.EnvironmentVariables[$k] = $Ambiente[$k] } else { $i.EnvironmentVariables.Remove($k) } }
    $p = [Diagnostics.Process]::Start($i)
    [void]$p.StandardOutput.ReadToEndAsync()
    @{ Processo = $p; Erros = $p.StandardError.ReadToEndAsync() }
}

# Copia os bancos para o teste do servidor. Fica com o script de antes: o codigo novo nao chega perto dos de verdade.
function Copy-BancosTeste([string]$Pasta) {
    $casa = "$Pasta\casa"
    New-Item -ItemType Directory -Force "$Pasta\projeto\.compasso\dev", "$casa\.compasso\dev" | Out-Null
    if (Test-Path -LiteralPath $banco) { Copy-Banco $banco "$Pasta\projeto\.compasso\dev" }
    if (Test-Path -LiteralPath "$Usuario\compasso.db") {
        Copy-Banco "$Usuario\compasso.db" "$casa\.compasso\dev"
        # sem isso o servidor de teste abriria, por estes caminhos, os bancos de verdade
        [void](Invoke-Sql "$casa\.compasso\dev\compasso.db" 'DELETE FROM workspace')
        if (Invoke-Sql "$casa\.compasso\dev\compasso.db" 'SELECT count(*) FROM workspace') { throw 'nao consegui isolar o banco de teste' }
    }
}

# O servidor novo abre a copia dos bancos, numa porta livre, e mostra as missoes.
function Test-Servidor([string]$Novo, [string]$Pasta) {
    $projetoTeste = "$Pasta\projeto"
    $casa = "$Pasta\casa"
    $bancoTeste = "$projetoTeste\.compasso\dev\compasso.db"
    $missoes = if (Test-Path -LiteralPath $bancoTeste) { Invoke-Sql $bancoTeste 'SELECT count(*) FROM missao' } else { 0 }
    do {
        $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
        $l.Start(); $livre = $l.LocalEndpoint.Port; $l.Stop()
    } while ($livre -in 7777, 7778)
    $s = Start-Escondido $Novo "serve -porta $livre" $Pasta @{ USERPROFILE = $casa; NUCLEO_MODO = ''; COMPASSO_RECARGA = '' }
    try {
        $erro = 'nao respondeu em 30 s'
        for ($t = [Diagnostics.Stopwatch]::StartNew(); $t.Elapsed.TotalSeconds -lt 30 -and -not $s.Processo.HasExited; Start-Sleep -Milliseconds 300) {
            try {
                $arvore = Get-Pagina "http://127.0.0.1:$livre/api/arvore?projeto=$([uri]::EscapeDataString($projetoTeste))" "$casa\.compasso\dev" | ConvertFrom-Json
                if (@($arvore.missoes).Count -ne $missoes) { throw "mostrou $(@($arvore.missoes).Count) missoes, e o banco tem $missoes" }
                Write-Log "  servidor novo na porta ${livre}: $missoes missoes"
                return
            }
            catch [Management.Automation.MethodInvocationException] {}   # ainda subindo
            catch { $erro = $_.Exception.Message }
        }
    }
    finally {
        if (-not $s.Processo.HasExited) { $s.Processo.Kill() }
        $s.Processo.WaitForExit()
        if ($s.Erros.Wait(5000)) { Write-Log "  $($s.Erros.Result)" }
    }
    throw "o servidor novo nao passou no teste: $erro"
}

# O Electron novo, sem janela visivel: abre e fecha um terminal pelo node-pty e carrega a tela.
function Test-App([string]$Novo, [string]$Pasta) {
    New-Item -ItemType Directory -Force $Pasta | Out-Null
    [IO.File]::WriteAllText("$Pasta\conferir.js", @'
const { app, BrowserWindow } = require('electron');
const path = require('path');
const raiz = path.join(__dirname, '..', 'app');
const sair = erro => {
  if (erro) console.error('CONFERENCIA: ' + (erro.stack || erro));
  app.exit(erro ? 1 : 0);
};
process.on('uncaughtException', sair);
process.on('unhandledRejection', sair);
app.setPath('userData', path.join(__dirname, 'electron'));
setTimeout(() => sair('passou de 60 s'), 60000);
app.whenReady().then(async () => {
  const pty = require(path.join(raiz, 'node_modules', 'node-pty'));
  await new Promise(fim => {
    const t = pty.spawn('cmd.exe', ['/d'], { cols: 80, rows: 24, cwd: __dirname, env: process.env });
    let saida = '';
    let fechou = false;
    t.onData(d => {
      saida += d;
      if (fechou || !saida.includes('pronto-Windows_NT')) return;
      fechou = true;
      t.kill();
    });
    t.onExit(fim);
    t.write('echo pronto-%OS%\r');
  });
  const w = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(raiz, 'dist', 'preload', 'index.js'), contextIsolation: true, sandbox: true },
  });
  w.webContents.on('preload-error', (_e, _arquivo, erro) => sair(erro));
  w.webContents.on('console-message', e => /Uncaught/.test(e.message) && sair(e.message));
  await w.loadFile(path.join(raiz, 'dist', 'renderer', 'index.html'));
  setTimeout(sair, 500);
});
'@)
    if (-not (Test-Path -LiteralPath "$Novo\dist\main\index.js")) { throw 'a compilacao nao gerou o app' }
    $e = Start-Escondido "$Novo\node_modules\electron\dist\electron.exe" "`"$Pasta\conferir.js`"" $Pasta @{ ELECTRON_RUN_AS_NODE = '' }
    if (-not $e.Processo.WaitForExit(90000)) { $e.Processo.Kill() }
    $e.Processo.WaitForExit()
    $erros = if ($e.Erros.Wait(5000)) { $e.Erros.Result } else { '' }
    Write-Log "  $erros"
    if ($e.Processo.ExitCode -ne 0) {
        throw "o app novo nao passou no teste do terminal e da tela (codigo $($e.Processo.ExitCode))`n$(($erros -split "`n" | Select-String 'CONFERENCIA' -Context 0, 3) -join "`n")"
    }
}

# Muda quando o node_modules precisa ser instalado de novo.
function Get-MarcaDependencias([string]$Pasta) {
    $arquivos = @("$Pasta\package.json", "$Pasta\package-lock.json") + @(Get-ChildItem "$Pasta\patches" -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object FullName)
    ($arquivos | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash }) -join '-'
}

function Install-Dependencias {
    $dependencias = Get-MarcaDependencias $nova
    $marcaNova = "$nova\node_modules\.compasso-dependencias"
    if ((Test-Path -LiteralPath $marcaNova) -and (Get-Content -LiteralPath $marcaNova -TotalCount 1) -eq $dependencias) {
        Write-Log '  nada mudou nas dependencias: usando as de hoje'
        return
    }
    Invoke-Programa $nova { npm.cmd ci --no-audit --no-fund } | Out-Null
    Invoke-Programa $nova { npm.cmd run electron:baixar } | Out-Null
    Set-Content -LiteralPath $marcaNova $dependencias   # so com tudo instalado
}

# ---------- etapas da versao nova ----------

# O que cada etapa do contrato faz (comentario do alto), nesta versao.
function Invoke-EtapaDaqui([string]$Nome) {
    switch ($Nome) {
        'dependencias' { Install-Dependencias }
        'montar' {
            Invoke-Programa "$obra\nucleo" { go build -buildvcs=false -o $exeNovo . } | Out-Null
            Invoke-Programa $nova { npm.cmd run compilar } | Out-Null
        }
        'conferir' {
            Test-Servidor $exeNovo "$obra\teste-servidor"
            Test-App $nova "$obra\teste-app"
        }
        'abriu' { if (-not (Test-Abriu)) { throw 'a versao nova nao abriu' } }
        default { throw "o atualizador da versao nova nao conhece a etapa $Nome" }
    }
}

# Um job do Windows que encerra tudo o que esta nele quando e fechado, inclusive se este processo morrer.
function New-Job {
    if (-not ('Compasso.Job' -as [type])) {
        Add-Type -Namespace Compasso -Name Job -MemberDefinition @'
[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateJobObjectW(IntPtr seguranca, string nome);
[DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr job, int classe, byte[] info, int tamanho);
[DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr processo);
[DllImport("kernel32.dll")] public static extern bool TerminateJobObject(IntPtr job, uint codigo);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
'@
    }
    $job = [Compasso.Job]::CreateJobObjectW([IntPtr]::Zero, [NullString]::Value)
    $info = New-Object byte[] 144   # JOBOBJECT_EXTENDED_LIMIT_INFORMATION em 64 bits
    $info[17] = 0x20                # LimitFlags (posicao 16) = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE (0x2000)
    if (-not [Compasso.Job]::SetInformationJobObject($job, 9, $info, $info.Length)) { throw 'o Windows nao criou o grupo de processos da conferencia' }
    $job
}

# Folgado para PC lento e internet ruim: serve para nao esperar para sempre.
$prazos = @{ dependencias = 45; montar = 20; conferir = 5; abriu = 3 }   # minutos

# Roda a etapa com o atualizar.ps1 da versao nova, ou com este se ela for de antes do contrato. Falha com a frase dela.
function Invoke-Etapa([string]$Nome) {
    $dela = "$obra\atualizar.ps1"
    $parametros = if (Test-Path -LiteralPath $dela) { [Management.Automation.Language.Parser]::ParseFile($dela, [ref]$null, [ref]$null).ParamBlock.Parameters }
    if (@($parametros | ForEach-Object { $_.Name.VariablePath.UserPath }) -notcontains 'Etapa') { Invoke-EtapaDaqui $Nome; return }

    $linha = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$dela`" -Etapa $Nome -Registro `"$log`""
    if ($Nome -eq 'abriu') { $linha += " -Projeto `"$Projeto`" -Usuario `"$Usuario`" -Porta $Porta" }
    $job = New-Job
    try {
        $e = Start-Escondido "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" $linha $obra @{}
        if (-not [Compasso.Job]::AssignProcessToJobObject($job, $e.Processo.Handle)) {
            if (-not $e.Processo.HasExited) { $e.Processo.Kill(); throw 'o Windows nao deixou vigiar a conferencia da versao nova' }
        }
        $terminou = $e.Processo.WaitForExit($prazos[$Nome] * 60000)
        [void][Compasso.Job]::TerminateJobObject($job, 1)   # o que ela deixou aberto tambem sai
        $e.Processo.WaitForExit()
        if (-not $terminou) { throw "a versao nova passou de $($prazos[$Nome]) minutos nesta etapa ($Nome) e foi encerrada" }
        $frase = if ($e.Erros.Wait(5000)) { $e.Erros.Result.Trim() }
        if ($e.Processo.ExitCode -ne 0) { throw $(if ($frase) { $frase } else { "a versao nova parou nesta etapa ($Nome) com codigo $($e.Processo.ExitCode)" }) }
    }
    finally { [void][Compasso.Job]::CloseHandle($job) }
}

# A atualizacao deu certo: a copia ganha o nome que o -Voltar procura, e nao ha mais o que desfazer.
function Complete-Atualizacao([string]$Copia) {
    $commit = (Get-Content -LiteralPath "$Copia\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json).commitNovo
    Move-Peca $Copia ($Copia -replace 'parcial-copia-(\d+-\d+)$', 'copia-$1')
    Set-Content -LiteralPath $instalada $commit
    Remove-Item -LiteralPath $marca -Force
    # Arrumacao: falhar aqui nao desfaz nada. Copia sem versao.json e do script antigo: so o dono apaga.
    $velhas = Get-ChildItem -LiteralPath $dados -Directory -Filter 'copia-*' | Where-Object { Test-Path -LiteralPath "$($_.FullName)\versao.json" } |
        Sort-Object Name -Descending | Select-Object -Skip 3 | ForEach-Object FullName
    foreach ($d in @($obra) + @($velhas)) {
        if ($d) { try { Remove-Pasta $d; Write-Log "apagado: $d" } catch { Write-Log "sobrou ${d}: $($_.Exception.Message)" } }
    }
}

# Um por vez. O Windows solta a trava quando o processo morre.
function Get-Trava {
    for ($i = 0; ; $i++) {
        try { return [IO.File]::Open("$dados\atualizar.trava", 'OpenOrCreate', 'ReadWrite', 'None') }
        catch { if ($i -ge 10) { Stop-Troca 'Ja ha uma atualizacao em andamento nesta pasta. Espere ela terminar. Nada mudou.' } }
        Start-Sleep -Seconds 1
    }
}

# ---------- uma etapa, chamada pelo script de antes (processo a parte) ----------

if ($Etapa) {
    try { Invoke-EtapaDaqui $Etapa; exit 0 }
    catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
}

# ---------- vigia (processo a parte) ----------

if ($Vigiar) {
    try { Wait-Process -Id $Vigiar } catch {}   # ja saiu
    $trava = Get-Trava
    if (-not (Test-Path -LiteralPath $marca)) { exit 0 }
    Write-Log 'VIGIA: o script parou no meio.'
    try {
        $m = Read-Marca
        if ($m.abrindo -and -not $m.voltando) {
            # a janela preta foi fechada com a versao nova ja abrindo: se ela abriu, esta feito
            $abriu = try { Invoke-Etapa 'abriu'; $true } catch { Write-Log "VIGIA: $($_.Exception.Message)"; $false }
            if ($abriu) { Complete-Atualizacao $m.copia; Write-Log 'VIGIA: a versao nova abriu; atualizacao concluida.'; exit 0 }
        }
        # quase nunca ha trabalho novo aqui, mas pode haver: a janela preta parada (texto selecionado nela segura o script) com o
        # app ja em uso. Por isso confere, e com trabalho novo nao desfaz: a proxima rodada conclui.
        Undo-Pendente -JaPerguntou:([bool]$m.voltando)
    }
    catch { Write-Log "VIGIA: nao consegui voltar: $($_.Exception.Message)"; exit 1 }
    Open-EEspera
    exit 0
}

# ---------- app fechado, um por vez ----------

if (-not (Test-Path -LiteralPath "$Projeto\.git") -or -not (Test-Path -LiteralPath "$app\package.json")) {
    Stop-Troca "$Projeto nao e a pasta do compasso. Use -Projeto <pasta>. Nada mudou."
}
# Sem o app, o servidor sai sozinho uns 30 s depois de ele fechar (se nao ha agente): vale esperar. Com o app, nao.
$espera = [Diagnostics.Stopwatch]::StartNew()
$avisou = $false
for ($i = 0; ; $i++) {
    $abertos = Get-Abertos
    $ouvindo = Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue
    if (-not $abertos -and -not $ouvindo) { break }
    $soServidor = $abertos -and -not ($abertos | Where-Object { $_.Path -eq $electron })
    if ($i -ge 4 -and -not ($soServidor -and $espera.Elapsed.TotalSeconds -lt 40)) {
        if ($avisou) { Write-Host '' }
        if ($soServidor) {
            Stop-Troca "O app esta fechado, mas o servidor do compasso nao saiu (PID $($abertos.Id -join ', ')). Costuma ser um agente ainda trabalhando: abra o compasso, feche de novo escolhendo Encerrar e rode outra vez. Se continuar, reinicie o computador. Nada mudou."
        }
        $quem = if ($abertos) { "PID $($abertos.Id -join ', ')" } else { "porta $Porta em uso" }
        Stop-Troca "O compasso ainda esta aberto ($quem). Feche o app e rode de novo. Nada mudou."
    }
    if ($soServidor -and -not $avisou) {
        Write-Host 'O app ja fechou, e o servidor dele esta saindo. Esperando ate 40 s' -NoNewline
        $avisou = $true
    }
    elseif ($avisou) { Write-Host '.' -NoNewline }
    Start-Sleep -Seconds 2   # acabou de fechar: os processos ainda estao saindo
}
if ($avisou) { Write-Host ' saiu.' }
New-Item -ItemType Directory -Force $dados | Out-Null
$trava = Get-Trava

if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 5MB) { Move-Item -LiteralPath $log "$log.anterior" -Force }
Write-Log "==== atualizar $(if ($Voltar) { '-Voltar ' })em $Projeto"

if (Test-Path -LiteralPath $marca) {
    try {
        $m = Read-Marca
        if (Test-NovaInteira $m) {
            Write-Tela 'A atualizacao anterior foi interrompida no fim, com a versao nova ja no lugar. Concluindo; nada do que voce fez nela muda.' Yellow
            Complete-Atualizacao $m.copia
        }
        else {
            Write-Tela 'A vez anterior parou no meio. Voltando ao que era antes...' Yellow
            Undo-Pendente
            if ($Voltar) { Open-EEspera; exit 0 }   # ja voltou: ir a copia guardada seria voltar duas vezes
        }
    }
    catch { Stop-Troca "Nao consegui terminar a vez anterior: $($_.Exception.Message)`nNada foi perdido. Resolva o erro e rode de novo. Registro: $log" }
}

# ---------- -Voltar ----------

if ($Voltar) {
    $ultima = Get-ChildItem -LiteralPath $dados -Directory -Filter 'copia-*' | Sort-Object Name | Select-Object -Last 1
    if (-not $ultima) { Stop-Troca "Nao ha copia em $dados. Nada mudou." }
    $copia = $ultima.FullName
    if (Test-Path -LiteralPath "$copia\voltou.txt") {
        Write-Tela 'Voce ja voltou para a versao de antes da ultima atualizacao. Nada mudou.' Yellow
        Open-EEspera
        exit 0
    }
    $quando = Format-Quando $copia
    try {
        if (Test-Path -LiteralPath "$copia\versao.json") {
            $ramo = Invoke-Programa $Projeto { git rev-parse --abbrev-ref HEAD }
            if ($ramo -ne 'main') { throw "a pasta esta no ramo '$ramo', e nao no 'main'" }
            # commit que so existe aqui nao pode sumir do main
            $soAqui = @(Invoke-Programa $Projeto { git log --oneline origin/main..HEAD })
            if ($soAqui) { throw "o main tem trabalho que nao esta no GitHub:`n$($soAqui -join "`n")" }
        }
        if (-not (Confirm-VoltaBanco $copia -Pedido)) {
            Remove-Pasta $obra
            Stop-Troca 'Nao voltei: ficou a versao nova, com o banco de agora. Nada mudou. Para voltar, rode de novo numa janela e responda s.'
        }
    }
    catch { Stop-Troca "Nao da para voltar: $($_.Exception.Message)`nNada mudou." }
    Write-Tela "Voltando para a versao de $quando..."
    try {
        Save-Marca @{ acao = 'voltar'; copia = $copia; trocando = $true; voltando = $true }
        Start-Vigia
        Undo-Pendente -JaPerguntou
    }
    catch { Stop-Troca "Nao terminei de voltar: $($_.Exception.Message)`nNada foi perdido. Resolva o erro e rode de novo. Registro: $log" }
    Write-Tela "Versao anterior reposta ($quando)." Green
    Open-EEspera
    exit 0
}

# ---------- atualizar ----------

$copia = "$dados\parcial-copia-$(Get-Date -Format yyyyMMdd-HHmmss)"   # so vira "copia-" quando a atualizacao da certo
$marcaDados = @{ acao = 'atualizar'; copia = $copia; trocando = $false; abrindo = $false }
try {
    Save-Marca $marcaDados
    Start-Vigia
    Write-Host 'Leva alguns minutos. Pode deixar esta janela aberta e esperar.'

    Invoke-Passo 'Conferindo o computador' {
        foreach ($p in 'git', 'go', 'node', 'npm.cmd') {
            if (-not (Get-Command $p -CommandType Application -ErrorAction SilentlyContinue)) { throw "falta o programa $p. Veja docs\outro-pc.md, secao 1" }
        }
        $node = "$(Invoke-Programa $Projeto { node --version })"
        if ([int]($node -replace '^v(\d+).*', '$1') -lt 22) { throw "o Node $node e antigo; precisa do 22 ou mais novo" }
        $ramo = Invoke-Programa $Projeto { git rev-parse --abbrev-ref HEAD }
        if ($ramo -ne 'main') { throw "a pasta esta no ramo '$ramo', e nao no 'main'" }
        $locais = @(Invoke-Programa $Projeto { git -c core.quotepath=off status --porcelain --untracked-files=no })
        if ($locais) { throw "ha arquivos do compasso alterados aqui, e atualizar passaria por cima deles:`n$(($locais | Select-Object -First 10) -join "`n")" }
        $tamanho = 1.5GB   # versao nova montada ao lado da atual, com folga
        foreach ($d in "$dados\dev\missoes", $Usuario) {
            if (Test-Path -LiteralPath $d) { $tamanho += (Get-ChildItem -LiteralPath $d -Recurse -File -Force | Measure-Object Length -Sum).Sum }
        }
        $sobra = (New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($dados))).AvailableFreeSpace
        if ($sobra -lt $tamanho) { throw ('falta espaco em disco: precisa de {0:n1} GB livres e ha {1:n1} GB' -f ($tamanho / 1GB), ($sobra / 1GB)) }
    }

    $antes = Invoke-Programa $Projeto { git rev-parse HEAD }
    Invoke-Passo 'Baixando a versao nova' {
        try { Invoke-Programa $Projeto { git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main } | Out-Null }
        catch { throw "nao consegui baixar do GitHub. Confira a internet e rode de novo.`n$($_.Exception.Message)" }
        $script:depois = Invoke-Programa $Projeto { git rev-parse origin/main }
        $soAqui = @(Invoke-Programa $Projeto { git log --oneline origin/main..HEAD })
        if ($soAqui) { throw "o main daqui tem trabalho que nao esta no GitHub:`n$(($soAqui | Select-Object -First 10) -join "`n")" }
        # arquivo daqui, fora do git, com o nome de um que chega: o git recusaria no meio ou passaria por cima do ignorado
        $noCaminho = @(Invoke-Programa $Projeto { git -c core.quotepath=off diff --name-only --no-renames --diff-filter=A HEAD origin/main } | Where-Object { Test-Path -LiteralPath "$Projeto\$_" })
        if ($noCaminho) { throw "a versao nova traz arquivos que ja existem aqui fora do git. Mude-os de lugar:`n$(($noCaminho | Select-Object -First 10) -join "`n")" }
    }

    if ($antes -eq $depois -and (Test-Path -LiteralPath $instalada) -and (Get-Content -LiteralPath $instalada -TotalCount 1) -eq $depois) {
        Undo-Pendente
        Write-Tela 'Voce ja esta na versao mais nova. Nada mudou.' Green
        Open-EEspera 'o compasso'
        exit 0
    }
    Write-Log "de $antes para $depois"

    Invoke-Passo 'Guardando uma copia de seguranca' {
        New-Item -ItemType Directory -Force $copia | Out-Null
        if (Test-Path -LiteralPath $banco) { Copy-Banco $banco $copia }
        if (Test-Path -LiteralPath "$dados\dev\missoes") { Copy-Pasta "$dados\dev\missoes" "$copia\missoes" }
        if (Test-Path -LiteralPath $Usuario) { Copy-Pasta $Usuario "$copia\usuario" }
        # o exe, o dist e o node_modules de hoje entram na copia na hora da troca
        [IO.File]::WriteAllText("$copia\versao.json", (@{ commit = $antes; commitNovo = $depois } | ConvertTo-Json))
    }

    Invoke-Passo 'Instalando as dependencias' {
        Remove-Pasta $obra
        New-Item -ItemType Directory -Force $obra | Out-Null
        Invoke-Programa $Projeto { git archive --format=zip -o "$obra\codigo.zip" $depois } | Out-Null
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory("$obra\codigo.zip", $obra)
        $marcaAtual = "$app\node_modules\.compasso-dependencias"
        $atual = if ((Test-Path -LiteralPath $electron) -and (Test-Path -LiteralPath $marcaAtual)) { Get-Content -LiteralPath $marcaAtual -TotalCount 1 }
        if ($atual) { Copy-Pasta "$app\node_modules" "$nova\node_modules" }   # a versao nova diz se ainda servem
        Invoke-Etapa 'dependencias'
        $script:instalar = -not $atual -or $atual -ne (Get-Content -LiteralPath "$nova\node_modules\.compasso-dependencias" -TotalCount 1 -ErrorAction SilentlyContinue)
    }

    Invoke-Passo 'Montando a versao nova' { Invoke-Etapa 'montar' }

    Invoke-Passo 'Testando a versao nova' {
        Copy-BancosTeste "$obra\teste-servidor"
        Invoke-Etapa 'conferir'
    }

    Invoke-Passo 'Trocando e abrindo' {
        if (Get-Abertos) { throw 'o compasso foi aberto no meio da atualizacao. Feche o app e rode de novo' }
        $marcaDados.trocando = $true
        Save-Marca $marcaDados
        Invoke-Programa $Projeto { git merge --ff-only $depois } | Out-Null
        $novas = @{ 'nucleo.exe' = $exeNovo; 'dist' = "$nova\dist" }
        if ($instalar) { $novas['node_modules'] = "$nova\node_modules" }
        foreach ($nome in $novas.Keys) {
            if (Test-Path -LiteralPath $pecas[$nome]) { Move-Peca $pecas[$nome] "$copia\$nome" }
            Move-Peca $novas[$nome] $pecas[$nome]
        }
        $marcaDados.abrindo = $true
        Save-Marca $marcaDados
        Open-Compasso
        Invoke-Etapa 'abriu'
    }

    Complete-Atualizacao $copia
}
catch {
    $erro = $_.Exception.Message
    Write-Tela "`nNao atualizei: $erro" Red
    if ($marcaDados.trocando) { Write-Tela 'Voltando ao que era antes...' Yellow }
    try {
        Undo-Pendente
    }
    catch { Stop-Troca "Nao consegui voltar tudo: $($_.Exception.Message)`nNada foi perdido. Feche o compasso e rode de novo, que eu termino de voltar. Registro: $log" }
    Write-Tela $(if ($marcaDados.trocando) { 'Voltou: codigo, programa e dados sao os de antes.' } else { 'Nada mudou: o compasso continua na versao de antes.' }) Yellow
    Open-EEspera
    Write-Tela "Registro para enviar ao orquestrador: $log"
    exit 1
}

Write-Tela "`nPronto: o compasso esta atualizado e aberto. Tempo total: $(Format-Tempo $relogio.Elapsed)." Green
$fora = if ($PSScriptRoot -ne $Projeto) { " -Projeto `"$Projeto`"" }
Write-Tela "Se algo estiver errado, feche o app e rode: powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`"$fora -Voltar"
exit 0
