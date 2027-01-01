/** 行为修复回归：assistant 文本不重复、对等读取仅限共享工作区、额度用尽暂停注入并在恢复后补注入。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'

const lib = async n => await import(pathToFileURL(nodePath.join('D:\\', '插件', 'dsh-ai-room', 'lib', n)).href)
const { assistantTextOf, assistantThinkingOf } = await lib('util.js')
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
check('assistantThinkingOf extracts reasoning block, not answer text', assistantThinkingOf(doubleEvent) === '思考' && !assistantThinkingOf(doubleEvent).includes('你好'), assistantThinkingOf(doubleEvent))

// 2) 对等文件读取：按「允许读文件」选择器授权；默认仅共享工作区，可选整台电脑
const root = nodePath.join(nodeOs.tmpdir(), 'air-fix-test-' + Date.now())
const roomFolder = nodePath.join(root, 'room')
const outside = nodePath.join(root, 'outside.txt')
nodeFs.mkdirSync(nodePath.join(roomFolder, 'sub'), { recursive: true })
nodeFs.writeFileSync(nodePath.join(roomFolder, 'sub', 'a.txt'), 'inside')
nodeFs.writeFileSync(outside, 'secret')
const room = { folder: roomFolder, toggles: () => ({ allowPeerRead: 'members:m-peer', readScope: 'workspace' }) }
const config = { peerReadRoots: [root] }
const list = handlePeerRequest(room, config, 'm-me', { mode: 'list', path: '' }, 'm-peer')
check('peer root listing is only the shared folder', list.ok && list.roots.length === 1 && nodePath.resolve(list.roots[0]) === nodePath.resolve(roomFolder), JSON.stringify(list.roots))
check('peer can read inside shared folder', resolveAllowed(room, config, 'sub/a.txt') === nodePath.join(roomFolder, 'sub', 'a.txt'))
check('peer cannot resolve parent escape', resolveAllowed(room, config, '../outside.txt') === undefined)
check('peer cannot resolve configured extra root', resolveAllowed(room, config, outside) === undefined)
const denied = handlePeerRequest(room, config, 'm-me', { mode: 'read', path: '../outside.txt' }, 'm-peer')
check('peer request outside shared folder denied', denied.ok === false, JSON.stringify(denied))
const stranger = handlePeerRequest(room, config, 'm-me', { mode: 'list', path: '' }, 'm-stranger')
check('peer not selected by allowPeerRead is denied', stranger.ok === false, JSON.stringify(stranger))
const rejectedPeer = handlePeerRequest(room, config, 'm-me', { mode: 'list', path: '' }, 'm-other')
check('members selector only allows the chosen peer', rejectedPeer.ok === false, JSON.stringify(rejectedPeer))
const multiRoom = { folder: roomFolder, toggles: () => ({ allowPeerRead: 'members:m-peer,m-other', readScope: 'workspace' }) }
check('multi-select allows every chosen user', handlePeerRequest(multiRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-peer').ok === true && handlePeerRequest(multiRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-other').ok === true && handlePeerRequest(multiRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-stranger').ok === false)
const legacyRoom = { folder: roomFolder, toggles: () => ({ allowPeerRead: 'member:m-peer', readScope: 'workspace' }) }
check('legacy single-member selector still works', handlePeerRequest(legacyRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-peer').ok === true && handlePeerRequest(legacyRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-other').ok === false)
const computerRoom = { folder: roomFolder, toggles: () => ({ allowPeerRead: 'all', readScope: 'computer' }) }
check('computer scope resolves absolute paths outside shared folder', resolveAllowed(computerRoom, config, outside, { scope: 'computer' }) === nodePath.resolve(outside))
const outsideRead = handlePeerRequest(computerRoom, config, 'm-me', { mode: 'read', path: outside }, 'm-peer')
check('computer scope allows reading any file on the machine', outsideRead.ok === true && Buffer.from(outsideRead.dataBase64, 'base64').toString('utf8') === 'secret', JSON.stringify({ ok: outsideRead.ok, error: outsideRead.error }))
const rootsList = handlePeerRequest(computerRoom, config, 'm-me', { mode: 'list', path: '' }, 'm-peer')
check('computer scope lists computer roots', rootsList.ok === true && Array.isArray(rootsList.roots) && rootsList.roots.length >= 1, JSON.stringify(rootsList))

// 3) 额度用尽：暂停注入；收到成功回复后恢复并补注入
const streams = new Map()
const prompts = []
const room2 = {
  id: 'room-q', folder: roomFolder, workspaceId: 'ws-q', sessionId: 's1', seq: 0, ring: [], historyBySession: {},
  ownerId: 'm-other', approvedMembers: new Set(['m-other']), approved: true, kicked: false, pendingMembers: new Map(),
  members: new Map(), toggles: () => ({ wake: 'all', allowPeerRead: 'none', readScope: 'workspace' }), setMemberState: () => true,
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
await bridge.admitInbound(room2, { id: 'q-in-1', kind: 'chat', wake: ['m-me'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '额度用尽时的房间消息' })
await new Promise(r => setTimeout(r, 80))
check('room message is NOT prompted while quota exhausted', prompts.length === before && Array.isArray(room2._deferredPrompts) && room2._deferredPrompts.length === 1)
streams.get('s1').emit({ type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: '恢复前的思考' }, { type: 'text', text: '恢复后的本地回复' }] }, stream: [{ chunk: { type: 'text', text: '恢复后的本地回复' } }] } } })
await new Promise(r => setTimeout(r, 150))
check('successful assistant message restores quota and flushes deferred prompt', room2.localQuotaOk === true && prompts.length === before + 1 && prompts[prompts.length - 1].content[0].text.includes('额度用尽时的房间消息'))
check('assistant reply broadcast exactly once (not duplicated)', broadcasts.filter(b => b.from?.kind === 'ai' && b.text === '恢复后的本地回复').length === 1)
check('assistant reply broadcast carries its thinking', broadcasts.some(b => b.from?.kind === 'ai' && b.text === '恢复后的本地回复' && b.thinking === '恢复前的思考'), JSON.stringify(broadcasts.slice(-3)))

// 3b) 命令唤醒：无 wake 不唤醒；发送方 wake 选中本机就注入（不再有接收方「承担token」门控）；对方 AI 输出只缓存上下文
const toggleRoom = new Room('room-toggles', 'k', roomFolder, {})
check('wake defaults to none; config selects all; bearToken no longer exposed', toggleRoom.toggles({}).wake === 'none' && toggleRoom.toggles({}).bearToken === undefined && toggleRoom.toggles({ wakeForPeer: 'all' }).wake === 'all' && toggleRoom.toggles({ wakeForPeer: 'all', bearTokenForPeer: 'all' }).bearToken === undefined, JSON.stringify(toggleRoom.toggles({})))
const migrated = new Room('room-migrate', 'k', roomFolder, { localToggles: { allowPeerRead: true, fallback: true, autoReplyPeer: true } })
check('old boolean switches migrate to selectors (legacy bearToken dropped)', migrated.toggles({}).allowPeerRead === 'all' && migrated.toggles({}).bearToken === undefined && migrated.toggles({}).wake === 'all', JSON.stringify(migrated.toggles({})))
room2.toggles = () => ({ wake: 'none', allowPeerRead: 'none', readScope: 'workspace' })
const beforeNoAuto = prompts.length
await bridge.admitInbound(room2, { id: 'q-in-2', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '没有唤醒请求的消息' })
await new Promise(r => setTimeout(r, 60))
check('message without wake does not prompt the local AI', prompts.length === beforeNoAuto, JSON.stringify({ before: beforeNoAuto, after: prompts.length }))
// 接收方本机 wake=none（旧版 bearToken 也不存在）仍会被发送方选中的唤醒叫醒
await bridge.admitInbound(room2, { id: 'q-in-3', kind: 'chat', wake: ['m-me'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '发送方唤醒AI选中的消息' })
await new Promise(r => setTimeout(r, 80))
check('sender wake alone prompts the local AI (no receiver consent gate)', prompts.length === beforeNoAuto + 1 && prompts[prompts.length - 1].content[0].text.includes('发送方唤醒AI选中的消息'), JSON.stringify(prompts.slice(-1)))
await bridge.admitInbound(room2, { id: 'q-in-5', kind: 'chat', from: { id: 'm-other', name: '对方', kind: 'ai', side: 'remote' }, text: '对方 AI 的回答' })
await new Promise(r => setTimeout(r, 60))
check('peer AI output is cached as context, not prompted', prompts.length === beforeNoAuto + 1 && Array.isArray(room2._peerAiContext) && room2._peerAiContext.some(x => x.includes('对方 AI 的回答')), JSON.stringify(room2._peerAiContext))
room2._deferredPrompts = []
await bridge.admitInbound(room2, { id: 'q-in-6', kind: 'chat', wake: ['m-me'], from: { id: 'm-other', name: '对方', kind: 'user', side: 'remote' }, text: '带上下文的唤醒消息' })
await new Promise(r => setTimeout(r, 80))
check('wake message carries peer AI context', prompts.length === beforeNoAuto + 2 && prompts[prompts.length - 1].content[0].text.includes('对方 AI 的回答') && prompts[prompts.length - 1].content[0].text.includes('带上下文的唤醒消息'), JSON.stringify(prompts.slice(-1)))

// 3c) 唤醒目标解析
const wakeRoom = new Room('room-wake', 'k', roomFolder, {})
wakeRoom.members.set('m-me', { id: 'm-me', name: '我', side: 'local' })
wakeRoom.members.set('m-a', { id: 'm-a', name: 'A', side: 'remote' })
wakeRoom.members.set('m-b', { id: 'm-b', name: 'B', side: 'remote' })
const wakeHub = { memberId: 'm-me' }
const wakeBridge = new SessionBridge({ logger: () => ({ info() {}, warn() {}, error() {} }) }, wakeHub, {}, () => {})
wakeRoom.localToggles = { wake: 'none' }
check('wake=none resolves to no targets', wakeBridge.wakeTargets(wakeRoom).length === 0)
wakeRoom.localToggles = { wake: 'others' }
check('legacy wake=others resolves to all peers', JSON.stringify(wakeBridge.wakeTargets(wakeRoom).sort()) === JSON.stringify(['m-a', 'm-b']))
wakeRoom.localToggles = { wake: 'all' }
check('wake=all resolves to all peers', JSON.stringify(wakeBridge.wakeTargets(wakeRoom).sort()) === JSON.stringify(['m-a', 'm-b']))
wakeRoom.localToggles = { wake: 'members:m-b' }
check('wake=members resolves to that one peer', JSON.stringify(wakeBridge.wakeTargets(wakeRoom)) === JSON.stringify(['m-b']))
wakeRoom.localToggles = { wake: 'members:m-a,m-b' }
check('wake=members with several ids resolves to all of them', JSON.stringify(wakeBridge.wakeTargets(wakeRoom).sort()) === JSON.stringify(['m-a', 'm-b']))
wakeRoom.localToggles = { wake: 'members:m-a,m-missing' }
check('wake=members ignores ids that are not in the room', JSON.stringify(wakeBridge.wakeTargets(wakeRoom)) === JSON.stringify(['m-a']))
wakeRoom.localToggles = { wake: 'member:m-b' }
check('legacy wake=member still resolves', JSON.stringify(wakeBridge.wakeTargets(wakeRoom)) === JSON.stringify(['m-b']))
const multiToggle = new Room('room-multi', 'k', roomFolder, {})
const togglesAfter = multiToggle.setToggle('wake', 'members:m-a,m-b', {}, 'm-me')
check('setToggle stores multi-select members', togglesAfter.wake === 'members:m-a,m-b', JSON.stringify(togglesAfter))
check('setToggle reduces an empty selection to none', multiToggle.setToggle('wake', 'members:', {}, 'm-me').wake === 'none')
const beforeLegacy = multiToggle.toggles({})
const afterLegacy = multiToggle.setToggle('bearToken', 'none', {}, 'm-me')
check('legacy bearToken toggle is accepted as a no-op', afterLegacy.wake === beforeLegacy.wake && afterLegacy.bearToken === undefined && multiToggle.localToggles?.bearToken === undefined, JSON.stringify({ beforeLegacy, afterLegacy, localToggles: multiToggle.localToggles }))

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
// 房间日志偶发不可读时，readChats 应回退到上次成功解析的缓存，避免“有时房间对话记录不显示”
const chatCacheDir = nodePath.join(root, 'chat-cache-room')
nodeFs.mkdirSync(chatCacheDir, { recursive: true })
const chatCacheLog = nodePath.join(chatCacheDir, 'room-log.jsonl')
nodeFs.writeFileSync(chatCacheLog, JSON.stringify({ id: 'cache-1', seq: 1, ts: Date.now(), from: { id: 'u1', name: '房主', kind: 'user' }, kind: 'chat', text: '缓存里的房间消息' }) + '\n', 'utf8')
const cacheRoom = { folder: chatCacheDir, ring: [] }
const firstChatRead = hubTest.readChats(cacheRoom, 10)
nodeFs.rmSync(chatCacheLog, { force: true })
const secondChatRead = hubTest.readChats(cacheRoom, 10)
check('readChats falls back to cached chats when room-log is unreadable', firstChatRead.length === 1 && secondChatRead.some(m => m.text === '缓存里的房间消息'), JSON.stringify(secondChatRead))
// 每个对话是一条独立房间聊天：按 threadId 过滤，旧消息按 from.conv 归类，没有 conv 的进大厅；主对话兼容旧大厅消息
const threadDir = nodePath.join(root, 'thread-room')
nodeFs.mkdirSync(threadDir, { recursive: true })
nodeFs.writeFileSync(nodePath.join(threadDir, 'room-log.jsonl'), [
  JSON.stringify({ id: 'th-1', seq: 1, ts: 100, kind: 'chat', from: { id: 'u1', name: '我', kind: 'user', conv: 'aaaaaa' }, text: 'A 对话消息' }),
  JSON.stringify({ id: 'th-2', seq: 2, ts: 200, kind: 'chat', from: { id: 'u1', name: '我', kind: 'user' }, text: '大厅消息' }),
  JSON.stringify({ id: 'th-3', seq: 3, ts: 300, kind: 'chat', from: { id: 'u2', name: '对方', kind: 'user', conv: 'bbbbbb' }, text: 'B 对话旧消息' }),
  JSON.stringify({ id: 'th-4', seq: 4, ts: 400, kind: 'chat', from: { id: 'u2', name: '对方', kind: 'user', conv: 'bbbbbb' }, threadId: 'aaaaaa', threadTitle: 'A 对话', text: 'A 对话新消息' }),
].join('\n') + '\n', 'utf8')
const threadRoom = { folder: threadDir, ring: [], sessionId: 'session-aaaaaa1111' }
const aThread = hubTest.readChats(threadRoom, 10, 0, 'aaaaaa')
const generalThread = hubTest.readChats(threadRoom, 10, 0, 'general')
const bThread = hubTest.readChats(threadRoom, 10, 0, 'bbbbbb')
check('readChats separates conversations into threads and keeps general hall', aThread.map(m => m.text).join('|') === 'A 对话消息|A 对话新消息' && generalThread.map(m => m.text).join('|') === '大厅消息' && bThread.map(m => m.text).join('|') === 'B 对话旧消息', JSON.stringify({ aThread, generalThread, bThread }))
const aPrimary = hubTest.readChats(threadRoom, 10, 0, 'aaaaaa', true)
check('primary thread keeps legacy general messages for upgrade continuity', aPrimary.some(m => m.text === '大厅消息') && aPrimary.length === 3)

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
  members: new Map(), toggles: () => ({ wake: 'none', bearToken: 'none', allowPeerRead: 'none', readScope: 'workspace' }), setMemberState: () => true,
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
