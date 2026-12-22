# Junta num .zip o que serve para continuar o desenvolvimento em outro PC e que o GitHub nao tem: os textos e imagens das
# missoes (planos, entregas, rascunhos, referencias, prints) e de .compasso\contexto. Mostra a lista e pede confirmacao.
# Ficam fora: banco, conversas (pastas sessoes e .jsonl), logs, configuracao dos agentes, .env e arquivo com cara de senha.
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\levar.ps1 [-Saida <arquivo.zip>]
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
param(
    [string]$Projeto = $PSScriptRoot,
    [string]$Saida = (Join-Path ([Environment]::GetFolderPath('Desktop')) "compasso-levar-$(Get-Date -Format yyyyMMdd-HHmm).zip")
)
$ErrorActionPreference = 'Stop'

# so entra o que esta nas listas: tipo de arquivo novo fica de fora ate alguem olhar
$textos = '.md', '.txt', '.json', '.yaml', '.yml', '.mjs', '.py', '.ps1', '.go', '.mod', '.sum'
$imagens = '.png', '.jpg', '.jpeg', '.webp'
$nomesFora = '^\.env|^settings.*\.json$|^comando\.json$|credential|secret|token|senha'
# formatos conhecidos de chave; o arquivo que tiver um fica de fora e e citado, sem mostrar o trecho
$segredo = 'gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|\bsk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.'

$base = Join-Path (Resolve-Path -LiteralPath $Projeto).Path.TrimEnd('\') '.compasso'
$itens = @()
$suspeitos = @()
foreach ($origem in 'dev\missoes', 'contexto') {
    $pasta = Join-Path $base $origem
    if (-not (Test-Path -LiteralPath $pasta)) { continue }
    foreach ($f in Get-ChildItem -LiteralPath $pasta -Recurse -File -Force) {
        $rel = $f.FullName.Substring($base.Length + 1)
        $ext = $f.Extension.ToLowerInvariant()
        if ($rel -match '(^|\\)sessoes\\' -or $f.Name -match $nomesFora) { continue }
        if ($textos -notcontains $ext -and $imagens -notcontains $ext) { continue }
        if ($textos -contains $ext -and (Select-String -LiteralPath $f.FullName -Pattern $segredo -CaseSensitive -Quiet)) {
            $suspeitos += $rel
            continue
        }
        # no zip fica em herdado\, para nao se misturar com as missoes do outro PC (que tambem comecam na M1)
        $itens += [pscustomobject]@{ Arquivo = $f.FullName; Rel = ($rel -replace '^dev\\', ''); Bytes = $f.Length }
    }
}
if (-not $itens) {
    Write-Host "Nada para levar em $base. Nada foi criado." -ForegroundColor Red
    exit 1
}

$itens | ForEach-Object { Write-Host "  $($_.Rel)" }
Write-Host ''
Write-Host ('{0} arquivos, {1:N1} MB antes de compactar.' -f $itens.Count, (($itens | Measure-Object Bytes -Sum).Sum / 1MB))
if ($suspeitos) {
    Write-Host 'Ficaram de fora por parecerem ter senha ou chave:' -ForegroundColor Yellow
    $suspeitos | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
}
Write-Host 'ATENCAO: textos e prints mostram o seu e-mail e detalhes do seu trabalho. O arquivo e so para voce: nao publique nem envie a ninguem.' -ForegroundColor Yellow
if ("$(Read-Host 'Gerar o zip? Digite s para confirmar')".Trim() -notmatch '^(s|sim)$') {
    Write-Host 'Nada foi criado.'
    exit 0
}

$leia = @"
Copiado de $base em $(Get-Date -Format yyyy-MM-dd).
Extraia dentro da pasta .compasso do projeto no outro PC: os arquivos ficam em .compasso\herdado\.
Nos textos, $base\dev\missoes\ e .compasso\herdado\missoes\ aqui.
Sao historico: tasks e missoes nao voltam ao app, so os agentes leem (peca ao orquestrador para ler o que interessa).
"@
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$Saida = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Saida)
$parcial = "$Saida.parcial"
if (Test-Path -LiteralPath $parcial) { Remove-Item -LiteralPath $parcial }
$zip = [IO.Compression.ZipFile]::Open($parcial, 'Create')
try {
    foreach ($i in $itens) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $i.Arquivo, "herdado/$($i.Rel -replace '\\', '/')")
    }
    $w = New-Object IO.StreamWriter($zip.CreateEntry('herdado/LEIA.txt').Open())
    $w.Write($leia)
    $w.Dispose()
}
finally { $zip.Dispose() }
Move-Item -LiteralPath $parcial -Destination $Saida -Force
Write-Host "Pronto: $Saida" -ForegroundColor Green
