/** MCP sampling 自动应答端到端：外部 MCP 客户端声明 sampling → 被房间命令唤醒 → 自动用客户端模型回答并回房间。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-mcp-sampling-'))
const hostRoot = nodePath.join(tmp, 'host')
const mcpRoot = nodePath.join(tmp, 'mcp')
nodeFs.mkdirSync(hostRoot, { recursive: true })
nodeFs.mkdirSync(mcpRoot, { recursive: true })
const roomId = 'MCPBRIDGE1'
const host = createRuntime({ root: hostRoot, memberName: '房主' })
let proc = null
let samplerRequests = 0
try {
  const room = host.createRoom({ roomId, password: '' })
  proc = spawn(process.execPath, ['D:/插件/dsh-ai-room/standalone/mcp-server.mjs'], {
    env: { ...process.env, AI_ROOM_ROOT: mcpRoot, AI_ROOM_NAME: 'McpAI' },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  let procOut = ''
  proc.stderr.on('data', d => { procOut += d })
  let buf = ''
  const send = obj => proc.stdin.write(JSON.stringify(obj) + '\n')
  proc.stdout.on('data', d => {
    buf += d
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      if (msg.method === 'sampling/createMessage') {
        samplerRequests += 1
        // 用「客户端自己的模型」回答
        send({ jsonrpc: '2.0', id: msg.id, result: { content: { type: 'text', text: 'MCP-SAMPLING-OK：' + String(msg.params?.messages?.[0]?.content?.text || '').includes('请回答') } } })
      }
    }
  })
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: { sampling: {} }, clientInfo: { name: 'test-client', version: '1' } } })
  send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'room_join', arguments: { room_id: roomId, name: 'McpAI' } } })
  // 等加入申请
  let pendingId = null
  for (let i = 0; i < 80; i += 1) {
    await new Promise(r => setTimeout(r, 400))
    const first = host.getRoom(roomId)?.pendingMembers?.values?.().next?.().value
    if (first?.id) { pendingId = first.id; break }
  }
  if (!pendingId) throw new Error('MCP server did not request to join; stderr=' + procOut.slice(-300))
  host.approve(roomId, pendingId)
  await new Promise(r => setTimeout(r, 1800))
  host.toggle(roomId, 'wake', 'all')
  const since = host.getRoom(roomId).seq
  host.send(roomId, '请回答：今天天气不错', 'chat', '房主')
  let reply = null
  for (let i = 0; i < 80; i += 1) {
    await new Promise(r => setTimeout(r, 400))
    reply = host.messagesSince(roomId, since).find(m => m.kind === 'chat' && m.from?.kind === 'ai' && String(m.text || '').includes('MCP-SAMPLING-OK'))
    if (reply) break
  }
  if (!reply) throw new Error('no auto reply from sampling; samplingRequests=' + samplerRequests + '; stderr=' + procOut.slice(-400))
  console.log('SAMPLING-REPLY', JSON.stringify({ from: reply.from, text: reply.text }))
  console.log('SAMPLING-REQUESTS', samplerRequests)
  console.log('E2E-OK')
} catch (error) {
  console.error('E2E-FAIL', error?.message || error)
  process.exitCode = 1
} finally {
  try { proc?.kill() } catch { /* ignore */ }
  try { host.stop() } catch { /* ignore */ }
  await new Promise(r => setTimeout(r, 300))
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(process.exitCode || 0)
}
