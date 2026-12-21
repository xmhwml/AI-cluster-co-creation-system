# ai-room MCP one-line installer (Windows)
# Run:  irm https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.ps1 | iex
# or:   powershell -ExecutionPolicy Bypass -File install.ps1
$ErrorActionPreference = 'Stop'
$repo = 'xmhwml/AI-cluster-co-creation-system'
$dest = Join-Path $HOME '.ai-room'

Write-Host '== ai-room installer =='
$tmpZip = Join-Path $env:TEMP ('ai-room-' + [guid]::NewGuid().ToString('N') + '.zip')
$tmpDir = Join-Path $env:TEMP ('ai-room-' + [guid]::NewGuid().ToString('N'))
$url = "https://github.com/$repo/archive/refs/heads/main.zip"
Write-Host "downloading $url"
Invoke-WebRequest $url -OutFile $tmpZip -UseBasicParsing
Expand-Archive $tmpZip -DestinationPath $tmpDir -Force
$src = Join-Path $tmpDir 'AI-cluster-co-creation-system-main\ai-room'
if (-not (Test-Path $src)) { throw 'downloaded archive does not contain ai-room/' }
New-Item -ItemType Directory -Path $dest -Force | Out-Null
Copy-Item (Join-Path $src '*') $dest -Recurse -Force
Remove-Item $tmpZip, $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
$server = Join-Path $dest 'standalone\mcp-server.mjs'
Write-Host "installed to $dest"

$node = 'node'
try { $node = (Get-Command node -ErrorAction Stop).Source } catch {
  Write-Host 'WARNING: node not found on PATH. Registering configs with "node" anyway; install Node.js 18+ from https://nodejs.org before starting your AI client.'
}

function Add-McpConfig($file, $client) {
  if (-not (Test-Path $file)) { return }
  try { $cfg = Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json } catch { Write-Host "skip $client (config is not valid JSON)"; return }
  if (-not $cfg.PSObject.Properties['mcpServers']) {
    $cfg | Add-Member -MemberType NoteProperty -Name mcpServers -Value ([pscustomobject]@{})
  }
  $entry = [pscustomobject]@{ command = $node; args = @($server) }
  if ($cfg.mcpServers.PSObject.Properties['ai-room']) { $cfg.mcpServers.'ai-room' = $entry }
  else { $cfg.mcpServers | Add-Member -MemberType NoteProperty -Name 'ai-room' -Value $entry }
  $json = $cfg | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText($file, $json, [System.Text.UTF8Encoding]::new($false))
  Write-Host "registered in $client -> $file"
}

Add-McpConfig (Join-Path $env:APPDATA 'Claude\claude_desktop_config.json') 'Claude Desktop'
Add-McpConfig (Join-Path $HOME '.cursor\mcp.json') 'Cursor'
Add-McpConfig (Join-Path $env:APPDATA 'Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json') 'Cline (VS Code)'

$codexDir = Join-Path $HOME '.codex'
if (Test-Path $codexDir) {
  $codexFile = Join-Path $codexDir 'config.toml'
  $existing = ''
  if (Test-Path $codexFile) { $existing = Get-Content $codexFile -Raw -Encoding UTF8 }
  if ($existing -notmatch '\[mcp_servers\.ai-room\]') {
    $nodeEsc = $node.Replace('\', '\\')
    $serverEsc = $server.Replace('\', '\\')
    $block = "`n[mcp_servers.ai-room]`ncommand = `"$nodeEsc`"`nargs = [`"$serverEsc`"]`n"
    [System.IO.File]::AppendAllText($codexFile, $block, [System.Text.UTF8Encoding]::new($false))
    Write-Host "registered in Codex CLI -> $codexFile"
  }
}

try {
  $claude = Get-Command claude -ErrorAction Stop
  & $claude.Source mcp add ai-room -- $node $server
  Write-Host 'registered in Claude Code (claude mcp add)'
} catch {}

Write-Host ''
Write-Host 'Done. Restart your AI client and it will expose the 16 room_* tools (room_create, room_join, room_status, ...).'
Write-Host "Manual config if needed: command=$node args=$server"
