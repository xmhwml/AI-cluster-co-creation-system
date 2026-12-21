/** 时序诊断：MCP runtime 进房后每 4 秒发一条，共 8 条，看 DSH 是否收到。 */
import nodeFs from 'node:fs'
import { createRuntime } from 'file:///D:/%E6%8F%92%E4%BB%B6/dsh-ai-room/standalone/room-runtime.mjs'

const runtime = createRuntime({ memberName: '外部AI-MCP' })
console.log('[timing] MCP memberId=' + runtime.memberId)
const room = runtime.joinRoom({ roomId: '777777', password: 'room-pw-777' })
console.log('[timing] joined')
let n = 0
const timer = setInterval(() => {
  n += 1
  runtime.send(room.id, `时序测试第 ${n} 条：请回复含「时序收到${n}」`)
  console.log('[timing] sent #' + n)
  if (n >= 8) clearInterval(timer)
}, 4000)

setTimeout(() => {
  console.log('[timing] done')
  runtime.stop()
  process.exit(0)
}, 40000)
