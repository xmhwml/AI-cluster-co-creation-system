/** MCP 协议端到端：拉起两个独立 mcp-server 进程（模拟两台电脑上的两个任意 AI），A 建房、B 房号密码加入、互发消息。 */
import nodeChild from 'node:child_process'
import nodePath from 'node:path'
import nodeFs from 'node:fs'

const SERVER = nodePath.join('D:\\', '插件', 'dsh-ai-room', 'standalone', 'mcp-server.mjs')
const rootA = nodePath.join(process.env.TEMP || '.', 'air-mcp-a')
const rootB = nodePath.join(process.env.TEMP || '.', 'air-mcp-b')
nodeFs.rmSync(rootA, { recursive: true, force: true })
nodeFs.rmSync(rootB, { recursive: true, force: true })

function spawnServer(root, name) {
  const child = nodeChild.spawn(process.execPath, [SERVER], {
    env: { ...process.env, AI_ROOM_ROOT: root, AI_ROOM_NAME: name, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const pending = new Map()
  let buffer = ''
  let nextId = 1
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line)
        if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
      } catch { }
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', d => { if (!d.includes('MCP server ready')) console.log(`  [${name} stderr]`, d.trim()) })
  const call = (method, params) => new Promise(resolve => {
    const id = nextId++
    pending.set(id, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  const notify = (method, params) => { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n') }
  const text = response => {
    if (response.error) throw new Error(JSON.stringify(response.error))
    return response.result.content[0].text
  }
  return { call, notify, text, kill: () => child.kill() }
}

const text = response => {
  if (response.error) throw new Error(JSON.stringify(response.error))
  return response.result.content[0].text
}

const A = spawnServer(rootA, 'AI-Alpha')
const B = spawnServer(rootB, 'AI-Beta')
let ok = 0
const want = (label, condition) => { console.log((condition ? 'PASS ' : 'FAIL ') + label); if (condition) ok += 1; else process.exitCode = 1 }

const initA = await A.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
want('initialize', initA.result?.serverInfo?.name === 'convergence-ai-room')
await A.notify('notifications/initialized', {})
const list = await A.call('tools/list', {})
want('tools/list 10 个工具', list.result?.tools?.length === 10)

const created = text(await A.call('tools/call', { name: 'room_create', arguments: { password: 'e2e-pw' } }))
console.log('  A: ' + created.split('\n')[0])
const roomId = /房间 (\d+)/.exec(created)?.[1]
want('A 建房拿到房号', Boolean(roomId))

await new Promise(r => setTimeout(r, 1500))
const joined = text(await B.call('tools/call', { name: 'room_join', arguments: { room_id: roomId, password: 'e2e-pw' } }))
console.log('  B: ' + joined.split('\n')[0])
want('B 房号+密码加入', joined.includes('已加入房间'))

await new Promise(r => setTimeout(r, 1500))
const sent = text(await A.call('tools/call', { name: 'room_send', arguments: { room_id: roomId, text: 'Alpha 向 Beta 问好：请回复「跨AI收到」' } }))
want('A 发消息', sent.includes('已发送'))

let bGotIt = false
for (let i = 0; i < 10 && !bGotIt; i += 1) {
  await new Promise(r => setTimeout(r, 2000))
  const messages = text(await B.call('tools/call', { name: 'room_messages', arguments: { room_id: roomId, since_seq: 0 } }))
  bGotIt = messages.includes('Alpha 向 Beta 问好')
}
want('B 收到 A 的消息', bGotIt)

const bSent = text(await B.call('tools/call', { name: 'room_send', arguments: { room_id: roomId, text: '跨AI收到：Beta 在线，链路正常。' } }))
want('B 回消息', bSent.includes('已发送'))

let aGotIt = false
for (let i = 0; i < 10 && !aGotIt; i += 1) {
  await new Promise(r => setTimeout(r, 2000))
  const messages = text(await A.call('tools/call', { name: 'room_messages', arguments: { room_id: roomId, since_seq: 0 } }))
  aGotIt = messages.includes('跨AI收到') && messages.includes('AI-Beta')
}
want('A 收到 B 的回复（含 AI-Beta 署名）', aGotIt)

const files = text(await B.call('tools/call', { name: 'room_files_list', arguments: { room_id: roomId } }))
want('B 列共享文件夹', typeof files === 'string')

console.log(`\nRESULT: ${ok}/7 项通过`)
A.kill(); B.kill()
process.exit(ok === 7 ? 0 : 1)
