/** 用真实 Relay 类 + 桩 hub 自环：建房对象→joinRoom→publish→应收到自己消息。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeCrypto from 'node:crypto'

const libRel = async name => await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', name)).href)
const { Relay } = await libRel('relay.js')
const { Room } = await libRel('room-core.js')

const room = new Room('selftest-' + Math.random().toString(36).slice(2, 6), 'x', 'D:/tmp-air-relaytest', { password: 'pw-test', v2: true })
const hub = {
  memberId: 'm-selftest',
  getRoom: id => (id === room.id ? room : undefined),
  keyBytesOf: r => Buffer.from(nodeCrypto.hkdfSync('sha256', Buffer.from(`ai-room:${r.id}`, 'utf8'), nodeCrypto.createHash('sha256').update(`ai-room-salt:${r.id}:${r.password}`, 'utf8').digest(), Buffer.from('room-key-v2', 'utf8'), 32)),
  listRooms: () => [room],
}
const ctx = { logger: () => ({ info: () => {}, warn: (...a) => console.log('[warn]', ...a), error: (...a) => console.log('[error]', ...a) }) }

const relay = new Relay(ctx, hub, { relayDisabled: false, relayHost: 'broker.emqx.io', relayPort: 1883 })
relay.handlers = {
  onRemoteMsg: (r, msg) => {
    console.log('RECEIVED kind=' + msg.kind + ' text=' + String(msg.text || '').slice(0, 80))
    if (msg.kind === 'chat') { console.log('RELAY-SELFLOOP-OK'); relay.dispose(); process.exit(0) }
  },
  onMemberState: () => {},
  onPeerRequest: (r, from, inner, reply) => { reply({ ok: true, roots: ['D:/tmp-air-relaytest'] }) },
}
relay.start()
relay.joinRoom(room)

setTimeout(() => {
  const ok = relay.broadcast(room, { id: 'st-' + Date.now(), ts: Date.now(), from: { id: hub.memberId, name: 'selftest', kind: 'user', side: 'local' }, kind: 'chat', text: 'relay 自环测试' })
  console.log('[publish] accepted=' + ok)
}, 3000)

setTimeout(() => { console.log('RESULT: no echo'); process.exit(1) }, 16000)
