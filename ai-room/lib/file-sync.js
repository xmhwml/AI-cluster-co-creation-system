/** File sync: watch each room folder, announce changes, pull what peers announce, keep conflict copies. @module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { safeRel } from './util.js'

const SCAN_LIMIT = 500
const DEBOUNCE_MS = 600
const SUPPRESS_MS = 4000
/** 插件自维护文件：不入文件同步（对话内容走消息流；双侧 append fd 与同步互相覆盖会打架）。 */
const SKIP_FILES = new Set(['room-log.jsonl', 'transcript.md'])
function isSkippedRel(rel) {
  if (SKIP_FILES.has(rel)) return true
  return rel.startsWith('.from/') || rel.includes('/.from/')
}

/** Watches room folders and replicates them over the room link (pull model). */
export class FileSync {
  constructor(ctx, hub, config) {
    this.ctx = ctx
    this.hub = hub
    this.config = config
    /** roomId → {watcher, timer, index: Map<rel,{size,mtimeMs}>}. */
    this.watching = new Map()
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
  }

  /** Start watching one room folder; announces new/changed files as room messages. */
  async watchRoom(room) {
    if (this.watching.has(room.id)) return
    const state = { watcher: null, timer: null, index: new Map() }
    this.watching.set(room.id, state)
    state.index = this.scan(room)
    try {
      state.watcher = nodeFs.watch(room.folder, { recursive: true }, () => this.schedule(room, state))
      this.hub.openWatchers.push(state.watcher)
    } catch (error) {
      this.log.warn('ai-room watch unavailable', error?.message || error)
    }
  }

  schedule(room, state) {
    if (state.timer) return
    state.timer = this.ctx.timer.timeout(() => {
      state.timer = null
      this.diffAndAnnounce(room, state)
    }, DEBOUNCE_MS)
  }

  diffAndAnnounce(room, state) {
    const next = this.scan(room)
    const changed = []
    for (const [rel, meta] of next) {
      const before = state.index.get(rel)
      if (!before || before.size !== meta.size || Math.abs(before.mtimeMs - meta.mtimeMs) > 1) {
        changed.push({ path: rel, size: meta.size, mtimeMs: meta.mtimeMs })
      }
    }
    const removed = []
    for (const rel of state.index.keys()) if (!next.has(rel)) removed.push({ path: rel })
    state.index = next
    if (changed.length === 0 && removed.length === 0) return
    for (const file of changed) room.suppress.set(file.path, Date.now() + SUPPRESS_MS)
    if (this.announce) {
      this.announce(room, { kind: 'file', files: changed, removed })
    }
  }

  /** Local scan with skip rules; bounded for V1. */
  scan(room) {
    const index = new Map()
    const cap = this.config.maxFileMB * 1024 * 1024
    const visit = dir => {
      let entries
      try { entries = nodeFs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (index.size >= SCAN_LIMIT) return
        const abs = nodePath.join(dir, entry.name)
        const rel = nodePath.relative(room.folder, abs).replaceAll('\\', '/')
        if (!safeRel(rel) || isSkippedRel(rel)) continue
        if (entry.isDirectory()) { visit(abs); continue }
        if (!entry.isFile()) continue
        try {
          const stat = nodeFs.statSync(abs)
          if (stat.size <= cap) index.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs })
        } catch { /* raced deletion */ }
      }
    }
    visit(room.folder)
    return index
  }

  /** Peer announced file changes: pull what we miss or lag; keep a conflict copy first. */
  async onRemoteFiles(room, msg) {
    const files = (Array.isArray(msg.files) ? msg.files : []).filter(f => !isSkippedRel(String(f.path || '')))
    const removed = (Array.isArray(msg.removed) ? msg.removed : []).filter(f => !isSkippedRel(String(f.path || '')))
    for (const file of files) {
      if (!safeRel(file.path)) continue
      const abs = nodePath.join(room.folder, file.path)
      let local = null
      try { local = nodeFs.statSync(abs) } catch { /* missing is fine */ }
      const needPull = !local || local.size !== file.size
      if (!needPull) continue
      if (local && room.dirty.has(file.path)) {
        const conflict = `${abs}.conflict-${Date.now()}`
        try { nodeFs.copyFileSync(abs, conflict) } catch { /* best effort */ }
      }
      await this.pullOne(room, file.path).catch(error => this.log.warn('ai-room pull failed', error?.message || error))
    }
    for (const file of removed) {
      if (!safeRel(file.path)) continue
      const abs = nodePath.join(room.folder, file.path)
      room.suppress.set(file.path, Date.now() + SUPPRESS_MS)
      try { nodeFs.rmSync(abs, { force: true }) } catch { /* best effort */ }
    }
  }

  async pullOne(room, rel) {
    const peer = room.peers[0]
    if (!peer) throw new Error('no peer to pull from')
    const head = await this.post(peer, '/ai-room/pull', { roomId: room.id, key: room.key, path: rel })
    if (!head?.ok) throw new Error(head?.error || 'pull refused')
    const abs = nodePath.join(room.folder, rel)
    nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
    if (head.chunks === 1) {
      nodeFs.writeFileSync(abs, Buffer.from(head.data, 'base64'))
    } else {
      const parts = []
      for (let index = 0; index < head.chunks; index += 1) {
        const chunk = await this.post(peer, '/ai-room/pull-chunk', { roomId: room.id, key: room.key, path: rel, index })
        parts.push(Buffer.from(chunk.data, 'base64'))
      }
      nodeFs.writeFileSync(abs, Buffer.concat(parts))
    }
    room.suppress.set(rel, Date.now() + SUPPRESS_MS)
    const state = this.watching.get(room.id)
    if (state) {
      const stat = nodeFs.statSync(abs)
      state.index.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs })
    }
  }

  post(peer, pathname, body) {
    return fetch(peer.origin.replace(/\/+$/, '') + pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-room-key': peer.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    }).then(async response => {
      if (!response.ok) throw new Error(`${pathname} → HTTP ${response.status}`)
      return response.json()
    })
  }

  dispose() {
    for (const state of this.watching.values()) {
      if (state.timer) { try { state.timer() } catch { /* gone */ } }
      if (state.watcher) { try { state.watcher.close() } catch { /* gone */ } }
    }
    this.watching.clear()
  }
}
