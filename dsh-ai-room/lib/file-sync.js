/** File sync: watch each room folder, announce changes, pull what peers announce, keep conflict copies. @module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { safeRel } from './util.js'

const SCAN_LIMIT = 500
const DEBOUNCE_MS = 600
const SUPPRESS_MS = 4000
/** 中继拉文件的分块大小（原始字节；base64 后约 128KB，低于公共 MQTT 的包上限）。 */
const RELAY_FILE_CHUNK = 96 * 1024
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
    /** 可选：公网中继（没有直连 peer 时用它拉文件）。由宿主在创建后赋值。 */
    this.relay = null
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
      await this.pullOne(room, file.path, msg.from?.id).catch(error => this.log.warn('ai-room pull failed', error?.message || error))
    }
    for (const file of removed) {
      if (!safeRel(file.path)) continue
      const abs = nodePath.join(room.folder, file.path)
      room.suppress.set(file.path, Date.now() + SUPPRESS_MS)
      try { nodeFs.rmSync(abs, { force: true }) } catch { /* best effort */ }
    }
  }

  async pullOne(room, rel, fromMemberId) {
    const peer = room.peers[0]
    if (!peer) {
      if (!this.relay) throw new Error('no peer to pull from')
      await this.pullOverRelay(room, rel, fromMemberId)
      return
    }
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

  /** 没有直连地址时（只有公网中继）向文件发布者分块拉取。 */
  async pullOverRelay(room, rel, fromMemberId) {
    if (!safeRel(String(rel || '').replace(/\\/g, '/'))) throw new Error('非法路径')
    let target = fromMemberId
    if (!target || target === this.hub.memberId) {
      const other = room.members && typeof room.members.values === 'function'
        ? [...room.members.values()].find(m => m && m.id !== this.hub.memberId)
        : undefined
      target = other?.id
    }
    if (!target) throw new Error('no peer to pull from')
    const meta = await this.relay.request(room, target, { kind: 'room-file', path: rel }, 60000)
    if (!meta?.ok) throw new Error(meta?.error || 'pull refused')
    const chunks = Math.max(1, Number(meta.chunks) || 1)
    const parts = []
    for (let index = 0; index < chunks; index += 1) {
      const chunk = await this.relay.request(room, target, { kind: 'room-file', path: rel, index }, 60000)
      if (!chunk?.ok) throw new Error(chunk?.error || 'pull chunk refused')
      parts.push(Buffer.from(chunk.data || '', 'base64'))
    }
    const abs = nodePath.join(room.folder, rel)
    nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
    nodeFs.writeFileSync(abs, Buffer.concat(parts))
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

/**
 * 回答中继上的房间共享文件拉取请求（元数据 / 分块）。仅限房间共享文件夹内。
 * @param {object} room
 * @param {{kind?:string,path?:string,index?:number}} req
 * @param {object} [config] 用于读取 maxFileMB
 * @returns {{ok:boolean, size?:number, chunks?:number, index?:number, data?:string, error?:string}}
 */
export function answerRoomFileRequest(room, req, config) {
  if (!req || req.kind !== 'room-file') return { ok: false, error: '未知请求' }
  const rel = String(req.path || '').replace(/\\/g, '/')
  if (!safeRel(rel)) return { ok: false, error: '非法路径' }
  const root = nodePath.resolve(room.folder)
  const abs = nodePath.resolve(root, rel)
  if (abs !== root && !abs.toLowerCase().startsWith(root.toLowerCase() + nodePath.sep.toLowerCase())) return { ok: false, error: '路径越界' }
  let stat
  try { stat = nodeFs.statSync(abs) } catch { return { ok: false, error: '文件不存在' } }
  if (!stat.isFile()) return { ok: false, error: '不是文件' }
  const cap = Math.max(1, Number(config?.maxFileMB) || 64) * 1024 * 1024
  if (stat.size > cap) return { ok: false, error: '文件超过大小上限' }
  const chunks = Math.max(1, Math.ceil(stat.size / RELAY_FILE_CHUNK))
  if (req.index === undefined || req.index === null) return { ok: true, size: stat.size, chunks }
  const index = Number(req.index)
  if (!Number.isInteger(index) || index < 0 || index >= chunks) return { ok: false, error: '分块越界' }
  const start = index * RELAY_FILE_CHUNK
  const length = Math.min(RELAY_FILE_CHUNK, stat.size - start)
  const buffer = Buffer.alloc(length)
  const fd = nodeFs.openSync(abs, 'r')
  try { if (length > 0) nodeFs.readSync(fd, buffer, 0, length, start) } finally { nodeFs.closeSync(fd) }
  return { ok: true, size: stat.size, chunks, index, data: buffer.toString('base64') }
}

/**
 * List every file in a room shared folder (including files created before a
 * member joined), skipping plugin-maintained logs and `.from/` scratch data.
 * @returns {{path:string,size:number,mtimeMs:number}[]}
 */
export function listRoomFiles(room, limit = 1000) {
  const files = []
  const walk = dir => {
    let entries
    try { entries = nodeFs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (files.length >= limit) return
      const abs = nodePath.join(dir, entry.name)
      const rel = nodePath.relative(room.folder, abs).replaceAll('\\', '/')
      if (!safeRel(rel) || isSkippedRel(rel)) continue
      if (entry.isDirectory()) { walk(abs); continue }
      if (!entry.isFile()) continue
      try {
        const stat = nodeFs.statSync(abs)
        files.push({ path: rel, size: stat.size, mtimeMs: stat.mtimeMs })
      } catch { /* raced deletion */ }
    }
  }
  walk(room.folder)
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'))
  return files
}

/** Answer a relay/peer request for the room's complete file listing. */
export function answerRoomFilesRequest(room, req) {
  if (!req || req.kind !== 'room-files') return { ok: false, error: '未知请求' }
  try {
    return { ok: true, files: listRoomFiles(room) }
  } catch (error) {
    return { ok: false, error: error?.message || '无法读取文件列表' }
  }
}
