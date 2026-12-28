# Atualiza o compasso para a main do GitHub num comando so. Se qualquer passo falhar, tudo volta ao que era e a versao
# anterior abre. Rode com o app FECHADO (ou dois cliques no atualizar.cmd).
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1            baixa, monta, confere, troca e abre
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1 -Voltar    repoe a versao de antes da ultima
#                                                    atualizacao, codigo inclusive; o banco daqui e o dos outros projetos
#                                                    da lista so voltam se mudaram de formato
# -Projeto, -Usuario e -Porta servem para rodar de outra pasta ou testar numa copia. -Vigiar, -Etapa, -Registro e
# -SoConsertar sao de uso interno.
#
# Faltando peca no que esta instalado (Get-Faltas), o mesmo caminho monta de novo, tambem sem versao nova e sem internet. O
# que estava incompleto nao vira copia do -Voltar. Se havia versao nova e ela nao entrou, conserta a de hoje (-SoConsertar).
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
    [string]$Registro,
    [switch]$SoConsertar
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}   # git e npm escrevem em UTF-8
$env:GIT_TERMINAL_PROMPT = '0'   # sem login salvo, o git falha em vez de esperar uma senha
$env:GCM_INTERACTIVE = 'never'
# aberto de um PowerShell 7 pelo atualizar.cmd, herdaria os modulos dele, e o Get-FileHash deste sumiria
$env:PSModulePath = "$env:ProgramFiles\WindowsPowerShell\Modules;$PSHOME\Modules"

$Projeto = (Resolve-Path -LiteralPath $Projeto).ProviderPath.TrimEnd('\')
$Usuario = [IO.Path]::GetFullPath($Usuario).TrimEnd('\')
$contas = "$Usuario\contas"   # login e conversas das contas de IA: nunca entram em copia, senao tirar a conta deixaria o login nela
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
$lista = '.compasso-arquivos'   # dentro do dist e do node_modules: o que havia neles quando ficaram prontos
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
    try { Invoke-Programa $dados { robocopy $De $Para /E /XJ /XD $contas /MT:8 /R:2 /W:1 /NFL /NDL /NP /NJH /NJS } 7 | Out-Null }
    catch {
        # o texto do robocopy chega com os acentos quebrados: procura o arquivo preso e diz qual e
        $preso = Get-Item -LiteralPath $De -Force | Get-SemContas | Where-Object {
            try { [IO.File]::Open($_.FullName, 'Open', 'Read', 'ReadWrite, Delete').Close(); $false } catch { $true }
        } | Select-Object -First 1
        if ($preso) { throw "nao consegui copiar o arquivo $($preso.FullName). Feche o programa que esta com ele aberto e rode de novo" }
        throw
    }
}

# Os arquivos de uma pasta, menos os das contas.
function Get-SemContas {
    process { Get-ChildItem -LiteralPath $_.FullName -Force | Where-Object { $_.FullName -ne $contas } | Get-ChildItem -Recurse -File -Force }
}

function Remove-Pasta([string]$Pasta) {
    if (Test-Path -LiteralPath $Pasta) { Remove-Item -LiteralPath $Pasta -Recurse -Force }
}

# "tamanho caminho" de cada arquivo. Os soltos na raiz do node_modules sao marcas nossas e do npm, e mudam sem ele quebrar.
function Get-Arquivos([string]$Pasta) {
    $raiz = New-Object IO.DirectoryInfo $Pasta
    $soltos = $raiz.Name -ne 'node_modules'
    foreach ($f in $raiz.GetFiles('*', 'AllDirectories')) {
        $nome = $f.FullName.Substring($raiz.FullName.Length + 1)
        if ($nome -ne $lista -and ($soltos -or $nome.Contains('\'))) { "$($f.Length) $nome" }
    }
}

function Save-Lista([string]$Pasta) { [IO.File]::WriteAllLines("$Pasta\$lista", [string[]]@(Get-Arquivos $Pasta)) }

# O que falta para o app abrir, em frases; nada = inteiro. Compara nome e tamanho com a lista gravada na montagem.
# shortcut: nao ve conteudo trocado com o mesmo tamanho, nem nucleo.exe estragado sem ficar vazio; se acontecer, guardar o hash.
# $ExigeLista: foi o atualizador que instalou, entao lista ausente e estrago. Sem ela, vale so o que o nucleo.exe app exige.
function Get-Faltas($Lugar = $pecas, [switch]$ExigeLista) {
    $exeDaqui = Get-Item -LiteralPath $Lugar['nucleo.exe'] -Force -ErrorAction SilentlyContinue
    if (-not $exeDaqui -or -not $exeDaqui.Length) { 'o servidor (nucleo.exe)' }
    $partes = @('dist', 'o app compilado (app\dist)', 'main\index.js'), @('node_modules', 'as bibliotecas (app\node_modules)', 'electron\dist\electron.exe')
    foreach ($parte in $partes) {
        $pasta = $Lugar[$parte[0]]
        if (-not (Test-Path -LiteralPath $pasta)) { $parte[1]; continue }
        $faltam = @()
        if (Test-Path -LiteralPath "$pasta\$lista") {
            $ha = New-Object 'Collections.Generic.HashSet[string]' (, [string[]]@(Get-Arquivos $pasta))
            $faltam = @([IO.File]::ReadAllLines("$pasta\$lista") | Where-Object { -not $ha.Contains($_) } | ForEach-Object { $_ -replace '^\d+ ' })
        }
        elseif ($ExigeLista) { "$($parte[1]), sem a lista que diz se esta tudo la"; continue }
        if (-not $faltam -and -not (Test-Path -LiteralPath "$pasta\$($parte[2])")) { $faltam = @($parte[2]) }
        if ($faltam) { "$($parte[1]), $($faltam.Count) arquivo(s), como $($faltam[0])" }
    }
}

# A marca das dependencias de um node_modules, ou nada.
function Read-Dependencias([string]$Pasta) {
    if (Test-Path -LiteralPath "$Pasta\.compasso-dependencias") { [IO.File]::ReadAllLines("$Pasta\.compasso-dependencias")[0] }
}

function Save-Marca($Conteudo) {
    [IO.File]::WriteAllText("$marca.tmp", ($Conteudo | ConvertTo-Json))
    Move-Item -LiteralPath "$marca.tmp" $marca -Force
}

# copia o banco (com -wal e -shm) para uma pasta, com o nome compasso.db, sem abrir o original
function Copy-Banco([string]$De, [string]$Para) {
    New-Item -ItemType Directory -Force $Para | Out-Null
    foreach ($suf in '', '-wal', '-shm') {
        if (Test-Path -LiteralPath "$De$suf") { Copy-Item -LiteralPath "$De$suf" "$Para\compasso.db$suf" }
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
    foreach ($f in $exe, "$app\dist\main\index.js", $electron) {
        if (Test-Path -LiteralPath $f) { continue }
        Write-Tela "O compasso nao abre assim: falta $f. Rode o atualizar.cmd de novo, que ele tenta consertar." Red
        return
    }
    Write-Tela "Abrindo $Qual..."
    try { if (-not (Get-Abertos)) { Open-Compasso } } catch { Write-Tela "Nao abriu: $($_.Exception.Message)" Red; return }
    if (Test-Abriu) { Write-Tela 'Aberto.' Green }
    elseif ($faltam = @(Get-Faltas -ExigeLista:([bool]$exige))) { Write-Tela "O compasso nao abriu, e faltam pecas: $($faltam -join '; '). Feche o que tiver aberto dele e rode o atualizar.cmd de novo, que ele tenta consertar." Red }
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

function Get-Formato([string]$Db) {
    $lido = "$obra\bancos-$(Get-Random)"
    Copy-Banco $Db $lido
    Invoke-Sql "$lido\compasso.db" 'PRAGMA user_version'
}

# O banco so volta se mudou de formato depois da copia: o nucleo.exe anterior nao abre o formato novo.
function Test-BancoMudou([string]$Agora, [string]$Copia) {
    if (-not (Test-Path -LiteralPath $Agora) -or -not (Test-Path -LiteralPath $Copia)) { return $false }
    (Get-Formato $Agora) -gt (Get-Formato $Copia)
}

# A pasta existe? Com o disco ou a rede fora, a resposta pode levar minutos: passados 10 s, conta como nao.
function Test-Pasta([string]$Pasta) {
    $ps = [PowerShell]::Create().AddScript('param($p) [IO.Directory]::Exists($p)').AddArgument($Pasta)
    $r = $ps.BeginInvoke()
    $r.AsyncWaitHandle.WaitOne(10000) -and $ps.EndInvoke($r)[0]
}

# Os projetos da lista, de uma copia do banco do usuario.
function Read-Projetos([string]$Db) {
    if (-not (Test-Path -LiteralPath $Db)) { return }
    "$(Invoke-Sql $Db 'SELECT group_concat(id || char(9) || caminho, char(10)) FROM workspace' -Texto)" -split "`n" | Where-Object { $_ } | ForEach-Object {
        $id, $pasta = $_ -split "`t", 2
        [pscustomobject]@{ Id = $id; Pasta = $pasta }
    }
}

# Os outros projetos que a versao de antes nao abre mais. O servidor novo muda o banco de todos os da lista ao subir, e antes guarda
# compasso-v<formato>-<data>-<pid>.db ao lado de cada um (regCopiar, em nucleo\registro_frente.go). Serve a primeira guardada desde
# a atualizacao, num formato que a versao de antes conhece: o do banco daqui na copia. Com Motivo, nao ha como voltar aquele.
function Get-OutrosBancos([string]$Copia) {
    if ((Split-Path $Copia -Leaf) -notmatch '\d{8}-\d{6}' -or -not (Test-Path -LiteralPath "$Copia\compasso.db")) { return }
    $desde = $Matches[0]
    $conhece = Get-Formato "$Copia\compasso.db"
    $par = Copy-Par "$Usuario\compasso.db" "$Copia\usuario\compasso.db"
    $agora = @(Read-Projetos $par[0])
    $antes = @(Read-Projetos $par[1])
    foreach ($p in $agora + @($antes | Where-Object { $_.Id -notin $agora.Id })) {
        if ($p.Pasta.TrimEnd('\') -eq $Projeto) { continue }
        $o = [pscustomobject]@{ Nome = "$(Split-Path $p.Pasta -Leaf) ($($p.Pasta))"; Agora = "$($p.Pasta)\.compasso\dev\compasso.db"; Copia = ''; Motivo = '' }
        try {
            if (-not (Test-Pasta $p.Pasta)) { throw 'a pasta nao responde (disco ou rede fora, ou ela foi apagada)' }
            if (-not (Test-Path -LiteralPath $o.Agora) -or (Get-Formato $o.Agora) -le $conhece) { continue }
            $o.Copia = Get-ChildItem -LiteralPath (Split-Path $o.Agora) -File -Filter 'compasso-v*.db' | Where-Object {
                $_.Name -match '^compasso-v(\d+)-(\d{8}-\d{6})\.' -and [int]$Matches[1] -le $conhece -and $Matches[2] -ge $desde
            } | Sort-Object { $_.Name -replace '^compasso-v\d+-' } | Select-Object -First 1 -ExpandProperty FullName
            if (-not $o.Copia) { throw $(if ($p.Id -in $antes.Id) { 'nao ha copia dele de antes da atualizacao' } else { 'foi criado depois da atualizacao' }) }
        }
        catch { $o.Motivo = $_.Exception.Message }
        $o
    }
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

# O que o banco de agora tem e a copia nao: quantas linhas, e a frase do que sai da tela. Sem conseguir contar, conta como havendo.
function Get-TrabalhoNovo([string]$Agora, [string]$Copia, $Tabelas) {
    try {
        $par = Copy-Par $Agora $Copia
        $linhas = 0
        foreach ($t in $Tabelas.Keys) { $linhas += Get-LinhasNovas $par $t $Tabelas[$t] }
        $frase = if ($Tabelas.Contains('missao')) { "Missoes criadas depois disso, que deixam de aparecer: $(Get-LinhasNovas $par 'missao' 'id'). Tasks: $(Get-LinhasNovas $par 'task' 'id')." }
        @{ Linhas = $linhas; Frase = $frase }
    }
    catch {
        Write-Log "nao contei o trabalho novo de ${Agora}: $($_.Exception.Message)"
        @{ Linhas = 1; Frase = 'As missoes e tasks criadas depois disso deixam de aparecer (nao consegui contar quantas).' }
    }
}

# Voltar um banco que mudou de formato tira da tela o que foi feito depois da copia: pergunta antes, dizendo quanto. Sem
# trabalho novo so pergunta se foi o dono quem pediu para voltar ($Pedido). O vigia nao tem a quem perguntar: conta como nao.
function Confirm-VoltaBanco([string]$Copia, [switch]$Pedido) {
    # de sessao e workspace so o id: abrir o app ja muda o resto da linha
    $projetoTem = [ordered]@{ missao = ''; task = ''; entrega = ''; frente = ''; etapa = ''; pergunta = ''; sessao = 'id' }
    $usuarioTem = [ordered]@{ config = ''; workspace = 'id' }
    $sai = @()
    foreach ($b in @($banco, "$Copia\compasso.db", $projetoTem), @("$Usuario\compasso.db", "$Copia\usuario\compasso.db", $usuarioTem)) {
        if (Test-BancoMudou $b[0] $b[1]) { $sai += Get-TrabalhoNovo $b[0] $b[1] $b[2] }
    }
    $frase = "$($sai.Frase) Saem da tela tambem as mudancas, entregas, mensagens e conversas desde entao.".Trim()
    $outros = @(Get-OutrosBancos $Copia)
    $voltam = @(foreach ($o in $outros | Where-Object { $_.Copia }) {
            $dele = Get-TrabalhoNovo $o.Agora $o.Copia $projetoTem
            $sai += $dele
            "  $($o.Nome). $($dele.Frase)"
        })
    if (-not $sai -or (-not ($sai.Linhas -gt 0) -and -not $Pedido)) { return $true }
    Write-Tela "`nO banco mudou de formato, e a versao de antes nao abre o banco novo. Para voltar, o banco tambem volta a ser o de $(Format-Quando $Copia)." Yellow
    Write-Tela $frase Yellow
    if ($voltam) { Write-Tela "Outros projetos que voltam junto, do mesmo jeito:`n$($voltam -join "`n")" Yellow }
    $ficam = @($outros | Where-Object { $_.Motivo } | ForEach-Object { "  $($_.Nome): $($_.Motivo)" })
    if ($ficam) { Write-Tela "Estes nao voltam, e o que a versao nova ja abriu so abre nela:`n$($ficam -join "`n")" Yellow }
    Write-Tela "Nada e apagado: o banco de agora fica guardado em $dados\banco-guardado-<data> (o de outro projeto, na pasta .compasso\dev dele), e os arquivos em .compasso\dev\missoes nao sao tocados."
    if ($Vigiar) { return $false }
    $resposta = try { Read-Host 'Voltar assim mesmo? Digite s para confirmar' } catch {}   # sem console: conta como nao
    "$resposta".Trim() -match '^(s|sim)$'
}

function Restore-Banco([string]$Agora, [string]$Copia, [string]$Guardar = $dados, [string]$Nome) {
    if (-not (Test-BancoMudou $Agora $Copia)) { return }
    $guardado = "$Guardar\banco-guardado-$(Get-Date -Format yyyyMMdd-HHmmss-fff)"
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
    Write-Tela "O banco$(if ($Nome) { " de $Nome" }) voltou ao formato de antes. O que estava em uso ficou guardado em $guardado"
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
        if ($v.faltava -contains $nome -and (Test-Path -LiteralPath $pecas[$nome])) { Move-Peca $pecas[$nome] "$obra\lixo\$nome-$(Get-Random)" }   # a de agora e da versao nova
        if (-not (Test-Path -LiteralPath "$origem\$nome")) { continue }   # nao saiu do lugar, ou ja voltou
        if (Test-Path -LiteralPath $pecas[$nome]) { Move-Peca $pecas[$nome] "$obra\lixo\$nome-$(Get-Random)" }
        Move-Peca "$origem\$nome" $pecas[$nome]
    }
    Restore-Banco $banco "$De\compasso.db"
    # antes do banco do usuario, que e quem traz a lista. O que falhar num deles nao segura a volta.
    foreach ($o in Get-OutrosBancos $De | Where-Object { $_.Copia }) {
        try { Restore-Banco $o.Agora $o.Copia (Split-Path $o.Agora) $o.Nome }
        catch { Write-Tela "O projeto $($o.Nome) nao voltou, e a versao de antes nao o abre: $($_.Exception.Message). A copia dele continua em $($o.Copia)." Yellow }
    }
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

# Muda quando o node_modules precisa ser instalado de novo. O "lista-" troca, uma vez, os de antes de existir a $lista.
function Get-MarcaDependencias([string]$Pasta) {
    $arquivos = @("$Pasta\package.json", "$Pasta\package-lock.json") + @(Get-ChildItem "$Pasta\patches" -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object FullName)
    'lista-' + (($arquivos | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash }) -join '-')
}

# Um programa que pode baixar algo. O npm, o Electron e o Go falam da falta de internet em ingles, e o npm as vezes nem fala: com
# ela caindo no meio, morre com "Exit handler never called".
function Invoke-ComInternet([string]$Pasta, [scriptblock]$Comando) {
    try { Invoke-Programa $Pasta $Comando | Out-Null }
    catch {
        if ($_.Exception.Message -notmatch 'ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|ERR_SOCKET|npm \S+ network|fetch failed|socket hang up|Exit handler never called|dial tcp|TLS handshake timeout') { throw }
        throw "nao consegui baixar as bibliotecas: parece que a internet caiu ou esta fora. Confira a internet e rode de novo.`n$($_.Exception.Message)"
    }
}

function Install-Dependencias {
    $dependencias = Get-MarcaDependencias $nova
    if ((Read-Dependencias "$nova\node_modules") -eq $dependencias) {
        Write-Log '  nada mudou nas dependencias: usando as de hoje'
        return
    }
    Invoke-ComInternet $nova { npm.cmd ci --prefer-offline --no-audit --no-fund }
    Invoke-ComInternet $nova { npm.cmd run electron:baixar }
    Save-Lista "$nova\node_modules"
    Set-Content -LiteralPath "$nova\node_modules\.compasso-dependencias" $dependencias   # so com tudo instalado
}

# ---------- etapas da versao nova ----------

# O que cada etapa do contrato faz (comentario do alto), nesta versao.
function Invoke-EtapaDaqui([string]$Nome) {
    switch ($Nome) {
        'dependencias' { Install-Dependencias }
        'montar' {
            Invoke-ComInternet "$obra\nucleo" { go build -buildvcs=false -o $exeNovo . }
            Invoke-Programa $nova { npm.cmd run compilar } | Out-Null
            Save-Lista "$nova\dist"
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

# A ultima copia feita: e a que o -Voltar usa.
function Get-UltimaCopia { Get-ChildItem -LiteralPath $dados -Directory -Filter 'copia-*' | Sort-Object Name | Select-Object -Last 1 }

# A copia de uma instalacao incompleta vai embora. Se a copia boa anterior contava com as bibliotecas que sairam agora, e elas
# estao inteiras, ficam com ela.
function Move-Bibliotecas([string]$Copia) {
    $boa = Get-UltimaCopia
    $delas = Read-Dependencias "$Copia\node_modules"
    if (-not $boa -or -not $delas -or (Test-Path -LiteralPath "$($boa.FullName)\node_modules") -or -not (Test-Path -LiteralPath "$($boa.FullName)\versao.json")) { return }
    $v = Get-Content -LiteralPath "$($boa.FullName)\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    $lugar = @{ 'nucleo.exe' = "$($boa.FullName)\nucleo.exe"; 'dist' = "$($boa.FullName)\dist"; 'node_modules' = "$Copia\node_modules" }
    if ($v.dependencias -eq $delas -and -not (Get-Faltas $lugar -ExigeLista)) { Move-Peca "$Copia\node_modules" "$($boa.FullName)\node_modules" }
}

# A atualizacao deu certo: a copia ganha o nome que o -Voltar procura, e nao ha mais o que desfazer.
function Complete-Atualizacao([string]$Copia) {
    $v = Get-Content -LiteralPath "$Copia\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($v.incompleta) { Move-Bibliotecas $Copia }
    else { Move-Peca $Copia ($Copia -replace 'parcial-copia-(\d+-\d+)$', 'copia-$1') }
    Set-Content -LiteralPath $instalada $v.commitNovo
    Remove-Item -LiteralPath $marca -Force
    # Arrumacao: falhar aqui nao desfaz nada. Copia sem versao.json e do script antigo: so o dono apaga.
    $velhas = Get-ChildItem -LiteralPath $dados -Directory -Filter 'copia-*' | Where-Object { Test-Path -LiteralPath "$($_.FullName)\versao.json" } |
        Sort-Object Name -Descending | Select-Object -Skip 3 | ForEach-Object FullName
    # a de agora, se era de instalacao incompleta, e a que uma queda nesta faxina deixou para tras
    $incompletas = Get-ChildItem -LiteralPath $dados -Directory -Filter 'parcial-copia-*' | Where-Object {
        (Get-Content -LiteralPath "$($_.FullName)\versao.json" -Raw -ErrorAction SilentlyContinue) -match '"incompleta":\s*true'
    } | ForEach-Object FullName
    foreach ($d in @($obra) + @($velhas) + @($incompletas)) {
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
    $ultima = Get-UltimaCopia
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
            # sem node_modules na copia, a versao dela usa o que esta em uso
            $v = Get-Content -LiteralPath "$copia\versao.json" -Raw -Encoding UTF8 | ConvertFrom-Json
            $dela = Test-Path -LiteralPath "$copia\node_modules"
            $faltam = @(Get-Faltas @{ 'nucleo.exe' = "$copia\nucleo.exe"; 'dist' = "$copia\dist"; 'node_modules' = $(if ($dela) { "$copia\node_modules" } else { $pecas['node_modules'] }) })
            if ($faltam) { throw "a versao de $quando ficaria incompleta. Falta: $($faltam -join '; '). Rode o atualizar.cmd sem o -Voltar: ele conserta a versao de hoje" }
            if (-not $dela -and $v.dependencias -and $v.dependencias -ne (Read-Dependencias $pecas['node_modules'])) {
                throw "a versao de $quando usava bibliotecas que nao estao mais neste computador. Siga na de hoje"
            }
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
$antes = $depois = $null   # no -SoConsertar, sem isto valeriam os de quem chamou
$faltas = @()
$exige = $semGitHub = $false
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
            if (Test-Path -LiteralPath $d) { $tamanho += (Get-Item -LiteralPath $d -Force | Get-SemContas | Measure-Object Length -Sum).Sum }
        }
        $sobra = (New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($dados))).AvailableFreeSpace
        if ($sobra -lt $tamanho) { throw ('falta espaco em disco: precisa de {0:n1} GB livres e ha {1:n1} GB' -f ($tamanho / 1GB), ($sobra / 1GB)) }
    }

    $antes = Invoke-Programa $Projeto { git rev-parse HEAD }
    # quem faz a lista e a versao instalada: numa de antes de ela existir, nao haver lista nao e estrago
    $exige = (Test-Path -LiteralPath $instalada) -and (Get-Content -LiteralPath $instalada -TotalCount 1) -eq $antes -and
        (Select-String -LiteralPath "$Projeto\atualizar.ps1" -SimpleMatch $lista -Quiet)
    $faltas = @(Get-Faltas -ExigeLista:$exige)
    if ($faltas) { Write-Tela "Esta instalacao esta incompleta. Falta: $($faltas -join '; '). Vou montar de novo e por no lugar." Yellow }
    Invoke-Passo 'Baixando a versao nova' {
        if ($SoConsertar) { $script:depois = $antes; return }
        try { Invoke-Programa $Projeto { git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main } | Out-Null }
        catch {
            if (-not $faltas) { throw "nao consegui baixar do GitHub. Confira a internet e rode de novo.`n$($_.Exception.Message)" }
            $script:semGitHub = $true
            $script:depois = $antes
            return
        }
        $script:depois = Invoke-Programa $Projeto { git rev-parse origin/main }
        $soAqui = @(Invoke-Programa $Projeto { git log --oneline origin/main..HEAD })
        if ($soAqui) { throw "o main daqui tem trabalho que nao esta no GitHub:`n$(($soAqui | Select-Object -First 10) -join "`n")" }
        # arquivo daqui, fora do git, com o nome de um que chega: o git recusaria no meio ou passaria por cima do ignorado
        $noCaminho = @(Invoke-Programa $Projeto { git -c core.quotepath=off diff --name-only --no-renames --diff-filter=A HEAD origin/main } | Where-Object { Test-Path -LiteralPath "$Projeto\$_" })
        if ($noCaminho) { throw "a versao nova traz arquivos que ja existem aqui fora do git. Mude-os de lugar:`n$(($noCaminho | Select-Object -First 10) -join "`n")" }
    }

    if ($semGitHub) { Write-Tela 'Nao consegui falar com o GitHub: conserto a versao de hoje com o que ha neste computador.' Yellow }

    if (-not $faltas -and $antes -eq $depois -and (Test-Path -LiteralPath $instalada) -and (Get-Content -LiteralPath $instalada -TotalCount 1) -eq $depois) {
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
        $versao = @{
            commit = $antes; commitNovo = $depois; incompleta = [bool]$faltas; dependencias = Read-Dependencias $pecas['node_modules']
            faltava = @($pecas.Keys | Where-Object { -not (Test-Path -LiteralPath $pecas[$_]) })
        }
        [IO.File]::WriteAllText("$copia\versao.json", ($versao | ConvertTo-Json))
    }

    Invoke-Passo 'Instalando as dependencias' {
        Remove-Pasta $obra
        New-Item -ItemType Directory -Force $obra | Out-Null
        Invoke-Programa $Projeto { git archive --format=zip -o "$obra\codigo.zip" $depois } | Out-Null
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory("$obra\codigo.zip", $obra)
        $atual = if (-not ($faltas -match 'node_modules')) { Read-Dependencias "$app\node_modules" }
        if ($atual) { Copy-Pasta "$app\node_modules" "$nova\node_modules" }   # a versao nova diz se ainda servem
        Invoke-Etapa 'dependencias'
        $script:instalar = -not $atual -or $atual -ne (Read-Dependencias "$nova\node_modules")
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
    $mesma = $faltas -and $antes -eq $depois
    Write-Tela "`n$(if ($mesma) { 'Nao consertei' } else { 'Nao atualizei' }): $erro" Red
    if ($semGitHub) { Write-Tela 'Sem internet, so da para usar o que ja foi baixado antes neste computador. Confira a internet e rode de novo.' Yellow }
    if ($marcaDados.trocando) { Write-Tela 'Voltando ao que era antes...' Yellow }
    try {
        Undo-Pendente
    }
    catch { Stop-Troca "Nao consegui voltar tudo: $($_.Exception.Message)`nNada foi perdido. Feche o compasso e rode de novo, que eu termino de voltar. Registro: $log" }
    Write-Tela $(if ($marcaDados.trocando) { 'Voltou: codigo, programa e dados sao os de antes.' } else { 'Nada mudou: o compasso continua na versao de antes.' }) Yellow
    if ($faltas) {
        if (-not $mesma) {
            Write-Tela 'A versao nova nao entrou. Vou consertar a de hoje.' Yellow
            $trava.Close()
            & $PSCommandPath -Projeto $Projeto -Usuario $Usuario -Porta $Porta -SoConsertar
            exit $LASTEXITCODE
        }
        Write-Tela "A instalacao continua incompleta. Falta: $($faltas -join '; '). Resolva o erro acima e rode o atualizar.cmd de novo; seus dados estao guardados." Yellow
    }
    Open-EEspera
    Write-Tela "Registro para enviar ao orquestrador: $log"
    exit 1
}

if ($faltas -and $antes -eq $depois) {
    Write-Tela "`nPronto: o compasso foi consertado, na mesma versao, e esta aberto. Tempo total: $(Format-Tempo $relogio.Elapsed)." Green
    if ($semGitHub) { Write-Tela 'Quando a internet voltar, rode de novo para ver se ha versao nova.' }
    exit 0
}
Write-Tela "`nPronto: o compasso esta atualizado e aberto. Tempo total: $(Format-Tempo $relogio.Elapsed)." Green
if ($faltas) { Write-Tela 'A versao de antes estava incompleta e nao virou copia: o -Voltar leva a copia boa anterior a ela, se houver.' }
$fora = if ($PSScriptRoot -ne $Projeto) { " -Projeto `"$Projeto`"" }
Write-Tela "Se algo estiver errado, feche o app e rode: powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`"$fora -Voltar"
exit 0
