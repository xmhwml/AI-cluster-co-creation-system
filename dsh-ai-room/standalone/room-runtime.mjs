/** 灵犀独立运行时：无 DSH 依赖的房间核心装机，供 MCP 服务器与 CLI 使用。与词元工坊实例可共存（默认独立 root）。@module */

import nodePath from 'node:path'
import { RoomHub, cleanRoomName, validateRoomName } from '../lib/room-core.js'
import { Relay } from '../lib/relay.js'
import { FileSync, answerRoomFileRequest, answerRoomFilesRequest } from '../lib/file-sync.js'
import { deriveRoomKey, passwordStrengthError } from '../lib/crypto.js'
import { roomIdStrengthError } from '../lib/util.js'
import { applyPeerResponse, handlePeerRequest } from '../lib/peer-files.js'
import { selectorTargetIds } from '../lib/permissions.js'

function shimLogger() {
  const line = (level, ...args) => {
    try { console.error(`[ai-room ${level}]`, ...args.map(a => (typeof a === 'string' ? a : JSON.stringify(a)))) } catch { /* ignore */ }
  }
  return { info: (...a) => line('info', ...a), warn: (...a) => line('warn', ...a), error: (...a) => line('error', ...a) }
}

function shimTimer() {
  return {
    timeout: (cb, ms) => { const t = setTimeout(cb, ms); return () => clearTimeout(t) },
    interval: (cb, ms) => { const t = setInterval(cb, ms); return () => clearInterval(t) },
  }
}

/**
 * Create a standalone room runtime.
 * @param {{root?: string, memberName?: string, relayHost?: string, relayPort?: number, maxFileMB?: number}} options
 */
export function createRuntime(options = {}) {
  const home = process.env.USERPROFILE || process.env.HOME || '.'
  const config = {
    roomsRoot: options.root || nodePath.join(home, 'ai-rooms-mcp'),
    wakeForPeer: 'none',
    allowPeerReadForPeer: 'none',
    peerReadScope: 'workspace',
    maxFileMB: options.maxFileMB || 64,
    chunkKB: 512,
    relayHost: options.relayHost || 'broker.emqx.io',
    relayPort: options.relayPort || 1883,
    peerReadRoots: options.peerReadRoots || null,
  }
  const ctx = { logger: shimLogger, timer: shimTimer(), effect: fn => fn(), get: () => undefined }
  const hub = new RoomHub(ctx, config)
  hub.load()

  /** 面板 SSE 等订阅者：房间消息/状态/文件变化时通知（只影响独立面板的即时刷新）。 */
  const changeListeners = new Set()
  const notifyChange = (room, kind = 'room') => {
    const id = typeof room === 'string' ? room : room?.id
    for (const fn of [...changeListeners]) { try { fn(id, kind) } catch { /* 订阅者异常不影响主流程 */ } }
  }

  const sendRemote = (room, stored) => relay.broadcast(room, stored)
  /** 房主控制消息（批准 / 拒绝 / 移除）与准入判断。 */
  const isAllowed = (room, senderId) => {
    if (!senderId || senderId === hub.memberId) return true
    if (room.ownerId && senderId === room.ownerId) return true
    return room.approvedMembers.has(senderId)
  }
  const handleControl = (room, msg, senderId) => {
    if (msg.kind === 'join-approved') {
      if (room.ownerId && room.ownerId !== senderId) return true
      if (!room.ownerId) room.ownerId = senderId
      if (msg.memberId === hub.memberId) {
        if (!room.approved) {
          room.approved = true
          room.kicked = false
          room.approvedMembers.add(hub.memberId)
          hub.save()
          stopJoinLoop(room)
          sendState(room)
        }
      } else if (msg.memberId) {
        room.approvedMembers.add(msg.memberId)
        hub.save()
      }
      return true
    }
    if (msg.kind === 'join-kicked' || msg.kind === 'join-rejected') {
      if (room.ownerId && room.ownerId !== senderId) return true
      if (msg.memberId === hub.memberId) {
        room.approved = false
        room.kicked = true
        room.approvedMembers.delete(hub.memberId)
        hub.save()
        stopJoinLoop(room)
      } else if (msg.memberId) {
        room.approvedMembers.delete(msg.memberId)
        room.members.delete(msg.memberId)
        room.pendingMembers.delete(msg.memberId)
        hub.save()
      }
      return true
    }
    return false
  }
  const joinTimers = new Map()
  /** 远程文件列表缓存：成功缓存 2.5 秒，失败后 12 秒内复用旧列表/不再等待超时。 */
  const remoteFileCache = new Map()
  const remoteFileMiss = new Map()
  const stopJoinLoop = room => {
    const timer = joinTimers.get(room.id)
    if (timer) { clearInterval(timer); joinTimers.delete(room.id) }
  }
  const startJoinLoop = room => {
    stopJoinLoop(room)
    if (room.ownerId === hub.memberId || room.approved || room.kicked) return
    const send = () => {
      if (room.approved || room.kicked) { stopJoinLoop(room); return }
      const msg = {
        id: 'jr-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now(), ts: Date.now(), kind: 'join-request',
        from: { id: hub.memberId, name: runtime.displayName || hub.machine, machine: hub.machine, kind: 'owner', side: 'local' },
      }
      try { relay.broadcast(room, msg) } catch { /* 无链路时稍后重试 */ }
    }
    joinTimers.set(room.id, setInterval(send, 4000))
    send()
  }
  const ownerFrom = () => ({ id: hub.memberId, name: runtime.displayName || hub.machine, kind: 'owner', side: 'local' })
  const ctrlId = prefix => prefix + '-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now()
  const sendControl = (room, msg) => { try { relay.broadcast(room, msg) } catch { /* 无链路时忽略 */ } }
  /** 房主侧：收到加入申请 → 已批准的重发批准（帮其恢复），未批准的登记待审批。 */
  const handleJoinRequest = (room, senderId, msg) => {
    if (room.ownerId !== hub.memberId || !senderId || senderId === room.ownerId) return
    if (room.approvedMembers.has(senderId)) {
      sendControl(room, { id: ctrlId('appr'), ts: Date.now(), from: ownerFrom(), kind: 'join-approved', memberId: senderId })
      return
    }
    const name = msg?.from?.name || senderId
    const prev = room.pendingMembers.get(senderId)
    if (!prev || prev.name !== name) {
      room.pendingMembers.set(senderId, { id: senderId, name, machine: msg?.from?.machine || '', at: Date.now() })
      hub.save()
    }
  }
  /** 广播本机状态（AI 名称、账号类型、两个开关），供词元工坊成员列表显示。 */
  const sendState = room => {
    try {
      const toggles = room.toggles(config)
      hub.broadcast(room, {
        id: ctrlId('st'), ts: Date.now(),
        from: { id: hub.memberId, name: runtime.displayName || hub.machine, kind: 'ai', side: 'local' },
        kind: 'state',
        roomName: room.name,
        roomNameTs: room.nameUpdatedAt || 0,
        state: { ai: runtime.displayName || hub.machine, quota: '自有账号', ...toggles },
      }, sendRemote)
    } catch { /* 无链路时忽略 */ }
  }
  const relay = new Relay(ctx, hub, config)
  const filesync = new FileSync(ctx, hub, config)
  filesync.relay = relay
  filesync.announce = (room, msg) => {
    const stored = hub.broadcast(room, { id: 'fs-' + Math.random().toString(36).slice(2, 10), ts: Date.now(), from: { id: hub.memberId, name: runtime.displayName, kind: 'system', side: 'local' }, ...msg }, sendRemote)
    notifyChange(room, 'files')
    return stored
  }
  relay.handlers = {
    onRemoteMsg: (room, msg, senderId) => {
      try {
        if (!msg || typeof msg.id !== 'string') return
        if (senderId && senderId === hub.memberId) return
        if (handleControl(room, msg, senderId || msg.from?.id)) return
        if (msg.kind === 'join-request') { handleJoinRequest(room, senderId || msg.from?.id, msg); return }
        if (!isAllowed(room, senderId || msg.from?.id)) return
        if (room.kicked) return
        if (msg.kind === 'state' && msg.state && msg.from?.id) {
          if (!room.members.has(msg.from.id)) {
            room.members.set(msg.from.id, { id: msg.from.id, name: msg.from.name || '对方', machine: msg.from.name || '对方', kind: 'owner', side: 'remote', lastSeen: Date.now() })
          }
          const remoteNameTs = Number(msg.roomNameTs) || 0
          const localNameTs = Number(room.nameUpdatedAt) || 0
          const nameWins = remoteNameTs > localNameTs || (remoteNameTs === localNameTs && msg.from.id === room.ownerId)
          if (typeof msg.roomName === 'string' && nameWins) {
            const nextName = cleanRoomName(msg.roomName)
            if (nextName && nextName !== room.name) {
              room.name = nextName
              room.nameUpdatedAt = Math.max(remoteNameTs, localNameTs)
              hub.save()
            }
          }
          room.setMemberState(msg.from.id, msg.state)
          return
        }
        if (msg.kind === 'member' && msg.event === 'join' && msg.member?.id && room.ownerId && senderId === room.ownerId) room.approvedMembers.add(msg.member.id)
        // 入站消息统一标记为 remote（发送方本地视角是 local），供界面显示与唤醒判定使用。
        const inbound = msg.from ? { ...msg, from: { ...msg.from, side: 'remote' } } : msg
        hub.ingest(room, inbound)
        if (msg.kind === 'file' && Array.isArray(msg.files)) {
          filesync.onRemoteFiles(room, msg).catch(error => { try { ctx.logger().warn?.('ai-room filesync failed', error?.message || error) } catch { /* ignore */ } }).finally(() => notifyChange(room, 'files'))
        }
        try { options.onRoomMessage?.(room, inbound) } catch { /* 回调异常不影响收消息 */ }
      } catch (error) { ctx.logger().error('ingest failed', error?.message || error) } finally { notifyChange(room, 'room') }
    },
    onMemberState: () => {},
    onPeerRequest: async (room, fromMemberId, inner, reply) => {
      if (!isAllowed(room, fromMemberId)) { reply({ ok: false, error: '对方尚未获房主批准' }); return }
      if (inner.req && inner.req.kind === 'room-file') {
        reply(answerRoomFileRequest(room, inner.req, config))
        return
      }
      if (inner.req && inner.req.kind === 'room-files') {
        reply(answerRoomFilesRequest(room, inner.req))
        return
      }
      const res = handlePeerRequest(room, config, hub.memberId, inner.req, fromMemberId)
      reply(res)
    },
  }
  relay.start()
  for (const room of hub.listRooms()) { filesync.watchRoom(room).catch(() => {}); relay.joinRoom(room) }
  hub.onRoomOpened(room => { filesync.watchRoom(room).catch(() => {}); relay.joinRoom(room) })

  const runtime = {
    hub, config,
    machine: hub.machine,
    memberId: hub.memberId,
    displayName: options.memberName || hub.memberName || hub.machine,
    getRoom: id => hub.getRoom(String(id || '')) || hub.listRooms()[0],
    /** 订阅房间/文件变化（独立面板 SSE 使用）；返回取消订阅函数。 */
    subscribe(fn) {
      changeListeners.add(fn)
      return () => changeListeners.delete(fn)
    },
    createRoom({ roomId, password = '', name = '' } = {}) {
      const pwErr = passwordStrengthError(password)
      if (pwErr) throw new Error(pwErr)
      const idErr = roomIdStrengthError(roomId || '')
      if (idErr) throw new Error(idErr)
      const room = hub.createRoom(roomId || undefined, name || '', password || '')
        relay.joinRoom(room)
        filesync.watchRoom(room).catch(() => {})
        notifyChange(room, 'room')
        return room
      },
    joinRoom({ roomId, password = '', name = '' } = {}) {
      const key = deriveRoomKey(String(roomId), password).toString('hex')
      const room = hub.adoptRoom(String(roomId), key, null, name || '', password)
      relay.joinRoom(room)
        filesync.watchRoom(room).catch(() => {})
        startJoinLoop(room)
        notifyChange(room, 'room')
        return room
      },
    /** 改房间名（本机显示，并随状态同步给其他端）；房号不变。 */
    renameRoom(roomId, rawName) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      room.name = validateRoomName(rawName)
        room.nameUpdatedAt = Date.now()
        hub.save()
        sendState(room)
        notifyChange(room, 'room')
        return room
      },
      leaveRoom(roomId) {
        const room = hub.getRoom(String(roomId || ''))
        if (room) relay.leaveRoom(room)
        const left = hub.leaveRoom(String(roomId || ''))
        notifyChange(String(roomId || ''), 'room')
        return left
      },
    /** 设置本机昵称：成员列表与消息里显示的名字，立即向所有房间广播。 */
    setName(name) {
        const clean = hub.setName(name)
        runtime.displayName = clean
        for (const room of hub.listRooms()) { try { sendState(room) } catch { /* closing */ } }
        for (const room of hub.listRooms()) notifyChange(room, 'room')
        return clean
      },
    /** 房主：同意某个加入申请。 */
    approve(roomId, memberId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以审批加入申请')
      const pending = room.pendingMembers.get(memberId)
      if (!pending) {
        if (room.approvedMembers.has(memberId)) { notifyChange(room, 'room'); return room }
        throw new Error('该成员不在待审批列表中（用 room_status 查看 pending）')
      }
      room.pendingMembers.delete(memberId)
      room.approvedMembers.add(memberId)
      room.members.set(memberId, { id: memberId, name: pending.name || memberId, machine: pending.machine || '', kind: 'owner', side: 'remote', lastSeen: Date.now() })
      hub.save()
      sendControl(room, { id: ctrlId('appr'), ts: Date.now(), from: ownerFrom(), kind: 'join-approved', memberId })
      sendControl(room, { id: ctrlId('mem'), ts: Date.now(), from: ownerFrom(), kind: 'member', event: 'join', member: { id: memberId, name: pending.name || memberId, machine: pending.machine || '', kind: 'owner', side: 'remote' } })
      sendState(room)
      notifyChange(room, 'room')
      return room
    },
    /** 房主：拒绝某个加入申请。 */
    reject(roomId, memberId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以处理加入申请')
      const pending = room.pendingMembers.get(memberId)
      room.pendingMembers.delete(memberId)
      hub.save()
      sendControl(room, { id: ctrlId('rej'), ts: Date.now(), from: ownerFrom(), kind: 'join-rejected', memberId })
      notifyChange(room, 'room')
      return room
    },
    /** 房主：移除一个已加入的成员。 */
    kick(roomId, memberId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (room.ownerId !== hub.memberId) throw new Error('只有房主可以移除成员')
      const member = room.members.get(memberId)
      if (!room.approvedMembers.has(memberId) && !member) throw new Error('成员不存在')
      room.approvedMembers.delete(memberId)
      room.members.delete(memberId)
      room.pendingMembers.delete(memberId)
      hub.save()
      sendControl(room, { id: ctrlId('kick'), ts: Date.now(), from: ownerFrom(), kind: 'join-kicked', memberId })
      sendControl(room, { id: ctrlId('mem'), ts: Date.now(), from: ownerFrom(), kind: 'member', event: 'leave', member: { id: memberId, name: member?.name || memberId } })
      notifyChange(room, 'room')
      return room
    },
    toggle(roomId, key, value) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      const toggles = room.setToggle(key, value, config, hub.memberId)
      hub.save()
      sendState(room)
      notifyChange(room, 'room')
      return toggles
    },
    /** 发一条本机消息进房间（对全体成员广播并落盘）。senderKind: 'user' 本机用户发言 / 'ai' 本机 AI 回答。 */
    send(roomId, text, kind = 'chat', senderName, senderKind = 'user', threadId = '', threadTitle = '') {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (!room.approved && room.ownerId !== hub.memberId) throw new Error('已发送加入申请，等待房主同意后才能发言')
      if (room.kicked) throw new Error('已被房主移出房间')
      const wake = kind === 'chat' && senderKind === 'user' ? selectorTargetIds(room.toggles(config).wake, room.members.values(), hub.memberId) : []
      const tid = String(threadId || '').trim() || 'general'
      const known = room.threads && room.threads[tid]
      const title = String(threadTitle || (known && known.title) || '').trim()
      const stored = hub.broadcast(room, {
        id: 'mcp-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now(),
        ts: Date.now(),
        from: { id: hub.memberId, name: senderName || runtime.displayName, kind: senderKind, side: 'local' },
        kind, text,
        ...(kind === 'chat' ? { threadId: tid, ...(tid !== 'general' && title ? { threadTitle: title } : {}) } : {}),
        ...(wake.length ? { wake } : {}),
      }, sendRemote)
      notifyChange(room, 'room')
      return stored
    },
    /** 取某房间 seq 之后的消息（含 chat/file/system），最多 200 条。 */
    messagesSince(roomId, sinceSeq = 0) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      return room.ring.filter(m => m.seq > sinceSeq).slice(-200)
    },
    currentSeq(roomId) {
      const room = runtime.getRoom(roomId)
      return room ? room.seq : 0
    },
    /** 等待房间的中继连接就绪（用于短命 CLI 命令发消息/收消息前）。 */
    async waitRelay(roomId, timeoutMs = 15000) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      const end = Date.now() + timeoutMs
      while (!room.relayConnected && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 150))
      return !!room.relayConnected
    },
    /** 本机当前权限选择（只读）。 */
    toggles(roomId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      return room.toggles(config)
    },
    /** 读取房间聊天的持久化记录（room-log.jsonl），不受本进程在线时长限制。 */
    chats(roomId, max = 200, before = 0, threadId = '') {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      return hub.readChats(room, max, before, threadId)
    },
  get config() { return config },
  status() {
    return hub.listRooms().map(room => {
      const view = hub.roomView(room)
      // 房间重启后内存 ring 为空，从持久化日志取最近一条聊天与各对话线程的最后时间（readChats 有 mtime 缓存，轮询成本很低）。
      let allChats = []
      try { allChats = hub.readChats(room, 300, 0) } catch { /* 日志不可读时不做预览 */ }
      const last = allChats.length ? allChats[allChats.length - 1] : null
      const threads = (view.threads || []).map(t => {
        let lastTs = 0
        for (let i = allChats.length - 1; i >= 0; i -= 1) {
          if ((allChats[i].threadId || 'general') === t.id) { lastTs = Number(allChats[i].ts) || 0; break }
        }
        return { ...t, lastTs }
      })
      // 兼容旧记录/已删除对话：日志里出现过、但线程表里没有的 conv 也作为历史线程列出（标题用兜底名）。
      const known = new Set(threads.map(t => t.id))
      for (let i = allChats.length - 1; i >= 0; i -= 1) {
        const m = allChats[i], id = m.threadId || 'general'
        if (id === 'general' || known.has(id)) continue
        known.add(id)
        threads.push({ id, title: m.threadTitle || ('对话 ' + id), ownerId: (m.from && m.from.id) || '', ownerName: (m.from && m.from.name) || '', updatedAt: Number(m.ts) || 0, lastTs: Number(m.ts) || 0 })
      }
      threads.sort((a, b) => ((b.lastTs || b.updatedAt || 0) - (a.lastTs || a.updatedAt || 0)))
      return {
        ...view,
        threads,
        lastMessage: last ? {
          text: String(last.text == null ? '' : last.text), ts: Number(last.ts) || 0,
          from: last.from ? { id: last.from.id || '', name: last.from.name || '', kind: last.from.kind || '' } : null,
        } : null,
      }
    })
  },
    invite(roomId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      return `airoom://${room.id}@（本机地址）|${room.key}`
    },
    listFiles(roomId, rel = '') {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      const fs = require0('node:fs')
      const root = nodePath.resolve(room.folder)
      const abs = nodePath.resolve(root, String(rel || ''))
      if (abs !== root && !abs.toLowerCase().startsWith(root.toLowerCase() + nodePath.sep.toLowerCase())) throw new Error('路径越界')
      return fs.readdirSync(abs, { withFileTypes: true }).filter(e => {
        // 与对等文件同步（file-sync.isSkippedRel）保持一致：插件日志/转写与 .from 暂存不显示在共享文件列表里。
        if (e.name === '.from') return false
        if (!String(rel || '').replace(/\\/g, '/').replace(/\/+$/, '') && ['room-log.jsonl', 'transcript.md'].includes(e.name)) return false
        return true
      }).map(e => {
        const p = nodePath.join(abs, e.name)
        const dir = e.isDirectory()
        let stat = null
        try { stat = fs.statSync(p) } catch { /* raced deletion */ }
        return { name: e.name, dir, ...(stat && !dir ? { size: stat.size, mtimeMs: stat.mtimeMs } : {}) }
      }).sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    },
    readFile(roomId, rel) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      const fs = require0('node:fs')
      const abs = nodePath.resolve(room.folder, rel)
      if (!abs.startsWith(nodePath.resolve(room.folder))) throw new Error('路径越界')
      const stat = fs.statSync(abs)
      if (stat.size > 256 * 1024) return { tooLarge: true, size: stat.size, hint: '文件超过 256KB，请用系统方式读取或让对方缩小' }
      return { size: stat.size, content: fs.readFileSync(abs, 'utf8') }
    },
    /** 打开房间共享文件夹内的文件（供面板原样返回图片/附件；严格限制在房间目录内）。 */
    resolveFile(roomId, rel) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      const fs = require0('node:fs')
      const root = nodePath.resolve(room.folder)
      const abs = nodePath.resolve(root, String(rel || ''))
      if (abs !== root && !abs.toLowerCase().startsWith(root.toLowerCase() + nodePath.sep.toLowerCase())) throw new Error('路径越界')
      const stat = fs.statSync(abs)
      if (!stat.isFile()) throw new Error('不是文件')
      return { abs, size: stat.size }
    },
    /** 面板发送文件：写入共享文件夹（自动建子目录），并通知本地文件变化由 FileSync 广播给其他端。 */
    writeRoomFile(roomId, rel, data) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (room.kicked) throw new Error('已被房主移出房间')
      if (!room.approved && room.ownerId !== hub.memberId) throw new Error('已发送加入申请，等待房主同意后才能发送文件')
      const fs = require0('node:fs')
      const root = nodePath.resolve(room.folder)
      const abs = nodePath.resolve(root, String(rel || ''))
      if (abs === root || !abs.toLowerCase().startsWith(root.toLowerCase() + nodePath.sep.toLowerCase())) throw new Error('路径越界')
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data || '')
      const limit = (config.maxFileMB || 64) * 1024 * 1024
      if (buffer.length > limit) throw new Error('文件超过 ' + (config.maxFileMB || 64) + ' MB 限制')
      fs.mkdirSync(nodePath.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, buffer)
      notifyChange(room, 'files')
      return runtime.resolveFile(roomId, rel)
    },
    /** 本机还没有该文件时，按需经中继向对方分块拉取（只拉用户/界面真正要打开的文件）。 */
    async pullFile(roomId, rel) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (!room.relayConnected) throw new Error('本机没有该文件，且中继未连接，无法从对方拉取')
      const candidates = [...(room.members && typeof room.members.values === 'function' ? room.members.values() : [])]
        .filter(m => m && m.id !== hub.memberId)
      if (room.ownerId && room.ownerId !== hub.memberId) {
        candidates.sort((a, b) => (a.id === room.ownerId ? -1 : 0) - (b.id === room.ownerId ? -1 : 0))
      }
      let lastError = null
      for (const peer of candidates) {
        try {
          await filesync.pullOverRelay(room, rel, peer.id)
          const resolved = runtime.resolveFile(roomId, rel)
          notifyChange(room, 'files')
          return resolved
        } catch (error) { lastError = error }
      }
      throw lastError || new Error('本机没有该文件，且没有可拉取的对方成员')
    },
    /** 向对方要房间共享文件夹的完整文件列表（含加入前就有的文件）。 */
    async remoteFiles(roomId) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      if (room.kicked) throw new Error('已被房主移出房间')
      if (room.ownerId && room.ownerId !== hub.memberId && !room.approved) throw new Error('尚未获房主批准')
      if (room.relayConnected === false) throw new Error('中继未连接')
      const cacheKey = String(room.id)
      const cached = remoteFileCache.get(cacheKey)
      if (cached && Date.now() - cached.at < 9000) return cached.files
      if (Date.now() - (remoteFileMiss.get(cacheKey) || 0) < 12000) {
        if (cached) return cached.files
        throw new Error('对方暂时不可达')
      }
      const candidates = [...(room.members && typeof room.members.values === 'function' ? room.members.values() : [])]
        .filter(m => m && m.id !== hub.memberId)
      if (room.ownerId && room.ownerId !== hub.memberId) {
        candidates.sort((a, b) => (a.id === room.ownerId ? -1 : 0) - (b.id === room.ownerId ? -1 : 0))
      }
      let lastError = null
      for (const peer of candidates) {
        try {
          const res = await relay.request(room, peer.id, { kind: 'room-files' }, 5000)
          if (res?.ok && Array.isArray(res.files)) {
            remoteFileCache.set(cacheKey, { at: Date.now(), files: res.files })
            remoteFileMiss.delete(cacheKey)
            return res.files
          }
          lastError = new Error(res?.error || '对方未返回文件列表')
        } catch (error) { lastError = error }
      }
      remoteFileMiss.set(cacheKey, Date.now())
      throw lastError || new Error('没有可获取文件列表的对方成员')
    },
    /** 文件列表 = 本机已有 + 对方共享文件夹（合并、目录优先）；对方不可达时退回本机列表。 */
    async listFilesWithRemote(roomId, rel = '') {
      let local = []
      try { local = runtime.listFiles(roomId, rel) } catch { /* 目录可能只存在于对方 */ }
      let remote = []
      try { remote = await runtime.remoteFiles(roomId) } catch { /* 中继不可用时只显示本机 */ }
      const dir = String(rel || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
      const prefix = dir ? dir + '/' : ''
      const merged = new Map()
      for (const entry of local) {
        const item = { name: entry.name, dir: entry.dir === true }
        if (entry.size != null) item.size = Number(entry.size) || 0
        if (entry.mtimeMs != null) item.mtimeMs = Number(entry.mtimeMs) || 0
        merged.set(entry.name, item)
      }
      for (const file of remote) {
        const relPath = String(file.path || '').replaceAll('\\', '/')
        if (!relPath.startsWith(prefix)) continue
        const rest = relPath.slice(prefix.length)
        if (!rest) continue
        const parts = rest.split('/')
        const name = parts[0]
        if (!name) continue
        const isDir = parts.length > 1
        const before = merged.get(name)
        if (!before) merged.set(name, { name, dir: isDir, remote: true, ...(isDir ? {} : { size: Number(file.size) || 0, mtimeMs: Number(file.mtimeMs) || 0 }) })
        else if (isDir && !before.dir) merged.set(name, { ...before, dir: true })
      }
      return [...merged.values()].sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    },
    /** 读取共享文件（本机没有时先拉取，再按文本返回；供面板/MCP/CLI 查看对方发来的文件）。 */
    async readFileWithRemote(roomId, rel = '') {
      try { return runtime.readFile(roomId, rel) } catch {
        await runtime.pullFile(roomId, rel)
        return runtime.readFile(roomId, rel)
      }
    },
    peerRequest(roomId, targetMemberId, req) {
      const room = runtime.getRoom(roomId)
      if (!room) throw new Error('房间不存在')
      return relay.request(room, targetMemberId, req, 45000)
    },
    applyPeerResponse: (room, peerName, req, res) => applyPeerResponse(room, config, peerName, req, res),
    stop() {
      relay.dispose()
      filesync.dispose()
      hub.dispose()
    },
  }
  // v1.8.0 一次性迁移：旧版外部 AI 侧没有「唤醒AI」开关，默认的 none 改为 all（只做一次；之后用户自己改的值不再覆盖）。
  try {
    const nodeFs0 = require0('node:fs')
    const marker = nodePath.join(config.roomsRoot, '.wake-all-v180')
    if (!nodeFs0.existsSync(marker)) {
      let changed = false
      for (const room of hub.listRooms()) {
        if (room.toggles(config).wake === 'none') { room.setToggle('wake', 'all', config, hub.memberId); changed = true }
      }
      if (changed) hub.save()
      nodeFs0.writeFileSync(marker, new Date().toISOString())
    }
  } catch { /* 迁移失败不影响使用 */ }
  for (const room of hub.listRooms()) startJoinLoop(room)
  return runtime
}

/** ESM 环境里的 createRequire 替身：仅取 node: 前置模块。 */
import { createRequire } from 'node:module'
const require0 = createRequire(import.meta.url)
