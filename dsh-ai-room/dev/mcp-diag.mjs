/** 决定性诊断：MCP 运行时原始收发数据 + DSH 日志长度监控。 */
import nodeFs from 'node:fs'
import { createRuntime } from 'file:///D:/%E6%8F%92%E4%BB%B6/dsh-ai-room/standalone/room-runtime.mjs'

const LOG = 'C:/Users/LENOVO/ai-rooms/room-777777/room-log.jsonl'
const sizeAt = () => { try { return nodeFs.statSync(LOG).size } catch { return -1 } }

const runtime = createRuntime({ memberName: '外部AI-MCP' })
console.log('[diag] MCP memberId=' + runtime.memberId + ' machine=' + runtime.machine)
const room = runtime.joinRoom({ roomId: '777777', password: 'room-pw-777' })
console.log('[diag] joined, seq=' + runtime.currentSeq(room.id))

let sinceSeq = runtime.currentSeq(room.id)
const startSize = sizeAt()
console.log('[diag] DSH log size at start=' + startSize)

runtime.send(room.id, '决定性诊断消息：请回复包含「跨AI协作收到」的一句话。')
console.log('[diag] sent, own message from.id=' + runtime.memberId)

const timer = setInterval(() => {
  const messages = runtime.messagesSince(room.id, sinceSeq)
  for (const m of messages) {
    sinceSeq = Math.max(sinceSeq, m.seq)
    console.log(`[recv] seq=${m.seq} kind=${m.kind} from.id=${m.from?.id} from.name=${m.from?.name} kind2=${m.from?.kind} text=${String(m.text || '').slice(0, 60).replace(/\n/g, ' ')}`)
    if (m.kind === 'chat' && m.from?.id !== runtime.memberId && String(m.text).includes('跨AI协作收到')) {
      console.log('MCP-RUNTIME-OK')
      const endSize = sizeAt()
      console.log('[diag] DSH log size at end=' + endSize + ' (grew=' + (endSize > startSize) + ')')
      clearInterval(timer)
      runtime.stop()
      process.exit(0)
    }
  }
}, 3000)

setTimeout(() => {
  const endSize = sizeAt()
  console.log('[diag] DSH log size at end=' + endSize + ' (grew=' + (endSize > startSize) + ')')
  console.log('RESULT: no reply')
  runtime.stop()
  process.exit(1)
}, 60000)
