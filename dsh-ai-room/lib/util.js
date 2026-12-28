/** Small shared helpers for ai-room. @module */

import nodeCrypto from 'node:crypto'
import nodeFs from 'node:fs'
import nodePath from 'node:path'

export const path = nodePath

/** Short random id, url-safe. */
export function uid(prefix = '') {
  return prefix + nodeCrypto.randomBytes(6).toString('base64url')
}

/** 强房号：10 位大写字母+数字（去掉 0/O/1/I/L 易混字符），约 1e15 组合 —— 无法靠猜号撞房。 */
export function strongRoomId() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ'
  const digits = '23456789'
  const alphabet = letters + digits
  for (;;) {
    let out = ''
    for (let i = 0; i < 10; i += 1) out += alphabet[nodeCrypto.randomInt(alphabet.length)]
    if (/[A-Z]/.test(out) && /[0-9]/.test(out)) return out
  }
}

/** 房号强度校验：空串允许（自动生成）；非空要求 ≥8 位、字母+数字混合、仅 [A-Za-z0-9_-]。 */
export function roomIdStrengthError(roomId) {
  const id = String(roomId ?? '')
  if (id === '') return null
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return '房号只能包含字母、数字、- 和 _'
  if (id.length < 8) return '房号强度不足：至少 8 位（建议 10 位字母数字混合，点「换一个」自动生成）'
  if (!/[A-Za-z]/.test(id) || !/[0-9]/.test(id)) return '房号强度不足：需同时包含字母和数字'
  return null
}

/** Stable fingerprint of a text, used to keep injected room texts from echoing. */
export function sha1(text) {
  return nodeCrypto.createHash('sha1').update(String(text), 'utf8').digest('hex')
}

/** Member id for this machine+process. */
export function localMemberId() {
  return uid('m-')
}

/** Read a JSON file; undefined when missing or broken. */
export function readJson(file) {
  try { return JSON.parse(nodeFs.readFileSync(file, 'utf8')) } catch { return undefined }
}

/** Write a JSON file atomically enough for a single-host registry. */
export function writeJson(file, value) {
  const tmp = file + '.tmp'
  nodeFs.mkdirSync(nodePath.dirname(file), { recursive: true })
  nodeFs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  nodeFs.renameSync(tmp, file)
}

/** True when rel stays inside root (no absolute, no .. escape, not a skipped dir). */
export function safeRel(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return false
  if (nodePath.isAbsolute(rel) || rel.includes('..')) return false
  const parts = rel.split(/[\\/]+/)
  return !parts.some(part => part === '.git' || part === '.tmp' || part.length === 0)
}

/** Read one request body as UTF-8 text with a byte cap. */
export function readBody(req, capBytes = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', chunk => {
      total += chunk.length
      if (total > capBytes) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Answer one node ServerResponse with JSON. */
export function respondJson(res, status, value) {
  if (res.writableEnded) return
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

/**
 * Collect readable text from an unknown session-event payload: gathers the text of
 * {type:'text'} blocks depth-first, tolerating shape changes across versions.
 */
export function collectText(node, depth = 0, out = []) {
  if (out.length >= 64 || depth > 8 || node === null || node === undefined) return out
  if (typeof node === 'string') return out
  if (Array.isArray(node)) { for (const item of node) collectText(item, depth + 1, out); return out }
  if (typeof node === 'object') {
    if (node.type === 'text' && typeof node.text === 'string') { out.push(node.text); return out }
    for (const key of Object.keys(node)) {
      if (key === 'reasoning' || key === 'attachment') continue
      const value = node[key]
      if (value && typeof value === 'object') collectText(value, depth + 1, out)
    }
  }
  return out
}

/** Join collected blocks into one message text, bounded. */
export function textOf(node) {
  const parts = collectText(node)
  const joined = parts.filter(part => part.trim() !== '').join('\n').trim()
  return joined.length > 16000 ? joined.slice(0, 16000) + '…' : joined
}

/** Text of an assistant/message event payload: prefer the settled `message` (the `stream` repeats it). */
export function assistantTextOf(data) {
  if (data && typeof data === 'object' && data.message && typeof data.message === 'object') return textOf(data.message)
  return textOf(data)
}

/**
 * Attachment refs carried by one DSH message payload: content blocks like
 * {type:'file'|'image', attachment:{attachmentId,name,bytes,...}}. Prefer the
 * settled `message` (the `stream` repeats it), dedupe by id + media type.
 * @returns {{kind:'file'|'image', ref:object, name:string, bytes:number, mediaType:string}[]}
 */
export function attachmentsOf(data, max = 16) {
  const source = data && typeof data === 'object' && data.message && typeof data.message === 'object' ? data.message : data
  const out = []
  const seen = new Set()
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 8 || out.length >= max) return
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return }
    if (typeof node.attachmentId === 'string' && typeof node.bytes === 'number') {
      const mediaType = typeof node.mediaType === 'string' ? node.mediaType : ''
      const kind = mediaType !== '' ? 'image' : 'file'
      const key = kind + ':' + node.attachmentId
      if (!seen.has(key)) {
        seen.add(key)
        const ext = mediaType ? (mediaType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') : ''
        const name = typeof node.name === 'string' && node.name.trim()
          ? node.name.trim()
          : (kind === 'image' ? 'image-' + node.attachmentId.slice(0, 8) + (ext ? '.' + ext : '') : 'file-' + node.attachmentId.slice(0, 8))
        out.push({ kind, ref: node, name, bytes: Math.max(0, Math.floor(node.bytes)), mediaType })
      }
      return
    }
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (value && typeof value === 'object') walk(value, depth + 1)
    }
  }
  walk(source, 0)
  return out
}

/**
 * Collect reasoning/thinking text: content blocks like {type:'reasoning', text} or
 * {type:'thinking', text}, plus a plain `reasoning` string field.
 */
export function collectThinking(node, depth = 0, out = []) {
  if (out.length >= 32 || depth > 8 || node === null || node === undefined) return out
  if (typeof node === 'string') return out
  if (Array.isArray(node)) { for (const item of node) collectThinking(item, depth + 1, out); return out }
  if (typeof node === 'object') {
    if ((node.type === 'reasoning' || node.type === 'thinking') && typeof node.text === 'string') { out.push(node.text); return out }
    if (typeof node.reasoning === 'string' && node.reasoning.trim() !== '') { out.push(node.reasoning); return out }
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (value && typeof value === 'object') collectThinking(value, depth + 1, out)
    }
  }
  return out
}

/** Reasoning text of an assistant/message event payload (bounded; empty when none). */
export function assistantThinkingOf(data, max = 8000) {
  const source = data && typeof data === 'object' && data.message && typeof data.message === 'object' ? data.message : data
  const parts = collectThinking(source)
  const joined = parts.filter(part => part.trim() !== '').join('\n').trim()
  return joined.length > max ? joined.slice(0, max) + '…' : joined
}

/** Collapse a text that is the same block repeated twice (old duplicated room-log entries). */
export function dedupeRepeatedText(text) {
  const t = String(text ?? '')
  if (t.length < 12) return t
  const mid = Math.floor(t.length / 2)
  for (let cut = mid - 2; cut <= mid + 2; cut += 1) {
    if (cut <= 4) continue
    const a = t.slice(0, cut).replace(/\s+$/, '')
    const b = t.slice(cut).replace(/^\s+/, '')
    if (a.length > 3 && a === b) return a
  }
  return t
}

/** Quota/billing failure heuristic for error payloads. */
export function looksLikeQuotaError(text) {
  return /(insufficient|balance|余额不足|配额|额度|quota|402|budget|exceeded)/i.test(String(text))
}
