/** 桩测试：多对话会话桥 —— 房间工作区里所有对话都跟进广播，房间消息只注入主对话。 */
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
  members: new Map(), toggles: () => ({ fallback: false, allowPeerRead: false }),
  setMemberState: () => true,
}

const bridge = new SessionBridge(ctx, hub, { fallbackForPeer: false }, () => {})
await bridge.bindRoom(room)
await new Promise(r => setTimeout(r, 100))

let ok = 0
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (cond) ok += 1 }
check('followed s1 and s2', streams.has('s1') && streams.has('s2'))

const ev = (text) => ({ type: 'event', event: { type: 'user/message', data: [{ type: 'text', text }] } })
streams.get('s2').emit(ev('来自第二个对话的用户消息'))
await new Promise(r => setTimeout(r, 200))
check('s2 user message broadcast to room', broadcasts.some(b => b.kind === 'chat' && b.text === '来自第二个对话的用户消息' && b.from?.kind === 'user' && b.from?.conv === 's2'))

streams.get('s2').emit({ type: 'event', event: { type: 'assistant/message', data: [{ type: 'text', text: '第二个对话 AI 的回复' }] } })
await new Promise(r => setTimeout(r, 200))
check('s2 AI reply broadcast to room', broadcasts.some(b => b.kind === 'chat' && b.text === '第二个对话 AI 的回复' && b.from?.kind === 'ai'))

// 房间入站消息只注入主对话 s1
await bridge.admitInbound(room, { id: 'in-1', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '对方消息' })
await new Promise(r => setTimeout(r, 100))
check('room message prompts only primary s1', prompts.length === 1 && prompts[0].sessionId === 's1' && prompts[0].content[0].text.includes('对方消息'))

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

// 防双机 AI 接龙：对方 AI 的输出注入后，本机 AI 的反应不广播；对方用户说话后恢复广播
await bridge.admitInbound(room, { id: 'in-ai-1', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'ai', side: 'remote' }, text: '对方 AI 的输出' })
await new Promise(r => setTimeout(r, 100))
const aiInjectedText = prompts[prompts.length - 1].content[0].text
streams.get('s1').emit(ev(aiInjectedText))
await new Promise(r => setTimeout(r, 100))
streams.get('s1').emit({ type: 'event', event: { type: 'assistant/message', data: [{ type: 'text', text: '我对对方AI输出的反应' }] } })
await new Promise(r => setTimeout(r, 150))
check('reaction to peer-AI output is NOT broadcast (anti-loop)', !broadcasts.some(b => b.text === '我对对方AI输出的反应'))

await bridge.admitInbound(room, { id: 'in-user-2', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '对方的正式请求' })
await new Promise(r => setTimeout(r, 100))
const userInjectedText = prompts[prompts.length - 1].content[0].text
streams.get('s1').emit(ev(userInjectedText))
await new Promise(r => setTimeout(r, 100))
streams.get('s1').emit({ type: 'event', event: { type: 'assistant/message', data: [{ type: 'text', text: '对对方请求的正式回答' }] } })
await new Promise(r => setTimeout(r, 150))
check('answer to peer-user request IS broadcast', broadcasts.some(b => b.text === '对对方请求的正式回答'))

bridge.dispose()
console.log(`RESULT: ${ok}/8`)
process.exit(ok === 8 ? 0 : 1)
