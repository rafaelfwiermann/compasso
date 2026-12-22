<#
  jvcs-consulta.ps1 - wrapper SOMENTE-CONSULTA do JEDI VCS (jvcs.exe).
  Aceita apenas: -listprojects, -listproject <proj> [opcoes], -listlocks <arg>, -help.
  Qualquer outra acao (checkin, checkout, getmodule, sync, label...) e recusada sem executar nada.
  Configuracao: JVCS_SERVER, JVCS_USER, JVCS_PASSWORD e (opcional) JVCS_EXE, lidos de variaveis de ambiente
  (processo/usuario) ou do .env (ver harness-env.ps1). Prefira a senha em variavel de usuario; ela nunca e impressa.
  Uso: jvcs-consulta.ps1 -listlocks all_users
       jvcs-consulta.ps1 -listproject sat_unigui.dpr diffonly
#>
[CmdletBinding(PositionalBinding = $false)]
param(
  [int]$TimeoutSeg = 60,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Args2
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'harness-env.ps1')
$exe = Get-HarnessVar 'JVCS_EXE' 'C:\Program Files (x86)\JEDI\JVCS\jvcs.exe'
if (-not (Test-Path -LiteralPath $exe)) { Write-Error "jvcs.exe nao encontrado em '$exe'. Defina JVCS_EXE."; exit 6 }
$permitidas = @('-listprojects', '-listproject', '-listlocks', '-help')

if (-not $Args2 -or $Args2.Count -eq 0) { Write-Error "Informe uma acao: $($permitidas -join ', ')"; exit 2 }
# toda opcao (-xxx) precisa estar na lista permitida; -quit, -user, -password etc. nao sao aceitos do chamador
$acoes = @($Args2 | Where-Object { $_ -like '-*' })
if ($acoes.Count -ne 1 -or $permitidas -notcontains $acoes[0].ToLower()) {
  Write-Error "Acao recusada: '$($acoes -join ' ')'. Este wrapper e somente-consulta; permitido: $($permitidas -join ', ')."
  exit 3
}
if ($Args2[0] -ne $acoes[0]) { Write-Error "A acao deve ser o primeiro argumento."; exit 3 }

$srv = Get-HarnessVar 'JVCS_SERVER'
$usr = Get-HarnessVar 'JVCS_USER'
$pwd2 = Get-HarnessVar 'JVCS_PASSWORD'
if (-not $srv -or -not $usr -or -not $pwd2) { Write-Error 'Defina JVCS_SERVER, JVCS_USER e JVCS_PASSWORD (variaveis de ambiente de usuario ou .env).'; exit 4 }

function Quote($s) { if ($s -match '\s') { '"' + $s + '"' } else { $s } }
$lista = @($srv, '-user', $usr, '-password', $pwd2) + $Args2
$argLine = ($lista | ForEach-Object { Quote $_ }) -join ' '

$tmp = Join-Path $env:TEMP ("jvcs_" + [guid]::NewGuid().ToString('N') + '.txt')
try {
  $p = Start-Process -FilePath $exe -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardOutput $tmp
  if (-not $p.WaitForExit($TimeoutSeg * 1000)) { try { $p.Kill() } catch {}; Write-Error "Timeout de ${TimeoutSeg}s."; exit 5 }
  $linhas = if (Test-Path $tmp) { Get-Content $tmp -Encoding Default } else { @() }
  # pula o banner (ate a linha do Issue Tracker) e nunca devolve a senha
  $idx = -1
  for ($i = 0; $i -lt $linhas.Count; $i++) { if ($linhas[$i] -match 'Issue Tracker') { $idx = $i } }
  if ($idx -ge 0) { $linhas = $linhas[($idx + 1)..($linhas.Count - 1)] }
  $linhas | ForEach-Object { $_.Replace($pwd2, '***') }
} finally { if (Test-Path $tmp) { Remove-Item $tmp -Force } }
