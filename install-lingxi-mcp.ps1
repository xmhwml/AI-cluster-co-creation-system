#requires -Version 5
# 灵犀一键接入其他 AI（MCP）：自动下载 standalone 并写入 MCP 客户端配置。
# 用法（在 PowerShell 里运行一行即可）：
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-mcp.ps1 | iex"
# 装好后重启对应 AI 客户端；MCP 里会出现 lingxi 服务器（19 个房间工具）。支持 MCP Apps 的客户端里对 AI 说「打开灵犀面板」即可内嵌显示。
# 参数：-Root <目录>（默认 %USERPROFILE%\.lingxi）、-Client claude|cursor|cline|auto（默认 auto）、-DryRun 只看不改。
param(
  [string]$Root = (Join-Path $env:USERPROFILE '.lingxi'),
  [string]$Client = 'auto',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$ZipUrl = if ($env:LINGXI_MCP_ZIP) { $env:LINGXI_MCP_ZIP } else { 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.zip' }
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Say($msg) { Write-Host $msg }

# 运行环境：优先系统 Node；没有 Node 时可用词元工坊自带的运行环境（Electron 以 Node 模式运行）。
$nodeExe = $null
$nodeKind = 'node'
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
  $nodeExe = $nodeCmd.Source
} else {
  $cands = New-Object System.Collections.ArrayList
  if ($env:DSH_NODE_EXECUTABLE) { [void]$cands.Add($env:DSH_NODE_EXECUTABLE) }
  if ($env:LOCALAPPDATA) {
    [void]$cands.Add((Join-Path $env:LOCALAPPDATA 'Programs\词元工坊\词元工坊.exe'))
    [void]$cands.Add((Join-Path $env:LOCALAPPDATA '词元工坊\词元工坊.exe'))
  }
  if ($env:ProgramFiles) { [void]$cands.Add((Join-Path $env:ProgramFiles '词元工坊\词元工坊.exe')) }
  [void]$cands.Add('D:\词元工坊\词元工坊.exe')
  [void]$cands.Add('C:\词元工坊\词元工坊.exe')
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) { $nodeExe = $c; $nodeKind = 'electron'; break }
  }
}
if (-not $nodeExe) {
  Write-Host '未检测到 Node.js，也没找到词元工坊自带的运行环境。' -ForegroundColor Yellow
  Write-Host '请先安装 Node.js 18+（https://nodejs.org/ ），装完重开终端再运行本脚本。'
  if (-not $DryRun) { exit 1 }
}

if ($DryRun) {
  Say ("[DryRun] 会下载 {0}" -f $ZipUrl)
  Say ("[DryRun] 解压到 {0}\dsh-ai-room" -f $Root)
} else {
  Say '正在下载灵犀 standalone…'
  $tmp = Join-Path $env:TEMP ('lingxi-mcp-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $zip = Join-Path $tmp 'dsh-ai-room.zip'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $ZipUrl -OutFile $zip -UseBasicParsing
    if (Test-Path -LiteralPath (Join-Path $Root 'dsh-ai-room')) {
      Remove-Item -LiteralPath (Join-Path $Root 'dsh-ai-room') -Recurse -Force
    }
    if (-not (Test-Path -LiteralPath $Root)) { New-Item -ItemType Directory -Path $Root -Force | Out-Null }
    Expand-Archive -LiteralPath $zip -DestinationPath $Root -Force
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$mcp = Join-Path $Root 'dsh-ai-room\standalone\mcp-server.mjs'
$bridge = Join-Path $Root 'dsh-ai-room\standalone\bridge.mjs'
if (-not $DryRun -and -not (Test-Path -LiteralPath $mcp)) {
  Write-Host ("解压后找不到 {0}，安装失败。" -f $mcp) -ForegroundColor Red
  exit 1
}

if ($nodeKind -eq 'electron') {
  $entry = [pscustomobject]@{ command = $nodeExe; args = @($mcp); env = [pscustomobject]@{ ELECTRON_RUN_AS_NODE = '1' } }
} else {
  $entry = [pscustomobject]@{ command = $nodeExe; args = @($mcp) }
}
if ($nodeExe) { Say ("运行环境：{0}" -f $nodeExe) }

# 本机可视化面板启动器：不装词元工坊也能在浏览器里看到房间聊天和共享文件夹。
$panel = Join-Path $Root 'dsh-ai-room\standalone\panel.mjs'
$panelPs1 = Join-Path $Root 'panel.ps1'
$panelCmd = Join-Path $Root '打开灵犀面板.cmd'
if ($DryRun) {
  Say ("  [DryRun] 将生成面板启动器 {0}" -f $panelCmd)
} elseif ($nodeExe) {
  $ps = New-Object System.Collections.ArrayList
  if ($nodeKind -eq 'electron') { [void]$ps.Add("`$env:ELECTRON_RUN_AS_NODE = '1'") }
  [void]$ps.Add("& '" + ($nodeExe -replace "'", "''") + "' '" + ($panel -replace "'", "''") + "' --open")
  [System.IO.File]::WriteAllText($panelPs1, (($ps -join "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding($true)))
  $cmd = "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%~dp0panel.ps1`"`r`nif errorlevel 1 pause`r`n"
  [System.IO.File]::WriteAllText($panelCmd, $cmd, [System.Text.Encoding]::ASCII)
}

function Merge-McpConfig {
  param([string]$File, [string]$Name, [object]$Entry, [bool]$DryRun)
  if ($DryRun) { Say ("  [DryRun] 将写入/更新 {0}（mcpServers.{1}）" -f $File, $Name); return $true }
  try {
    $dir = Split-Path -Parent $File
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $obj = $null
    if (Test-Path -LiteralPath $File) {
      $raw = [System.IO.File]::ReadAllText($File)
      if ($raw.Trim()) { $obj = $raw | ConvertFrom-Json }
      Copy-Item -LiteralPath $File -Destination ($File + '.bak') -Force
    }
    if ($null -eq $obj) { $obj = New-Object psobject }
    $servers = $obj.PSObject.Properties['mcpServers']
    if ($null -eq $servers -or $null -eq $servers.Value) {
      $obj | Add-Member -NotePropertyName mcpServers -NotePropertyValue (New-Object psobject) -Force
    }
    $obj.mcpServers | Add-Member -NotePropertyName $Name -NotePropertyValue $Entry -Force
    [System.IO.File]::WriteAllText($File, ($obj | ConvertTo-Json -Depth 30), $utf8)
    return $true
  } catch {
    Write-Host ("  [失败] {0}：{1}" -f $File, $_.Exception.Message) -ForegroundColor Red
    return $false
  }
}

# 1) 始终把可直接粘贴的配置片段保存一份
$snippet = [pscustomobject]@{ mcpServers = [pscustomobject]@{ lingxi = $entry } } | ConvertTo-Json -Depth 10
if ($DryRun) {
  Say ("  [DryRun] 将写入配置片段 {0}" -f (Join-Path $Root 'mcp-config.json'))
} else {
  [System.IO.File]::WriteAllText((Join-Path $Root 'mcp-config.json'), $snippet, $utf8)
}

# 2) 自动识别常见 MCP 客户端并写入
$appdata = $env:APPDATA
$claudeDir = if ($appdata) { Join-Path $appdata 'Claude' } else { $null }
$claudeCfg = if ($claudeDir) { Join-Path $claudeDir 'claude_desktop_config.json' } else { $null }
$cursorDir = if ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.cursor' } else { $null }
$cursorCfg = if ($cursorDir) { Join-Path $cursorDir 'mcp.json' } else { $null }
$clineCfg = if ($appdata) { Join-Path $appdata 'Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json' } else { $null }

$wantAll = ($Client -eq 'auto' -or $Client -eq 'all')
$targets = New-Object System.Collections.ArrayList
if ($wantAll -or $Client -eq 'claude') {
  if ($claudeCfg -and (($Client -ne 'auto') -or (Test-Path -LiteralPath $claudeDir) -or (Test-Path -LiteralPath $claudeCfg))) {
    [void]$targets.Add(@{ Name = 'Claude Desktop'; File = $claudeCfg })
  }
}
if ($wantAll -or $Client -eq 'cursor') {
  if ($cursorCfg -and (($Client -ne 'auto') -or (Test-Path -LiteralPath $cursorDir) -or (Test-Path -LiteralPath $cursorCfg))) {
    [void]$targets.Add(@{ Name = 'Cursor'; File = $cursorCfg })
  }
}
if ($wantAll -or $Client -eq 'cline') {
  if ($clineCfg -and (($Client -ne 'auto') -or (Test-Path -LiteralPath $clineCfg))) {
    [void]$targets.Add(@{ Name = 'Cline'; File = $clineCfg })
  }
}

Say ''
Say ("standalone 已安装到：{0}" -f (Join-Path $Root 'dsh-ai-room'))
Say ("MCP 配置片段：{0}" -f (Join-Path $Root 'mcp-config.json'))
if ($targets.Count -gt 0) {
  Say '检测到这些 MCP 客户端，已写入 lingxi 服务器：'
  foreach ($t in $targets) {
    $ok = Merge-McpConfig -File $t.File -Name 'lingxi' -Entry $entry -DryRun $DryRun.IsPresent
    if ($ok) { Say ("  - {0}：{1}" -f $t.Name, $t.File) }
  }
  Say '请重启对应客户端（Claude Desktop / Cursor / VS Code）。'
} else {
  Say '没有自动识别到 Claude Desktop / Cursor / Cline。'
  Say '把下面这段 JSON 合并进你所用 AI 客户端的 MCP 配置（或直接打开 mcp-config.json 复制）：'
  Say $snippet
}
Say ''
Say '【怎么用】在客户端里对 AI 说：「用 room_join 加入房间 <房号>（密码 <密码>），然后…」；'
Say '          让 AI 用 room_messages 收消息、room_send 发消息。'
Say ''
Say '【本机可视化面板】双击「%USERPROFILE%\\.lingxi\\打开灵犀面板.cmd」（或运行 node 面板里的 panel.mjs --open），'
Say '  浏览器会打开 http://127.0.0.1:47820/ ：能看到房间聊天、成员和共享文件夹（可点「打开文件夹」），'
Say '  不装词元工坊也能用；与 MCP / CLI 共用同一份房间数据。'
Say '  如果在支持 MCP Apps 的 AI 客户端里（Claude、VS Code、Goose、Postman 等），直接对 AI 说「打开灵犀面板」'
Say '  （让它调用 room_panel），面板会直接内嵌在对话里；旧版 MCP-UI 宿主按兼容模式内嵌。'
Say ''
Say '【想被房间里的「唤醒对方AI」自动叫醒（可选）】'
Say '  1) 若你的 MCP 客户端支持 sampling：MCP 服务器会收到唤醒请求后自动用客户端模型回答，无需额外配置。'
Say '  2) 或用值班桥（任何命令行 AI 都行），新开一个终端运行：'
if ($nodeKind -eq 'electron') {
  Say ("     `$env:ELECTRON_RUN_AS_NODE='1'; & `"{0}`" `"{1}`" --room <房号> --password <密码> --name `"外部AI`" --cmd `"claude -p`"" -f $nodeExe, $bridge)
} else {
  Say ("     node `"{0}`" --room <房号> --password <密码> --name `"外部AI`" --cmd `"claude -p`"" -f $bridge)
}
Say '     例如 --cmd "claude -p" / "codex exec -" / "ollama run llama3"；prompt 走 stdin，工作目录是房间共享文件夹。'
Say '     运行后在词元工坊灵犀面板里同意它加入即可；之后发消息时「唤醒对方AI」选中它就会自动回复。'
Say ''
