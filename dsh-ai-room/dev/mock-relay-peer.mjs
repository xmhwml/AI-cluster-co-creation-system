/** 中继模拟对端：房号+密码加入，验证 状态广播 / AI 回复 / 对等文件列表 三个链路。 */
import nodeCrypto from 'node:crypto'

const [roomId, password] = process.argv.slice(2)
if (!roomId || password === undefined) { console.error('用法: mock-relay-peer.mjs <roomId> <password>'); process.exit(1) }

const BROKER = 'wss://broker.emqx.io:8084/mqtt'
const myId = 'mockrl-' + nodeCrypto.randomBytes(3).toString('hex')

function deriveRoomKey(id, pw) {
  const salt = nodeCrypto.createHash('sha256').update(`ai-room-salt:${id}:${pw}`, 'utf8').digest()
  return Buffer.from(nodeCrypto.hkdfSync('sha256', Buffer.from(`ai-room:${id}`, 'utf8'), salt, Buffer.from('room-key-v2', 'utf8'), 32))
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

function encodeLength(len) { const out = []; do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 0x80; out.push(d) } while (len > 0); return out }
function str(s) { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]) }
function packet(type, flags, body) { return Buffer.concat([Buffer.from([type << 4 | flags, ...encodeLength(body.length)]), body]) }

const key = deriveRoomKey(roomId, password)
const base = relayTopic(roomId)
console.log(`[relay] 加入房间 ${roomId}（topic=${base}，myId=${myId}）`)

const ws = new WebSocket(BROKER, 'mqtt')
let stage = 'connecting'
let hostMemberId = null
let sawState = false, sawReply = false, sawList = false

function publish(target, inner) {
  ws.send(packet(3, 0, Buffer.concat([str(base + '/' + target), Buffer.from(JSON.stringify(seal(key, inner)), 'utf8')])))
}
function subscribe(topic) {
  const id = 1 + nodeCrypto.randomInt(0x7fff)
  ws.send(packet(8, 2, Buffer.concat([Buffer.from([id >> 8, id & 255]), str(topic), Buffer.from([0])])))
}

const timer = setTimeout(() => {
  console.log(`RESULT: state=${sawState} reply=${sawReply} list=${sawList}`)
  process.exit(0)
}, 70000)

ws.onopen = () => {
  stage = 'connect'
  const body = Buffer.concat([str('MQTT'), Buffer.from([4, 0x02, 0, 60]), str('mockrl-' + nodeCrypto.randomBytes(4).toString('hex'))])
  ws.send(packet(1, 0, body))
}
ws.onmessage = e => {
  e.data.arrayBuffer().then(buf => {
    const p = Buffer.from(buf)
    const type = p[0] >> 4
    if (type === 2) {
      console.log('[relay] CONNACK ok')
      stage = 'subscribed'
      subscribe(base + '/b')
      subscribe(base + '/' + myId)
      setTimeout(() => publish('b', { kind: 'state', state: { ai: '模拟对端V2', quota: '测试额度', fallback: false, allowPeerRead: true } }), 800)
      setTimeout(() => publish('b', { kind: 'msg', msg: { id: 'mrl-' + Date.now(), ts: Date.now(), from: { id: myId, name: '中继模拟对端', kind: 'user', side: 'remote' }, kind: 'chat', text: '中继链路测试：请直接回复一句话，包含文字「中继测试收到」.' } }), 2000)
      const listTick = setInterval(() => {
        if (hostMemberId && !sawList) {
          console.log('[relay] → 对等文件列表请求 → ' + hostMemberId)
          publish(hostMemberId, { kind: 'peer-req', reqId: 'mrl-list-1', replyTo: myId, req: { mode: 'list', path: '' } })
        }
      }, 4000)
      setTimeout(() => clearInterval(listTick), 60000)
    } else if (type === 3) {
      let i = 2, len = p[1]
      if (len & 0x80) { len = (len & 0x7f) | (p[2] << 7); i = 3 }
      const tlen = (p[i] << 8) | p[i + 1]
      const topic = p.slice(i + 2, i + 2 + tlen).toString('utf8')
      const payload = p.slice(i + 2 + tlen).toString('utf8')
      const env = JSON.parse(payload)
      if (env.f === myId) return
      const inner = open(key, env)
      if (!inner) { console.log('[relay] 解密失败（密钥不符）from=' + env.f); return }
      const m = inner.msg
      if (inner.kind === 'msg' && m?.kind === 'chat') {
        console.log(`[room] ${m.from?.name}/${m.from?.kind}: ${String(m.text || '').slice(0, 100).replace(/\n/g, ' ')}`)
        if (m.from?.kind === 'ai' && String(m.text).includes('中继测试收到')) { sawReply = true; console.log('REPLY-RECEIVED') }
        if (m.from?.side === 'local' && !hostMemberId) hostMemberId = m.from.id
      } else if (inner.kind === 'msg' && m?.kind === 'state') {
        if (m.from?.side === 'local' && !hostMemberId) hostMemberId = m.from.id
        if (!sawState) { sawState = true; console.log(`[room] 状态广播: from=${m.from?.name} ai=${m.state?.ai} quota=${m.state?.quota} allowPeerRead=${m.state?.allowPeerRead} fallback=${m.state?.fallback}`) }
      } else if (inner.kind === 'peer-resp') {
        sawList = inner.res?.ok === true
        console.log(`[room] 对等文件列表响应: ok=${inner.res?.ok} roots=${JSON.stringify(inner.res?.roots)} entries=${inner.res?.entries?.length ?? '-'} error=${inner.res?.error || '-'}`)
        if (sawList) console.log('PEER-LIST-OK')
      }
    }
  }).catch(() => {})
}
ws.onerror = () => { console.log('WS-ERROR at ' + stage); process.exit(1) }
