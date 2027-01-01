/** Room state: registry, membership, message log, shared folders. @module */

import nodeCrypto from 'node:crypto'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { deriveRoomKey } from './crypto.js'
import { migrateLocalToggles, normalizeReadScope, normalizeSelector } from './permissions.js'
import { dedupeRepeatedText, localMemberId, readJson, safeRel, sha1, strongRoomId, uid, writeJson } from './util.js'

const RING_LIMIT = 500
const REGISTRY_FILE = 'rooms.json'
/** 房间名最多多少字符（按 Unicode 字符计，中文算 1 个）。 */
export const ROOM_NAME_MAX = 60

/** 把房间名规整成单行展示文本：压缩空白、去首尾、截到上限。 */
export function cleanRoomName(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return [...text].slice(0, ROOM_NAME_MAX).join('')
}

/** 校验用户主动填写的房间名：必填，且不超过上限。 */
export function validateRoomName(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw new Error('房间名不能为空')
  if ([...text].length > ROOM_NAME_MAX) throw new Error(`房间名最多 ${ROOM_NAME_MAX} 个字符`)
  return text
}

/** 旧版把房号直接当房间展示名的占位标题（灵犀 <房号>、房间 <房号> 等）。 */
export function isPlaceholderRoomTitle(title, roomId) {
  const t = cleanRoomName(title)
  return !t || t === `灵犀 ${roomId}` || t === `房间 ${roomId}` || t === `room-${roomId}`
}

/** 给还没命名的房间生成一个不重复的可读默认名：灵犀房间、灵犀房间 2、灵犀房间 3… */
export function nextDefaultRoomName(rooms = []) {
  const used = new Set((rooms || []).map(room => cleanRoomName(room?.name)).filter(Boolean))
  if (!used.has('灵犀房间')) return '灵犀房间'
  for (let n = 2; n < 10000; n += 1) {
    const candidate = `灵犀房间 ${n}`
    if (!used.has(candidate)) return candidate
  }
  return `灵犀房间 ${Date.now()}`
}

/** One joined room: local session binding, members, replicated log, folder. */
export class Room {
  constructor(id, key, folder, meta = {}) {
    this.id = id
    this.key = key
    this.folder = folder
    this.name = meta.name || ''
    this.createdAt = meta.createdAt || Date.now()
    /** 房间名最近一次变更时间：多端改名时以最新一次为准，避免周期状态互相覆盖。 */
    // 旧数据没有该字段按 0 处理：等房主/改名方的状态广播再把名字同步过来（避免用加入时间压过房主更早起的名字）。
    this.nameUpdatedAt = meta.nameUpdatedAt === undefined ? 0 : (Number(meta.nameUpdatedAt) || 0)
    this.sessionId = meta.sessionId || null
    /** V2: join password (local only) and derived 32-byte key for relay encryption. */
    this.password = meta.password || ''
    this.v2 = meta.v2 === true
    /** member side: 'local' | 'remote'. */
    this.members = new Map()
    /** Per-member live state: {ai, quota, quotaTs, wake, allowPeerRead, readScope}. */
    this.memberState = new Map()
    /** 本机权限选择的房间级取值（wake / allowPeerRead / readScope）。 */
    this.localToggles = migrateLocalToggles(meta.localToggles)
    /** 本房间专属工作区（左侧栏「灵犀」分组）——新建房间会话时挂到这里。 */
    this.workspaceId = meta.workspaceId || null
    /** V3 安全：房主 id、已批准成员、待审批申请、本机是否已获批准/被移除。 */
    this.ownerId = meta.ownerId || null
    this.approvedMembers = new Set(Array.isArray(meta.approvedMembers) ? meta.approvedMembers : [])
    this.approved = meta.approved !== false
    this.kicked = meta.kicked === true
    this.pendingMembers = new Map((Array.isArray(meta.pending) ? meta.pending : []).map(p => [p.id, p]))
    /** 每个会话已「交付」到的房间聊天 seq（避免重复注入历史）。 */
    this.historyBySession = meta.historyBySession && typeof meta.historyBySession === 'object' ? { ...meta.historyBySession } : {}
    /** 房间对话线程：{ [threadId]: { id, title, ownerId, ownerName, updatedAt, sessionId? } }；线程 id = 本机会话短 id。 */
    this.threads = meta.threads && typeof meta.threads === 'object' ? { ...meta.threads } : {}
    this.seq = meta.seq || 0
    /** Ring of recent messages for SSE replay, [{seq, id, event, data}]. */
    this.ring = []
    /** Dedupe of seen message ids. */
    this.seen = new Set()
    /** Outbound peers for the join side: [{origin, roomId, key}]. */
    this.peers = Array.isArray(meta.peers) ? meta.peers.slice() : []
    this.localQuotaOk = true
    this.dirty = new Set()
    this.suppress = new Map()
    this.logFd = null
    this.transcriptFd = null
  }

  toMeta() {
    return {
      id: this.id, key: this.key, folder: this.folder, name: this.name, createdAt: this.createdAt,
      nameUpdatedAt: this.nameUpdatedAt,
      sessionId: this.sessionId, seq: this.seq, peers: this.peers, password: this.password, v2: this.v2,
      localToggles: this.localToggles, workspaceId: this.workspaceId,
      ownerId: this.ownerId, approvedMembers: [...this.approvedMembers], approved: this.approved, kicked: this.kicked,
      pending: [...this.pendingMembers.values()], historyBySession: this.historyBySession, threads: this.threads,
    }
  }

  /** 本机权限选择（缺省回落到全局配置）：无 / 各个用户（可多选）/ 全选。 */
  toggles(config) {
    const c = config || {}
    return {
      wake: normalizeSelector(this.localToggles?.wake, normalizeSelector(c.wakeForPeer)),
      allowPeerRead: normalizeSelector(this.localToggles?.allowPeerRead, normalizeSelector(c.allowPeerReadForPeer)),
      readScope: normalizeReadScope(this.localToggles?.readScope, normalizeReadScope(c.peerReadScope)),
    }
  }

  setToggle(key, value, config, selfMemberId) {
    const current = this.toggles(config)
    // 兼容旧 key：autoReplyPeer → wake。旧版「承担token」（bearToken / fallback）已废弃：不再生效，也不报错。
    const mappedKey = key === 'autoReplyPeer' ? 'wake' : key
    if (mappedKey === 'bearToken' || key === 'fallback') return current
    if (!['wake', 'allowPeerRead', 'readScope'].includes(mappedKey)) {
      throw new Error('未知权限项：' + String(key))
    }
    const next = { ...current }
    if (mappedKey === 'readScope') next.readScope = normalizeReadScope(value, current.readScope)
    else next[mappedKey] = normalizeSelector(value, current[mappedKey])
    this.localToggles = next
    this.setMemberState(selfMemberId, next)
    return next
  }

  /** Upsert one member's live state and report whether anything changed. */
  setMemberState(memberId, state) {
    const prev = this.memberState.get(memberId) || {}
    const next = { ...prev, ...state }
    const before = JSON.stringify(prev)
    const after = JSON.stringify(next)
    this.memberState.set(memberId, next)
    return before !== after
  }
}

/** Registry of all rooms of this host; single writer for logs and persistence. */
/** 会话短 id（与 from.conv / 线程 id 一致）：session-972f91db-... → 972f91。 */
export function threadIdOfSession(sessionId) {
  return String(sessionId || '').replace(/^session-/, '').slice(0, 6)
}

/** 一条消息所属的房间对话线程：显式 threadId 优先，旧消息按发送方 conv（本地对话短 id）归类，其它进大厅。 */
export function threadIdOfMessage(m) {
  const explicit = m && typeof m.threadId === 'string' ? m.threadId.trim() : ''
  if (explicit) return explicit === 'general' ? '' : explicit
  const conv = m && m.from && typeof m.from.conv === 'string' ? m.from.conv.trim() : ''
  return conv || ''
}

export class RoomHub {
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config
    this.root = config.roomsRoot
    this.rooms = new Map()
    this.machine = nodeOs.hostname().slice(0, 40)
    this.memberId = localMemberId()
    this.openWatchers = []
    this.roomOpened = []
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
  }

  /** Reopen persisted rooms; session rebind and watching happen elsewhere. */
  async load() {
    nodeFs.mkdirSync(this.root, { recursive: true })
    // V3：稳定成员身份（跨重载/重启不变，房主身份与已批准成员依赖它）
    const identityFile = nodePath.join(this.root, 'member.json')
    const saved = readJson(identityFile)
    if (saved && typeof saved.memberId === 'string' && saved.memberId.length > 2) this.memberId = saved.memberId
    else writeJson(identityFile, { memberId: this.memberId })
    // V5.1：本机昵称（成员列表与消息里显示的名字），缺省用机器名。
    this.memberName = saved && typeof saved.name === 'string' && saved.name.trim() ? saved.name.trim().slice(0, 24) : this.machine
    const data = readJson(nodePath.join(this.root, REGISTRY_FILE))
    if (data && typeof data === 'object') {
      for (const meta of Object.values(data)) {
        if (!meta || typeof meta.id !== 'string' || typeof meta.key !== 'string' || typeof meta.folder !== 'string') continue
        this.rooms.set(meta.id, new Room(meta.id, meta.key, meta.folder, meta))
      }
    }
    const me = { id: this.memberId, name: this.memberName, machine: this.machine, kind: 'owner', side: 'local' }
    for (const room of this.rooms.values()) {
      room.members.set(me.id, { ...me, lastSeen: Date.now() })
      if (!room.approvedMembers.has(this.memberId) && room.ownerId === this.memberId) room.approvedMembers.add(this.memberId)
      openLogFiles(room)
    }
  }

  save() {
    const out = {}
    for (const room of this.rooms.values()) out[room.id] = room.toMeta()
    writeJson(nodePath.join(this.root, REGISTRY_FILE), out)
  }

  /** 给旧数据里还没有可读名字（空名或仍是旧占位名）的房间补上默认名；只在独立运行时/兜底用，DSH 侧优先采用工作区标题。 */
  ensureRoomNames() {
    let changed = false
    for (const room of this.rooms.values()) {
      const clean = cleanRoomName(room.name)
      if (!clean || isPlaceholderRoomTitle(clean, room.id)) {
        const next = nextDefaultRoomName([...this.rooms.values()].filter(item => item !== room))
        if (room.name !== next) { room.name = next; room.nameUpdatedAt = Date.now(); changed = true }
      } else if (clean !== room.name) {
        room.name = clean
        room.nameUpdatedAt = Date.now()
        changed = true
      }
    }
    if (changed) this.save()
    return changed
  }

  /** 设置本机昵称：持久化到 member.json，并更新所有房间里的本机成员名字。 */
  setName(name) {
    const clean = String(name || '').trim().slice(0, 24)
    if (!clean) throw new Error('昵称不能为空')
    this.memberName = clean
    writeJson(nodePath.join(this.root, 'member.json'), { memberId: this.memberId, name: clean })
    for (const room of this.rooms.values()) {
      const me = room.members.get(this.memberId)
      if (me) me.name = clean
    }
    return clean
  }

  onRoomOpened(fn) { this.roomOpened.push(fn) }

  listRooms() { return [...this.rooms.values()] }

  getRoom(id) { return this.rooms.get(id) }

  roomOfSession(sessionId) {
    for (const room of this.rooms.values()) {
      if (room.sessionId && room.sessionId === sessionId) return room
      if (room.workspaceId) {
        const workspace = this.ctx.workspaceRegistry?.get?.(room.workspaceId)
        if (workspace && workspace.sessionIds.includes(sessionId)) return room
      }
    }
    return undefined
  }

  /** 房间工作区里的全部会话 id（含主对话）。 */
  roomSessionIds(room) {
    const ids = new Set()
    let archived = new Set()
    try { archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || []) } catch { /* registry unavailable */ }
    const workspace = room.workspaceId ? this.ctx.workspaceRegistry?.get?.(room.workspaceId) : undefined
    if (workspace) {
      // 与左侧工作区保持一致：已归档/移出工作区的对话不再出现在房间对话列表里。
      for (const id of workspace.sessionIds) if (!archived.has(id)) ids.add(id)
    } else if (room.sessionId && !archived.has(room.sessionId)) {
      ids.add(room.sessionId)
    }
    return [...ids]
  }

  /** Create a room; V2 rooms derive their key from room id + optional password. */
  createRoom(requestedId, name = '', password = '', forceV1Key = false) {
    const id = String(requestedId || strongRoomId())
    if (this.rooms.has(id)) throw new Error(`房间 ${id} 已存在`)
    const folder = nodePath.join(this.root, `room-${id}`)
    nodeFs.mkdirSync(folder, { recursive: true })
    const v2 = !forceV1Key
    const key = v2 ? deriveRoomKey(id, password).toString('hex') : 'ark-' + uid()
    const roomName = cleanRoomName(name) || nextDefaultRoomName(this.listRooms())
    const room = new Room(id, key, folder, { name: roomName, createdAt: Date.now(), nameUpdatedAt: Date.now(), password, v2, ownerId: this.memberId, approvedMembers: [this.memberId], approved: true })
    room.members.set(this.memberId, { id: this.memberId, name: this.memberName, machine: this.machine, kind: 'owner', side: 'local', lastSeen: Date.now() })
    openLogFiles(room)
    this.rooms.set(id, room)
    this.save()
    for (const fn of this.roomOpened) fn(room)
    return room
  }

  /** Register a room this host joined remotely (folder mirrors the host's). */
  adoptRoom(id, key, origin, name = '', password = '') {
    const existing = this.rooms.get(id)
    if (existing) {
      if (existing.key !== key) throw new Error('房间密钥不符')
      if (origin && !existing.peers.some(p => p.origin === origin)) existing.peers.push({ origin, roomId: id, key })
      if (password !== undefined && password !== '') { existing.password = password; existing.v2 = true }
      this.save()
      return existing
    }
    const folder = nodePath.join(this.root, `room-${id}`)
    nodeFs.mkdirSync(folder, { recursive: true })
    const v2 = Boolean(password) || key.length === 64
      const explicitName = cleanRoomName(name)
      const roomName = explicitName || nextDefaultRoomName(this.listRooms())
      // 加入时没填本机房间名：时间戳保持 0，等房主的状态广播把真正的房间名同步过来。
      const room = new Room(id, key, folder, { name: roomName, createdAt: Date.now(), nameUpdatedAt: explicitName ? Date.now() : 0, password: password || '', v2, ownerId: null, approvedMembers: [], approved: false })
    if (origin) room.peers.push({ origin, roomId: id, key })
    room.members.set(this.memberId, { id: this.memberId, name: this.memberName, machine: this.machine, kind: 'owner', side: 'local', lastSeen: Date.now() })
    openLogFiles(room)
    this.rooms.set(id, room)
    this.save()
    for (const fn of this.roomOpened) fn(room)
    return room
  }

  /** 32-byte relay cipher key: V2 rooms re-derive from id+password; V1 rooms hash their string key. */
  keyBytesOf(room) {
    if (Buffer.isBuffer(room._keyBytes)) return room._keyBytes
    room._keyBytes = room.v2 && typeof room.password === 'string'
      ? deriveRoomKey(room.id, room.password)
      : nodeCrypto.createHash('sha256').update(room.key, 'utf8').digest()
    return room._keyBytes
  }

  /** Owner-visible room snapshot for the UI (no keys). */
  roomView(room) {
    return {
      roomId: room.id,
      name: room.name,
      myName: this.memberName,
      hasPassword: room.password !== '',
      password: room.password || '',
      sharedFolder: room.folder,
      localSessionId: room.sessionId,
      workspaceId: room.workspaceId,
      sessions: this.roomSessionIds(room),
      threads: Object.values(room.threads || {}).map(t => ({
        id: t.id, title: t.title || '', ownerId: t.ownerId || '', ownerName: t.ownerName || '', updatedAt: Number(t.updatedAt) || 0,
      })),
      quotaOk: room.localQuotaOk,
      toggles: room.toggles(this.config),
      relay: room.relayConnected === true,
      isOwner: room.ownerId === this.memberId,
      ownerId: room.ownerId,
      approved: room.approved !== false,
      kicked: room.kicked === true,
      pending: [...room.pendingMembers.values()],
      peers: room.peers.map(peer => peer.origin),
      members: [...room.members.values()].map(member => ({
        id: member.id, name: member.name, kind: member.kind, side: member.side,
        ...(room.memberState.get(member.id) || {}),
      })),
    }
  }

  leaveRoom(id) {
    const room = this.rooms.get(id)
    if (!room) return false
    closeLogFiles(room)
    this.rooms.delete(id)
    this.save()
    return true
  }

  /** 读取房间聊天记录（聊天视图用）；含系统备注，按 seq 升序返回 before 之前最近 max 条。 */
  readChats(room, max = 150, before = 0, threadId = '', includeGeneral = false) {
    const out = []
    const logPath = nodePath.join(room.folder, 'room-log.jsonl')
    try {
      const stat = nodeFs.statSync(logPath)
      const cache = room._chatCache
      if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
        out.push(...cache.chats)
      } else {
        const raw = nodeFs.readFileSync(logPath, 'utf8')
        const seenIds = new Set()
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue
          try {
            const m = JSON.parse(line)
            if (m && m.kind === 'chat' && typeof m.text === 'string') {
              // 同一房间文件夹可能被多个本地进程（面板 / 值班桥 / MCP / CLI）同时写入，按消息 id 去重。
              if (m.id) { if (seenIds.has(m.id)) continue; seenIds.add(m.id) }
              out.push(m)
            }
          } catch { /* skip bad line */ }
        }
        room._chatCache = { mtimeMs: stat.mtimeMs, size: stat.size, chats: out.slice() }
      }
    } catch {
      // 读日志偶发失败（Windows 共享锁/杀毒扫描/文件正被替换）时先用上次成功解析的缓存，避免房间聊天突然空白。
      if (room._chatCache && Array.isArray(room._chatCache.chats)) out.push(...room._chatCache.chats)
    }
    if (out.length === 0 && room._chatCache && Array.isArray(room._chatCache.chats) && room._chatCache.chats.length) out.push(...room._chatCache.chats)
    if (out.length === 0) {
      for (const m of room.ring) {
        if (m.kind === 'chat' && typeof m.text === 'string') out.push(m)
      }
    }
    // 每个对话是一条独立的房间聊天：按线程过滤（旧消息按 from.conv 归类，没有 conv 的进「房间」大厅）。
    const wanted = typeof threadId === 'string' ? threadId.trim() : ''
    const primaryTid = threadIdOfSession(room.sessionId)
    const scoped = wanted
      ? out.filter(m => {
        const tid = threadIdOfMessage(m)
        if (wanted === 'general') return !tid
        if (tid === wanted) return true
        // 主对话的旧聊天里，老版本唯一主对话接收的无线程消息（面板消息/系统备注）继续显示，避免升级后历史消失。
        return includeGeneral && wanted === primaryTid && !tid
      })
      : out
    const filtered = before > 0 ? scoped.filter(m => (Number(m.seq) || 0) < before) : scoped
    return filtered.slice(-max).map(m => ({
      seq: m.seq || 0,
      ts: m.ts || 0,
      from: { id: m.from?.id || 'unknown', name: m.from?.name || '对方', kind: m.from?.kind || 'user' },
      threadId: threadIdOfMessage(m) || 'general',
      ...(typeof m.threadTitle === 'string' && m.threadTitle ? { threadTitle: m.threadTitle } : {}),
      text: dedupeRepeatedText(m.text).slice(0, 4000),
      ...(typeof m.thinking === 'string' && m.thinking.trim() !== ''
        ? { thinking: dedupeRepeatedText(m.thinking).slice(0, 8000) }
        : {}),
    }))
  }

  /** 合并/更新房间对话线程元数据（来自本机 conversation 同步、state/threads 广播或带 threadId 的消息）。 */
  mergeThreads(room, list) {
    if (!Array.isArray(list) || !list.length) return false
    if (!room.threads || typeof room.threads !== 'object') room.threads = {}
    let changed = false
    for (const item of list) {
      const id = String(item && item.id || '').trim()
      if (!id || id === 'general') continue
      const prev = room.threads[id] || {}
      const incomingAt = Number(item.updatedAt) || 0
      const prevAt = Number(prev.updatedAt) || 0
      const next = { ...prev, id }
      const title = String(item.title || '').trim()
      if (title) next.title = title
      else if (!next.title) next.title = '对话 ' + id
      if (item.ownerId) next.ownerId = String(item.ownerId)
      if (item.ownerName) next.ownerName = String(item.ownerName)
      if (incomingAt > prevAt) next.updatedAt = incomingAt
      if (!next.updatedAt) next.updatedAt = Date.now()
      // sessionId 只在本机线程表保存；远端广播最初就不带，保留本地已有绑定。
      if (item.sessionId) next.sessionId = String(item.sessionId)
      if (JSON.stringify(prev) !== JSON.stringify(next)) { room.threads[id] = next; changed = true }
    }
    if (changed) this.save()
    return changed
  }

  /** Single ingest path for every room message (local or remote). */
  ingest(room, msg) {
    if (!msg || typeof msg.id !== 'string' || room.seen.has(msg.id)) return false
    room.seen.add(msg.id)
    if (room.seen.size > 4000) { room.seen.clear() }
    room.seq += 1
    const stored = { ...msg, seq: room.seq, ts: msg.ts || Date.now() }
    if (stored.kind === 'state' || stored.kind === 'threads') {
      // 成员状态/对话线程列表是易逝元数据：只合并，不进日志/环形缓冲。
      if (Array.isArray(stored.threads)) this.mergeThreads(room, stored.threads)
      return stored
    }
    room.ring.push(stored)
    if (room.ring.length > RING_LIMIT) room.ring.shift()
    // 跨进程去重落盘：多个本地进程共用同一房间目录时，同一条入站消息只允许写一次日志。
    const lock = acquireLogLock(room)
    try {
      if (!logContainsId(room, stored.id)) {
        appendLine(room, room.logFd, JSON.stringify(stored))
        if (stored.kind === 'chat' && typeof stored.text === 'string') appendChatLine(room, stored)
      }
    } finally {
      if (lock) { try { nodeFs.unlinkSync(lock) } catch { /* already gone */ } }
    }
    if (stored.kind === 'member') applyMemberMsg(room, stored)
    if (stored.kind === 'chat' && stored.threadId && stored.threadId !== 'general') {
      const existing = room.threads && room.threads[stored.threadId]
      if (!existing || (!existing.title && stored.threadTitle)) {
        this.mergeThreads(room, [{
          id: stored.threadId, title: stored.threadTitle || (existing && existing.title) || '',
          ownerId: stored.from?.id || '', ownerName: stored.from?.name || '',
          updatedAt: Number(existing && existing.updatedAt) || 0,
        }])
      }
    }
    return stored
  }

  /** Deliver one message to every other member: SSE clients here + outbound peers. */
  broadcast(room, msg, sendRemote) {
    const stored = this.ingest(room, msg)
    if (!stored) return undefined
    if (sendRemote) sendRemote(room, stored)
    return stored
  }

  dispose() {
    for (const room of this.rooms.values()) closeLogFiles(room)
    for (const watcher of this.openWatchers) { try { watcher.close() } catch { /* gone */ } }
    this.openWatchers = []
    this.save()
  }
}

function openLogFiles(room) {
  try {
    if (!room.logFd) room.logFd = nodeFs.openSync(nodePath.join(room.folder, 'room-log.jsonl'), 'a')
    if (!room.transcriptFd) room.transcriptFd = nodeFs.openSync(nodePath.join(room.folder, 'transcript.md'), 'a')
    if (nodeFs.statSync(nodePath.join(room.folder, 'transcript.md')).size === 0) {
      nodeFs.writeSync(room.transcriptFd, `# 灵犀 ${room.id}\n\n创建于 ${new Date().toISOString()}，本文件与 room-log.jsonl 由 ai-room 插件维护并随房间文件夹同步。\n\n`)
    }
  } catch { /* folder not ready yet; retry on next ingest */ }
}

function closeLogFiles(room) {
  for (const key of ['logFd', 'transcriptFd']) {
    if (room[key]) { try { nodeFs.closeSync(room[key]) } catch { /* gone */ } room[key] = null }
  }
}

function appendLine(room, fd, line) {
  if (!fd) openLogFiles(room)
  if (room.logFd) { try { nodeFs.writeSync(room.logFd, line + '\n') } catch { /* best effort */ } }
}

function appendChatLine(room, msg) {
  if (!room.transcriptFd) openLogFiles(room)
  if (!room.transcriptFd) return
  const who = msg.from ? `${msg.from.name}${msg.from.kind === 'ai' ? '（AI）' : ''}${msg.from.side === 'local' ? '' : '·对方'}` : 'system'
  const time = new Date(msg.ts || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })
  try { nodeFs.writeSync(room.transcriptFd, `\n**${time} ${who}**\n\n${String(msg.text).replace(/\r?\n/g, '\n\n')}\n`) } catch { /* best effort */ }
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch { const end = Date.now() + ms; while (Date.now() < end) { /* spin */ } }
}

/** 房间日志的跨进程互斥锁（目录内 .room-log.lock，wx 创建；持有超过 5 秒视为残留锁）。 */
function acquireLogLock(room, timeoutMs = 2000) {
  const lockPath = nodePath.join(room.folder, '.room-log.lock')
  const started = Date.now()
  for (;;) {
    try {
      const fd = nodeFs.openSync(lockPath, 'wx')
      nodeFs.closeSync(fd)
      return lockPath
    } catch (error) {
      if (error?.code !== 'EEXIST') return null
      try {
        const stat = nodeFs.statSync(lockPath)
        if (Date.now() - stat.mtimeMs > 5000) { try { nodeFs.unlinkSync(lockPath) } catch { /* raced */ } continue }
      } catch { /* lock vanished */ }
      if (Date.now() - started > timeoutMs) { try { nodeFs.unlinkSync(lockPath) } catch { /* gone */ } return null }
      sleepSync(8)
    }
  }
}

/** 日志尾部是否已有同 id 消息（避免多个进程把同一条入站消息各写一遍）。 */
function logContainsId(room, id) {
  try {
    const logPath = nodePath.join(room.folder, 'room-log.jsonl')
    const stat = nodeFs.statSync(logPath)
    const size = Math.min(stat.size, 256 * 1024)
    if (size <= 0) return false
    const fd = nodeFs.openSync(logPath, 'r')
    let text = ''
    try {
      const buf = Buffer.alloc(size)
      nodeFs.readSync(fd, buf, 0, size, stat.size - size)
      text = buf.toString('utf8')
    } finally { nodeFs.closeSync(fd) }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try { if (JSON.parse(line).id === id) return true } catch { /* partial line or bad json */ }
    }
  } catch { /* no log yet */ }
  return false
}

function applyMemberMsg(room, msg) {
  const member = msg.member
  if (!member || typeof member.id !== 'string') return
  if (msg.event === 'leave') { room.members.delete(member.id); return }
  room.members.set(member.id, { ...member, side: member.side === 'local' ? 'local' : 'remote', lastSeen: Date.now() })
}

export { safeRel, sha1, uid }
