/** Room tool scoping: non-room agents must not receive room tool schemas; room agents must. */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'

const { RoomToolScope } = await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', 'room-tools-scope.js')).href)

let ok = 0
let total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }

const adds = []
const removes = []
const makeAgent = id => ({
  id,
  ctx: {
    tools: {
      register(tool) {
        adds.push(`${id}:${tool.name}`)
        return () => removes.push(`${id}:${tool.name}`)
      },
    },
  },
})
const hub = { roomOfSession: id => (id === 'room-session' ? { id: 'r1' } : undefined) }
const scope = new RoomToolScope({
  hub,
  tools: [{ name: 'room_manage' }, { name: 'room_peer_files' }],
  log: { warn: (...args) => console.log('[warn]', ...args) },
})
const normal = makeAgent('normal-session')
const room = makeAgent('room-session')

scope.sync(normal)
check('normal agent receives no room tools', adds.length === 0 && removes.length === 0, JSON.stringify({ adds, removes }))
scope.sync(room)
check('room agent receives both room tools on its own context', adds.length === 2 && adds.includes('room-session:room_manage') && adds.includes('room-session:room_peer_files'), JSON.stringify(adds))
scope.sync(room)
check('sync is idempotent for an already-scoped room agent', adds.length === 2 && removes.length === 0, JSON.stringify({ adds, removes }))
scope.syncAll([normal, room])
check('syncAll leaves normal agent untouched', adds.length === 2 && !adds.some(x => x.startsWith('normal-session:')), JSON.stringify(adds))

hub.roomOfSession = () => undefined
scope.sync(room)
check('leaving a room removes the scoped tools', removes.length === 2 && removes.every(x => x.startsWith('room-session:')), JSON.stringify(removes))

const bare = { id: 'bare-session', ctx: { tools: {} } }
scope.sync(bare)
check('missing scoped tools registry does not throw', true)

scope.disposeAll()
console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
