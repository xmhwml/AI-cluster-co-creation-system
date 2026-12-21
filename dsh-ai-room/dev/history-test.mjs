/** 桩测试：载入房间对话记录 + 历史请求/回发协议。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'

const { SessionBridge } = await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', 'session-bridge.js')).href)
const { sha1 } = await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', 'util.js')).href)

const root = nodePath.join(nodeOs.tmpdir(), 'air-history-test-' + Date.now())
nodeFs.mkdirSync(root, { recursive: true })
const logPath = nodePath.join(root, 'room-log.jsonl')
nodeFs.writeFileSync(logPath, [
  JSON.stringify({ id: 'm1', seq: 1, ts: 1797830000000, from: { id: 'owner-1', name: '房主', kind: 'user' }, kind: 'chat', text: '房间里的第一条消息' }),
  JSON.stringify({ id: 's1', seq: 2, ts: 1797830001000, from: { id: 'system', name: 'ai-room', kind: 'system' }, kind: 'chat', text: '已同意某某加入' }),
  JSON.stringify({ id: 'm2', seq: 3, ts: 1797830002000, from: { id: 'peer-1', name: '组员', kind: 'ai' }, kind: 'chat', text: '组员的 AI 回复' }),
].join('\n') + '\n')

const prompts = []
const sent = []
const ingested = []
const me = { memberId: 'me', machine: 'testbox', selfQuota: '10 CNY' }
const ctx = {
  logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
  sessionController: {
    prompt: async req => { prompts.push(req); return { accepted: true } },
    follow: (req, signal) => (async function* () { while (!signal.aborted) await new Promise(r => setTimeout(r, 20)) })(),
    state: async () => ({}),
    create: async () => ({ sessionId: 's-new' }),
    rename: async () => ({ title: '' }),
  },
}
const makeRoom = (id, ownerId) => ({
  id, folder: root, ring: [], sessionId: 'sess-1', historyBySession: {}, seq: 3,
  ownerId, approved: true, kicked: false, approvedMembers: new Set([ownerId, 'me', 'peer-1']), pendingMembers: new Map(),
  members: new Map(), setMemberState: () => true, toggles: () => ({ fallback: false, allowPeerRead: false }),
})
const room = makeRoom('666666', 'owner-1')
const hub = {
  ...me, listRooms: () => [room], save: () => {},
  ingest: (r, m) => { ingested.push(m); return true },
  roomSessionIds: r => [r.sessionId],
  broadcast: () => undefined,
  log: ctx.logger(),
}
const bridge = new SessionBridge(ctx, hub, { fallbackForPeer: false }, (r, msg) => sent.push(msg))
let ok = 0
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (cond) ok += 1 }

const r1 = await bridge.loadRoomHistory(room)
check('loaded count = 2 chats (system note excluded)', r1.loaded === 2 && r1.lastSeq === 3)
check('prompt injected into primary session', prompts.length === 1 && prompts[0].sessionId === 'sess-1')
check('prompt text contains both chats, not system note', prompts[0].content[0].text.includes('房间里的第一条消息') && prompts[0].content[0].text.includes('组员的 AI 回复') && !prompts[0].content[0].text.includes('已同意某某加入'))
check('per-session loaded marker persisted', room.historyBySession['sess-1'] === 3)
const binding = bridge.bindings.get(room.id)?.get('sess-1')
check('injected text fingerprinted (no echo to room)', binding?.fingerprints?.has(sha1(prompts[0].content[0].text)) === true)

const r2 = await bridge.loadRoomHistory(room)
check('second load is a no-op', r2.loaded === 0 && prompts.length === 1)

// 切换主对话到全新会话 → 默认自动把房间历史注入新会话
room.sessionId = 'sess-2'
const r3 = await bridge.loadRoomHistory(room)
check('new primary session auto-loads full history', r3.loaded === 2 && prompts.length === 2 && prompts[1].sessionId === 'sess-2' && room.historyBySession['sess-2'] === 3)

// 收到房主回发的历史记录 → 写入本地日志（不触发 AI）
await bridge.admitInbound(room, { id: 'hist-1', kind: 'history', messages: [{ id: 'm-a', ts: Date.now(), kind: 'chat', from: { id: 'owner-1', name: '房主', kind: 'user' }, text: '历史A' }] }, 'owner-1')
check('history control ingests messages', ingested.some(m => m.id === 'm-a'))

// 房主侧处理成员的 history-request → 回发最近对话
const ownerRoom = makeRoom('888888', 'me')
const asked = sent.length
await bridge.admitInbound(ownerRoom, { id: 'hr-1', kind: 'history-request', from: { id: 'peer-1', name: '组员', kind: 'owner' } }, 'peer-1')
const reply = sent[asked]
check('owner replies history on request', reply?.kind === 'history' && Array.isArray(reply.messages) && reply.messages.length === 2 && reply.messages[0].text === '房间里的第一条消息')

// 非房主的 history 请求被忽略（不回发）
const asked2 = sent.length
await bridge.admitInbound(room, { id: 'hr-2', kind: 'history-request', from: { id: 'peer-1', name: '组员' } }, 'peer-1')
check('non-owner does not reply history', sent.length === asked2)

bridge.dispose()
console.log(`RESULT: ${ok}/10`)
process.exit(ok === 10 ? 0 : 1)
