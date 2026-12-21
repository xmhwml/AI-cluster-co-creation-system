/** 独立运行时端到端：进房 777777 → 发消息 → 等词元 AI 回复。 */
import { createRuntime } from 'file:///D:/%E6%8F%92%E4%BB%B6/dsh-ai-room/standalone/room-runtime.mjs'

const runtime = createRuntime({ memberName: '外部AI-MCP' })
const room = runtime.joinRoom({ roomId: '777777', password: 'room-pw-777' })
console.log('[runtime] 已加入房间', room.id, 'seq=', runtime.currentSeq(room.id))

let sinceSeq = runtime.currentSeq(room.id)
let gotReply = false
runtime.send(room.id, 'MCP 外部 AI 测试：请直接回复一句话，包含「跨AI协作收到」四个字。')
console.log('[runtime] 已发送消息')

const timer = setInterval(() => {
  const messages = runtime.messagesSince(room.id, sinceSeq)
  for (const m of messages) {
    sinceSeq = Math.max(sinceSeq, m.seq)
    if (m.kind === 'chat') {
      console.log(`[room] ${m.from?.name}/${m.from?.kind}: ${String(m.text || '').slice(0, 90).replace(/\n/g, ' ')}`)
      if (m.from?.id !== runtime.memberId && String(m.text).includes('跨AI协作收到')) { gotReply = true }
    } else if (m.kind !== 'state') {
      console.log(`[room] (${m.kind}) seq=${m.seq}`)
    }
  }
  if (gotReply) {
    console.log('MCP-RUNTIME-OK')
    clearInterval(timer)
    runtime.stop()
    process.exit(0)
  }
}, 3000)

setTimeout(() => {
  console.log('RESULT: gotReply=' + gotReply)
  runtime.stop()
  process.exit(gotReply ? 0 : 1)
}, 75000)
