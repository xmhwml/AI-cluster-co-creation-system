/** Outbound dialer: join a room hosted on another machine, hold the SSE link, reconnect with backoff. @module */

const MAX_BACKOFF_MS = 30000

/** Dials peer origins and keeps one SSE downstream per room; uplink goes over POST. */
export class Dialer {
  constructor(ctx, deps, config) {
    this.ctx = ctx
    this.hub = deps.hub
    this.bridge = deps.bridge
    this.filesync = deps.filesync
    this.config = config
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
    /** roomId → {origin, key, abort, stopped, backoffMs, member}. */
    this.links = new Map()
    this.timers = new Set()
  }

  /** Re-dial peers persisted in room metadata after a restart. */
  async resumeFromConfig() {
    for (const room of this.hub.listRooms()) {
      for (const peer of room.peers) {
        await this.connect(room, peer.origin).catch(error => this.log.warn('ai-room redial failed', error?.message || error))
      }
    }
    for (const peer of this.config.defaultPeers) {
      const room = this.hub.getRoom(peer.roomId)
      if (room && !this.links.has(peer.roomId)) await this.connect(room, peer.origin).catch(() => {})
    }
  }

  /** Join a room on another machine: handshake, adopt locally, open the stream. 会话绑定交给调用方（要先建工作区）。 */
  async join({ roomId, origin, key, name }) {
    const handshake = await this.post(origin, key, '/ai-room/hello', {
      roomId,
      key,
      member: { id: this.hub.memberId, name: name || this.hub.machine, machine: this.hub.machine, kind: 'owner' },
    })
    if (!handshake?.ok) throw new Error(`加入失败：${handshake?.error || '无响应'}`)
    const room = this.hub.adoptRoom(roomId, key, origin, name || '')
    await this.connect(room, origin)
    this.bridge.systemNote(room, `已加入房间 ${roomId}（对端 ${origin}）。共享文件夹：${room.folder}`)
    return room
  }

  async connect(room, origin) {
    this.disconnect(room.id)
    const link = { origin, key: room.key, abort: new AbortController(), stopped: false, backoffMs: 1000, member: { id: this.hub.memberId, name: this.hub.machine, machine: this.hub.machine, kind: 'owner' } }
    this.links.set(room.id, link)
    this.pump(room, link).catch(() => {})
  }

  async pump(room, link) {
    while (!link.stopped) {
      try {
        const response = await fetch(this.url(link.origin, `/ai-room/stream?roomId=${encodeURIComponent(room.id)}&key=${encodeURIComponent(room.key)}&member=${encodeURIComponent(this.hub.memberId)}`), {
          headers: { 'last-event-id': String(room.seq), accept: 'text/event-stream' },
          signal: link.abort.signal,
        })
        if (!response.ok || !response.body) throw new Error(`stream HTTP ${response.status}`)
        link.backoffMs = 1000
        await this.consume(room, link, response.body)
      } catch (error) {
        if (link.stopped || link.abort.signal.aborted) return
        this.log.warn('ai-room link down, retrying', error?.message || error)
        await this.sleep(link.backoffMs)
        link.backoffMs = Math.min(link.backoffMs * 2, MAX_BACKOFF_MS)
      }
    }
  }

  async consume(room, link, body) {
    let buffer = ''
    const decoder = new TextDecoder()
    for await (const chunk of body) {
      buffer += decoder.decode(chunk, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const event = parseFrame(raw)
        if (event?.data) await this.bridge.admitInbound(room, event.data)
      }
    }
  }

  /** Room broadcast path for messages this host originates: push to every linked peer. */
  sendRemote(room, stored) {
    const link = this.links.get(room.id)
    if (!link) return
    this.post(link.origin, link.key, '/ai-room/msg', { roomId: room.id, key: link.key, msg: stored }).catch(() => {})
  }

  post(origin, key, pathname, body) {
    return fetch(this.url(origin, pathname), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-room-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    }).then(async response => {
      if (!response.ok) throw new Error(`${pathname} → HTTP ${response.status}`)
      return response.json().catch(() => ({}))
    })
  }

  url(origin, pathname) {
    return origin.replace(/\/+$/, '') + pathname
  }

  disconnect(roomId) {
    const link = this.links.get(roomId)
    if (!link) return
    link.stopped = true
    try { link.abort.abort() } catch { /* gone */ }
    this.links.delete(roomId)
  }

  sleep(ms) {
    return new Promise(resolve => {
      const timer = this.ctx.timer.timeout(() => { this.timers.delete(timer); resolve() }, ms)
      this.timers.add(timer)
    })
  }

  dispose() {
    for (const roomId of [...this.links.keys()]) this.disconnect(roomId)
    for (const timer of this.timers) { try { timer() } catch { /* gone */ } }
    this.timers.clear()
  }
}

/** Parse one SSE frame: {event, id, data}. */
function parseFrame(raw) {
  let event
  let id
  const dataLines = []
  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const field = line.slice(0, colon)
    const value = line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'id') id = Number(value)
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return undefined
  try { return { event, id, data: JSON.parse(dataLines.join('\n')) } } catch { return undefined }
}
