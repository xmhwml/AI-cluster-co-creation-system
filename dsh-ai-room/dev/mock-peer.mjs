/** 模拟对端：加入房间、收 SSE、发消息、拉文件。用法：
 *   node mock-peer.mjs <origin> <roomId> <key> [--pull <relPath>]
 * 例：node mock-peer.mjs http://127.0.0.1:57284 888888 ark-xxxx --pull notes/hello.txt
 */

const [origin, roomId, key] = process.argv.slice(2)
const pullIndex = process.argv.indexOf('--pull')
const pullPath = pullIndex > 0 ? process.argv[pullIndex + 1] : undefined

if (!origin || !roomId || !key) { console.error('参数: <origin> <roomId> <key>'); process.exit(1) }
const base = origin.replace(/\/+$/, '')
const memberId = 'mock-' + Math.random().toString(36).slice(2, 8)

async function post(pathname, body) {
  const response = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ai-room-key': key },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  console.log(`[http] POST ${pathname} → ${response.status} ${text.slice(0, 300)}`)
  return { status: response.status, body: text ? JSON.parse(text) : {} }
}

const hello = await post('/ai-room/hello', { roomId, key, member: { id: memberId, name: '模拟对端', machine: 'mock', kind: 'owner' } })
if (hello.status !== 200) process.exit(1)

const controller = new AbortController()
const stream = fetch(`${base}/ai-room/stream?roomId=${encodeURIComponent(roomId)}&key=${encodeURIComponent(key)}&member=${memberId}`, {
  headers: { 'last-event-id': '0' },
  signal: controller.signal,
}).then(response => {
  console.log(`[sse] HTTP ${response.status}`)
  return response.body
})

let buffer = ''
const decoder = new TextDecoder()
let sawReply = false
const WANT_TEXT = '房间链路测试'

;(async () => {
  for await (const chunk of await stream) {
    buffer += decoder.decode(chunk, { stream: true })
    let index
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const raw = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      const dataLine = raw.split('\n').find(line => line.startsWith('data: '))
      if (!dataLine) continue
      try {
        const msg = JSON.parse(dataLine.slice(6))
        console.log(`[room] ${msg.kind} from=${msg.from?.name}/${msg.from?.kind} seq=${msg.seq} text=${String(msg.text || '').slice(0, 120).replace(/\n/g, ' ')}`)
        if (msg.kind === 'chat' && msg.from?.kind === 'ai' && String(msg.text).includes(WANT_TEXT)) {
          sawReply = true
          console.log('REPLY-RECEIVED ' + (msg.from?.side === 'remote' ? 'REMOTE' : 'LOCAL'))
        }
        if (msg.kind === 'file' && Array.isArray(msg.files)) console.log(`[room] files: ${msg.files.map(f => f.path).join(', ')}`)
      } catch { /* 忽略非 JSON 行 */ }
    }
  }
})().catch(error => console.log('[sse] closed:', error?.message || error))

setTimeout(async () => {
  await post('/ai-room/msg', {
    roomId, key,
    msg: { id: 'mock-' + Date.now(), ts: Date.now(), from: { id: memberId, name: '模拟对端', kind: 'user', side: 'remote' }, kind: 'chat', text: `${WANT_TEXT}：请直接回复一句话，包含文字「房间链路测试收到」。` },
  })
}, 1000)

if (pullPath) {
  setTimeout(async () => {
    const pull = await post('/ai-room/pull', { roomId, key, path: pullPath })
    if (pull.body?.data !== undefined) {
      const content = Buffer.from(pull.body.data, 'base64').toString('utf8')
      console.log(`[pull] ${pullPath} (${pull.body.size}B) 内容前 200 字: ${content.slice(0, 200)}`)
      if (content.includes('AI-ROOM-SYNC-OK')) console.log('FILE-PULL-OK')
    }
  }, 2000)
}

setTimeout(() => {
  console.log(sawReply ? 'RESULT: reply seen' : 'RESULT: no ai reply within window')
  controller.abort()
  process.exit(0)
}, 90000)
