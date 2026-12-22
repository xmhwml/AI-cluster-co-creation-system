/** 行为修复回归：assistant 文本不重复、对等读取仅限共享工作区、额度用尽暂停注入并在恢复后补注入。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'

const lib = async n => await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', n)).href)
const { assistantTextOf } = await lib('util.js')
const { handlePeerRequest, resolveAllowed } = await lib('peer-files.js')
const { SessionBridge } = await lib('session-bridge.js')
const { Room, RoomHub } = await lib('room-core.js')

let ok = 0
let total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }

// 1) assistant/message 的 message 与 stream 各有一份文本：只取 message，不能拼两遍
const doubleEvent = {
  message: { role: 'assistant', content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '你好，我是回复' }] },
  stream: [{ chunk: { type: 'text', text: '你好，我是回复' } }],
  turn: 1, step: 1,
}
check('assistantTextOf does not duplicate message+stream', assistantTextOf(doubleEvent) === '你好，我是回复', assistantTextOf(doubleEvent))
check('assistantTextOf falls back to plain payload', assistantTextOf([{ type: 'text', text: '旧结构' }]) === '旧结构')

// 2) 对等文件读取：即使配置了 peerReadRoots 也只能读房间共享文件夹
const root = nodePath.join(nodeOs.tmpdir(), 'air-fix-test-' + Date.now())
const roomFolder = nodePath.join(root, 'room')
const outside = nodePath.join(root, 'outside.txt')
nodeFs.mkdirSync(nodePath.join(roomFolder, 'sub'), { recursive: true })
nodeFs.writeFileSync(nodePath.join(roomFolder, 'sub', 'a.txt'), 'inside')
nodeFs.writeFileSync(outside, 'secret')
const room = { folder: roomFolder, toggles: () => ({ allowPeerRead: true }) }
const config = { peerReadRoots: [root] }
const list = handlePeerRequest(room, config, 'm-me', { mode: 'list', path: '' })
check('peer root listing is only the shared folder', list.ok && list.roots.length === 1 && nodePath.resolve(list.roots[0]) === nodePath.resolve(roomFolder), JSON.stringify(list.roots))
check('peer can read inside shared folder', resolveAllowed(room, config, 'sub/a.txt') === nodePath.join(roomFolder, 'sub', 'a.txt'))
check('peer cannot resolve parent escape', resolveAllowed(room, config, '../outside.txt') === undefined)
check('peer cannot resolve configured extra root', resolveAllowed(room, config, outside) === undefined)
const denied = handlePeerRequest(room, config, 'm-me', { mode: 'read', path: '../outside.txt' })
check('peer request outside shared folder denied', denied.ok === false, JSON.stringify(denied))

// 3) 额度用尽：暂停注入；收到成功回复后恢复并补注入
const streams = new Map()
const prompts = []
const room2 = {
  id: 'room-q', folder: roomFolder, workspaceId: 'ws-q', sessionId: 's1', seq: 0, ring: [], historyBySession: {},
  ownerId: 'm-other', approvedMembers: new Set(['m-other']), approved: true, kicked: false, pendingMembers: new Map(),
  members: new Map(), toggles: () => ({ fallback: false, allowPeerRead: false }), setMemberState: () => true,
}
const ctx = {
  logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
  workspaceRegistry: { get: () => undefined },
  sessionController: {
    state: async () => ({}), create: async () => { throw new Error('no') }, rename: async () => ({}),
    prompt: async (req) => { prompts.push(req); return {} },
    events: async (req) => {
      if (req.address.sessionId !== 's-src') throw new Error('no such session')
      return { records: [
        { type: 'event', event: { type: 'user/message', data: [{ type: 'text', text: '源对话用户的话' }] } },
        { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '源对话AI的回答' }] }, stream: [{ chunk: { type: 'text', text: '源对话AI的回答' } }] } } },
      ] }
    },
    follow: (req, signal) => {
      let push
      const queue = []
      const stream = (async function* () {
        while (!signal.aborted) {
          if (queue.length) { yield queue.shift(); continue }
          await new Promise(r => setTimeout(r, 10))
        }
      })()
      streams.set(req.address.sessionId, { emit: frame => queue.push(frame) })
      return stream
    },
  },
}
const broadcasts = []
const hub = {
  memberId: 'm-me', machine: 'box', memberName: '我', selfQuota: '10 CNY',
  listRooms: () => [room2], roomSessionIds: r => [r.sessionId],
  ingest: (r, msg) => ({ ...msg, seq: ++r.seq }),
  broadcast: (r, msg, send) => { const stored = hub.ingest(r, msg); broadcasts.push(stored); return stored },
  save: () => {},
}
const bridge = new SessionBridge(ctx, hub, { fallbackForPeer: false }, () => {})
await bridge.bindRoom(room2)
await new Promise(r => setTimeout(r, 60))

const qu = { type: 'event', event: { type: 'assistant/attempt', data: { turn: 1, step: 1, stream: [{ chunk: { type: 'finish', reason: { kind: 'error', failure: { code: 'PI_AI_ERROR', status: 422, message: '学校模型 12h 额度已用完；ExceededBudget: Key over 12h budget' } } } }] } } }
streams.get('s1').emit(qu)
await new Promise(r => setTimeout(r, 80))
check('quota error detected -> localQuotaOk false + quota broadcast', room2.localQuotaOk === false && broadcasts.some(b => b.kind === 'quota' && b.ok === false))
const before = prompts.length
await bridge.admitInbound(room2, { id: 'q-in-1', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '额度用尽时的房间消息' })
await new Promise(r => setTimeout(r, 80))
check('room message is NOT prompted while quota exhausted', prompts.length === before && Array.isArray(room2._deferredPrompts) && room2._deferredPrompts.length === 1)
streams.get('s1').emit({ type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '恢复后的本地回复' }] }, stream: [{ chunk: { type: 'text', text: '恢复后的本地回复' } }] } } })
await new Promise(r => setTimeout(r, 150))
check('successful assistant message restores quota and flushes deferred prompt', room2.localQuotaOk === true && prompts.length === before + 1 && prompts[prompts.length - 1].content[0].text.includes('额度用尽时的房间消息'))
check('assistant reply broadcast exactly once (not duplicated)', broadcasts.filter(b => b.from?.kind === 'ai' && b.text === '恢复后的本地回复').length === 1)

// 3b) 自动回复默认关闭；关闭时对方消息只同步不唤醒本机 AI
const toggleRoom = new Room('room-toggles', 'k', roomFolder, {})
check('autoReplyPeer defaults off; config can opt in', toggleRoom.toggles({ fallbackForPeer: false, autoReplyForPeer: false }).autoReplyPeer === false && toggleRoom.toggles({ autoReplyForPeer: true }).autoReplyPeer === true)
room2.toggles = () => ({ fallback: false, allowPeerRead: false, autoReplyPeer: false })
const beforeNoAuto = prompts.length
await bridge.admitInbound(room2, { id: 'q-in-2', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '关闭自动回复时的房间消息' })
await new Promise(r => setTimeout(r, 60))
check('autoReplyPeer=false does not prompt the local AI', prompts.length === beforeNoAuto, JSON.stringify({ before: beforeNoAuto, after: prompts.length }))
room2.toggles = () => ({ fallback: false, allowPeerRead: false, autoReplyPeer: true })
await bridge.admitInbound(room2, { id: 'q-in-3', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '开启自动回复时的房间消息' })
await new Promise(r => setTimeout(r, 80))
check('autoReplyPeer=true prompts the local AI again', prompts.length === beforeNoAuto + 1 && prompts[prompts.length - 1].content[0].text.includes('开启自动回复时的房间消息'), JSON.stringify(prompts.slice(-1)))

const imported = await bridge.importConversation(room2, 's-src', 's1')
const importText = prompts[prompts.length - 1].content[0].text
check('importConversation injects source history into target session', imported.imported === 2 && prompts[prompts.length - 1].sessionId === 's1' && importText.includes('源对话用户的话') && importText.includes('源对话AI的回答'), JSON.stringify(imported))
let rejected = false
try { await bridge.importConversation(room2, 's-src', 'session-not-in-room') } catch { rejected = true }
check('importConversation rejects target outside room workspace', rejected)

// 房间对话列表与左侧工作区同步：隐藏已归档对话
const hubTest = new RoomHub({ logger: () => ({ info() {}, warn() {}, error() {} }) }, { roomsRoot: root })
hubTest.ctx.workspaceRegistry = { archivedSessionIds: ['s-arch'], get: () => ({ sessionIds: ['s-arch', 's-live'] }) }
check('roomSessionIds mirrors workspace and hides archived conversations', JSON.stringify(hubTest.roomSessionIds({ id: 'r', workspaceId: 'w', sessionId: 's-arch' })) === JSON.stringify(['s-live']))

// 不再自动新建对话：工作区为空时房间主对话保持为空
let autoCreateCalls = 0
const ctx2 = {
  logger: () => ({ info() {}, warn() {}, error() {} }),
  workspaceRegistry: { get: () => ({ sessionIds: [] }), archivedSessionIds: [] },
  sessionController: {
    state: async () => ({}),
    create: async () => { autoCreateCalls += 1; return { sessionId: 'auto' } },
    list: async () => ({ items: [] }),
    prompt: async () => ({}),
    follow: () => { throw new Error('no sessions should be followed') },
  },
}
const emptyRoom = {
  id: 'room-empty', folder: roomFolder, workspaceId: 'ws-empty', sessionId: 's-external', seq: 0, ring: [], historyBySession: {},
  ownerId: 'm-other', approvedMembers: new Set(['m-other']), approved: true, kicked: false, pendingMembers: new Map(),
  members: new Map(), toggles: () => ({ fallback: false, allowPeerRead: false }), setMemberState: () => true,
}
const hub2 = {
  memberId: 'm-me', machine: 'box', memberName: '我', selfQuota: '10 CNY',
  listRooms: () => [emptyRoom], roomSessionIds: r => [], ingest: (r, msg) => msg,
  broadcast: (r, msg) => msg, save: () => {},
}
const bridge2 = new SessionBridge(ctx2, hub2, { fallbackForPeer: false }, () => {})
await bridge2.bindRoom(emptyRoom)
check('bindRoom does not auto-create conversations when workspace is empty', emptyRoom.sessionId === null && autoCreateCalls === 0, JSON.stringify({ main: emptyRoom.sessionId, autoCreateCalls }))
bridge2.dispose()

bridge.dispose()
console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
