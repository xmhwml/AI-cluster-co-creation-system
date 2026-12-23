/** 桩测试：房间历史同步（不再自动注入 AI 上下文）、交接单专用动作已移除、当前对话记录读取。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'

const { SessionBridge } = await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', 'session-bridge.js')).href)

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
const fakeEvents = [
  { type: 'event', event: { type: 'user/message', seq: 1, time: 1797830000000, data: { content: [{ type: 'text', text: '我自己的用户消息' }] } } },
  { type: 'event', event: { type: 'assistant/message', seq: 2, time: 1797830001000, data: { message: { content: [{ type: 'reasoning', text: '我自己的思考过程' }, { type: 'text', text: '我自己的 AI 回复' }] }, stream: [{ chunk: { type: 'text', text: '我自己的 AI 回复' } }] } } },
  { type: 'event', event: { type: 'user/message', seq: 3, time: 1797830002000, data: { content: [{ type: 'text', text: '【房间 666666】来自对方（组员）：\n对方的请求' }] } } },
  { type: 'event', event: { type: 'user/message', seq: 4, time: 1797830003000, data: { content: [{ type: 'text', text: '【房间 666666 对话记录】以下是本房间此前的对话（旧版注入，不应显示）' }] } } },
  { type: 'event', event: { type: 'user/message', seq: 5, time: 1797830004000, data: { content: [{ type: 'text', text: '【灵犀交接】请把当前对话的进展整理成一份交接单' }] } } },
]
const ctx = {
  logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
  sessionController: {
    prompt: async req => { prompts.push(req); return { accepted: true } },
    follow: (req, signal) => (async function* () { while (!signal.aborted) await new Promise(r => setTimeout(r, 20)) })(),
    state: async () => ({}),
    create: async () => ({ sessionId: 's-new' }),
    rename: async () => ({ title: '' }),
    events: async () => ({ records: fakeEvents, hasMore: true }),
  },
}
const makeRoom = (id, ownerId) => ({
  id, folder: root, ring: [], sessionId: 'sess-1', historyBySession: {}, seq: 3,
  ownerId, approved: true, kicked: false, approvedMembers: new Set([ownerId, 'me', 'peer-1']), pendingMembers: new Map(),
  members: new Map([['peer-1', { id: 'peer-1', name: '组员' }]]), setMemberState: () => true, toggles: () => ({ wake: 'none', bearToken: 'none', allowPeerRead: 'none', readScope: 'workspace' }),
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
let total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }

// 1) 收到房主回发的历史记录 → 写入本地日志，但不注入 AI 上下文、不自动载入
await bridge.admitInbound(room, { id: 'hist-1', kind: 'history', messages: [{ id: 'm-a', ts: Date.now(), kind: 'chat', from: { id: 'owner-1', name: '房主', kind: 'user' }, text: '历史A' }] }, 'owner-1')
check('history control ingests messages', ingested.some(m => m.id === 'm-a'))
check('history sync does NOT auto-inject into AI', prompts.length === 0, JSON.stringify(prompts.map(p => p.content?.[0]?.text?.slice(0, 40))))

// 2) 房主侧处理成员的 history-request → 回发最近对话
const ownerRoom = makeRoom('888888', 'me')
const asked = sent.length
await bridge.admitInbound(ownerRoom, { id: 'hr-1', kind: 'history-request', from: { id: 'peer-1', name: '组员', kind: 'owner' } }, 'peer-1')
const reply = sent[asked]
check('owner replies history on request', reply?.kind === 'history' && Array.isArray(reply.messages) && reply.messages.length === 2 && reply.messages[0].text === '房间里的第一条消息', JSON.stringify(reply))

// 3) 非房主的 history 请求被忽略（不回发）
const asked2 = sent.length
await bridge.admitInbound(room, { id: 'hr-2', kind: 'history-request', from: { id: 'peer-1', name: '组员' } }, 'peer-1')
check('non-owner does not reply history', sent.length === asked2)

// 4) 交接单的专用插件动作已移除：改为用户直接让 AI 用普通文件工具写/读
check('bridge.handover action is removed', typeof bridge.handover === 'undefined')

// 6) 读取当前对话记录：只包含这个对话自己的消息/对方注入，过滤旧版历史注入，显示交接单提示为系统备注
const chat = await bridge.readSessionChat(room, 'sess-1', { max: 50 })
const texts = chat.messages.map(m => m.text)
check('readSessionChat returns local user + AI + peer injection',
  texts.includes('我自己的用户消息') && texts.includes('我自己的 AI 回复') && texts.includes('对方的请求'),
  JSON.stringify(texts))
check('readSessionChat hides legacy history injection', !texts.some(t => t.includes('旧版注入')), JSON.stringify(texts))
check('readSessionChat returns the AI thinking separately from its answer', chat.messages.some(m => m.text === '我自己的 AI 回复' && m.thinking === '我自己的思考过程') && !texts.some(t => t.includes('我自己的思考过程')), JSON.stringify(chat.messages))
check('readSessionChat marks handover prompt as a note', chat.messages.some(m => m.from?.kind === 'system' && m.text.includes('交接单')), JSON.stringify(chat.messages))
check('readSessionChat flags hasMore and returns oldestSeq', chat.hasMore === true && chat.oldestSeq === 1, JSON.stringify({ hasMore: chat.hasMore, oldestSeq: chat.oldestSeq }))

bridge.dispose()
console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
