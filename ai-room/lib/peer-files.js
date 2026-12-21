/** 对等文件读取：对方开启《允许对方AI读取电脑文件》后，可请求其允许范围内的目录列表与文件内容。@module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { safeRel } from './util.js'

const MAX_INLINE_BYTES = 8 * 1024 * 1024

/** Resolve one requested path against a room's allowed roots; undefined when outside the grant. */
export function resolveAllowed(room, config, rel) {
  const roots = config.peerReadRoots?.length ? config.peerReadRoots : [room.folder]
  if (typeof rel !== 'string' || rel.includes('..')) return undefined
  for (const root of roots) {
    const abs = nodePath.resolve(root)
    const target = nodePath.resolve(abs, rel)
    if (target === abs || target.startsWith(abs + nodePath.sep)) return target
  }
  return undefined
}

/** Answer one peer request on the target machine; gated by its allowPeerRead toggle (persisted, no restart window). */
export function handlePeerRequest(room, config, selfMemberId, req) {
  if (!room.toggles(config).allowPeerRead) {
    return { ok: false, error: '对方未开启「允许对方AI读取电脑文件」' }
  }
  const rel = String(req.path || '')
  if (rel === '') {
    // List the allowed roots themselves so the peer AI knows what is readable.
    const roots = config.peerReadRoots?.length ? config.peerReadRoots : [room.folder]
    return { ok: true, roots, note: '可读根目录；再发 path=子路径(相对) 继续。' }
  }
  if (!safeRel(rel)) return { ok: false, error: '非法路径' }
  const abs = resolveAllowed(room, config, rel)
  if (!abs) return { ok: false, error: '路径不在可读范围内（peerReadRoots）' }
  if (req.mode === 'list') {
    let entries
    try { entries = nodeFs.readdirSync(abs, { withFileTypes: true }) } catch (error) { return { ok: false, error: String(error?.message || error) } }
    return {
      ok: true,
      entries: entries.slice(0, 300).map(e => ({ name: e.name, dir: e.isDirectory() })),
    }
  }
  let stat
  try { stat = nodeFs.statSync(abs) } catch { return { ok: false, error: '文件不存在' } }
  if (!stat.isFile()) return { ok: false, error: '不是文件' }
  if (stat.size > MAX_INLINE_BYTES) return { ok: false, error: '文件超过 8MB，请让对方放进房间共享文件夹' }
  return { ok: true, size: stat.size, dataBase64: nodeFs.readFileSync(abs).toString('base64') }
}

/** Apply one peer response on the requester machine: drop the content into .from-<peer>/ and return a note. */
export function applyPeerResponse(room, config, peerName, req, res) {
  if (!res?.ok) return `对方拒绝了请求：${res?.error || '未知原因'}`
  const base = nodePath.join(room.folder, '.from-' + String(peerName).replace(/[^\w\u4e00-\u9fa5.-]/g, '_'))
  if (req.mode === 'list') {
    const listing = res.entries.map(e => (e.dir ? '[目录] ' : '') + e.name).join('\n')
    const rel = '.from/' + String(req.path || '根目录').replaceAll('/', '_') + '.txt'
    const abs = nodePath.join(room.folder, rel)
    nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
    nodeFs.writeFileSync(abs, `# 对方目录列表：${req.path || '(根)'}\n${listing}\n`, 'utf8')
    room.suppress.set(rel, Date.now() + 4000)
    return `对方目录列表已写入 ${rel}（共 ${res.entries.length} 项）`
  }
  const rel = nodePath.join('.from', req.path)
  const abs = nodePath.join(base, req.path)
  nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
  nodeFs.writeFileSync(abs, Buffer.from(res.dataBase64, 'base64'))
  room.suppress.set(rel.replaceAll('\\', '/'), Date.now() + 4000)
  return `对方文件已取回：${rel.replaceAll('\\', '/')}（${res.size} 字节）`
}
