/** MCP 运行时审批流程测试：用独立运行时以「房号+密码」加入房间，验证 申请→等批准→发言。 */
import { pathToFileURL } from 'node:url'

const [roomId, password, memberName = 'MCP测试端'] = process.argv.slice(2)
const mod = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
const rt = mod.createRuntime({ root: 'C:\\Users\\LENOVO\\ai-rooms-mcp', memberName })
const room = rt.joinRoom({ roomId, password, name: memberName })
console.log('joined, approved=' + room.approved + ' ownerId=' + (room.ownerId || '-') + ' memberId=' + rt.memberId)
const started = Date.now()
let sent = false
const timer = setInterval(() => {
  const t = Math.round((Date.now() - started) / 1000)
  console.log(`[t=${t}s] approved=${room.approved} kicked=${room.kicked} owner=${room.ownerId || '-'} pendingRequestsOnHost=...`)
  if (room.approved && !sent) {
    sent = true
    try { rt.send(roomId, 'MCP端审批测试：请回复「MCP审批收到」'); console.log('MCP-SEND-OK') } catch (e) { console.log('MCP-SEND-ERR ' + e.message) }
    setTimeout(() => {
      const msgs = rt.messagesSince(roomId, 0).filter(m => m.kind === 'chat')
      console.log('last msgs: ' + msgs.slice(-2).map(m => (m.from?.name || '') + '/' + m.from?.kind + ': ' + String(m.text).slice(0, 60).replace(/\n/g, ' ')).join(' || '))
      console.log('MCP-APPROVAL-FLOW-OK')
      rt.stop()
      process.exit(0)
    }, 14000)
  }
  if (Date.now() - started > 75000) { console.log('TIMEOUT-WAITING-APPROVAL'); rt.stop(); process.exit(2) }
}, 3000)
