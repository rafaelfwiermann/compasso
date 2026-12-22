# browser-jev.teste.ps1 - auto-checagem do host permitido e da escolha de aba, SEM Chrome, modelo ou cofre. ASCII (PowerShell 5.1).
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File browser-jev.teste.ps1   (precisa do uv)
# browser_harness, jev_ultrafast e typesafe.ps1 falsos em pasta temporaria; as abas "abertas" vem de FAKE_ABAS.
$ErrorActionPreference = 'Stop'
$bjev = Join-Path $PSScriptRoot 'browser-jev.ps1'
$falhas = 0
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('browser-jev-teste-' + [guid]::NewGuid().ToString('N'))
$log = Join-Path $tmp 'cdp.log'

function Check([string]$Nome, [bool]$Cond, [string]$Obtido) {
    if ($Cond) { Write-Host "  ok    $Nome -> $Obtido" } else { Write-Host "  FALHA $Nome -> $Obtido"; $script:falhas++ }
}
function New-Arquivo([string]$Rel, [string]$Texto) {
    $f = Join-Path $tmp $Rel
    New-Item -ItemType Directory -Force -Path (Split-Path $f -Parent) | Out-Null
    [IO.File]::WriteAllText($f, $Texto)
}
# Roda browser-jev.ps1 em processo filho com as abas dadas; Alvo = o que o CDP falso anexou ou abriu ('' = nada)
function Invoke-Bjev([string[]]$Argumentos, [string[]]$Abas = @()) {
    Remove-Item -LiteralPath $log -ErrorAction SilentlyContinue
    $env:FAKE_ABAS = $Abas -join ' '
    $po = Join-Path $tmp 'out.txt'; $pe = Join-Path $tmp 'err.txt'
    $q = $Argumentos | ForEach-Object { '"' + $_ + '"' }
    $p = Start-Process powershell -ArgumentList (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$bjev`"") + $q) `
        -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $po -RedirectStandardError $pe
    $alvo = if (Test-Path -LiteralPath $log) { [IO.File]::ReadAllText($log).Trim() } else { '' }
    return @{ Code = $p.ExitCode; Out = [IO.File]::ReadAllText($po); Err = [IO.File]::ReadAllText($pe); Alvo = $alvo }
}

$salvo = @{}
foreach ($n in 'JEV_ULTRAFAST_DIR', 'PYTHONPATH', 'PYTHONDONTWRITEBYTECODE', 'BU_CDP_URL', 'HARNESS_HOME', 'FAKE_ABAS', 'FAKE_LOG') { $salvo[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
try {
    New-Arquivo 'jev\pyproject.toml' "[project]`nname = `"falso`"`nversion = `"0`"`n"
    New-Arquivo 'harness\orquestra\lib\typesafe.ps1' "function Get-TypeSafeKey { 'chave-ficticia' }`nfunction Get-DpapiSecret(`$n) { `$null }`n"
    New-Arquivo 'py\browser_harness\__init__.py' ''
    New-Arquivo 'py\browser_harness\admin.py' "def ensure_daemon():`n    pass`n"
    New-Arquivo 'py\browser_harness\helpers.py' @'
import os


def cdp(metodo, **kw):
    if metodo == "Target.getTargets":
        urls = os.environ.get("FAKE_ABAS", "").split()
        return {"targetInfos": [{"type": "page", "targetId": u, "url": u} for u in urls]}
    with open(os.environ["FAKE_LOG"], "a") as f:
        f.write(kw["targetId"] + "\n")
    return {"sessionId": "s"}
'@
    New-Arquivo 'py\jev_ultrafast\__init__.py' @'
from .browser import Browser


class Agent:
    def __init__(self, url, metas):
        self.url = url

    def __enter__(self):
        self.browser = Browser(self.url)
        return self

    def __exit__(self, *erro):
        self.browser.close()

    def run(self):
        yield {"elapsed_ms": 0, "history": [], "status": "DONE", "page": {"url": self.url}}
'@
    New-Arquivo 'py\jev_ultrafast\browser.py' @'
import os


class Browser:
    def __init__(self, url):  # aba propria (capturar)
        with open(os.environ["FAKE_LOG"], "a") as f:
            f.write("nova " + url + "\n")

    def call(self, metodo, **kw):
        return {"data": "", "result": {"value": "texto"}}

    def close(self):
        pass
'@
    $env:JEV_ULTRAFAST_DIR = Join-Path $tmp 'jev'
    $env:PYTHONPATH = Join-Path $tmp 'py'
    $env:PYTHONDONTWRITEBYTECODE = '1'
    $env:BU_CDP_URL = 'http://127.0.0.1:1'   # pula a procura pelo Chrome; o CDP falso nao conecta em nada
    $env:HARNESS_HOME = Join-Path $tmp 'harness'
    $env:FAKE_LOG = $log
    $png = Join-Path $tmp 'a.png'

    Write-Host 'URL pedida recusada (capturar, ler, aba, objetivo): exit 2, sem tocar no CDP'
    $recusadas = 'http://localhost@evil.com',
        'http://localhost:4200@evil.com/', 'http://user@localhost:4200/', 'http://evil.com\@localhost/', 'ftp://localhost/', '//localhost/x'
    foreach ($u in $recusadas) {
        $saidas = foreach ($c in 'capturar', 'ler', 'aba', 'objetivo') {
            $r = Invoke-Bjev @($c, $u, '-Meta', 'm') @($u)
            if ($r.Alvo) { "$($r.Code)+cdp" } else { "$($r.Code)" }
        }
        Check $u (($saidas -join ',') -eq '2,2,2,2') "exit $($saidas -join ',')"
    }

    Write-Host 'URL pedida aceita'
    foreach ($u in 'http://localhost:4200/x', 'http://127.0.0.1:8080', 'https://LOCALHOST/?q=a\b', 'https://atendimento.rlz.com.br/app/apps/ticket') {
        $r = Invoke-Bjev @('capturar', $u, $png)
        Check "capturar $u" ($r.Code -eq 0 -and $r.Alvo -eq "nova $u") "exit $($r.Code), $($r.Alvo)"
    }

    Write-Host 'Escolha da aba (ler e aba)'
    $parecidas = 'http://localhost.evil.com/x', 'http://evil.com/?u=http://localhost:4200/x', 'http://localhost@evil.com/x',
        'http://127.0.0.1.nip.io:8080/', 'http://localhost:42000/x', 'https://localhost:4200/x', 'http://127.0.0.1:4200/x', 'http://localhost:4200/outra'
    $casos = @(
        @{ Pedido = 'http://localhost:4200/x'; Esperada = 'http://localhost:4200/x/1' }
        @{ Pedido = 'http://127.0.0.1:8080'; Esperada = 'http://127.0.0.1:8080/' }
        @{ Pedido = 'http://localhost'; Esperada = 'http://localhost/home' }
        @{ Pedido = 'http://localhost:80/'; Esperada = 'http://localhost/home' }
        @{ Pedido = 'http://localhost:4200/#/users'; Esperada = 'http://localhost:4200/#/users/7' }
    )
    foreach ($c in $casos) {
        $abas = @($parecidas) + 'http://localhost:4200/#/home' + $c.Esperada
        foreach ($cmd in 'ler', 'aba') {
            $a = if ($cmd -eq 'ler') { @('ler', $c.Pedido, $png) } else { @('aba', $c.Pedido, '-Meta', 'm') }
            $r = Invoke-Bjev $a $abas
            Check "$cmd $($c.Pedido)" ($r.Code -eq 0 -and $r.Alvo -eq $c.Esperada) "exit $($r.Code), $($r.Alvo)"
        }
    }
    foreach ($cmd in 'ler', 'aba') {
        $a = if ($cmd -eq 'ler') { @('ler', 'http://localhost', $png) } else { @('aba', 'http://localhost', '-Meta', 'm') }
        $r = Invoke-Bjev $a $parecidas
        Check "$cmd http://localhost, so abas parecidas" ($r.Code -ne 0 -and -not $r.Alvo -and $r.Err -like '*Nenhuma aba*') "exit $($r.Code), anexou '$($r.Alvo)'"
    }

    Write-Host 'Lista de abas'
    $r = Invoke-Bjev @('abas') @('http://localhost:4200/a', 'http://127.0.0.1:8080/?p=a\b', 'http://localhost.evil.com/', 'http://localhost@evil.com/')
    Check 'abas mostra http(s) sem usuario@' ($r.Code -eq 0 -and $r.Out -like '*localhost.evil.com*' -and $r.Out -notlike '*localhost@evil*' -and $r.Out -like '*3 aba(s); 1 outra(s)*') ($r.Out.Trim() -replace '\r?\n', ' | ')
} finally {
    foreach ($n in $salvo.Keys) { [Environment]::SetEnvironmentVariable($n, $salvo[$n], 'Process') }
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($falhas) { Write-Host "$falhas FALHA(S)"; exit 1 }
Write-Host 'tudo ok'
