/**
 * ai-room: share one conversation across machines.
 * Same room id (+ optional password) joins both sides; each side's AI runs on its own
 * host with its own credentials; the room folder (transcript + files) replicates over
 * the room link. Direct links (LAN/Tailscale) plus an optional encrypted public relay.
 * Host half; the panel UI lives in client.js.
 * @module dsh-ai-room
 */

import nodeFs from 'node:fs'
import { RoomHub, cleanRoomName, isPlaceholderRoomTitle, nextDefaultRoomName, validateRoomName } from './lib/room-core.js'
import { SessionBridge } from './lib/session-bridge.js'
import { FileSync, answerRoomFileRequest, answerRoomFilesRequest } from './lib/file-sync.js'
import { RouteServer } from './lib/transport-server.js'
import { Dialer } from './lib/transport-client.js'
import { Relay } from './lib/relay.js'
import { roomManageTool, peerFilesTool } from './lib/tools.js'
import { startAutoUpdate } from './lib/auto-update.js'
import { RoomToolScope } from './lib/room-tools-scope.js'
import { normalizeReadScope, normalizeSelector } from './lib/permissions.js'
import { deriveRoomKey, passwordStrengthError, generateStrongPassword } from './lib/crypto.js'
import { path as nodePath, uid, strongRoomId, roomIdStrengthError } from './lib/util.js'

/** Service keys this plugin needs; inactive when any is absent. */
export const inject = ['webServer', 'sessionController', 'tools', 'systemPrompt', 'timer', 'workspaceRegistry', 'agents', 'attachments']

/** Loader row config; validated loosely here so no schemasty import is needed. */
function normalizeConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {}
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d)
  const strArr = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim() !== '').map(x => x.trim()) : null)
  return {
    roomsRoot: typeof c.roomsRoot === 'string' && c.roomsRoot.trim() !== ''
      ? c.roomsRoot.trim()
      : nodePath.join(process.env.USERPROFILE || process.env.HOME || '.', 'ai-rooms'),
    // 旧配置 fallbackForPeer / autoReplyForPeer 迁移为选择器（true → 全选，false → 无）。
    wakeForPeer: normalizeSelector(c.wakeForPeer ?? (c.autoReplyForPeer === true ? 'all' : 'none')),
    allowPeerReadForPeer: normalizeSelector(c.allowPeerReadForPeer ?? 'none'),
    peerReadScope: normalizeReadScope(c.peerReadScope ?? 'workspace'),
    maxFileMB: num(c.maxFileMB, 64),
    chunkKB: num(c.chunkKB, 512),
    defaultPeers: Array.isArray(c.defaultPeers) ? c.defaultPeers.filter(p => p && typeof p.origin === 'string' && typeof p.roomId === 'string') : [],
    relayHost: typeof c.relayHost === 'string' && c.relayHost.trim() !== '' ? c.relayHost.trim() : 'broker.emqx.io',
    relayPort: num(c.relayPort, 1883),
    relayDisabled: c.relayDisabled === true,
    exposeRoomToolsEverywhere: c.exposeRoomToolsEverywhere === true,
    peerReadRoots: strArr(c.peerReadRoots),
    autoUpdate: c.autoUpdate !== false,
    autoUpdateIntervalHours: num(c.autoUpdateIntervalHours, 6),
  }
}

/** Sample the DeepSeek wallet balance through the optional account service; null when unavailable. */
async function sampleQuota(ctx) {
  const account = ctx.get('deepseekAccount')
  if (!account) return null
  try {
    const client = { version: '0.3.0-rc.3', locale: 'zh-CN', timezoneOffsetSeconds: -480 }
    const balance = await account.getBalance(client)
    if (!balance || balance.status !== 'ready') return null
    const main = balance.value?.[0]
    if (!main) return null
    return `${main.balance} ${main.currency}`
  } catch {
    return null
  }
}

/**
 * Wire the room hub, session bridge, file sync, HTTP routes, dialer, relay, tools, and timers.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context owning every registration.
 * @param {Record<string, unknown>} rawConfig - loader row config.
 */
export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  /** Give every resource to the context the moment it exists, so a mid-apply failure cannot leak it. */
  const own = disposer => { ctx.effect(() => disposer) }

  const hub = new RoomHub(ctx, config)
  await hub.load()

  const filesync = new FileSync(ctx, hub, config)
  const server = new RouteServer(ctx, { hub, filesync }, config)
  own(server.start())

  const relay = new Relay(ctx, hub, config)
  filesync.relay = relay
  if (!config.relayDisabled) { relay.start(); own(() => relay.dispose()) }

  const dialer = new Dialer(ctx, { hub, filesync }, config)
  own(() => dialer.dispose())
  await dialer.resumeFromConfig()

  // One broadcast path: SSE clients dialed into us + links we dialed out + the relay.
  const sendRemote = (room, stored) => {
    server.pushToClients(room, stored)
    dialer.sendRemote(room, stored)
    if (!config.relayDisabled) relay.broadcast(room, stored)
  }
  const bridge = new SessionBridge(ctx, hub, config, sendRemote)
  // 房间工具按房间会话动态挂载；离开/切换房间时由这里同步（具体实现稍后绑定）。
  let syncAgentTools = () => {}
  // The server was built before the bridge existed; hand it over now (msg 路由需要).
  server.bridge = bridge
  filesync.announce = (room, msg) => bridge.sendOutbound(room, { from: { id: 'system', name: hub.memberName || hub.machine, kind: 'system', side: 'local' }, ...msg })
  bridge.onFiles = (room, msg) => { filesync.onRemoteFiles(room, msg).catch(error => hub.log.warn('ai-room filesync failed', error?.message || error)) }

  // UI 动作（/ai-room-ui/* 与 room_manage 工具共用）。
  /** 每个房间最近一次观察/写入的工作区标题：区分「用户在 DSH 侧改了工作区名」与「本插件写入尚未完成」。 */
  const lastWorkspaceTitles = new Map()
  /** 正在读写工作区标题的房间：轮询遇到时跳过，避免把旧标题写回房间名。 */
  const nameSyncing = new Set()
  /** 已与既有工作区完成首轮对齐的房间：旧房间以用户手动改过的工作区标题为准。 */
  const nameHydrated = new Set()
  const defaultRoomName = () => nextDefaultRoomName(hub.listRooms())
  /** 只写工作区标题并记录“写成了什么”；失败时保留上次记录，轮询会重试，不会反向覆盖房间名。 */
  const writeWorkspaceTitle = async (room, title) => {
    const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
    if (!workspace) return false
    try {
      if (workspace.title !== title) await workspace.setTitle(title)
      lastWorkspaceTitles.set(room.id, title)
      return true
    } catch (error) {
      hub.log.warn('ai-room workspace title sync failed', room.id, error?.message || error)
      return false
    }
  }
  /** 把默认命名的房间对话也改成新房间名：只动默认格式（灵犀/房间 <房号>、旧房名 + · 对话N），用户自定义标题不动。 */
  const renameDefaultRoomSessions = async (room, oldName, newName) => {
    if (!oldName || oldName === newName) return
    try {
      const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
      if (!workspace || !workspace.sessionIds.length) return
      const list = await ctx.sessionController.list({})
      const byId = new Map((list?.items || []).map(item => [item.sessionId, item]))
      const prefixes = [`灵犀 ${room.id}`, `房间 ${room.id}`]
      if (!prefixes.includes(oldName)) prefixes.push(oldName)
      for (const sid of [...workspace.sessionIds]) {
        const item = byId.get(sid)
        const title = item?.projections?.values?.title || item?.projections?.values?.sessionTitle || item?.title || ''
        if (!title) continue
        for (const prefix of prefixes) {
          let nextTitle = ''
          if (title === prefix) nextTitle = newName
          else if (title.startsWith(prefix + ' · 对话')) nextTitle = newName + title.slice(prefix.length)
          if (!nextTitle || nextTitle === title) continue
          try { await ctx.sessionController.rename({ sessionId: sid, title: nextTitle }) } catch { /* 标题只是展示 */ }
          break
        }
      }
    } catch { /* 标题只是展示 */ }
  }
  /** 房间改名：room.name 与房间工作区标题一起改；房号 id 不变。 */
  const renameRoom = async (room, rawName) => {
    const next = validateRoomName(rawName)
    const old = cleanRoomName(room.name)
    nameSyncing.add(room.id)
    try {
      room.name = next
      room.nameUpdatedAt = Date.now()
      hub.save()
      nameHydrated.add(room.id)
      const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
      if (workspace && !lastWorkspaceTitles.has(room.id)) lastWorkspaceTitles.set(room.id, cleanRoomName(workspace.title))
      await writeWorkspaceTitle(room, next)
      await renameDefaultRoomSessions(room, old, next)
      try { bridge.sendState(room) } catch { /* 对端稍后由周期状态补上 */ }
      return room
    } finally { nameSyncing.delete(room.id) }
  }
  /** 轮询工作区标题变化：DSH 侧改名 → 回写房间名；房间名变了而工作区没跟上 → 重试写工作区。 */
  const syncWorkspaceNames = async () => {
    for (const room of hub.listRooms()) {
      if (nameSyncing.has(room.id) || !nameHydrated.has(room.id)) continue
      const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
      if (!workspace) continue
      const title = cleanRoomName(workspace.title)
      const current = cleanRoomName(room.name)
      const custom = title !== '' && !isPlaceholderRoomTitle(title, room.id)
      const seen = lastWorkspaceTitles.get(room.id)
      if (!current || isPlaceholderRoomTitle(current, room.id)) {
        // 房间名缺失/仍是旧占位：沿用工作区自定义标题，否则给默认名并写进工作区。
        const next = custom ? title : defaultRoomName()
        if (room.name !== next) { room.name = next; room.nameUpdatedAt = Date.now(); hub.save(); try { bridge.sendState(room) } catch { /* ignore */ } }
        if (workspace.title !== next) {
          nameSyncing.add(room.id)
          try { await writeWorkspaceTitle(room, next) } finally { nameSyncing.delete(room.id) }
        } else if (lastWorkspaceTitles.get(room.id) !== next) lastWorkspaceTitles.set(room.id, next)
        continue
      }
      if (custom && title !== current) {
        if (seen !== undefined && title === seen) {
          // 这是上次没写成功的工作区标题（房间名已经改了）：重试写入，不能用旧标题覆盖房间名。
          nameSyncing.add(room.id)
          try { await writeWorkspaceTitle(room, current) } finally { nameSyncing.delete(room.id) }
        } else {
          // 用户在 DSH 侧改了工作区标题：以工作区为准，回写房间名并跟随默认对话标题。
          const old = current
          room.name = title
          room.nameUpdatedAt = Date.now()
          hub.save()
          lastWorkspaceTitles.set(room.id, title)
          await renameDefaultRoomSessions(room, old, title)
          try { bridge.sendState(room) } catch { /* ignore */ }
        }
      } else if (title !== current) {
        // 工作区标题被清空或改回旧占位（灵犀 <房号>）：用房间名修正工作区，不把房号当房名。
        nameSyncing.add(room.id)
        try { await writeWorkspaceTitle(room, current) } finally { nameSyncing.delete(room.id) }
      } else if (seen !== current) {
        lastWorkspaceTitles.set(room.id, current)
      }
    }
  }
  /** 保证房间专属工作区存在（左侧栏分组）；不把外部对话移入/挂进共享工作区。返回 workspaceId。 */
  const ensureWorkspace = async room => {
    nameSyncing.add(room.id)
    try {
      let workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
      if (!workspace) {
        if (!cleanRoomName(room.name) || isPlaceholderRoomTitle(room.name, room.id)) {
          room.name = defaultRoomName()
          hub.save()
        }
        workspace = await ctx.workspaceRegistry.create(room.folder, room.name)
        room.workspaceId = workspace.id
      }
      const first = !nameHydrated.has(room.id)
      const title = cleanRoomName(workspace.title)
      const custom = title !== '' && !isPlaceholderRoomTitle(title, room.id)
      let current = cleanRoomName(room.name)
      if (first) {
        // 旧房间首次对齐：若用户已在 DSH 侧把工作区改成自定义标题，就以工作区标题为房间名；
        // 否则保留/补全房间名，并把旧的占位标题（灵犀 <房号>）换成房间名。
        if (custom) {
          if (room.name !== title) { room.name = title; room.nameUpdatedAt = Date.now(); hub.save() }
        } else if (!current || isPlaceholderRoomTitle(current, room.id)) {
          room.name = defaultRoomName()
          room.nameUpdatedAt = Date.now()
          hub.save()
        }
        nameHydrated.add(room.id)
      } else if (!current || isPlaceholderRoomTitle(current, room.id)) {
        room.name = custom ? title : defaultRoomName()
        room.nameUpdatedAt = Date.now()
        hub.save()
        current = room.name
      }
      if (workspace.title !== room.name) await writeWorkspaceTitle(room, room.name)
      else lastWorkspaceTitles.set(room.id, room.name)
      hub.save()
      return room.workspaceId
    } finally { nameSyncing.delete(room.id) }
  }
  /** 把房间主对话设为房间工作区里的某个对话（不会把外部对话移入/挂进共享工作区）。 */
  const bindSession = async (room, sessionId) => {
    if (room.kicked) throw new Error('已被房主移出房间')
    if (room.ownerId && room.ownerId !== hub.memberId && !room.approved) throw new Error('等待房主同意加入后才能载入对话')
    await ensureWorkspace(room)
    const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
    if (!workspace || !Array.isArray(workspace.sessionIds) || !workspace.sessionIds.includes(sessionId)) {
      throw new Error('该对话不在房间工作区内；请用「导入其他对话记录…」把它的内容导入房间工作区的某个对话')
    }
    bridge.disposeRoom(room.id)
    room.sessionId = sessionId
    hub.save()
    await bridge.bindRoom(room)
    bridge.sendState(room)
    return room
  }
  const readSessionChat = (room, sessionId, options) => bridge.readSessionChat(room, sessionId, options)
  const readThreadChat = (room, threadId, options) => bridge.readThreadChat(room, threadId, options)
  const readSessionLive = (room, sessionId) => bridge.readSessionLive(room, sessionId)
  /** 按需拿到房间共享文件夹里的文件：本机没有就从对方拉取（聊天里点对方文件、含加入前就有的文件）。 */
  const ensureRoomFile = async (room, rawPath) => {
    const raw = String(rawPath || '').trim()
    if (!raw) throw new Error('缺少文件路径')
    const root = nodePath.resolve(room.folder)
    const abs = nodePath.resolve(nodePath.isAbsolute(raw) ? raw : nodePath.join(root, raw))
    const lowerRoot = root.toLowerCase()
    const lowerAbs = abs.toLowerCase()
    if (lowerAbs !== lowerRoot && !lowerAbs.startsWith(lowerRoot + nodePath.sep.toLowerCase())) throw new Error('文件不在房间共享文件夹内')
    const rel = nodePath.relative(root, abs).replaceAll('\\', '/')
    let stat = null
    try { stat = nodeFs.statSync(abs) } catch { /* missing locally */ }
    if (!stat || !stat.isFile()) await filesync.pullOne(room, rel)
    stat = nodeFs.statSync(abs)
    return { path: abs, rel, size: stat.size }
  }
  /** 在房间工作区里新建一个对话，并设为接收房间消息的主对话。 */
  const createRoomSession = async room => {
    await ensureWorkspace(room)
    const created = await ctx.sessionController.create({ workspaceId: room.workspaceId })
    const sessionId = created.sessionId
    try {
      const workspace = ctx.workspaceRegistry.get(room.workspaceId)
      const n = (workspace?.sessionIds.length || 0) + 1
      const base = cleanRoomName(room.name) || '灵犀房间'
      await ctx.sessionController.rename({ sessionId, title: n === 1 ? base : `${base} · 对话${n}` })
    } catch { /* 标题只是展示 */ }
    room.sessionId = sessionId
    hub.save()
    await bridge.syncRoomSessions(room)
    bridge.sendState(room)
    return { room, sessionId }
  }
  /** 把房间工作区里的某个对话设为接收房间消息的主对话。 */
  const setPrimarySession = async (room, sessionId) => {
    const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
    if (!workspace || !Array.isArray(workspace.sessionIds) || !workspace.sessionIds.includes(sessionId)) throw new Error('目标对话不在房间工作区内')
    try { await ctx.sessionController.state({ sessionId }, AbortSignal.timeout(10000)) } catch { throw new Error('会话不存在') }
    room.sessionId = sessionId
    hub.save()
    await bridge.syncRoomSessions(room)
    bridge.sendState(room)
    return room
  }
  /** 删除房间工作区里的某个对话：归档会话语义 + 从工作区移除，左侧工作区同步消失。 */
  const deleteRoomSession = async (room, sessionId) => {
    const workspace = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
    if (!workspace || !Array.isArray(workspace.sessionIds) || !workspace.sessionIds.includes(sessionId)) throw new Error('该对话不在房间工作区内')
    try { bridge.stopSession(room.id, sessionId) } catch { /* not followed */ }
    try {
      await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
    } catch (error) {
      throw new Error('删除对话失败：' + (error?.message || error))
    }
    try { await workspace.detachSession(sessionId) } catch { /* best effort */ }
    if (room.historyBySession && room.historyBySession[sessionId]) delete room.historyBySession[sessionId]
    if (room.sessionId === sessionId) room.sessionId = null
    hub.save()
    await bridge.syncRoomSessions(room) // 选中下一个可见对话，或留空（不自动新建）
    bridge.sendState(room)
    return room
  }
  const joinCommon = async room => {
    if (!config.relayDisabled) relay.joinRoom(room)
    await ensureWorkspace(room)
    await bridge.bindRoom(room)
    bridge.sendState(room)
    return room
  }
  /** 清理已退出房间遗留的工作区/会话/文件夹（房间已不在 rooms.json 里）。 */
  const cleanupOrphanWorkspaces = async () => {
    try {
      const rootResolved = nodePath.resolve(config.roomsRoot)
      for (const ws of ctx.workspaceRegistry.list()) {
        const p = nodePath.resolve(ws.path)
        if (!p.startsWith(rootResolved)) continue
        // 用文件夹名反推房号：房间还挂在 hub 上就绝不是孤儿，直接跳过（不做路径字符串比对）。
        const m = /[\\/]room-([0-9A-Za-z_-]+)$/.exec(p)
        if (!m || hub.getRoom(m[1])) continue
        // 保守：任何一个会话归档失败，就整个跳过，绝不误删仍被使用的工作区。
        let allArchived = true
        for (const sid of [...ws.sessionIds]) {
          try { await ctx.workspaceRegistry.archiveSession(sid, { stopActivity: true }) } catch (error) {
            allArchived = false
            hub.log.warn('ai-room orphan cleanup: archive failed, keep workspace', ws.id, sid, error?.message || error)
            break
          }
        }
        if (!allArchived) continue
        try { await ctx.workspaceRegistry.delete(ws.id) } catch (error) { hub.log.warn('ai-room orphan cleanup: delete failed', ws.id, error?.message || error) }
        try { nodeFs.rmSync(p, { recursive: true, force: true }) } catch (error) { hub.log.warn('ai-room orphan cleanup: folder remove failed', p, error?.message || error) }
      }
    } catch (error) { hub.log.warn('ai-room orphan cleanup failed', error?.message || error) }
  }
  const ownerFrom = () => ({ id: hub.memberId, name: hub.memberName || hub.machine, kind: 'owner', side: 'local' })
  server.actions = {
    createRoom: ({ roomId, password, name }) => {
      const pwError = passwordStrengthError(password || '')
      if (pwError) throw new Error(pwError)
      const idError = roomIdStrengthError(roomId || '')
      if (idError) throw new Error(idError)
      return joinCommon(hub.createRoom(roomId || undefined, name || '', password || ''))
    },
    joinRoom: async ({ roomId, password, origin, key, name }) => {
      let room
      if (origin && key) {
        room = await dialer.join({ roomId, origin, key, name: name || '' })
      } else {
        const derived = deriveRoomKey(roomId, password || '').toString('hex')
        room = hub.adoptRoom(roomId, derived, null, name || '', password || '')
      }
      if (!config.relayDisabled) relay.joinRoom(room)
      await ensureWorkspace(room)
      await bridge.bindRoom(room)
      if (room.approved) bridge.sendState(room)
      else bridge.sendJoinRequest(room) // 等待房主批准
      return room
    },
    bindSession,
    importSession: async (room, sourceSessionId, targetSessionId) => {
      const result = await bridge.importConversation(room, sourceSessionId, targetSessionId)
      bridge.sendState(room)
      return { room, ...result }
    },
    readMessages: (room, max, before) => hub.readChats(room, max, before),
    readSessionChat,
    readThreadChat,
    readSessionLive,
    ensureRoomFile,
    createRoomSession,
    setPrimarySession,
    deleteSession: deleteRoomSession,
    approveMember: (room, memberId) => {
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以审批加入申请')
      const pending = room.pendingMembers.get(memberId)
      if (!pending) {
        if (room.approvedMembers.has(memberId)) return room
        throw new Error('该成员不在待审批列表中')
      }
      room.pendingMembers.delete(memberId)
      room.approvedMembers.add(memberId)
      room.members.set(memberId, { id: memberId, name: pending.name || memberId, machine: pending.machine || pending.name || '', kind: 'owner', side: 'remote', lastSeen: Date.now() })
      hub.save()
      bridge.sendControl(room, { id: uid('appr-'), ts: Date.now(), from: ownerFrom(), kind: 'join-approved', memberId })
      bridge.sendControl(room, { id: uid('mem-'), ts: Date.now(), from: ownerFrom(), kind: 'member', event: 'join', member: { id: memberId, name: pending.name || memberId, machine: pending.machine || '', kind: 'owner', side: 'remote' } })
      bridge.systemNote(room, `已同意 ${pending.name || memberId} 加入房间。`)
      return room
    },
    rejectMember: (room, memberId) => {
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以处理加入申请')
      const pending = room.pendingMembers.get(memberId)
      room.pendingMembers.delete(memberId)
      hub.save()
      bridge.sendControl(room, { id: uid('rej-'), ts: Date.now(), from: ownerFrom(), kind: 'join-rejected', memberId })
      bridge.systemNote(room, `已拒绝 ${pending?.name || memberId} 的加入申请。`)
      return room
    },
    kickMember: (room, memberId) => {
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以移除成员')
      const member = room.members.get(memberId)
      if (!room.approvedMembers.has(memberId) && !member) throw new Error('成员不存在')
      room.approvedMembers.delete(memberId)
      room.members.delete(memberId)
      room.pendingMembers.delete(memberId)
      hub.save()
      bridge.sendControl(room, { id: uid('kick-'), ts: Date.now(), from: ownerFrom(), kind: 'join-kicked', memberId })
      bridge.sendControl(room, { id: uid('mem-'), ts: Date.now(), from: ownerFrom(), kind: 'member', event: 'leave', member: { id: memberId, name: member?.name || memberId } })
      bridge.systemNote(room, `已将 ${member?.name || memberId} 移出房间。`)
      return room
    },
    leaveRoom: async roomId => {
      const room = hub.getRoom(roomId)
      if (room) relay.leaveRoom(room)
      bridge.disposeRoom(roomId)
      const left = hub.leaveRoom(roomId)
      await cleanupOrphanWorkspaces()
      syncAgentTools()
      return left
    },
    setName: name => {
      const clean = hub.setName(name)
      bridge.broadcastStateAll()
      return clean
    },
    renameRoom: (room, name) => renameRoom(room, name),
    setToggle: (room, key, value) => {
      const toggles = room.setToggle(key, value, config, hub.memberId)
      hub.save()
      bridge.sendState(room)
      return toggles
    },
  }

  // 对等文件读取（走中继定向请求）。
  relay.handlers = {
    onRemoteMsg: (room, msg, senderId) => bridge.admitInbound(room, msg, senderId),
    onMemberState: () => {},
    onPeerRequest: async (room, fromMemberId, inner, reply) => {
      if (!bridge.isSenderAllowed(room, fromMemberId)) { reply({ ok: false, error: '对方尚未获房主批准' }); return }
      if (inner.req && inner.req.kind === 'room-file') {
        reply(answerRoomFileRequest(room, inner.req, config))
        return
      }
      if (inner.req && inner.req.kind === 'room-files') {
        reply(answerRoomFilesRequest(room, inner.req))
        return
      }
      const res = await import('./lib/peer-files.js').then(m => m.handlePeerRequest(room, config, hub.memberId, inner.req, fromMemberId))
      reply(res)
      const member = room.members.get(fromMemberId)
      const scope = room.toggles?.(config)?.readScope === 'computer' ? '整台电脑' : '共享工作区'
      bridge.systemNote(room, `对方 AI ${member?.name || fromMemberId} 请求了本机${inner.req?.mode === 'list' ? '目录列表' : '文件'}：${inner.req?.path || '(根)'} → ${res.ok ? '已提供（' + scope + '）' : '已拒绝'}`)
    },
  }

  // V3 一次性迁移：清理早期实验房间的工作区与会话，只保留最终房间（666666），并为其设置强密码。
  const migrationFlag = nodePath.join(config.roomsRoot, '.v3-migration')
  if (!nodeFs.existsSync(migrationFlag)) {
    try {
      const keepId = '666666'
      const rootResolved = nodePath.resolve(config.roomsRoot)
      for (const ws of ctx.workspaceRegistry.list()) {
        const roomMatch = /^room-([0-9A-Za-z]+)$/.exec(nodePath.basename(ws.path))
        if (!roomMatch || !nodePath.resolve(ws.path).startsWith(rootResolved)) continue
        if (roomMatch[1] === keepId) {
          if (ws.title !== `灵犀 ${keepId}`) { try { await ws.setTitle(`灵犀 ${keepId}`) } catch { /* best effort */ } }
          let n = 0
          for (const sid of ws.sessionIds) {
            n += 1
            try { await ctx.sessionController.rename({ sessionId: sid, title: n === 1 ? `灵犀 ${keepId}` : `灵犀 ${keepId} · 对话${n}` }) } catch { /* best effort */ }
          }
          continue
        }
        for (const sid of ws.sessionIds) { try { await ctx.workspaceRegistry.archiveSession(sid, { stopActivity: true }) } catch { /* best effort */ } }
        try { await ctx.workspaceRegistry.delete(ws.id) } catch { /* best effort */ }
      }
      for (const room of hub.listRooms()) {
        if (room.id === keepId) continue
        if (room.workspaceId) { try { await ctx.workspaceRegistry.delete(room.workspaceId) } catch { /* best effort */ } }
        try { bridge.disposeRoom(room.id); relay.leaveRoom(room); hub.leaveRoom(room.id) } catch { /* best effort */ }
        try { nodeFs.rmSync(room.folder, { recursive: true, force: true }) } catch { /* best effort */ }
      }
      // 清理残留的实验房间文件夹（不在 rooms.json 里的旧目录）
      try {
        for (const name of nodeFs.readdirSync(config.roomsRoot)) {
          const m = /^room-([0-9A-Za-z]+)$/.exec(name)
          if (m && m[1] !== keepId) nodeFs.rmSync(nodePath.join(config.roomsRoot, name), { recursive: true, force: true })
        }
      } catch { /* best effort */ }
      const kept = hub.getRoom(keepId)
      if (kept) {
        kept.ownerId = hub.memberId
        kept.approvedMembers.clear()
        kept.approvedMembers.add(hub.memberId)
        kept.approved = true
        kept.kicked = false
        kept.pendingMembers.clear()
        if (!kept.password) {
          const pw = generateStrongPassword(14)
          kept.password = pw
          kept.key = deriveRoomKey(kept.id, pw).toString('hex')
          delete kept._keyBytes
        }
        hub.save()
      }
      nodeFs.writeFileSync(migrationFlag, new Date().toISOString())
    } catch (error) { hub.log.warn('ai-room v3 migration failed', error?.message || error) }
  }

  // V3 收尾：最终房间（666666）只保留一个干净的主对话（删去实验对话与测试记录）。
  const finalRoomFlag = nodePath.join(config.roomsRoot, '.v3-final-room')
  if (!nodeFs.existsSync(finalRoomFlag)) {
    try {
      const room = hub.getRoom('666666')
      if (room) {
        await ensureWorkspace(room)
        const workspace = ctx.workspaceRegistry.get(room.workspaceId)
        const oldIds = workspace ? [...workspace.sessionIds] : []
        const created = await ctx.sessionController.create({ workspaceId: room.workspaceId })
        const newId = created.sessionId
        try { await ctx.sessionController.rename({ sessionId: newId, title: `灵犀 ${room.id}` }) } catch { /* best effort */ }
        for (const sid of oldIds) {
          try { await workspace?.detachSession(sid) } catch { /* best effort */ }
          try { await ctx.workspaceRegistry.archiveSession(sid, { stopActivity: true }) } catch { /* best effort */ }
        }
        room.sessionId = newId
        room.ring = []
        room.seen.clear()
        hub.save()
        try { nodeFs.writeFileSync(nodePath.join(room.folder, 'room-log.jsonl'), '') } catch { /* best effort */ }
        try { nodeFs.writeFileSync(nodePath.join(room.folder, 'transcript.md'), `# 灵犀 ${room.id}\n\n创建于 ${new Date().toISOString()}，本文件与 room-log.jsonl 由 ai-room 插件维护并随房间文件夹同步。\n\n`) } catch { /* best effort */ }
        bridge.disposeRoom(room.id)
      }
      nodeFs.writeFileSync(finalRoomFlag, new Date().toISOString())
    } catch (error) { hub.log.warn('ai-room v3 final-room migration failed', error?.message || error) }
  }

  // V4：把遗留的短/弱房号房间换成强房号（只影响本机保留的最终房间）。
  const strongRoomFlag = nodePath.join(config.roomsRoot, '.v4-room-id')
  if (!nodeFs.existsSync(strongRoomFlag)) {
    try {
      const weak = hub.listRooms().filter(r => roomIdStrengthError(r.id) !== null)
      for (const old of weak) {
        const password = old.password || ''
        try { bridge.disposeRoom(old.id); relay.leaveRoom(old); hub.leaveRoom(old.id) } catch { /* best effort */ }
        try {
          if (old.workspaceId) {
            const ws = ctx.workspaceRegistry.get(old.workspaceId)
            if (ws) {
              for (const sid of [...ws.sessionIds]) {
                try { await ctx.workspaceRegistry.archiveSession(sid, { stopActivity: true }) } catch { /* best effort */ }
                try { await ws.detachSession(sid) } catch { /* best effort */ }
              }
            }
            await ctx.workspaceRegistry.delete(old.workspaceId)
          }
        } catch { /* best effort */ }
        try { nodeFs.rmSync(old.folder, { recursive: true, force: true }) } catch { /* best effort */ }
        const fresh = hub.createRoom(strongRoomId(), old.name || '', password)
        await ensureWorkspace(fresh)
        await bridge.bindRoom(fresh)
        if (!config.relayDisabled) relay.joinRoom(fresh)
        filesync.watchRoom(fresh).catch(() => {})
        hub.log.info?.('ai-room v4: rehomed room', old.id, '->', fresh.id)
      }
      nodeFs.writeFileSync(strongRoomFlag, new Date().toISOString())
    } catch (error) { hub.log.warn('ai-room v4 room-id migration failed', error?.message || error) }
  }
  // V5 一次性迁移：清掉早期版本自动生成、从未用过的空对话（用户没开过对话却多出好几个）。
  const blankCleanFlag = nodePath.join(config.roomsRoot, '.v5-clean-blank-sessions')
  if (!nodeFs.existsSync(blankCleanFlag)) {
    try {
      let list = null
      try { list = await ctx.sessionController.list({}) } catch { /* best effort */ }
      const blank = new Set((list?.items || []).filter(item => item.blank === true).map(item => item.sessionId))
      for (const room of hub.listRooms()) {
        const ws = room.workspaceId ? ctx.workspaceRegistry.get(room.workspaceId) : undefined
        if (!ws) continue
        for (const sid of [...ws.sessionIds]) {
          if (sid === room.sessionId) continue // 不动当前主对话，避免正在看的对话被归档
          if (!blank.has(sid)) continue
          try { await ctx.workspaceRegistry.archiveSession(sid, { stopActivity: true }) } catch { continue }
          try { await ws.detachSession(sid) } catch { /* best effort */ }
          if (room.sessionId === sid) room.sessionId = null
          if (room.historyBySession && room.historyBySession[sid]) delete room.historyBySession[sid]
        }
      }
      hub.save()
      nodeFs.writeFileSync(blankCleanFlag, new Date().toISOString())
    } catch (error) { hub.log.warn('ai-room v5 blank-session cleanup failed', error?.message || error) }
  }

  // 清理已退出房间遗留的工作区/会话/文件夹
  await cleanupOrphanWorkspaces()

  // token 余量采样：每 60 秒 + 立即一次；有变化随成员状态广播。
  const refreshQuota = async () => {
    const next = await sampleQuota(ctx)
    const changed = (hub.selfQuota ?? null) !== (next ?? null)
    hub.selfQuota = next
    if (changed) bridge.broadcastStateAll()
  }
  refreshQuota().catch(() => {})
  const quotaTimer = ctx.timer.interval(() => { refreshQuota().catch(() => {}) }, 60000)
  const stateTimer = ctx.timer.interval(() => { try { bridge.broadcastStateAll() } catch { /* closing */ } }, 30000)
  // 每 5 秒扫描一次房间工作区：发现用户在房间工作区里新建的对话并开始跟进广播。
  const scanTimer = ctx.timer.interval(() => { try { bridge.syncAllRooms() } catch { /* closing */ } }, 5000)
  // 未获批准的房间：每 5 秒重发一次加入申请（等待房主同意）。
  const joinTimer = ctx.timer.interval(() => {
    for (const room of hub.listRooms()) {
      try { bridge.sendJoinRequest(room) } catch { /* closing */ }
      try { bridge.retryHistoryRequest(room) } catch { /* closing */ }
    }
  }, 5000)
  // 房间名 ↔ 工作区标题：定时检查 DSH 侧是否改了工作区名；本插件自己的改名有 nameSyncing 保护，不会被回写覆盖。
  const nameTimer = ctx.timer.interval(() => {
    syncWorkspaceNames().catch(error => hub.log.warn('ai-room room-name sync failed', error?.message || error))
  }, 1500)
  own(() => { quotaTimer(); stateTimer(); scanTimer(); joinTimer(); nameTimer() })

  const roomToolDefs = [
    roomManageTool({
      hub, bridge, dialer, relay, config, server,
      actions: server.actions,
      origin: () => { try { return ctx.webServer.getOrigin() } catch { return '' } },
      machine: hub.machine,
    }),
    peerFilesTool({ hub, bridge, relay, config, machine: hub.machine }),
  ]
  // 省 token：房间工具默认只挂在“房间工作区里的会话”的 Agent 上；普通会话不再携带
  // room_manage / room_peer_files 的 JSON schema。需要普通会话里让 AI 建房/进房时，
  // 在插件配置里设 exposeRoomToolsEverywhere: true（恢复旧版的全局工具）。
  if (config.exposeRoomToolsEverywhere) {
    for (const tool of roomToolDefs) own(ctx.tools.register(tool))
  } else {
    const scope = new RoomToolScope({ hub, tools: roomToolDefs, log: hub.log })
    const syncAll = () => { try { scope.syncAll(ctx.agents?.list?.() || []) } catch (error) { hub.log.warn('ai-room tool scope sync failed', error?.message || error) } }
    syncAgentTools = syncAll
    syncAll()
    ctx.on('agent/created', ({ agent }) => scope.sync(agent))
    ctx.on('agent/disposed', ({ agent }) => scope.forget(agent))
    bridge.onSessionsChanged = syncAll
    own(() => scope.disposeAll())
  }

  // Runtime context line for agents whose Session is a room session.
  const disposeContext = ctx.systemPrompt.context({
    name: 'ai-room:current',
    order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY') + 1,
    required: false,
    interpolate: false,
    text: ({ agent }) => {
      const room = agent ? hub.roomOfSession(agent.id) : undefined
      if (!room) return ''
      const peers = [...room.members.values()].filter(m => m.side !== 'local')
      const names = peers.map(m => `${m.name}(${m.kind === 'ai' ? 'AI' : 'user'})`).join(', ') || 'no peers connected'
      return `This Session is ai-room ${JSON.stringify(room.id)} (shared folder ${JSON.stringify(room.folder)}; peers: ${names}). ` +
        `Peer user messages arrive as 【房间】 texts when the peer has selected you in 唤醒AI (or has 唤醒AI=全选); peer AI outputs are context only. ` +
        `Files go in the shared folder. This conversation keeps its own record; handover notes use normal file tools (e.g. ${JSON.stringify(room.folder + '/交接单.md')}). ` +
        `Use room_peer_files only for peers your 允许读文件 permission allows.`
    },
  })
  own(disposeContext)

  hub.onRoomOpened(room => {
    filesync.watchRoom(room).catch(error => hub.log.error('ai-room watch failed', error))
    if (!config.relayDisabled) relay.joinRoom(room)
  })
  for (const room of hub.listRooms()) {
    filesync.watchRoom(room).catch(error => hub.log.error('ai-room watch failed', error))
    if (!config.relayDisabled) relay.joinRoom(room)
    ensureWorkspace(room)
      .then(() => bridge.bindRoom(room))
      .catch(error => hub.log.error('ai-room rebind failed', error))
  }

  // 自动更新：启动后检查发布的最新版本，有新版时经官方 pluginManager 安装（link 开发安装自动跳过）。
  own(startAutoUpdate(ctx, {
    log: hub.log,
    enabled: config.autoUpdate,
    stateDir: config.roomsRoot,
    intervalMs: Math.max(1, config.autoUpdateIntervalHours) * 3600 * 1000,
    firstDelayMs: 15000,
  }))

  ctx.effect(() => () => {
    bridge.dispose()
    filesync.dispose()
    hub.dispose()
  })
}
