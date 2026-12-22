# Claude Code statusline (PowerShell 5.1, ASCII only, no external processes)
$ErrorActionPreference = 'SilentlyContinue'
$raw = [Console]::In.ReadToEnd()
$j = $raw | ConvertFrom-Json
$esc = [char]27
function C($code, $t) { "$esc[${code}m$t$esc[0m" }

$cwd = $j.workspace.current_dir
if (-not $cwd) { $cwd = $j.cwd }
$dir = if ($cwd) { Split-Path -Leaf $cwd } else { '' }
if (-not $dir -and $cwd) { $dir = $cwd }

# git branch: walk up looking for .git (dir or worktree file), read HEAD directly
$branch = ''
$d = $cwd
while ($d) {
  $g = Join-Path $d '.git'
  if (Test-Path -LiteralPath $g) {
    $headFile = $null
    if (Test-Path -LiteralPath $g -PathType Container) { $headFile = Join-Path $g 'HEAD' }
    else {
      $line = (Get-Content -LiteralPath $g -TotalCount 1)
      if ($line -match '^gitdir:\s*(.+)$') {
        $gd = $Matches[1].Trim()
        if (-not [System.IO.Path]::IsPathRooted($gd)) { $gd = Join-Path $d $gd }
        $headFile = Join-Path $gd 'HEAD'
      }
    }
    if ($headFile -and (Test-Path -LiteralPath $headFile)) {
      $h = (Get-Content -LiteralPath $headFile -TotalCount 1)
      if ($h -match '^ref:\s*refs/heads/(.+)$') { $branch = $Matches[1] }
      elseif ($h) { $branch = $h.Substring(0, [Math]::Min(7, $h.Length)) }
    }
    break
  }
  $p = Split-Path -Parent $d
  if (-not $p -or $p -eq $d) { break }
  $d = $p
}

$parts = @()
if ($dir) { $parts += (C '36' $dir) }
if ($branch) { $parts += (C '95' "($branch)") }

$model = $j.model.display_name
if ($model) {
  $m = $model
  $lvl = $j.effort.level
  if ($lvl) { $m = "$m [$lvl]" }
  $parts += (C '33' $m)
}

$cw = $j.context_window
if ($cw) {
  $size = [double]$cw.context_window_size
  $pct = $cw.used_percentage
  $used = [double]$cw.total_input_tokens
  if ($null -ne $pct) {
    $pv = [Math]::Round([double]$pct)
    $col = if ($pv -ge 80) { '31' } elseif ($pv -ge 60) { '33' } else { '32' }
    $txt = "ctx ${pv}%"
    if ($size -gt 0) { $txt += " ({0}k/{1}k)" -f [Math]::Round($used / 1000), [Math]::Round($size / 1000) }
    $parts += (C $col $txt)
  } elseif ($size -gt 0) {
    $parts += (C '32' ("ctx 0% (0k/{0}k)" -f [Math]::Round($size / 1000)))
  }
}

[Console]::Out.Write(($parts -join ' | '))
