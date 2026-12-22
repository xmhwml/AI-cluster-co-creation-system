#requires -Version 5
# 灵犀一键配置：给词元工坊（DSH）的「发现」添加插件索引源，并开启「自定义插件索引」。
# 用法（在 PowerShell 里运行一行即可）：
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi.ps1 | iex"
# 运行后重启词元工坊：插件 → 发现 → 搜索 灵犀 / dsh-ai-room → 安装。
$ErrorActionPreference = 'Stop'
$IndexUrl = 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json'
$Bundle = '@deepseek-ai/dsh-experimental-plugin-market-bundle'
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Get-DshProfileDirs {
  $roots = New-Object System.Collections.ArrayList
  if ($env:DSH_HOME) { [void]$roots.Add((Join-Path $env:DSH_HOME 'profiles')) }
  if ($env:DSH_PROFILE_DIR) { [void]$roots.Add((Split-Path -Parent $env:DSH_PROFILE_DIR)) }
  if ($env:APPDATA) { [void]$roots.Add((Join-Path $env:APPDATA 'tokenworks-desktop-harness\profiles')) }
  if ($env:USERPROFILE) { [void]$roots.Add((Join-Path $env:USERPROFILE '.dsh\profiles')) }
  $seen = @{}
  $found = New-Object System.Collections.ArrayList
  foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    foreach ($dir in (Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue)) {
      $key = $dir.FullName.ToLowerInvariant()
      if ($seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      if ((Test-Path -LiteralPath (Join-Path $dir.FullName 'package.json')) -and (Test-Path -LiteralPath (Join-Path $dir.FullName 'cordis.patch.yml'))) {
        [void]$found.Add($dir.FullName)
      }
    }
  }
  return $found
}

function Add-IndexToPatch {
  param([string]$File, [string]$Url)
  $text = [System.IO.File]::ReadAllText($File)
  if ($text.IndexOf($Url, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { return 'already' }
  $lines = New-Object System.Collections.ArrayList
  foreach ($line in ($text -split "`r?`n")) { [void]$lines.Add($line) }

  $start = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^- id:\s*["'']?plugin-market["'']?\s*$') { $start = $i; break }
  }

  if ($start -ge 0) {
    $end = $lines.Count
    for ($i = $start + 1; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match '^- ') { $end = $i; break }
    }
    $idxLine = -1
    for ($i = $start + 1; $i -lt $end; $i++) {
      if ($lines[$i] -match '^(\s+)indexes:\s*(\[.*\])?\s*$') { $idxLine = $i; break }
    }
    if ($idxLine -ge 0) {
      $line = $lines[$idxLine]
      $indent = ([regex]::Match($line, '^(\s*)')).Groups[1].Value
      $inline = [regex]::Match($line, 'indexes:\s*\[(.*)\]\s*$')
      if ($inline.Success) {
        $items = New-Object System.Collections.ArrayList
        foreach ($part in ($inline.Groups[1].Value -split ',')) {
          $v = $part.Trim().Trim('"').Trim("'")
          if ($v) { [void]$items.Add($v) }
        }
        [void]$items.Add($Url)
        $lines[$idxLine] = $indent + 'indexes:'
        $newLines = New-Object System.Collections.ArrayList
        foreach ($item in $items) { [void]$newLines.Add($indent + '  - ' + $item) }
        $lines.InsertRange($idxLine + 1, $newLines)
      } else {
        $lines.Insert($idxLine + 1, ($indent + '  - ' + $Url))
      }
    } else {
      $cfgLine = -1
      for ($i = $start + 1; $i -lt $end; $i++) {
        if ($lines[$i] -match '^(\s+)config:\s*$') { $cfgLine = $i; break }
      }
      if ($cfgLine -ge 0) {
        $indent = ([regex]::Match($lines[$cfgLine], '^(\s*)')).Groups[1].Value
        $newLines = New-Object System.Collections.ArrayList
        [void]$newLines.Add($indent + '  indexes:')
        [void]$newLines.Add($indent + '    - ' + $Url)
        $lines.InsertRange($cfgLine + 1, $newLines)
      } else {
        $newLines = New-Object System.Collections.ArrayList
        [void]$newLines.Add('  config:')
        [void]$newLines.Add('    indexes:')
        [void]$newLines.Add('      - ' + $Url)
        $lines.InsertRange($end, $newLines)
      }
    }
  } else {
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -ne '') { [void]$lines.Add('') }
    [void]$lines.Add('- id: plugin-market')
    [void]$lines.Add('  name: "@deepseek-ai/dsh-plugin-market"')
    [void]$lines.Add('  config:')
    [void]$lines.Add('    indexes:')
    [void]$lines.Add('      - ' + $Url)
  }

  [System.IO.File]::WriteAllText($File, (($lines -join "`n") + "`n"), $utf8)
  return 'added'
}

function Add-BundleToProfile {
  param([string]$File, [string]$Name)
  $pkg = [System.IO.File]::ReadAllText($File) | ConvertFrom-Json
  if ($null -eq $pkg.dsh -or $null -eq $pkg.dsh.profile) { return 'no-profile' }
  $bundles = @($pkg.dsh.profile.bundles)
  if ($bundles -contains $Name) { return 'already' }
  $bundles = @($bundles) + $Name
  $pkg.dsh.profile | Add-Member -NotePropertyName bundles -NotePropertyValue $bundles -Force
  [System.IO.File]::WriteAllText($File, ($pkg | ConvertTo-Json -Depth 30), $utf8)
  return 'added'
}

$profiles = Get-DshProfileDirs
if (-not $profiles -or $profiles.Count -eq 0) {
  Write-Host '未找到词元工坊（DSH）的 profile 目录。' -ForegroundColor Yellow
  Write-Host '请确认已安装词元工坊，或手动在「插件 → 自定义插件索引 → 发现 → 添加索引源」填入：'
  Write-Host $IndexUrl
  exit 1
}

foreach ($profile in $profiles) {
  $name = Split-Path -Leaf $profile
  try {
    $bundleState = Add-BundleToProfile -File (Join-Path $profile 'package.json') -Name $Bundle
    if ($bundleState -eq 'no-profile') {
      Write-Host ("[{0}] 跳过：不是 DSH profile" -f $name)
      continue
    }
    $indexState = Add-IndexToPatch -File (Join-Path $profile 'cordis.patch.yml') -Url $IndexUrl
    Write-Host ("[{0}] 自定义插件索引: {1}; 索引源: {2}" -f $name, $bundleState, $indexState)
  } catch {
    Write-Host ("[{0}] 配置失败: {1}" -f $name, $_.Exception.Message) -ForegroundColor Red
  }
}

Write-Host ''
Write-Host '完成。请关闭并重新打开词元工坊，然后：' -ForegroundColor Green
Write-Host '  1. 左侧打开「插件」→ 顶部切到「发现」'
Write-Host '  2. 搜索 灵犀 或 dsh-ai-room → 点安装'
Write-Host '（无需手动添加索引源；索引已写好。）'
Write-Host ''
Write-Host '如果「发现」标签没出现：插件页 → 实验性插件 → 打开「自定义插件索引」，然后刷新。'
