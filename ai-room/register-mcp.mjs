// 为已安装的 MCP 客户端注册 ai-room 服务器（Claude Desktop / Cursor / Cline / Codex CLI）。
// 用法：node register-mcp.mjs [--node <node命令>] [--server <mcp-server.mjs 路径>]
// 由 install.sh / install.ps1 调用，也可手动运行（幂等，可重复跑）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const here = path.dirname(fileURLToPath(import.meta.url))
const nodeCmd = arg('node', process.execPath)
const serverPath = arg('server', path.join(here, 'standalone', 'mcp-server.mjs'))

const home = os.homedir()
const configBase = process.platform === 'win32'
  ? process.env.APPDATA
  : (process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support')
    : (process.env.XDG_CONFIG_HOME || path.join(home, '.config')))

function patchJson(file, label) {
  const dir = path.dirname(file)
  if (!fs.existsSync(dir)) { console.log('skip ' + label + ' (not installed)'); return }
  let cfg = {}
  if (fs.existsSync(file)) {
    try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { console.log('skip ' + label + ' (invalid JSON)'); return }
  }
  if (!cfg || typeof cfg !== 'object') cfg = {}
  if (!cfg.mcpServers || typeof cfg.mcpServers !== 'object') cfg.mcpServers = {}
  cfg.mcpServers['ai-room'] = { command: nodeCmd, args: [serverPath] }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8')
  console.log('registered ' + label + ' -> ' + file)
}

function patchCodex() {
  const dir = path.join(home, '.codex')
  if (!fs.existsSync(dir)) { console.log('skip Codex CLI (not installed)'); return }
  const file = path.join(dir, 'config.toml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { /* new file */ }
  if (text.includes('[mcp_servers.ai-room]')) { console.log('Codex CLI already configured'); return }
  const q = (s) => JSON.stringify(s)
  const block = '\n[mcp_servers.ai-room]\ncommand = ' + q(nodeCmd) + '\nargs = [' + q(serverPath) + ']\n'
  fs.writeFileSync(file, text.trimEnd() + '\n' + block, 'utf8')
  console.log('registered Codex CLI -> ' + file)
}

patchJson(path.join(configBase, 'Claude', 'claude_desktop_config.json'), 'Claude Desktop')
patchJson(path.join(home, '.cursor', 'mcp.json'), 'Cursor')
patchJson(path.join(configBase, 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json'), 'Cline')
patchCodex()
