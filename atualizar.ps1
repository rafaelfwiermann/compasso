# Troca o compasso pela versao nova, com copia de seguranca e volta. Rode com o app FECHADO.
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1            troca e abre
#   powershell -ExecutionPolicy Bypass -File C:\compasso-dev\atualizar.ps1 -Voltar    repoe o exe e o dist da ultima copia; o banco so volta se mudou de formato
# -Projeto, -Usuario e -Porta servem para testar numa copia.
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param(
    [string]$Projeto = $PSScriptRoot,
    [string]$Usuario = "$env:USERPROFILE\.compasso\dev",
    [int]$Porta = 7778,
    [switch]$Voltar
)
$ErrorActionPreference = 'Stop'

function Stop-Troca([string]$Msg) {
    Write-Host $Msg -ForegroundColor Red
    exit 1
}

$Projeto = (Resolve-Path $Projeto).Path.TrimEnd('\')
$exe = "$Projeto\nucleo\bin\nucleo.exe"
$novo = "$Projeto\nucleo\bin\nucleo.novo.exe"
$app = "$Projeto\app"
$dist = "$app\dist"
$dados = "$Projeto\.compasso"

if (Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue) {
    Stop-Troca "O compasso ainda esta aberto (porta $Porta em uso). Feche o app e rode de novo. Nada mudou."
}
$abertos = @(Get-Process nucleo -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
if ($abertos) {
    Stop-Troca "Ainda ha nucleo.exe rodando (PID $($abertos.Id -join ', ')). Feche o app e a caixa de erro, se houver, e rode de novo. Nada mudou."
}

function Restore-Copia([string]$De) {
    if (Test-Path "$De\nucleo.exe") { Copy-Item "$De\nucleo.exe" $exe -Force }
    if (Test-Path "$De\dist") {
        if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
        Copy-Item "$De\dist" $dist -Recurse
    }
}

# copia o banco (com -wal e -shm) para uma pasta, sem abrir o original
function Copy-Banco([string]$De, [string]$Para) {
    New-Item -ItemType Directory -Force $Para | Out-Null
    foreach ($suf in '', '-wal', '-shm') {
        if (Test-Path "$De$suf") { Copy-Item "$De$suf" $Para }
    }
}

# Versao do formato do banco, lida pelo SQLite do Windows. Abrir e fechar tambem junta o -wal no arquivo do banco.
function Get-VersaoBanco([string]$Db) {
    if (-not ('Compasso.Sqlite' -as [type])) {
        Add-Type -Namespace Compasso -Name Sqlite -MemberDefinition @'
[DllImport("winsqlite3.dll", CharSet = CharSet.Unicode)] public static extern int sqlite3_open16(string arquivo, out IntPtr db);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int n, out IntPtr st, IntPtr resto);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_step(IntPtr st);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_column_int(IntPtr st, int coluna);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_finalize(IntPtr st);
[DllImport("winsqlite3.dll")] public static extern int sqlite3_close(IntPtr db);
'@
    }
    $h = [IntPtr]::Zero
    $st = [IntPtr]::Zero
    try {
        $rc = [Compasso.Sqlite]::sqlite3_open16($Db, [ref]$h)
        if ($rc -eq 0) { $rc = [Compasso.Sqlite]::sqlite3_prepare_v2($h, [Text.Encoding]::ASCII.GetBytes("PRAGMA user_version`0"), -1, [ref]$st, [IntPtr]::Zero) }
        if ($rc -eq 0) { $rc = [Compasso.Sqlite]::sqlite3_step($st) }
        if ($rc -ne 100) { throw "nao consegui ler o banco $Db (SQLite $rc)" }
        return [Compasso.Sqlite]::sqlite3_column_int($st, 0)
    }
    finally {
        [void][Compasso.Sqlite]::sqlite3_finalize($st)
        [void][Compasso.Sqlite]::sqlite3_close($h)
    }
}

function Open-Compasso {
    $linha = "app -projeto `"$Projeto`" -app `"$app`""
    if ($Porta -ne 7778) { $linha += " -porta $Porta" }
    Write-Host 'Abrindo o compasso...'
    Start-Process -FilePath $exe -ArgumentList $linha
}

# roda um programa e falha se ele sair com erro (o stderr dele nao pode virar excecao no PowerShell 5)
function Invoke-Passo([string]$Nome, [string]$Pasta, [scriptblock]$Comando) {
    Write-Host "$Nome..."
    Push-Location $Pasta
    $ErrorActionPreference = 'Continue'
    try {
        $global:LASTEXITCODE = 1
        & $Comando 2>&1 | ForEach-Object { "$_" } | Out-Host
    }
    finally { Pop-Location }
    if ($global:LASTEXITCODE -ne 0) { throw "falhou: $Nome" }
}

if ($Voltar) {
    $ultima = Get-ChildItem $dados -Directory -Filter 'copia-*' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
    if (-not $ultima) { Stop-Troca "Nao ha copia em $dados. Nada mudou." }

    # O banco so volta se mudou de formato depois da copia: o nucleo.exe anterior nao abre o formato novo.
    $banco = "$dados\dev\compasso.db"
    $preparo = "$dados\volta-preparo"   # mesmo disco do banco, para a troca ser de uma vez so
    $guardado = $null
    try {
        if (Test-Path $preparo) { Remove-Item $preparo -Recurse -Force }
        if ((Test-Path $banco) -and (Test-Path "$($ultima.FullName)\compasso.db")) {
            Copy-Banco $banco "$preparo\agora"
            Copy-Banco "$($ultima.FullName)\compasso.db" "$preparo\copia"
            $vAgora = Get-VersaoBanco "$preparo\agora\compasso.db"
            $vCopia = Get-VersaoBanco "$preparo\copia\compasso.db"   # fica num arquivo so, pronto para a troca
            if ($vAgora -gt $vCopia) {
                $guardado = "$dados\banco-guardado-$(Get-Date -Format yyyyMMdd-HHmmss-fff)"
                $quando = $ultima.Name
                if ($quando -match '^copia-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)') { $quando = "$($Matches[3])/$($Matches[2])/$($Matches[1]) as $($Matches[4]):$($Matches[5])" }
                Write-Host ''
                Write-Host "O banco deste projeto mudou de formato depois da copia (versao $vCopia para $vAgora), e a versao anterior nao abre o banco novo." -ForegroundColor Yellow
                Write-Host "Para voltar, o banco tambem volta a ser o de $quando." -ForegroundColor Yellow
                Write-Host 'VOCE PERDE no compasso o que foi gravado depois disso: missoes, tasks, entregas, mensagens e conversas registradas.' -ForegroundColor Yellow
                Write-Host 'O codigo do projeto e os arquivos em .compasso\dev\missoes nao sao tocados.'
                Write-Host 'Outros projetos abertos pela versao nova tambem nao abrem na anterior, e este script nao mexe neles.'
                Write-Host "O banco de agora fica guardado em: $guardado"
                $resposta = ''
                try { $resposta = Read-Host 'Voltar o banco tambem? Digite s para confirmar' } catch {}
                if ("$resposta".Trim() -notmatch '^(s|sim)$') {
                    Remove-Item $preparo -Recurse -Force
                    Write-Host 'Nada mudou: ficou a versao nova, com o banco de agora.'
                    exit 0
                }
                # so ganha o nome final depois de completa
                Copy-Banco $banco "$guardado.parcial"
                Rename-Item "$guardado.parcial" (Split-Path $guardado -Leaf)
                # junta o -wal no banco em uso: dai a troca e de um arquivo por outro. Se alguem o usa, para aqui.
                [void](Get-VersaoBanco $banco)
                if (Test-Path "$banco-wal") { throw 'o banco esta em uso por outro programa' }
            }
        }
    }
    catch { Stop-Troca "Nao consegui preparar a volta: $($_.Exception.Message)`nNada mudou: o banco, o exe e o app sao os de antes." }

    try { Restore-Copia $ultima.FullName }
    catch { Stop-Troca "Nao consegui repor o exe e o app: $($_.Exception.Message)`nO banco nao foi trocado. A copia segue em $($ultima.FullName): resolva o erro e rode -Voltar de novo." }

    if ($guardado) {
        try {
            Remove-Item "$banco-shm" -Force -ErrorAction SilentlyContinue
            # troca de uma vez: em qualquer momento existe um banco inteiro no lugar
            [IO.File]::Replace("$preparo\copia\compasso.db", $banco, [NullString]::Value)
        }
        catch { Stop-Troca "O exe e o app voltaram, mas nao consegui trocar o banco: $($_.Exception.Message)`nO banco de agora segue no lugar (e guardado em $guardado). Feche o que estiver usando o banco e rode -Voltar de novo." }
    }
    Remove-Item $preparo -Recurse -Force -ErrorAction SilentlyContinue

    if ($guardado) {
        Write-Host "Versao anterior reposta, com o banco (copia $($ultima.Name)). O banco de antes da volta esta em $guardado." -ForegroundColor Green
    }
    else {
        Write-Host "Versao anterior reposta (copia $($ultima.Name)). O banco nao foi mexido." -ForegroundColor Green
    }
    Open-Compasso
    exit 0
}

$nome = "copia-$(Get-Date -Format yyyyMMdd-HHmmss)"
$copia = "$dados\$nome"
try {
    # so vira "copia-" depois de completa, para o -Voltar nunca pegar uma pela metade
    $parcial = "$dados\parcial-$nome"
    New-Item -ItemType Directory -Force $parcial | Out-Null
    if (Test-Path $exe) { Copy-Item $exe $parcial }
    if (Test-Path "$dados\dev\compasso.db") { Copy-Item "$dados\dev\compasso.db*" $parcial }
    if (Test-Path "$dados\dev\missoes") { Copy-Item "$dados\dev\missoes" "$parcial\missoes" -Recurse }
    if (Test-Path $Usuario) { Copy-Item $Usuario "$parcial\usuario" -Recurse }
    if (Test-Path $dist) { Copy-Item $dist "$parcial\dist" -Recurse }
    Rename-Item $parcial $nome
}
catch { Stop-Troca "Nao consegui fazer a copia: $($_.Exception.Message)`nNada mudou." }
Write-Host "Copia de seguranca: $copia"

try {
    New-Item -ItemType Directory -Force (Split-Path $exe) | Out-Null
    Invoke-Passo 'Compilando o servidor' "$Projeto\nucleo" { go build -o $novo . }
    Invoke-Passo 'Compilando o app' $app { npm.cmd run compilar }
    Move-Item $novo $exe -Force
}
catch {
    $erro = $_.Exception.Message
    Remove-Item $novo -ErrorAction SilentlyContinue
    try { Restore-Copia $copia }
    catch { Stop-Troca "Erro ($erro) e nao consegui repor: $($_.Exception.Message)`nA copia esta em $copia." }
    Stop-Troca "Nao troquei: $erro (veja acima). O exe e o app de antes foram repostos."
}

Write-Host 'Versao nova instalada. Se algo der errado, feche o app e rode este script com -Voltar.' -ForegroundColor Green
Open-Compasso
