/** V3 审批握手模拟对端：join 模式发加入申请→等批准→发消息；after-kick 模式验证被移除后消息被房主丢弃。 */
import nodeCrypto from 'node:crypto'

const [roomId, password, myId, mode = 'join'] = process.argv.slice(2)
if (!roomId || password === undefined || !myId) { console.error('用法: mock-approve-peer.mjs <roomId> <password> <memberId> [join|after-kick]'); process.exit(1) }

const BROKER = 'wss://broker.emqx.io:8084/mqtt'
const name = mode === 'join' ? '模拟对端B' : '被移除者B'

function deriveRoomKey(id, pw) {
  const salt = nodeCrypto.createHash('sha256').update(`ai-room-v3-salt:${id}`, 'utf8').digest()
  return nodeCrypto.scryptSync(Buffer.from(`ai-room-v3:${pw}`, 'utf8'), salt, 32, { N: 16384, r: 8, p: 1 })
}
function relayTopic(id) { return 'airoom/' + nodeCrypto.createHash('sha256').update(String(id), 'utf8').digest('hex').slice(0, 16) }
function seal(key, value) {
  const iv = nodeCrypto.randomBytes(12)
  const c = nodeCrypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([c.update(Buffer.from(JSON.stringify(value), 'utf8')), c.final()])
  return { f: myId, iv: iv.toString('base64'), data: Buffer.concat([enc, c.getAuthTag()]).toString('base64') }
}
function open(key, env) {
  try {
    const body = Buffer.from(env.data, 'base64')
    const d = nodeCrypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'))
    d.setAuthTag(body.subarray(body.length - 16))
    return JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString('utf8'))
  } catch { return null }
}
const enc = len => { const out = []; do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 0x80; out.push(d) } while (len > 0); return out }
const str = s => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]) }
const packet = (type, flags, body) => Buffer.concat([Buffer.from([type << 4 | flags, ...enc(body.length)]), body])

const key = deriveRoomKey(roomId, password)
const base = relayTopic(roomId)
console.log(`[peer] 房间 ${roomId} mode=${mode} myId=${myId}`)

const ws = new WebSocket(BROKER, 'mqtt')
let approved = false
let joinTimer = null
let hostId = null
let sawAccepted = false
let sawReply = false
let hostMsgs = 0
let stage = 'connecting'

function publish(target, inner) {
  ws.send(packet(3, 0, Buffer.concat([str(base + '/' + target), Buffer.from(JSON.stringify(seal(key, inner)), 'utf8')])))
}
function subscribe(topic) {
  const id = 1 + nodeCrypto.randomInt(0x7fff)
  ws.send(packet(8, 2, Buffer.concat([Buffer.from([id >> 8, id & 255]), str(topic), Buffer.from([0])])))
}
const sendChat = text => publish('b', { kind: 'msg', msg: { id: 'mrl-' + Date.now() + '-' + nodeCrypto.randomBytes(2).toString('hex'), ts: Date.now(), from: { id: myId, name, kind: 'user', side: 'remote' }, kind: 'chat', text } })
const sendJoinRequest = () => publish('b', { kind: 'msg', msg: { id: 'jr-' + Date.now() + '-' + nodeCrypto.randomBytes(2).toString('hex'), ts: Date.now(), kind: 'join-request', from: { id: myId, name, machine: 'mock-machine', kind: 'owner', side: 'local' } } })

ws.onopen = () => {
  stage = 'connect'
  const body = Buffer.concat([str('MQTT'), Buffer.from([4, 0x02, 0, 60]), str('mock-approve-' + nodeCrypto.randomBytes(4).toString('hex'))])
  ws.send(packet(1, 0, body))
}
ws.onmessage = e => {
  e.data.arrayBuffer().then(buf => {
    const p = Buffer.from(buf)
    const type = p[0] >> 4
    if (type === 2) {
      console.log('[peer] CONNACK ok, subscribing')
      subscribe(base + '/b')
      subscribe(base + '/' + myId)
      if (mode === 'join') {
        joinTimer = setInterval(sendJoinRequest, 2500)
        sendJoinRequest()
        console.log('[peer] 已发送加入申请，等待房主同意…')
      } else {
        setTimeout(() => { console.log('[peer] 发送被移除后的消息'); sendChat('被移除后的消息：请忽略') }, 1500)
        setTimeout(() => {
          console.log(`RESULT: hostMsgs=${hostMsgs} accepted=${sawAccepted}`)
          console.log(hostMsgs === 0 ? 'AFTER-KICK-DROPPED-OK' : 'AFTER-KICK-GOT-HOST-MESSAGES')
          process.exit(0)
        }, 12000)
      }
    } else if (type === 3) {
      let i = 2, len = p[1]
      if (len & 0x80) { len = (len & 0x7f) | (p[2] << 7); i = 3 }
      const tlen = (p[i] << 8) | p[i + 1]
      const payload = p.slice(i + 2 + tlen).toString('utf8')
      let env
      try { env = JSON.parse(payload) } catch { return }
      if (env.f === myId) return
      const inner = open(key, env)
      if (!inner) { console.log('[peer] 解密失败（密钥不符）'); return }
      const m = inner.msg
      const senderId = env.f
      if (inner.kind !== 'msg' || !m) return
      if (m.from?.side === 'local' || m.from?.kind === 'ai') hostId = hostId || senderId || m.from?.id
      hostMsgs += 1
      if (m.kind === 'join-approved' && m.memberId === myId) {
        approved = true
        if (joinTimer) clearInterval(joinTimer)
        console.log('[peer] 收到 join-approved（房主已同意）')
        setTimeout(() => sendChat('审批通过测试：请回复一句话，包含「灵犀审批收到」'), 800)
      } else if (m.kind === 'join-kicked' || m.kind === 'join-rejected') {
        console.log('[peer] 收到 ' + m.kind)
      } else if (m.kind === 'chat') {
        console.log(`[peer] 房间消息 ${m.from?.name}/${m.from?.kind}: ${String(m.text || '').slice(0, 80).replace(/\n/g, ' ')}`)
        if (m.from?.kind === 'ai' && String(m.text).includes('灵犀审批收到')) { sawReply = true; console.log('APPROVAL-E2E-OK') }
        if (String(m.text).includes('已同意我方加入') || String(m.text).includes('已同意 模拟对端B')) sawAccepted = true
      } else if (m.kind === 'state' && mode === 'join') {
        console.log(`[peer] 收到状态广播 from=${m.from?.name} ai=${m.state?.ai}`)
      }
    }
  }).catch(() => {})
}
ws.onerror = () => { console.log('WS-ERROR at ' + stage); process.exit(1) }
setTimeout(() => {
  console.log(`RESULT: approved=${approved} hostMsgs=${hostMsgs} reply=${sawReply}`)
  process.exit(approved && sawReply ? 0 : 2)
}, 90000)
