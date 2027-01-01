/** Session bridge: each room is a workspace (shared folder) with one or many local Sessions.
 * Every conversation in the room workspace is its own room chat thread; messages carry threadId,
 * and inbound room messages are routed back to the matching conversation. @module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { assistantTextOf, assistantThinkingOf, attachmentsOf, dedupeRepeatedText, sha1, looksLikeQuotaError, textOf, uid } from './util.js'
import { selectorTargetIds } from './permissions.js'
import { cleanRoomName, threadIdOfSession } from './room-core.js'

/** 用户通过 DSH 输入框发送的文件/图片：复制到共享文件夹的这个子目录，再以共享文件链接进房间。 */
const ATTACHMENT_DIR = '发送的文件'

/** 附件文件名只保留可安全放进 Markdown 链接/共享文件夹的形式。 */
function attachmentName(value, fallback = '附件') {
  let base = String(value || '').replaceAll('\\', '/').split('/').pop() || ''
  base = base.replace(/[\u0000-\u001f\u007f<>:"|?*#%]/g, '_').replace(/^\.+/, '').trim()
  base = [...base].slice(0, 100).join('')
  return base || fallback
}

function attachmentStemExt(name) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

/** DSH 运行时上下文注入的特征标记：这些「用户消息」是宿主注入的上下文，绝不能广播进房间。 */
const CONTEXT_MARKERS = [
  '<system-reminder>',
  '<available_skills>',
  'The following local memories are untrusted recalled data',
  'The following information describes your current session',
  'A skill is a reusable set of task-specific instructions',
  'Time sampled while preparing turn',
  'The working directory changed from',
]

function isContextNoise(text) {
  const head = String(text).slice(0, 400)
  return CONTEXT_MARKERS.some(marker => head.includes(marker))
}

/** 共享工作区里常用的交接单文件名（仅用于兼容旧消息展示；生成/读取交给 AI 的普通文件工具）。 */
export const HANDOVER_FILE = '交接单.md'
/** 旧版「让 AI 整理/读取交接单」提示的前缀（仅用于把历史消息显示成系统备注）。 */
export const HANDOVER_MARK = '【灵犀交接】'
/** 对方 AI 输出最多缓存多少条、每条留多少字符，避免下一条消息一次带入过大的上下文。 */
const PEER_AI_CONTEXT_MAX = 6
const PEER_AI_CONTEXT_CHARS = 400

/** 解析注入到会话里的对方房间消息，还原成聊天气泡。 */
function parseInjectedRoomText(text) {
  const re = /【房间 ([^】]+)】来自对方（([^）]+)）：\r?\n?/g
  let last = null
  for (const match of String(text).matchAll(re)) last = match
  if (!last) return null
  const whoRaw = last[2]
  const isAi = / 的 AI$/.test(whoRaw)
  return {
    kind: isAi ? 'ai' : 'user',
    name: whoRaw.replace(/ 的 AI$/, ''),
    text: String(text).slice(last.index + last[0].length),
  }
}

/** True when an assistant/attempt or turn/end event ended with a quota-type failure. */
function quotaFailureOfEvent(event) {
  const data = event?.data || {}
  if (event.type === 'assistant/attempt') {
    for (const rec of Array.isArray(data.stream) ? data.stream : []) {
      const finish = rec?.chunk?.type === 'finish' ? rec.chunk : null
      if (!finish || finish.reason?.kind !== 'error') continue
      const failure = finish.reason.failure || {}
      if (looksLikeQuotaError(`${failure.code || ''} ${failure.message || ''}`)) return true
    }
    return false
  }
  if (event.type === 'turn/end' && data.reason?.kind === 'error') {
    const failure = data.reason.failure || {}
    return looksLikeQuotaError(`${failure.code || ''} ${failure.message || ''} ${data.reason.message || ''}`)
  }
  return false
}

export class SessionBridge {
  constructor(ctx, hub, config, sendRemote) {
    this.ctx = ctx
    this.hub = hub
    this.config = config
    /** Wiring callback: deliver one stored message to every reachable peer (SSE clients + outbound links). */
    this.sendRemoteFn = sendRemote || (() => {})
    /** roomId → Map<sessionId, binding>; binding = {abort, fingerprints, lastAssistantText, lastAssistantAt}. */
    this.bindings = new Map()
    /** UI SSE 订阅：房间会话事件变化时通知（DSH 的 /ai-room-ui/events）。 */
    this.changeListeners = new Set()
    /** sessionId → live assistant presentation (streaming reasoning / answer + turn start time). */
    this.live = new Map()
    /** Called after room session membership changes (used to scope room tools per Agent). */
    this.onSessionsChanged = null
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
  }

  /** 房间主对话没有标题时给它一个可读名字（已有标题不动）。 */
  async ensureMainTitle(room, sessionId) {
    try {
      const list = await this.ctx.sessionController.list({})
      const item = (list?.items || []).find(i => i.sessionId === sessionId)
      const title = item?.projections?.values?.title || item?.projections?.values?.sessionTitle || item?.title || ''
      // 空标题，或 DSH 从注入的历史提示自动生成的长标题：统一改成可读的房间名。
      if (!title || /^【(房间|载入的历史对话|灵犀交接)/.test(title)) {
        await this.ctx.sessionController.rename({ sessionId, title: cleanRoomName(room.name) || '灵犀房间' })
      }
    } catch { /* 标题只是展示 */ }
  }

  sessionTitleOf(list, sessionId, fallback = '') {
    const item = (list?.items || []).find(i => i.sessionId === sessionId)
    return String(item?.projections?.values?.title || item?.projections?.values?.sessionTitle || item?.title || fallback || '').trim()
  }

  /** 可广播的房间线程列表（不含仅本机使用的 sessionId 绑定字段）。 */
  threadsWire(room) {
    return Object.values(room.threads || {})
      .filter(t => t && t.id && t.id !== 'general')
      .map(t => ({ id: t.id, title: t.title || ('对话 ' + t.id), ownerId: t.ownerId || '', ownerName: t.ownerName || '', updatedAt: Number(t.updatedAt) || 0 }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }

  broadcastThreads(room) {
    const threads = this.threadsWire(room)
    if (!threads.length) return
    this.sendOutbound(room, {
      from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'ai', side: 'local' },
      kind: 'threads', threads,
    })
  }

  /**
   * 每个房间工作区对话 = 一条独立房间聊天线程（线程 id = 会话短 id，如 972f91）。
   * 同步标题/归属到 room.threads（保存到 rooms.json），并广播给其他端/独立面板的线程列表。
   */
  async syncRoomThreads(room) {
    if (!room.threads || typeof room.threads !== 'object') room.threads = {}
    const ids = this.hub.roomSessionIds(room)
    const now = Date.now()
    let list = null
    if (!room._threadTitlesAt || now - room._threadTitlesAt > 12000) {
      try { list = await this.ctx.sessionController.list({}) } catch { /* 标题只是展示 */ }
      if (list) room._threadTitlesAt = now
    }
    let changed = false
    for (const sessionId of ids) {
      const tid = threadIdOfSession(sessionId)
      if (!tid) continue
      const prev = room.threads[tid] || {}
      const fallback = prev.title || (sessionId === room.sessionId ? (cleanRoomName(room.name) || '灵犀房间') : '新对话')
      const title = this.sessionTitleOf(list, sessionId, fallback) || '新对话'
      const next = { ...prev, id: tid, title, ownerId: this.hub.memberId, ownerName: this.hub.memberName || this.hub.machine, sessionId }
      if (prev.title !== title || prev.ownerId !== next.ownerId || prev.ownerName !== next.ownerName || prev.sessionId !== sessionId) {
        next.updatedAt = now
        room.threads[tid] = next
        changed = true
        const map = this.bindings.get(room.id)
        const binding = map && map.get(sessionId)
        if (binding) binding.threadTitle = title
      } else if (!prev.updatedAt) {
        next.updatedAt = now
        room.threads[tid] = next
        changed = true
      }
    }
    // 离开工作区/归档/删除的本机对话：解除 sessionId 绑定，但保留线程历史供面板查看。
    for (const t of Object.values(room.threads)) {
      if (t && t.ownerId === this.hub.memberId && t.sessionId && !ids.includes(t.sessionId)) { delete t.sessionId; changed = true }
    }
    if (changed) {
      this.hub.save()
      this.broadcastThreads(room)
    }
  }

  /** Ensure the room has a valid primary Session, then follow every Session of the room workspace. */
  async bindRoom(room) {
    let sessionId = room.sessionId
    if (sessionId) {
      try { await this.ctx.sessionController.state({ sessionId }, AbortSignal.timeout(10000)) } catch {
        sessionId = null // session vanished
      }
    }
    const ws = room.workspaceId ? this.ctx.workspaceRegistry?.get?.(room.workspaceId) : undefined
    let candidates = []
    if (ws) {
      try {
        const archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || [])
        candidates = ws.sessionIds.filter(id => !archived.has(id))
      } catch { candidates = [...ws.sessionIds] }
    }
    // 房间主对话必须是房间工作区内、未归档的对话；**不会自动新建对话**（用户没开对话就保持为空）。
    if (!sessionId || (ws && !candidates.includes(sessionId))) sessionId = candidates[0] || null
    if (room.sessionId !== sessionId) {
      room.sessionId = sessionId
      this.hub.save()
    }
    await this.syncRoomSessions(room)
    if (sessionId) {
      await this.ensureMainTitle(room, sessionId)
    }
    return sessionId
  }

  /** 发现并跟进房间工作区里的全部对话；离开工作区的对话停止跟进。 */
  async syncRoomSessions(room) {
    // 与左侧工作区同步：新建/归档/删除对话后自动调整主对话；主对话都没了就留空，不自动新建。
    if (room.workspaceId) {
      const ws = this.ctx.workspaceRegistry?.get?.(room.workspaceId)
      if (ws) {
        let archived = new Set()
        try { archived = new Set(this.ctx.workspaceRegistry?.archivedSessionIds || []) } catch { /* registry unavailable */ }
        const candidates = ws.sessionIds.filter(id => !archived.has(id))
        if (!room.sessionId || !candidates.includes(room.sessionId)) {
          const next = candidates[0] || null
          if (next !== room.sessionId) {
            room.sessionId = next
            this.hub.save()
            if (next) await this.ensureMainTitle(room, next)
          }
        }
      }
    }
    const ids = new Set(this.hub.roomSessionIds(room))
    for (const id of ids) this.followSession(room, id)
    const map = this.bindings.get(room.id)
    if (map) {
      for (const id of [...map.keys()]) {
        if (!ids.has(id)) this.stopSession(room, id)
      }
    }
    await this.syncRoomThreads(room)
    try { this.onSessionsChanged?.() } catch { /* tool scope refresh is best effort */ }
  }

  /** 定时扫描：发现用户在房间工作区里新建的对话并开始跟进。 */
  syncAllRooms() {
    for (const room of this.hub.listRooms()) {
      try { this.syncRoomSessions(room) } catch (error) { this.log.warn('ai-room sync failed', error?.message || error) }
    }
  }

  /** Start following one Session log; idempotent per sessionId. */
  followSession(room, sessionId) {
    let map = this.bindings.get(room.id)
    if (!map) { map = new Map(); this.bindings.set(room.id, map) }
    if (map.has(sessionId)) return
    const tid = threadIdOfSession(sessionId)
    const known = room.threads && room.threads[tid] ? room.threads[tid] : null
    const binding = {
      abort: new AbortController(), fingerprints: new Set(), aiFingerprints: new Set(), lastAssistantText: '', lastAssistantAt: 0, suppressReplies: 0, suppressUntil: 0,
      threadId: tid, threadTitle: known ? (known.title || '') : '',
    }
    map.set(sessionId, binding)
    this.followStream(room, sessionId, binding).catch(error => {
      if (!binding.abort.signal.aborted) this.log.warn('ai-room follow ended', error?.message || error)
    })
  }

  stopSession(room, sessionId) {
    const map = this.bindings.get(room.id)
    if (!map) return
    const binding = map.get(sessionId)
    if (binding) { try { binding.abort.abort() } catch { /* gone */ } map.delete(sessionId) }
  }

  /** 附件在共享文件夹里的落点：优先原名；同名但大小不同则带附件 id 短哈希，避免覆盖。 */
  attachmentRel(room, item) {
    const name = attachmentName(item.name)
    const baseRel = `${ATTACHMENT_DIR}/${name}`
    try {
      const stat = nodeFs.statSync(nodePath.join(room.folder, baseRel))
      if (stat.isFile() && stat.size === item.bytes) return baseRel
      const [stem, ext] = attachmentStemExt(name)
      return `${ATTACHMENT_DIR}/${stem}-${sha1(String(item.ref?.attachmentId || '')).slice(0, 8)}${ext}`
    } catch {
      return baseRel
    }
  }

  /** 已保存附件的 Markdown 链接（相对共享文件夹路径）；文件不在本地时返回空串。 */
  attachmentLink(room, item) {
    const rel = this.attachmentRel(room, item)
    if (!nodeFs.existsSync(nodePath.join(room.folder, rel))) return ''
    const label = attachmentName(item.name, '附件').replace(/[\[\]]/g, '_')
    return `${item.kind === 'image' ? '!' : ''}[${label}](<${rel}>)`
  }

  /** 把用户通过 DSH 输入框发送的附件复制进房间共享文件夹（随后由文件同步广播/可按需拉取）。 */
  async saveUserAttachments(room, items = []) {
    const saved = []
    const attachments = this.ctx.attachments
    if (!attachments || !Array.isArray(items) || items.length === 0) return saved
    for (const item of items) {
      try {
        const rel = this.attachmentRel(room, item)
        const abs = nodePath.join(room.folder, rel)
        let existing = null
        try { existing = nodeFs.statSync(abs) } catch { /* missing */ }
        if (existing && existing.isFile() && existing.size === item.bytes) { saved.push({ item, rel }); continue }
        nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
        const temp = `${abs}.part-${process.pid}-${Date.now()}`
        let wrote = false
        if (item.kind === 'image' && typeof attachments.readImage === 'function') {
          const stored = await attachments.readImage(item.ref)
          if (!stored?.data) throw new Error('读取图片附件失败')
          nodeFs.writeFileSync(temp, Buffer.from(stored.data))
          wrote = true
        } else {
          const hostPath = typeof attachments.fileHostPath === 'function' ? attachments.fileHostPath(item.ref) : undefined
          if (hostPath && nodeFs.existsSync(hostPath)) {
            nodeFs.copyFileSync(hostPath, temp)
            wrote = true
          } else if (typeof attachments.readFileStream === 'function') {
            const out = nodeFs.createWriteStream(temp)
            try {
              for await (const chunk of attachments.readFileStream(item.ref)) {
                if (!out.write(Buffer.from(chunk))) await new Promise(resolve => out.once('drain', resolve))
              }
              await new Promise((resolve, reject) => out.end(error => (error ? reject(error) : resolve())))
              wrote = true
            } catch (error) {
              try { out.destroy() } catch { /* ignore */ }
              throw error
            }
          }
        }
        if (!wrote) throw new Error('宿主不支持读取该附件')
        nodeFs.renameSync(temp, abs)
        room.suppress?.set?.(rel, Date.now() + 4000)
        saved.push({ item, rel })
      } catch (error) {
        this.log.warn('ai-room attachment copy failed', error?.message || error)
      }
    }
    return saved
  }

  /** Follow one Session log and mirror local user/assistant messages into the room. */
  async followStream(room, sessionId, binding) {
    const signal = binding.abort.signal
    const stream = this.ctx.sessionController.follow({ address: { kind: 'session', sessionId }, assistantStream: true }, signal)
    const senderId = this.hub.memberId
    const conv = String(sessionId).replace(/^session-/, '').slice(0, 6)
    try {
      for await (const frame of stream) {
        if (signal.aborted) return
        if (frame?.type === 'assistant-stream') { this.acceptAssistantFrame(sessionId, frame.frame); continue }
        if (frame?.type === 'snapshot') { this.initLiveFromSnapshot(sessionId, frame); continue }
        if (frame?.type !== 'event') continue
        const event = frame.event
        if (!event || typeof event.type !== 'string') continue
        if (event.type === 'turn/start') { this.noteTurnStart(sessionId, event.time); continue }
        if (event.type === 'turn/end') {
          this.noteTurnEnd(sessionId)
          if (quotaFailureOfEvent(event)) this.setQuota(room, false)
          continue
        }
        if (event.type === 'user/message') {
          const rawText = textOf(event.data)
          const attachments = attachmentsOf(event.data)
          // 运行时上下文注入（system-reminder/技能表/记忆等）不入房。
          if ((!rawText && attachments.length === 0) || (rawText && isContextNoise(rawText))) continue
          const fp = rawText ? sha1(rawText) : ''
          if (fp && binding.aiFingerprints.has(fp)) {
            // 这是「对方 AI 输出」的注入：开启静默窗——本机 AI 的反应只留在本地，不广播，防止双机 AI 接龙烧 token。
            binding.suppressUntil = Date.now() + 600000
            continue
          }
          if (fp && binding.fingerprints.has(fp)) {
            // 对方用户请求（或历史记录）的注入：恢复正常广播。
            binding.suppressUntil = 0
            continue
          }
          // 未知来源的房间前缀文本（如用户手动粘贴）不广播。
          if (rawText.startsWith('【房间')) continue
          // 本机用户自己说话：恢复正常广播。
          binding.suppressUntil = 0
          // 用户通过 DSH 输入框发送的附件：复制到共享文件夹，并把共享文件链接带进房间消息。
          const saved = attachments.length ? await this.saveUserAttachments(room, attachments) : []
          const linkLines = saved.map(({ item, rel }) => {
            const label = attachmentName(item.name).replace(/[\[\]]/g, '_')
            return `${item.kind === 'image' ? '!' : ''}[${label}](<${rel}>)`
          })
          const text = [rawText, ...linkLines].filter(Boolean).join('\n\n')
          if (!text) continue
          // 命令唤醒：按本机「唤醒对方AI」选择器，把唤醒目标成员带在消息上。
          const wake = this.wakeTargets(room)
          const stored = this.sendOutbound(room, {
            from: { id: senderId, name: this.hub.memberName || this.hub.machine, kind: 'user', side: 'local', conv },
            kind: 'chat', text,
            threadId: binding.threadId || conv,
            ...(binding.threadTitle ? { threadTitle: binding.threadTitle } : {}),
            ...(wake.length ? { wake } : {}),
          })
          if (stored) this.noteDelivered(room, sessionId, stored.seq)
          if (stored) this.notifySessionChange(room, sessionId, 'chat')
        } else if (event.type === 'assistant/message') {
          const text = assistantTextOf(event.data)
          const thinking = assistantThinkingOf(event.data)
          if (!text) continue
          // 同一段回复可能落两条事件（attempt + committed），15 秒内完全相同只处理一次。
          const now = Date.now()
          if (text === binding.lastAssistantText && now - binding.lastAssistantAt < 15000) continue
          if (binding.suppressReplies > 0) { binding.suppressReplies -= 1; continue }
          if (now < (binding.suppressUntil || 0)) continue // 静默窗内：对方 AI 输出引发的本机反应不上墙
          binding.lastAssistantText = text
          binding.lastAssistantAt = now
          const stored = this.sendOutbound(room, {
            from: { id: senderId, name: this.hub.memberName || this.hub.machine, kind: 'ai', side: 'local', conv },
            kind: 'chat', text,
            threadId: binding.threadId || conv,
            ...(binding.threadTitle ? { threadTitle: binding.threadTitle } : {}),
            ...(thinking ? { thinking } : {}),
          })
          if (stored) this.noteDelivered(room, sessionId, stored.seq)
          if (room.localQuotaOk === false) this.setQuota(room, true)
          this.clearLiveThinking(sessionId)
          if (stored) this.notifySessionChange(room, sessionId, 'chat')
        } else if (event.type === 'assistant/attempt' || event.type === 'turn/end') {
          if (quotaFailureOfEvent(event)) this.setQuota(room, false)
        }
      }
    } finally {
      this.live.delete(String(sessionId))
      const map = this.bindings.get(room.id)
      if (map && map.get(sessionId) === binding) map.delete(sessionId)
    }
  }

  /** Live state container for one session (process-local; never persisted). */
  liveEntry(sessionId) {
    const key = String(sessionId || '')
    let entry = this.live.get(key)
    if (!entry) {
      entry = { running: false, startedAt: 0, thinking: '', answer: '', active: false, attemptId: '', updatedAt: 0 }
      this.live.set(key, entry)
    }
    return entry
  }

  /** A Turn started: show the native running indicator; reset live reasoning for the new Turn. */
  noteTurnStart(sessionId, time) {
    const entry = this.liveEntry(sessionId)
    if (!entry.running) { entry.running = true; entry.startedAt = Number(time) || Date.now() }
    entry.active = false
    entry.thinking = ''
    entry.answer = ''
    entry.updatedAt = Date.now()
  }

  noteTurnEnd(sessionId) {
    const entry = this.live.get(String(sessionId || ''))
    if (!entry) return
    entry.running = false
    entry.startedAt = 0
    entry.active = false
    entry.thinking = ''
    entry.answer = ''
    entry.lastStateAt = Date.now()
    entry.updatedAt = Date.now()
  }

  clearLiveThinking(sessionId) {
    const entry = this.live.get(String(sessionId || ''))
    if (!entry) return
    entry.active = false
    entry.thinking = ''
    entry.answer = ''
    entry.updatedAt = Date.now()
  }

  /** Fold one process-local assistant-stream frame (start/chunk/end) into the live state. */
  acceptAssistantFrame(sessionId, frame) {
    const key = String(sessionId || '')
    if (!key || !frame || typeof frame.type !== 'string') return
    const entry = this.liveEntry(key)
    if (frame.type === 'start') {
      if (!entry.running) { entry.running = true; entry.startedAt = Date.now() }
      entry.active = true
      entry.attemptId = String(frame.attemptId || '')
      entry.thinking = ''
      entry.answer = ''
      entry.updatedAt = Date.now()
      return
    }
    if (frame.type === 'chunk') {
      const chunk = frame.chunk || {}
      if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
        entry.thinking = (entry.thinking + chunk.text).slice(-20000)
        entry.updatedAt = Date.now()
      } else if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        entry.answer = (entry.answer + chunk.text).slice(-20000)
        entry.updatedAt = Date.now()
      }
      return
    }
    if (frame.type === 'end') {
      const outcome = frame.outcome || {}
      entry.active = false
      entry.updatedAt = Date.now()
      // 最终消息/失败尝试已落盘（或放弃）：清掉实时思考；running 保持到 turn/end（工具调用期间仍显示状态）。
      if (outcome.kind === 'abandoned') { entry.thinking = ''; entry.answer = '' }
      else if (outcome.kind === 'committed' && (outcome.eventType === 'assistant/message' || outcome.eventType === 'assistant/attempt')) { entry.thinking = ''; entry.answer = '' }
    }
  }

  /** Initialize live state from the follow opening snapshot (may already be mid-turn / mid-stream). */
  initLiveFromSnapshot(sessionId, frame) {
    const records = Array.isArray(frame?.records) ? frame.records : []
    let running = false
    let startedAt = 0
    for (const record of records) {
      const event = record && record.event ? record.event : record
      if (!event || typeof event.type !== 'string') continue
      if (event.type === 'turn/start') { running = true; startedAt = Number(event.time) || Date.now() }
      else if (event.type === 'turn/end') { running = false }
    }
    const attempt = frame?.assistantStream?.activeAttempt
    if (attempt) running = true
    if (running) this.noteTurnStart(sessionId, startedAt || Date.now())
    else this.noteTurnEnd(sessionId)
    if (attempt) {
      const entry = this.liveEntry(sessionId)
      entry.active = true
      entry.attemptId = String(attempt.attemptId || '')
      entry.updatedAt = Date.now()
    }
  }

  /** Lightweight live status poll for RoomFrame's native running rows. */
  async readSessionLive(room, sessionId) {
    const target = sessionId || room?.sessionId
    if (!target) throw new Error('缺少 sessionId')
    let entry = this.live.get(String(target))
    // 没有实时帧时用会话运行状态兜底（最多每 1.2 秒问一次）；已经有实时帧时以 follow 帧为准。
    if (!entry || (!entry.running && Date.now() - (entry.lastStateAt || 0) > 1200)) {
      let probed
      try {
        const state = await this.ctx.sessionController.state({ sessionId: target }, AbortSignal.timeout(3000))
        if (typeof state?.running === 'boolean') probed = state.running
      } catch { /* best effort */ }
      entry = this.liveEntry(target)
      entry.lastStateAt = Date.now()
      if (probed === true && !entry.running) {
        entry.running = true
        if (!entry.startedAt) entry.startedAt = Date.now()
      }
    }
    const running = entry ? entry.running === true : false
    const now = Date.now()
    const active = running === true && entry
    return {
      running: running === true,
      thinking: active ? (entry.thinking || '') : '',
      answer: active ? (entry.answer || '') : '',
      startedAt: active && entry.startedAt ? entry.startedAt : 0,
      elapsedMs: active && entry.startedAt ? Math.max(0, now - entry.startedAt) : 0,
      active: active ? entry.active === true : false,
      updatedAt: entry ? entry.updatedAt : 0,
    }
  }

  sendOutbound(room, partial) {
    const msg = { id: uid('msg-'), ts: Date.now(), ...partial }
    return this.hub.broadcast(room, msg, (r, stored) => this.sendRemoteFn(r, stored))
  }

  /** 发送者是否被允许（房主或已批准成员）。 */
  isSenderAllowed(room, senderId) {
    if (!senderId || senderId === this.hub.memberId) return true
    if (room.ownerId && senderId === room.ownerId) return true
    return room.approvedMembers.has(senderId)
  }

  /** 房主控制消息（加入批准 / 移除 / 拒绝）。返回是否已处理。 */
  handleControl(room, msg, senderId) {
    if (msg.kind === 'join-approved') {
      if (room.ownerId && room.ownerId !== senderId) return true
      if (!room.ownerId) room.ownerId = senderId
      if (msg.memberId === this.hub.memberId) {
        if (!room.approved) {
          room.approved = true
          room.kicked = false
          room.approvedMembers.add(this.hub.memberId)
          this.hub.save()
          this.sendState(room)
          this.systemNote(room, '房主已同意加入。')
          // 向房主拉取房间此前的对话记录（入本地日志，供「载入房间对话」使用）。
          this.sendControl(room, { id: uid('hr-'), ts: Date.now(), from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'owner', side: 'local' }, kind: 'history-request' })
          room._historyRetry = { at: Date.now(), tries: 0 }
        }
      } else if (msg.memberId && !room.approvedMembers.has(msg.memberId)) {
        room.approvedMembers.add(msg.memberId)
        this.hub.save()
      }
      return true
    }
    if (msg.kind === 'join-kicked' || msg.kind === 'join-rejected') {
      if (room.ownerId && room.ownerId !== senderId) return true
      if (msg.memberId === this.hub.memberId) {
        room.approved = false
        room.kicked = true
        room.approvedMembers.delete(this.hub.memberId)
        this.hub.save()
      } else if (msg.memberId) {
        room.approvedMembers.delete(msg.memberId)
        room.members.delete(msg.memberId)
        room.pendingMembers.delete(msg.memberId)
        this.hub.save()
      }
      return true
    }
    if (msg.kind === 'history' && Array.isArray(msg.messages)) {
      if (room.ownerId && room.ownerId !== senderId) return true
      let added = 0
      for (const item of msg.messages) {
        if (!item || typeof item.id !== 'string') continue
        try { if (this.hub.ingest(room, item)) added += 1 } catch { /* skip bad item */ }
      }
      if (added > 0) this.hub.save()
      room._historyRetry = null
      return true
    }
    return false
  }

  /** 向房间发送加入申请（未获批准前由定时器重复发送）。 */
  sendJoinRequest(room) {
    if (room.ownerId === this.hub.memberId || room.approved || room.kicked) return
    const msg = { id: uid('jr-'), ts: Date.now(), kind: 'join-request', from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, machine: this.hub.machine, kind: 'owner', side: 'local' } }
    try { this.sendRemoteFn(room, msg) } catch { /* 无链路时忽略 */ }
  }

  /** 审批后历史请求可能丢包：每 5 秒重发一次，最多 10 次（约 50 秒）。 */
  retryHistoryRequest(room) {
    const r = room._historyRetry
    if (!r || room.kicked || !room.approved) return
    if (r.tries >= 10 || Date.now() - r.at < 5000) return
    r.tries += 1
    r.at = Date.now()
    this.sendControl(room, { id: uid('hr-'), ts: Date.now(), from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'owner', side: 'local' }, kind: 'history-request' })
  }

  /** 广播一条控制/即时消息（不进日志、不写 transcript）。 */
  sendControl(room, msg) {
    try { this.sendRemoteFn(room, msg) } catch { /* 无链路时忽略 */ }
  }

  /** 记录某会话已「交付」到的房间聊天 seq（避免重复注入历史）。 */
  noteDelivered(room, sessionId, seq) {
    if (!sessionId || !seq) return
    if (!room.historyBySession) room.historyBySession = {}
    const prev = room.historyBySession[sessionId] || 0
    if (seq > prev) { room.historyBySession[sessionId] = seq; this.hub.save() }
  }

  /** 读取房间此前的对话（chat，非系统），优先 room-log.jsonl，回退内存 ring。 */
  readRoomChats(room, max = 200) {
    const out = []
    try {
      const raw = nodeFs.readFileSync(nodePath.join(room.folder, 'room-log.jsonl'), 'utf8')
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const m = JSON.parse(line)
          if (m && m.kind === 'chat' && typeof m.text === 'string' && m.from?.kind !== 'system') out.push(m)
        } catch { /* skip bad line */ }
      }
    } catch { /* log missing: fall back to ring */ }
    if (out.length === 0) {
      for (const m of room.ring) {
        if (m.kind === 'chat' && typeof m.text === 'string' && m.from?.kind !== 'system') out.push(m)
      }
    }
    return out.slice(-max).map(m => ({
      id: String(m.id), ts: m.ts || Date.now(), seq: m.seq || 0, kind: 'chat',
      from: { id: m.from?.id || 'unknown', name: m.from?.name || '对方', kind: m.from?.kind || 'user' },
      text: dedupeRepeatedText(m.text).slice(0, 600),
      ...(typeof m.thinking === 'string' && m.thinking.trim() !== ''
        ? { thinking: dedupeRepeatedText(m.thinking).slice(0, 8000) }
        : {}),
    }))
  }

  /**
   * 当前对话自己的记录（不是整个房间的日志）：把 DSH 会话事件转成聊天气泡。
   * 返回 { messages, hasMore, oldestSeq }，可用 beforeSeq 向前翻页。
   */
  async readSessionChat(room, sessionId, { max = 120, beforeSeq } = {}) {
    const target = sessionId || room.sessionId
    if (!target) throw new Error('缺少 sessionId')
    if (typeof this.ctx.sessionController.events !== 'function') throw new Error('宿主不支持读取对话记录')
    const limit = Math.min(200, Math.max(1, Number(max) || 120))
    let page
    try {
      page = await this.ctx.sessionController.events({
        address: { kind: 'session', sessionId: target },
        maxMessages: limit + 1,
        ...(Number(beforeSeq) > 0 ? { beforeSeq: Number(beforeSeq) } : {}),
      }, AbortSignal.timeout(20000))
    } catch (error) {
      throw new Error('读取对话记录失败：' + (error?.message || error))
    }
    const localName = this.hub.memberName || this.hub.machine
    const members = room.members && typeof room.members.values === 'function' ? [...room.members.values()] : []
    const peerIdOf = name => {
      const peer = members.find(m => m.name === name)
      return peer ? peer.id : 'peer:' + name
    }
    const messages = []
    for (const rec of (page && page.records) || []) {
      const ev = rec && rec.event ? rec.event : rec
      if (!ev || typeof ev.type !== 'string') continue
      const seq = Number(ev.seq) || 0
      const ts = Number(ev.time) || 0
    if (ev.type === 'user/message') {
      let text = textOf(ev.data)
      const attachmentLinks = attachmentsOf(ev.data).map(item => this.attachmentLink(room, item)).filter(Boolean)
      if (attachmentLinks.length) text = [text, ...attachmentLinks].filter(Boolean).join('\n\n')
      if (!text || isContextNoise(text)) continue
        if (text.startsWith(HANDOVER_MARK)) {
          messages.push({
            seq, ts, kind: 'note',
            from: { id: 'system', name: '灵犀', kind: 'system' },
            text: /读取共享文件夹里的/.test(text) ? `让 AI 读取了 ${HANDOVER_FILE}` : `让 AI 把当前对话整理成了 ${HANDOVER_FILE}`,
          })
          continue
        }
        const peer = parseInjectedRoomText(text)
        if (peer) {
          messages.push({ seq, ts, kind: 'chat', from: { id: peerIdOf(peer.name), name: peer.name, kind: peer.kind, side: 'remote' }, text: peer.text })
          continue
        }
        if (text.startsWith('【房间')) continue // 旧版的自动历史注入不再显示
        messages.push({ seq, ts, kind: 'chat', from: { id: this.hub.memberId, name: localName, kind: 'user', side: 'local' }, text })
      } else if (ev.type === 'assistant/message') {
        const text = assistantTextOf(ev.data)
        const thinking = assistantThinkingOf(ev.data)
        if (!text) continue
        const prev = messages[messages.length - 1]
        if (prev && prev.from.kind === 'ai' && prev.text === text && (prev.thinking || '') === (thinking || '')) continue
        messages.push({
          seq, ts, kind: 'chat', from: { id: this.hub.memberId, name: localName, kind: 'ai', side: 'local' }, text,
          ...(thinking ? { thinking } : {}),
        })
      }
    }
    const hasMore = Boolean(page && page.hasMore) || messages.length > limit
    const out = messages.slice(-limit)
    let running = false
    try {
      const state = await this.ctx.sessionController.state({ sessionId: target }, AbortSignal.timeout(5000))
      running = state?.running === true
    } catch { /* status is best-effort */ }
    return { messages: out, hasMore, oldestSeq: out.length ? out[0].seq : 0, running }
  }

  /**
   * 一条房间对话线程（= 当前 DSH 对话）自己的聊天记录：本地/对方消息、AI 回复、思考都在这一条线程里。
   * 主对话兼容旧版本：升级前没有 threadId 的面板消息/系统备注仍显示在主对话线程，避免历史消失。
   */
  async readThreadChat(room, threadId, { max = 120, beforeSeq, sessionId } = {}) {
    const tid = String(threadId || '').trim()
    if (!tid) throw new Error('缺少对话线程')
    const limit = Math.min(200, Math.max(1, Number(max) || 120))
    const before = Math.max(0, Number(beforeSeq) || 0)
    const rows = this.hub.readChats(room, limit + 1, before, tid, true)
    const hasMore = rows.length > limit
    const out = hasMore ? rows.slice(-limit) : rows
    const targetSession = sessionId && threadIdOfSession(sessionId) === tid
      ? sessionId
      : (tid === threadIdOfSession(room.sessionId) ? room.sessionId : '')
    let running = false
    if (targetSession) {
      try {
        const state = await this.ctx.sessionController.state({ sessionId: targetSession }, AbortSignal.timeout(5000))
        running = state?.running === true
      } catch { /* status is best-effort */ }
    }
    return { messages: out, hasMore, oldestSeq: out.length ? (out[0].seq || 0) : 0, running }
  }

  /** Inbound message from the link: dedupe, gate by approval, log, act. */
  async admitInbound(room, msg, senderHint) {
    if (!msg || typeof msg.id !== 'string') return
    const senderId = senderHint || msg.from?.id
    if (senderId === this.hub.memberId) return // 自己发出的回显
    if (this.handleControl(room, msg, senderId)) return
    if (msg.kind === 'join-request') {
      if (room.ownerId === this.hub.memberId && senderId && senderId !== room.ownerId) {
        if (room.approvedMembers.has(senderId)) {
          // 已批准成员重复申请（例如本机状态丢失）：重发一次批准，帮助其恢复。
          this.sendControl(room, { id: uid('appr-'), ts: Date.now(), from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'owner', side: 'local' }, kind: 'join-approved', memberId: senderId })
        } else {
          const prev = room.pendingMembers.get(senderId)
          const name = msg.from?.name || senderId
          if (!prev || prev.name !== name) {
            room.pendingMembers.set(senderId, { id: senderId, name, machine: msg.from?.machine || '', at: Date.now() })
            this.hub.save()
          }
        }
      }
      return
    }
    if (!this.isSenderAllowed(room, senderId)) {
      // 未批准发送者的其它消息：丢弃；房主侧顺手登记为待审批申请。
      if (room.ownerId === this.hub.memberId && senderId && !room.pendingMembers.has(senderId)) {
        room.pendingMembers.set(senderId, { id: senderId, name: msg.from?.name || senderId, machine: msg.from?.machine || '', at: Date.now() })
        this.hub.save()
      }
      return
    }
    if (msg.kind === 'history-request') {
      // 房主收到成员的补历史请求：回发最近 150 条房间对话（控制消息，不进日志/不触发 AI）。
      if (room.ownerId === this.hub.memberId && senderId && senderId !== this.hub.memberId) {
        this.sendControl(room, { id: uid('hist-'), ts: Date.now(), from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'owner', side: 'local' }, kind: 'history', messages: this.readRoomChats(room, 150) })
      }
      return
    }
    if (room.kicked) return // 已被房主移除：不再处理任何聊天
    if (msg.kind === 'chat') {
      // Only after the log records it do we prompt, so the transcript and the Session agree.
      const stored = this.hub.ingest(room, { ...msg, from: { ...msg.from, side: 'remote' } })
      if (!stored) return
      // 系统备注（请求回执等）只进记录/面板聊天，不注入 AI，避免无谓的回合与报错。
      if (stored.from?.kind === 'system') return
      // 对方 AI 的输出：只缓存为上下文，不唤醒本机 AI。
      if (stored.from?.kind === 'ai') {
        this.rememberPeerAi(room, stored)
        return
      }
      // 命令唤醒：消息的 wake 列表包含本机时，就注入本机 AI（发送方「唤醒AI」选中了本机）。
      const woken = Array.isArray(msg.wake) && msg.wake.includes(this.hub.memberId)
      if (!woken) {
        this.noteDelivered(room, this.sessionForThread(room, stored.threadId) || room.sessionId, stored.seq)
        return
      }
      await this.promptRoom(room, stored)
      return
    }
    this.hub.ingest(room, msg)
    if (msg.kind === 'member' && msg.event === 'join' && msg.member?.id && room.ownerId === this.hub.memberId) {
      // 房主广播的成员加入事件即授权。
      room.approvedMembers.add(msg.member.id)
      this.hub.save()
    }
    if (msg.kind === 'state' && msg.state && msg.from?.id) {
      if (!room.members.has(msg.from.id)) {
        room.members.set(msg.from.id, { id: msg.from.id, name: msg.from.name || '对方', machine: msg.from.name || '对方', kind: 'owner', side: 'remote', lastSeen: Date.now() })
      }
      // 房间名带更新时间：只接受比本地更新的改名（任一成员改名都会同步到其他端），周期状态不会来回覆盖。
      const remoteNameTs = Number(msg.roomNameTs) || 0
      const localNameTs = Number(room.nameUpdatedAt) || 0
      // 旧数据都没有时间戳（0）时以房主的房间名为准；时间戳相同就避免来回覆盖。
      const nameWins = remoteNameTs > localNameTs || (remoteNameTs === localNameTs && msg.from.id === room.ownerId)
      if (typeof msg.roomName === 'string' && nameWins) {
        const nextName = cleanRoomName(msg.roomName)
        if (nextName && nextName !== room.name) {
          room.name = nextName
          room.nameUpdatedAt = Math.max(remoteNameTs, localNameTs)
          this.hub.save()
        }
      }
      room.setMemberState(msg.from.id, msg.state)
      return
    }
    if (msg.kind === 'quota') {
      room.remoteQuotaOk = msg.ok !== false
    }
    if (msg.kind === 'file' && Array.isArray(msg.files)) this.onFiles?.(room, msg)
  }

  /** 本机「唤醒对方AI」选择器 → 本条消息要唤醒的成员 id 列表（不含本机）。 */
  wakeTargets(room) {
    return selectorTargetIds(room.toggles?.(this.config)?.wake, room.members.values(), this.hub.memberId)
  }

  /** 缓存对方 AI 的输出，等本机 AI 下一次被唤醒时一起带入（不单独唤醒）。 */
  rememberPeerAi(room, stored) {
    const who = stored.from ? `${stored.from.name}${stored.from.kind === 'ai' ? ' 的 AI' : ''}` : '对方'
    const line = `${who}：${String(stored.text).replace(/\r?\n/g, ' ').slice(0, PEER_AI_CONTEXT_CHARS)}`
    const threadKey = String(stored.threadId || '').trim()
    if (threadKey && threadKey !== 'general') {
      if (!room._peerAiContextByThread || typeof room._peerAiContextByThread !== 'object') room._peerAiContextByThread = {}
      const arr = Array.isArray(room._peerAiContextByThread[threadKey]) ? room._peerAiContextByThread[threadKey] : (room._peerAiContextByThread[threadKey] = [])
      arr.push(line)
      if (arr.length > PEER_AI_CONTEXT_MAX) arr.shift()
    } else {
      if (!Array.isArray(room._peerAiContext)) room._peerAiContext = []
      room._peerAiContext.push(line)
      if (room._peerAiContext.length > PEER_AI_CONTEXT_MAX) room._peerAiContext.shift()
    }
    this.noteDelivered(room, this.sessionForThread(room, threadKey) || room.sessionId, stored.seq)
  }

  /** threadId（会话短 id）→ 本机房间工作区里的对应对话；找不到/大厅时回主对话。 */
  sessionForThread(room, threadId) {
    const tid = String(threadId || '').trim()
    if (!tid || tid === 'general') return room.sessionId || null
    try {
      return this.hub.roomSessionIds(room).find(id => threadIdOfSession(id) === tid) || room.sessionId || null
    } catch { return room.sessionId || null }
  }

  /** Inject one inbound chat message into its own conversation thread as a prompt (fallback primary). */
  async promptRoom(room, stored) {
    if (stored.from?.kind === 'ai') { this.rememberPeerAi(room, stored); return }
    // 本机额度已用尽：不再向本机会话注入（避免每来一条房间消息就触发一次红色额度报错）。
    // 消息已进房间日志，额度恢复后统一补注入。
    if (room.localQuotaOk === false) {
      if (!Array.isArray(room._deferredPrompts)) room._deferredPrompts = []
      room._deferredPrompts.push(stored)
      if (room._deferredPrompts.length > 50) room._deferredPrompts.shift()
      return
    }
    const who = stored.from ? `${stored.from.name}${stored.from.kind === 'ai' ? ' 的 AI' : ''}` : '对方'
    const threadKey = String(stored.threadId || '').trim()
    const threaded = Boolean(threadKey && threadKey !== 'general')
    const queuedArr = threaded
      ? (room._peerAiContextByThread && Array.isArray(room._peerAiContextByThread[threadKey]) ? room._peerAiContextByThread[threadKey] : [])
      : (Array.isArray(room._peerAiContext) ? room._peerAiContext : [])
    const queued = queuedArr.length
      ? `【房间 ${room.id}】此前对方 AI 的输出（仅供了解上下文）：\n${queuedArr.join('\n---\n')}\n\n`
      : ''
    if (threaded) { if (room._peerAiContextByThread) delete room._peerAiContextByThread[threadKey] }
    else room._peerAiContext = []
    const text = queued + `【房间 ${room.id}】来自对方（${who}）：\n${stored.text}`
    let sessionId = threaded ? this.sessionForThread(room, threadKey) : (room.sessionId || null)
    if (!sessionId) { try { sessionId = await this.bindRoom(room) } catch { sessionId = null } }
    if (!sessionId) return // 房间工作区还没有对话：消息留在房间日志里，等用户开对话后随历史一起载入
    let map = this.bindings.get(room.id)
    if (!map) { map = new Map(); this.bindings.set(room.id, map) }
    if (!map.has(sessionId)) this.followSession(room, sessionId)
    const binding = map.get(sessionId)
    if (binding) {
      // 对方 AI 的输出走 aiFingerprints（注入后开静默窗）；对方用户的请求走 fingerprints（注入后恢复广播）。
      if (stored.from?.kind === 'ai') binding.aiFingerprints.add(sha1(text))
      else binding.fingerprints.add(sha1(text))
    }
    const signal = binding?.abort.signal ?? AbortSignal.timeout(120000)
    try {
      await this.ctx.sessionController.prompt({
        requestId: 'air-' + stored.id,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
        clientTimeZone: 'Asia/Shanghai',
      }, signal)
      this.noteDelivered(room, sessionId, stored.seq)
    } catch (error) {
      this.log.warn('ai-room prompt failed', error?.message || error)
      this.systemNote(room, `消息注入本机会话失败：${error?.message || error}`)
    }
  }

  systemNote(room, text) {
    this.sendOutbound(room, { from: { id: 'system', name: 'ai-room', kind: 'system', side: 'local' }, kind: 'chat', text })
  }

  /** Subscribe to per-session changes for the DSH UI SSE route. Returns unsubscribe. */
  subscribeChanges(fn) {
    if (typeof fn !== 'function') return () => {}
    this.changeListeners.add(fn)
    return () => this.changeListeners.delete(fn)
  }

  notifySessionChange(room, sessionId, kind = 'chat') {
    const info = { roomId: room?.id || '', sessionId: String(sessionId || ''), kind }
    for (const fn of [...this.changeListeners]) { try { fn(info) } catch { /* 订阅者异常不影响主流程 */ } }
  }

  /** 广播本机成员状态（AI 名称、token 余量、两个开关），随开关变更与定时器调用。 */
  sendState(room) {
    const toggles = room.toggles(this.config)
    this.sendOutbound(room, {
      from: { id: this.hub.memberId, name: this.hub.memberName || this.hub.machine, kind: 'ai', side: 'local' },
      kind: 'state',
      roomName: room.name,
      roomNameTs: room.nameUpdatedAt || 0,
      threads: this.threadsWire(room),
      state: { ai: this.hub.memberName || this.hub.machine, quota: this.hub.selfQuota ?? '未知', quotaTs: Date.now(), ...toggles },
    })
    // 成员/权限/房间名变化时也让本机 RoomFrame 立即刷新状态（独立面板走自己的 SSE）。
    this.notifySessionChange(room, '', 'state')
  }

  broadcastStateAll() {
    for (const room of this.hub.listRooms()) { try { this.sendState(room) } catch { /* 房间正被关闭 */ } }
  }

  /** Record this machine's quota state and tell the room. */
  setQuota(room, ok) {
    if (room.localQuotaOk === ok) return
    room.localQuotaOk = ok
    this.sendOutbound(room, { from: { id: 'system', name: this.hub.memberName || this.hub.machine, kind: 'system', side: 'local' }, kind: 'quota', ok })
    if (ok) this.flushDeferredPrompts(room).catch(() => {})
  }

  /** 额度恢复后，把暂停注入的房间消息补进主对话（不重复进日志）。 */
  async flushDeferredPrompts(room) {
    const pending = Array.isArray(room._deferredPrompts) ? room._deferredPrompts : []
    room._deferredPrompts = []
    for (let i = 0; i < pending.length; i += 1) {
      const stored = pending[i]
      if (room.localQuotaOk === false) {
        room._deferredPrompts = pending.slice(i)
        break
      }
      if (!stored || stored.from?.kind === 'system') continue
      try { await this.promptRoom(room, stored) } catch { /* 单条失败不影响其余 */ }
    }
  }

  /** 把一段「历史对话」作为上下文注入指定会话（不广播、不触发 AI 逐条回复）。 */
  async injectContext(room, sessionId, text) {
    const target = sessionId || room.sessionId
    if (!target) throw new Error('目标对话不存在')
    let map = this.bindings.get(room.id)
    if (!map) { map = new Map(); this.bindings.set(room.id, map) }
    if (!map.has(target)) this.followSession(room, target)
    const binding = map.get(target)
    if (binding) {
      binding.fingerprints.add(sha1(text))
      binding.suppressReplies = (binding.suppressReplies || 0) + 1
    }
    const signal = binding?.abort.signal ?? AbortSignal.timeout(120000)
    await this.ctx.sessionController.prompt({
      requestId: 'air-import-' + Date.now(),
      sessionId: target,
      mode: 'queue',
      content: [{ type: 'text', text }],
      clientTimeZone: 'Asia/Shanghai',
    }, signal)
  }

  /** 载入已有对话：读源对话记录，作为上下文注入房间工作区的选定对话（原对话不动）。 */
  async importConversation(room, sourceSessionId, targetSessionId) {
    if (!sourceSessionId) throw new Error('请选择要载入的对话')
    const target = targetSessionId || room.sessionId
    const allowed = new Set(this.hub.roomSessionIds(room))
    if (!target || !allowed.has(target)) throw new Error('目标对话不在房间工作区内')
    let page
    try {
      page = await this.ctx.sessionController.events({
        address: { kind: 'session', sessionId: sourceSessionId },
        maxMessages: 200,
      }, AbortSignal.timeout(20000))
    } catch (error) {
      throw new Error('读取所选对话失败：' + (error?.message || error))
    }
    const lines = []
    for (const rec of (page && page.records) || []) {
      const ev = rec && rec.event ? rec.event : rec
      if (!ev || typeof ev.type !== 'string') continue
      if (ev.type === 'user/message') {
        const text = textOf(ev.data)
        if (!text || isContextNoise(text) || text.startsWith('【房间')) continue
        lines.push('用户：' + text.replace(/\r?\n/g, ' ').slice(0, 500))
      } else if (ev.type === 'assistant/message') {
        const text = assistantTextOf(ev.data)
        if (!text) continue
        lines.push('AI：' + text.replace(/\r?\n/g, ' ').slice(0, 500))
      }
    }
    if (lines.length === 0) throw new Error('所选对话没有可载入的消息')
    const text = `【载入的历史对话】以下内容来自另一个对话的记录（共 ${lines.length} 条），仅供了解上下文，不需要逐条回复，也不要把这段话再发到房间：\n${lines.join('\n')}`
    await this.injectContext(room, target, text)
    return { imported: lines.length, targetSessionId: target }
  }

  /** 退出房间时释放该房间的全部绑定（中止 follow，允许同号重建）。 */
  disposeRoom(roomId) {
    const map = this.bindings.get(roomId)
    if (map) {
      for (const binding of map.values()) { try { binding.abort.abort() } catch { /* gone */ } }
      this.bindings.delete(roomId)
    }
  }

  dispose() {
    for (const map of this.bindings.values()) {
      for (const binding of map.values()) { try { binding.abort.abort() } catch { /* gone */ } }
    }
    this.bindings.clear()
  }
}
