/** 对等文件读取：对方「允许读文件」选中请求者后，可请求其允许范围内的目录列表与文件内容。@module */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { normalizeReadScope, selectorAllows } from './permissions.js'
import { safeRel } from './util.js'

const MAX_INLINE_BYTES = 8 * 1024 * 1024

/** Resolve one requested path; workspace scope is limited to the shared folder, computer scope allows anywhere. */
export function resolveAllowed(room, config, rel, opts = {}) {
  const scope = normalizeReadScope(opts.scope, 'workspace')
  const raw = String(rel ?? '')
  if (scope === 'computer') {
    if (raw === '') return undefined
    return nodePath.isAbsolute(raw) ? nodePath.resolve(raw) : nodePath.resolve(room.folder, raw)
  }
  if (typeof rel !== 'string' || rel.includes('..')) return undefined
  const abs = nodePath.resolve(room.folder)
  const target = nodePath.resolve(abs, rel)
  if (target === abs || target.startsWith(abs + nodePath.sep)) return target
  return undefined
}

/** 整台电脑模式下列出磁盘根（Windows 盘符 / POSIX 根）。 */
function computerRoots() {
  if (process.platform !== 'win32') return ['/']
  const roots = []
  for (let code = 65; code <= 90; code += 1) {
    const drive = String.fromCharCode(code) + ':\\'
    try { if (nodeFs.existsSync(drive)) roots.push(drive) } catch { /* ignore */ }
  }
  return roots.length ? roots : [nodePath.parse(process.cwd()).root || 'C:\\']
}

/**
 * Answer one peer request on the target machine.
 * @param {object} room
 * @param {object} config
 * @param {string} selfMemberId
 * @param {{mode?:string,path?:string}} req
 * @param {string} fromMemberId 请求方成员 id（用于「允许读文件」选择器匹配）
 */
export function handlePeerRequest(room, config, selfMemberId, req, fromMemberId) {
  const toggles = room.toggles(config)
  if (!selectorAllows(toggles.allowPeerRead, fromMemberId, selfMemberId)) {
    return { ok: false, error: '对方未允许你读取它的文件（「允许读文件」没有选中你）' }
  }
  const scope = normalizeReadScope(toggles.readScope)
  const raw = String(req.path || '')
  if (raw === '') {
    if (scope === 'computer') {
      return {
        ok: true, scope, roots: computerRoots(),
        note: '可读取整台电脑的文件；再发 path=绝对路径（如 D:\\资料\\a.txt）或相对共享文件夹的路径继续。',
      }
    }
    return { ok: true, scope, roots: [room.folder], note: '只能读取房间共享文件夹（共享工作区）；再发 path=子路径(相对) 继续。' }
  }
  if (scope === 'workspace' && !safeRel(raw)) return { ok: false, error: '非法路径' }
  const abs = resolveAllowed(room, config, raw, { scope })
  if (!abs) return { ok: false, error: scope === 'computer' ? '路径无效' : '路径不在共享工作区（房间共享文件夹）内' }
  if (req.mode === 'list') {
    let entries
    try { entries = nodeFs.readdirSync(abs, { withFileTypes: true }) } catch (error) { return { ok: false, error: String(error?.message || error) } }
    return {
      ok: true,
      scope,
      entries: entries.slice(0, 300).map(e => ({ name: e.name, dir: e.isDirectory() })),
    }
  }
  let stat
  try { stat = nodeFs.statSync(abs) } catch { return { ok: false, error: '文件不存在' } }
  if (!stat.isFile()) return { ok: false, error: '不是文件' }
  if (stat.size > MAX_INLINE_BYTES) return { ok: false, error: '文件超过 8MB，请让对方放进房间共享文件夹' }
  return { ok: true, scope, size: stat.size, dataBase64: nodeFs.readFileSync(abs).toString('base64') }
}

/** 把请求路径压成安全的本地文件名（绝对路径/盘符不能直接拼进 .from/）。 */
function safeLocalName(rawPath) {
  const cleaned = String(rawPath || '').replace(/[\\/:*?"<>|]/g, '_').replace(/^_+/, '')
  return cleaned.slice(-120) || 'file'
}

/** Apply one peer response on the requester machine: drop the content into .from-<peer>/ and return a note. */
export function applyPeerResponse(room, config, peerName, req, res) {
  if (!res?.ok) return `对方拒绝了请求：${res?.error || '未知原因'}`
  const base = nodePath.join(room.folder, '.from-' + String(peerName).replace(/[^\w\u4e00-\u9fa5.-]/g, '_'))
  if (req.mode === 'list') {
    const listing = res.entries.map(e => (e.dir ? '[目录] ' : '') + e.name).join('\n')
    const rel = '.from/' + safeLocalName(req.path || 'root') + '.txt'
    const abs = nodePath.join(room.folder, rel)
    nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
    nodeFs.writeFileSync(abs, `# 对方目录列表：${req.path || '(根)'}\n${listing}\n`, 'utf8')
    room.suppress.set(rel, Date.now() + 4000)
    return `对方目录列表已写入 ${rel}（共 ${res.entries.length} 项）`
  }
  const localPath = req.path && !nodePath.isAbsolute(String(req.path)) ? String(req.path) : safeLocalName(req.path)
  const rel = nodePath.join('.from', localPath)
  const abs = nodePath.join(base, localPath)
  nodeFs.mkdirSync(nodePath.dirname(abs), { recursive: true })
  nodeFs.writeFileSync(abs, Buffer.from(res.dataBase64, 'base64'))
  room.suppress.set(rel.replaceAll('\\', '/'), Date.now() + 4000)
  return `对方文件已取回：${rel.replaceAll('\\', '/')}（${res.size} 字节）`
}
