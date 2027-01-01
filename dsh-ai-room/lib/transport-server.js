/** Room HTTP endpoints registered on the DSH webserver: hello, SSE stream, msg uplink, file pull. @module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { readBody, respondJson, safeRel } from './util.js'

const SSE_HEARTBEAT_MS = 15000
const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
}
function contentTypeOfPath(file) {
  return MIME_BY_EXT[nodePath.extname(String(file || '')).toLowerCase()] || 'application/octet-stream'
}

/** Registers /ai-room/* routes on the host webserver. Every instance serves them; peers dial in or out. */
export class RouteServer {
  constructor(ctx, deps, config) {
    this.ctx = ctx
    this.hub = deps.hub
    this.bridge = deps.bridge
    this.filesync = deps.filesync
    /** V2 wiring: {relay, actions:{createRoom, joinByNumber, leaveRoom, setToggle}, quota} 由 index 注入。 */
    this.actions = deps.actions
    this.quota = deps.quota
    this.config = config
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
    /** roomId → Set<{res, memberId}>. */
    this.clients = new Map()
    this.heartbeat = null
  }

  start() {
    const dispose = this.ctx.webServer.register({
      kind: 'prefix',
      path: '/ai-room',
      auth: 'anonymous',
      handler: (req, res) => { this.handle(req, res).catch(error => { this.log.warn('ai-room route error', error?.message || error); respondJson(res, 500, { error: String(error?.message || error) }) }) },
    })
    // UI 专用：要求 GUI 登录（owner cookie），避免局域网内匿名读取房间与密钥。
    const disposeUi = this.ctx.webServer.register({
      kind: 'prefix',
      path: '/ai-room-ui',
      auth: 'required',
      handler: (req, res) => { this.handleUi(req, res).catch(error => { this.log.warn('ai-room ui error', error?.message || error); respondJson(res, 500, { error: String(error?.message || error) }) }) },
    })
    this.heartbeat = this.ctx.timer.interval(() => {
      for (const clients of this.clients.values()) {
        for (const client of clients) { try { client.res.write(': ping\n\n') } catch { clients.delete(client) } }
      }
    }, SSE_HEARTBEAT_MS)
    return () => { this.heartbeat?.(); dispose(); disposeUi() }
  }

  /** UI JSON API（同源 fetch，GUI 登录态放行）。 */
  async handleUi(req, res) {
    const url = new URL(req.url || '/', 'http://local')
    const route = url.pathname
    if (req.method === 'GET' && route === '/ai-room-ui/state') {
      return respondJson(res, 200, {
        ok: true,
        machine: this.hub.machine,
        memberId: this.hub.memberId,
        myName: this.hub.memberName || this.hub.machine,
        quota: this.quota?.snapshot() ?? null,
        rooms: this.hub.listRooms().map(room => this.hub.roomView(room)),
      })
    }
    // 输入框权限区用：当前会话所属房间 + 成员 + 本机权限选择。
    if (req.method === 'GET' && route === '/ai-room-ui/session-room') {
      const sessionId = String(url.searchParams.get('sessionId') || '')
      const room = sessionId ? this.hub.roomOfSession(sessionId) : undefined
      if (!room) return respondJson(res, 200, { ok: true, room: null })
      return respondJson(res, 200, {
        ok: true,
        room: {
          roomId: room.id,
          name: room.name || '',
          myMemberId: this.hub.memberId,
          toggles: room.toggles(this.config),
          members: [...room.members.values()].map(member => ({
            id: member.id, name: member.name || '', kind: member.kind || '', side: member.side || '',
          })),
        },
      })
    }
    if (req.method === 'GET' && route === '/ai-room-ui/sessions') {
      const list = await this.ctx.sessionController.list({})
      // 只列仍挂在工作区里的「现有对话」；已归档/删除的会话不再出现（与左侧对话树一致）。
      let live = null
      try {
        live = new Set()
        for (const ws of this.ctx.workspaceRegistry.list()) for (const sid of ws.sessionIds) live.add(sid)
      } catch { live = null }
      return respondJson(res, 200, {
        ok: true,
        sessions: list.items
          .filter(item => !item.blank && (!live || live.has(item.sessionId)))
          .slice(0, 100)
          .map(item => ({
            sessionId: item.sessionId,
            cwd: item.cwd || '',
            updatedAt: item.updatedAt,
            running: item.running,
            blank: item.blank === true,
            title: item.projections?.values?.title || item.projections?.values?.sessionTitle || '',
          })),
      })
    }
    if (req.method === 'GET' && route === '/ai-room-ui/messages') {
      const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
      if (!room) return respondJson(res, 404, { error: 'room not found' })
      const max = Math.min(300, Math.max(1, Number(url.searchParams.get('max') || 120) || 120))
      const before = Math.max(0, Number(url.searchParams.get('before') || 0) || 0)
      const rows = this.actions.readMessages(room, max + 1, before)
      const hasMore = rows.length > max
      const messages = hasMore ? rows.slice(-max) : rows
      return respondJson(res, 200, { ok: true, messages, hasMore, oldestSeq: messages.length ? (messages[0].seq || 0) : 0 })
    }
    if (req.method === 'GET' && route === '/ai-room-ui/session-chat') {
      const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
      if (!room) return respondJson(res, 404, { error: 'room not found' })
      const sessionId = String(url.searchParams.get('sessionId') || '')
      if (!sessionId) return respondJson(res, 400, { error: 'sessionId required' })
      const max = Math.min(200, Math.max(1, Number(url.searchParams.get('max') || 120) || 120))
      const beforeSeq = Math.max(0, Number(url.searchParams.get('beforeSeq') || 0) || 0)
      const result = await this.actions.readSessionChat(room, sessionId, { max, beforeSeq })
      return respondJson(res, 200, { ok: true, messages: result.messages, hasMore: result.hasMore, oldestSeq: result.oldestSeq, running: result.running === true })
    }
    if (req.method === 'GET' && route === '/ai-room-ui/thread-chat') {
      const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
      if (!room) return respondJson(res, 404, { error: 'room not found' })
      const threadId = String(url.searchParams.get('threadId') || '')
      if (!threadId) return respondJson(res, 400, { error: 'threadId required' })
      const sessionId = String(url.searchParams.get('sessionId') || '')
      const max = Math.min(200, Math.max(1, Number(url.searchParams.get('max') || 120) || 120))
      const beforeSeq = Math.max(0, Number(url.searchParams.get('beforeSeq') || 0) || 0)
      const result = await this.actions.readThreadChat(room, threadId, { max, beforeSeq, sessionId })
      return respondJson(res, 200, { ok: true, messages: result.messages, hasMore: result.hasMore, oldestSeq: result.oldestSeq, running: result.running === true })
    }
      if (req.method === 'GET' && route === '/ai-room-ui/session-live') {
        const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        const sessionId = String(url.searchParams.get('sessionId') || '')
        if (!sessionId) return respondJson(res, 400, { error: 'sessionId required' })
        const result = await this.actions.readSessionLive(room, sessionId)
        return respondJson(res, 200, { ok: true, ...result })
      }
      // 房间会话实时推送：SessionBridge.followStream 收到会话事件时立刻通知 RoomFrame 拉一次对话（轮询仍兜底）。
      if (req.method === 'GET' && route === '/ai-room-ui/events') {
        const roomId = String(url.searchParams.get('roomId') || '')
        const sessionId = String(url.searchParams.get('sessionId') || '')
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive', 'X-Accel-Buffering': 'no',
        })
        res.setTimeout?.(0)
        res.write('retry: 1500\n\n')
        let closed = false
        const sendEvent = (event, data) => {
          if (closed) return
          try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(data || {}) + '\n\n') } catch { /* closed */ }
        }
        let unsubscribe = null
        try {
          if (this.bridge && typeof this.bridge.subscribeChanges === 'function') {
            unsubscribe = this.bridge.subscribeChanges(info => {
              if (roomId && info.roomId !== roomId) return
              if (sessionId && info.sessionId && info.sessionId !== sessionId) return
              sendEvent(info.kind === 'state' ? 'state' : 'chat', info)
            })
          }
        } catch { /* 无 bridge 时仅连接不推送 */ }
        const ping = setInterval(() => { if (!closed) { try { res.write(': ping\n\n') } catch { /* closed */ } } }, 20000)
        res.on('close', () => { closed = true; clearInterval(ping); try { unsubscribe?.() } catch { /* ignore */ } })
        return
      }
      if (req.method === 'GET' && route === '/ai-room-ui/ensure-file') {
        const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        const raw = String(url.searchParams.get('path') || '')
        if (!raw) return respondJson(res, 400, { error: 'path required' })
        try {
          const result = await this.actions.ensureRoomFile(room, raw)
          return respondJson(res, 200, { ok: true, ...result })
        } catch (error) {
          return respondJson(res, 404, { error: error?.message || String(error) })
        }
      }
      // 房间聊天里的图片：本机没有时先生成/拉取，再用字节流返回（远端/加入前文件也能直接显示）。
      if (req.method === 'GET' && route === '/ai-room-ui/room-raw') {
        const room = this.hub.getRoom(String(url.searchParams.get('roomId') || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        const raw = String(url.searchParams.get('path') || '')
        if (!raw) return respondJson(res, 400, { error: 'path required' })
        try {
          const result = await this.actions.ensureRoomFile(room, raw)
          const stat = nodeFs.statSync(result.path)
          res.writeHead(200, {
            'Content-Type': contentTypeOfPath(result.path), 'Content-Length': stat.size,
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          })
          nodeFs.createReadStream(result.path).pipe(res)
        } catch (error) {
          respondJson(res, 404, { error: error?.message || String(error) })
        }
        return
      }
      const body = await this.json(req, res); if (!body) return
    try {
      if (req.method === 'POST' && route === '/ai-room-ui/create') {
        const roomId = typeof body.roomId === 'string' && body.roomId.trim() !== '' ? body.roomId.trim() : undefined
        const room = await this.actions.createRoom({ roomId, password: body.password || '', name: body.name || '' })
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(room) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/join') {
        const room = await this.actions.joinRoom({ roomId: String(body.roomId || ''), password: body.password || '' })
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(room) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/leave') {
        return respondJson(res, 200, { ok: await this.actions.leaveRoom(String(body.roomId || '')) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/name') {
        const name = await this.actions.setName(String(body.name || ''))
        return respondJson(res, 200, { ok: true, name })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/rename') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        const updated = await this.actions.renameRoom(room, String(body.name ?? ''))
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/toggle') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
      const toggles = await this.actions.setToggle(room, String(body.key || ''), body.value)
        return respondJson(res, 200, { ok: true, toggles })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/invite') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        let base = ''
        try { base = this.ctx.webServer.getOrigin() } catch { base = '' }
        return respondJson(res, 200, { ok: true, invite: `airoom://${room.id}@${base || '（本机地址）'}|${room.key}` })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/bind') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.sessionId !== 'string' || body.sessionId === '') return respondJson(res, 400, { error: 'sessionId required' })
        const bound = await this.actions.bindSession(room, body.sessionId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(bound) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/import-session') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.sourceSessionId !== 'string' || body.sourceSessionId === '') return respondJson(res, 400, { error: 'sourceSessionId required' })
        const targetSessionId = typeof body.targetSessionId === 'string' && body.targetSessionId !== '' ? body.targetSessionId : undefined
        const result = await this.actions.importSession(room, body.sourceSessionId, targetSessionId)
        return respondJson(res, 200, { ok: true, imported: result.imported, targetSessionId: result.targetSessionId, room: this.hub.roomView(room) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/new-session') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        const created = await this.actions.createRoomSession(room)
        return respondJson(res, 200, { ok: true, sessionId: created.sessionId, room: this.hub.roomView(created.room) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/set-primary') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.sessionId !== 'string' || body.sessionId === '') return respondJson(res, 400, { error: 'sessionId required' })
        const updated = await this.actions.setPrimarySession(room, body.sessionId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/delete-session') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.sessionId !== 'string' || body.sessionId === '') return respondJson(res, 400, { error: 'sessionId required' })
        const updated = await this.actions.deleteSession(room, body.sessionId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/approve') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.memberId !== 'string' || body.memberId === '') return respondJson(res, 400, { error: 'memberId required' })
        const updated = this.actions.approveMember(room, body.memberId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/reject') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.memberId !== 'string' || body.memberId === '') return respondJson(res, 400, { error: 'memberId required' })
        const updated = this.actions.rejectMember(room, body.memberId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      if (req.method === 'POST' && route === '/ai-room-ui/kick') {
        const room = this.hub.getRoom(String(body.roomId || ''))
        if (!room) return respondJson(res, 404, { error: 'room not found' })
        if (typeof body.memberId !== 'string' || body.memberId === '') return respondJson(res, 400, { error: 'memberId required' })
        const updated = this.actions.kickMember(room, body.memberId)
        return respondJson(res, 200, { ok: true, room: this.hub.roomView(updated) })
      }
      respondJson(res, 404, { error: 'unknown ui route' })
    } catch (error) {
      respondJson(res, 400, { ok: false, error: String(error?.message || error) })
    }
  }

  /** Broadcast one stored message to every SSE client of the room. */
  pushToClients(room, stored) {
    const clients = this.clients.get(room.id)
    if (!clients) return
    const frame = `event: room\ndata: ${JSON.stringify(stored)}\n\n`
    for (const client of [...clients]) {
      try { client.res.write(frame) } catch { clients.delete(client) }
    }
  }

  async handle(req, res) {
    const url = new URL(req.url || '/', 'http://local')
    const route = url.pathname
    if (req.method === 'POST' && route === '/ai-room/hello') return this.hello(req, res)
    if (req.method === 'GET' && route === '/ai-room/stream') return this.stream(req, res, url)
    if (req.method === 'POST' && route === '/ai-room/msg') return this.msg(req, res)
    if (req.method === 'POST' && route === '/ai-room/pull') return this.pull(req, res)
    if (req.method === 'POST' && route === '/ai-room/pull-chunk') return this.pullChunk(req, res)
    respondJson(res, 404, { error: 'unknown room route' })
  }

  async hello(req, res) {
    const body = await this.json(req, res); if (!body) return
    const room = this.hub.getRoom(String(body.roomId || ''))
    if (!room) return respondJson(res, 404, { error: 'room not found' })
    if (body.key !== room.key) return respondJson(res, 401, { error: 'bad room key' })
    const member = { ...(body.member || {}), side: 'remote' }
    if (typeof member.id !== 'string' || member.id.length === 0) return respondJson(res, 400, { error: 'member.id required' })
    room.members.set(member.id, { ...member, lastSeen: Date.now() })
    this.hub.ingest(room, { id: 'mem-' + member.id + '-' + Date.now(), ts: Date.now(), from: { id: 'system', name: 'ai-room', kind: 'system', side: 'local' }, kind: 'member', event: 'join', member })
    respondJson(res, 200, { ok: true, lastSeq: room.seq, members: [...room.members.values()], proto: 1 })
  }

  async stream(req, res, url) {
    const room = this.hub.getRoom(url.searchParams.get('roomId') || '')
    if (!room) return respondJson(res, 404, { error: 'room not found' })
    if (url.searchParams.get('key') !== room.key) return respondJson(res, 401, { error: 'bad room key' })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    const lastEventId = Number(req.headers['last-event-id'] || url.searchParams.get('after') || 0)
    for (const stored of room.ring) {
      if (stored.seq > lastEventId) res.write(`id: ${stored.seq}\nevent: room\ndata: ${JSON.stringify(stored)}\n\n`)
    }
    let clients = this.clients.get(room.id)
    if (!clients) { clients = new Set(); this.clients.set(room.id, clients) }
    const client = { res, memberId: url.searchParams.get('member') || '' }
    clients.add(client)
    req.on('close', () => { clients.delete(client) })
  }

  async msg(req, res) {
    const body = await this.json(req, res); if (!body) return
    const room = this.hub.getRoom(String(body.roomId || ''))
    if (!room) return respondJson(res, 404, { error: 'room not found' })
    if (body.key !== room.key) return respondJson(res, 401, { error: 'bad room key' })
    await this.bridge.admitInbound(room, body.msg)
    respondJson(res, 200, { ok: true })
  }

  async pull(req, res) {
    const body = await this.json(req, res); if (!body) return
    const room = this.findRoomForKey(body)
    if (!room) return respondJson(res, 401, { error: 'bad room key' })
    const rel = String(body.path || '')
    if (!safeRel(rel)) return respondJson(res, 400, { error: 'bad path' })
    const abs = nodePath.join(room.folder, rel)
    let stat
    try { stat = nodeFs.statSync(abs) } catch { return respondJson(res, 404, { error: 'file not found' }) }
    if (!stat.isFile()) return respondJson(res, 400, { error: 'not a file' })
    if (stat.size > this.config.maxFileMB * 1024 * 1024) return respondJson(res, 413, { error: 'file too large' })
    const chunkBytes = this.config.chunkKB * 1024
    const chunks = Math.max(1, Math.ceil(stat.size / chunkBytes))
    const value = { ok: true, size: stat.size, mtimeMs: stat.mtimeMs, chunks }
    if (chunks === 1) {
      value.data = nodeFs.readFileSync(abs).toString('base64')
      value.index = 0
    }
    respondJson(res, 200, value)
  }

  async pullChunk(req, res) {
    const body = await this.json(req, res); if (!body) return
    const room = this.findRoomForKey(body)
    if (!room) return respondJson(res, 401, { error: 'bad room key' })
    const rel = String(body.path || '')
    if (!safeRel(rel)) return respondJson(res, 400, { error: 'bad path' })
    const abs = nodePath.join(room.folder, rel)
    let stat
    try { stat = nodeFs.statSync(abs) } catch { return respondJson(res, 404, { error: 'file not found' }) }
    const chunkBytes = this.config.chunkKB * 1024
    const index = Number(body.index || 0)
    const start = index * chunkBytes
    if (start >= stat.size) return respondJson(res, 400, { error: 'index out of range' })
    const fd = nodeFs.openSync(abs, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(chunkBytes, stat.size - start))
      nodeFs.readSync(fd, buffer, 0, buffer.length, start)
      respondJson(res, 200, { ok: true, index, data: buffer.toString('base64') })
    } finally { nodeFs.closeSync(fd) }
  }

  findRoomForKey(body) {
    for (const room of this.hub.listRooms()) if (body.key === room.key) return room
    return undefined
  }

  async json(req, res) {
    try {
      const text = await readBody(req)
      const value = JSON.parse(text || '{}')
      return value
    } catch (error) {
      respondJson(res, 400, { error: String(error?.message || error) })
      return null
    }
  }
}
