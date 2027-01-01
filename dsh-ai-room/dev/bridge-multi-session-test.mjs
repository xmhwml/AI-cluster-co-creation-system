/** 桩测试：多对话会话桥 —— 房间工作区里所有对话都跟进广播；每个对话是一条独立房间聊天线程，入站消息按 threadId 注入对应对话。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'

const lib = async n => await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', n)).href)
const { SessionBridge } = await lib('session-bridge.js')

const root = nodePath.join(nodeOs.tmpdir(), 'air-bridge-test-' + Date.now())
nodeFs.mkdirSync(root, { recursive: true })

// 每个 session 一个事件队列控制器
const streams = new Map()
const prompts = []
const states = new Set(['s1', 's2', 's3'])
const workspace = { id: 'ws-test', sessionIds: ['s1', 's2'] }

const ctx = {
  logger: () => ({ info: () => {}, warn: (...a) => console.log('[warn]', ...a), error: (...a) => console.log('[error]', ...a) }),
  workspaceRegistry: { get: id => (id === workspace.id ? { ...workspace, sessionIds: [...workspace.sessionIds], attachSession: async () => {} } : undefined) },
  sessionController: {
    state: async ({ sessionId }) => { if (!states.has(sessionId)) throw new Error('no session'); return {} },
    create: async () => { throw new Error('should not create') },
    rename: async () => ({}),
    prompt: async (req) => { prompts.push(req); return {} },
    follow: (req, signal) => {
      const id = req.address.sessionId
      let push
      const queue = []
      const stream = (async function* () {
        while (!signal.aborted) {
          if (queue.length) { yield queue.shift(); continue }
          await new Promise(r => setTimeout(r, 15))
        }
      })()
      streams.set(id, {
        emit: frame => queue.push(frame),
        stop: () => { /* aborted via signal */ },
      })
      return stream
    },
  },
}

const broadcasts = []
const hub = {
  memberId: 'm-test', machine: 'testbox', selfQuota: '10 CNY',
  listRooms: () => [room], roomSessionIds: r => {
    const ids = new Set(r.workspaceId ? (ctx.workspaceRegistry.get(r.workspaceId)?.sessionIds || []) : [])
    if (r.sessionId) ids.add(r.sessionId)
    return [...ids]
  },
  ingest: (r, msg) => ({ ...msg, seq: ++r.seq }),
  broadcast: (r, msg, send) => { const stored = hub.ingest(r, msg); broadcasts.push(stored); if (send) send(r, stored); return stored },
  save: () => {},
  log: ctx.logger(),
}
const room = {
  id: 'room-test', folder: root, workspaceId: 'ws-test', sessionId: 's1', seq: 0, ring: [], historyBySession: {},
  ownerId: 'm-other', approvedMembers: new Set(['m-other']), approved: true, kicked: false, pendingMembers: new Map(),
  members: new Map(), toggles: () => ({ wake: 'all', bearToken: 'all', allowPeerRead: 'none', readScope: 'workspace' }),
  setMemberState: () => true,
}

const bridge = new SessionBridge(ctx, hub, { fallbackForPeer: false }, () => {})
await bridge.bindRoom(room)
await new Promise(r => setTimeout(r, 100))

let ok = 0
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (cond) ok += 1 }
check('followed s1 and s2', streams.has('s1') && streams.has('s2'))
check('each room conversation gets its own thread metadata', !!(room.threads && room.threads.s1 && room.threads.s2 && room.threads.s1.id === 's1' && room.threads.s2.id === 's2') && broadcasts.some(b => b.kind === 'threads' && Array.isArray(b.threads) && b.threads.some(t => t.id === 's2')), JSON.stringify(room.threads))

const ev = (text) => ({ type: 'event', event: { type: 'user/message', data: [{ type: 'text', text }] } })
streams.get('s2').emit(ev('来自第二个对话的用户消息'))
await new Promise(r => setTimeout(r, 200))
check('s2 user message broadcast to room', broadcasts.some(b => b.kind === 'chat' && b.text === '来自第二个对话的用户消息' && b.from?.kind === 'user' && b.from?.conv === 's2'))
check('s2 messages carry s2 threadId', broadcasts.some(b => b.kind === 'chat' && b.text === '来自第二个对话的用户消息' && b.threadId === 's2' && b.from?.conv === 's2'))

streams.get('s2').emit({ type: 'event', event: { type: 'assistant/message', data: [{ type: 'text', text: '第二个对话 AI 的回复' }] } })
await new Promise(r => setTimeout(r, 200))
check('s2 AI reply broadcast to room', broadcasts.some(b => b.kind === 'chat' && b.text === '第二个对话 AI 的回复' && b.from?.kind === 'ai'))

// 房间入站消息只注入主对话 s1
await bridge.admitInbound(room, { id: 'in-1', kind: 'chat', wake: ['m-test'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '对方消息' })
await new Promise(r => setTimeout(r, 100))
check('room message prompts only primary s1', prompts.length === 1 && prompts[0].sessionId === 's1' && prompts[0].content[0].text.includes('对方消息'))
// 带 threadId 的房间消息回到对应对话（独立房间聊天线程）
await bridge.admitInbound(room, { id: 'in-thread-2', kind: 'chat', wake: ['m-test'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, threadId: 's2', threadTitle: '第二对话', text: '发给第二个对话的消息' })
await new Promise(r => setTimeout(r, 100))
check('threaded room message routes to matching conversation s2', prompts.length === 2 && prompts[1].sessionId === 's2' && prompts[1].content[0].text.includes('发给第二个对话的消息'), JSON.stringify(prompts.map(p => p.sessionId)))

// 新对话 s3 出现在工作区后，定时同步能自动发现
workspace.sessionIds.push('s3')
bridge.syncAllRooms()
await new Promise(r => setTimeout(r, 100))
check('new session s3 auto-followed by scan', streams.has('s3'))

// 注入回环防护：prompt 产生的 user/message 不广播回房间
const injectedText = prompts[0].content[0].text
streams.get('s1').emit(ev(injectedText))
await new Promise(r => setTimeout(r, 150))
check('injected room text not echoed back', !broadcasts.some(b => b.text === injectedText))

// 对方 AI 的输出不单独注入（不进 DSH 对话右侧气泡），先暂存；下一条对方用户消息带上前文
await bridge.admitInbound(room, { id: 'in-ai-1', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'ai', side: 'remote' }, text: '对方 AI 的输出' })
await new Promise(r => setTimeout(r, 100))
check('peer AI output is queued, not prompted immediately', !prompts.some(p => p.content[0].text.includes('对方 AI 的输出')))

await bridge.admitInbound(room, { id: 'in-user-2', kind: 'chat', wake: ['m-test'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '对方的正式请求' })
await new Promise(r => setTimeout(r, 100))
const userInjectedText = prompts[prompts.length - 1].content[0].text
check('next peer user prompt includes queued peer AI context', userInjectedText.includes('对方 AI 的输出') && userInjectedText.includes('对方的正式请求'), userInjectedText.slice(0, 160))
streams.get('s1').emit(ev(userInjectedText))
await new Promise(r => setTimeout(r, 100))
streams.get('s1').emit({ type: 'event', event: { type: 'assistant/message', data: [{ type: 'text', text: '对对方请求的正式回答' }] } })
await new Promise(r => setTimeout(r, 150))
check('answer to peer-user request IS broadcast', broadcasts.some(b => b.text === '对对方请求的正式回答'))

bridge.dispose()
console.log(`RESULT: ${ok}/12`)
process.exit(ok === 12 ? 0 : 1)
