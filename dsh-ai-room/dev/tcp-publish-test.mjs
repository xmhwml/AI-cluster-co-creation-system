/** 用 lib/mqtt.js 的 TCP 客户端直接发一条进房消息，看词元工坊是否响应（隔离 MCP runtime 因素）。 */
import nodeCrypto from 'node:crypto'
import { MqttClient } from 'file:///D:/%E6%8F%92%E4%BB%B6/dsh-ai-room/lib/mqtt.js'

const roomId = '777777', password = 'room-pw-777'
function deriveRoomKey(id, pw) {
  const salt = nodeCrypto.createHash('sha256').update(`ai-room-salt:${id}:${pw}`, 'utf8').digest()
  return Buffer.from(nodeCrypto.hkdfSync('sha256', Buffer.from(`ai-room:${id}`, 'utf8'), salt, Buffer.from('room-key-v2', 'utf8'), 32))
}
function relayTopic(id) { return 'airoom/' + nodeCrypto.createHash('sha256').update(String(id), 'utf8').digest('hex').slice(0, 16) }
function seal(key, value) {
  const iv = nodeCrypto.randomBytes(12)
  const c = nodeCrypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([c.update(Buffer.from(JSON.stringify(value), 'utf8')), c.final()])
  return { iv: iv.toString('base64'), data: Buffer.concat([enc, c.getAuthTag()]).toString('base64') }
}
function open(key, env) {
  try {
    const body = Buffer.from(env.data, 'base64')
    const d = nodeCrypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'))
    d.setAuthTag(body.subarray(body.length - 16))
    return JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString('utf8'))
  } catch { return null }
}

const key = deriveRoomKey(roomId, password)
const base = relayTopic(roomId)
const myId = 'tcp-' + nodeCrypto.randomBytes(3).toString('hex')
const seen = new Set()
let replied = false

const client = new MqttClient({
  host: 'broker.emqx.io', port: 1883, keepalive: 30,
  log: (...a) => console.log('[mqtt-log]', ...a),
  onMessage: (topic, payload) => {
    let env; try { env = JSON.parse(payload) } catch { return }
    if (env.f === myId) return
    const inner = open(key, env)
    if (!inner) return
    const m = inner.msg
    if (inner.kind === 'msg' && m?.kind === 'chat') {
      console.log(`[room] ${m.from?.name}/${m.from?.kind}: ${String(m.text || '').slice(0, 80).replace(/\n/g, ' ')}`)
      if (m.from?.kind === 'ai' && String(m.text).includes('TCP直连测试收到')) replied = true
    } else if (inner.kind === 'msg' && m?.kind === 'state') {
      console.log(`[room] state from=${m.from?.name}`)
    }
  },
})
client.onStateChange = c => console.log('[state] connected=' + c)
client.start()
client.subscribe(base + '/b')
client.subscribe(base + '/' + myId)

setTimeout(() => {
  const ok = client.publish(base + '/b', JSON.stringify({ f: myId, ...seal(key, { kind: 'msg', msg: { id: 'tcp-' + Date.now(), ts: Date.now(), from: { id: myId, name: 'TCP直连测试端', kind: 'user', side: 'remote' }, kind: 'chat', text: 'TCP直连测试：请直接回复一句话，包含文字「TCP直连测试收到」.' } }) }))
  console.log('[publish] ' + ok)
}, 3000)

setTimeout(() => {
  console.log('RESULT: replied=' + replied)
  client.stop()
  process.exit(replied ? 0 : 1)
}, 40000)
