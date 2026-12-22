/**
 * 灵犀权限选择器：无 / 某人AI / 其他人AI / 全选。
 *
 * 每种权限在房间 meta 里存成一个字符串：
 *   'none'          无
 *   'member:<id>'   某人AI（房间成员 id）
 *   'others'        其他人AI（除本机外的全部成员）
 *   'all'           全选（全部成员）
 *
 * 读取范围（readScope）单独存成 'workspace' | 'computer'。
 *
 * @module ai-room/permissions
 */

export const PERM_KEYS = ['wake', 'bearToken', 'allowPeerRead']
export const PERMISSION_KEYS = [...PERM_KEYS, 'readScope']
export const PERM_NONE = 'none'

/** 把任意输入规整为合法选择器；不合法时回落到 fallback。 */
export function normalizeSelector(value, fallback = PERM_NONE) {
  const fb = typeof fallback === 'string' ? fallback : PERM_NONE
  if (typeof value === 'boolean') return value ? 'all' : PERM_NONE
  if (typeof value !== 'string') return fb
  const v = value.trim()
  if (v === 'none' || v === 'others' || v === 'all') return v
  if (v.startsWith('member:')) {
    const id = v.slice(7).trim()
    if (id !== '' && id.length <= 120) return 'member:' + id
  }
  return fb
}

/** 读取范围：共享工作区（默认）或整台电脑。 */
export function normalizeReadScope(value, fallback = 'workspace') {
  if (value === 'computer' || value === 'workspace') return value
  return fallback === 'computer' ? 'computer' : 'workspace'
}

/** 选择器是否包含某个指定成员（不含本机）。 */
export function selectorAllows(selector, memberId, selfId) {
  if (typeof memberId !== 'string' || memberId === '' || memberId === selfId) return false
  const sel = normalizeSelector(selector)
  if (sel === 'none') return false
  if (sel === 'others' || sel === 'all') return true
  if (sel.startsWith('member:')) return sel.slice(7) === memberId
  return false
}

/**
 * 把选择器解析成房间内具体成员 id 列表（不含本机）。
 * @param {string} selector
 * @param {Iterable<{id:string}>} members
 * @param {string} selfId
 * @returns {string[]}
 */
export function selectorTargetIds(selector, members, selfId) {
  const sel = normalizeSelector(selector)
  if (sel === 'none') return []
  const ids = []
  for (const member of members || []) {
    if (member && typeof member.id === 'string' && member.id !== '' && member.id !== selfId) ids.push(member.id)
  }
  if (sel === 'others' || sel === 'all') return ids
  if (sel.startsWith('member:')) {
    const id = sel.slice(7)
    return ids.includes(id) ? [id] : []
  }
  return []
}

/** 从旧版布尔 switch 迁移：allowPeerRead/fallback/autoReplyPeer → 新选择器。 */
export function migrateLocalToggles(raw) {
  if (!raw || typeof raw !== 'object') return null
  const has = key => Object.prototype.hasOwnProperty.call(raw, key)
  const out = {}
  if (has('wake')) out.wake = normalizeSelector(raw.wake)
  else if (raw.autoReplyPeer === true) out.wake = 'all'
  if (has('bearToken')) out.bearToken = normalizeSelector(raw.bearToken)
  else if (raw.fallback === true) out.bearToken = 'all'
  if (has('allowPeerRead')) out.allowPeerRead = normalizeSelector(raw.allowPeerRead)
  else if (raw.allowPeerRead === true) out.allowPeerRead = 'all'
  if (has('readScope')) out.readScope = normalizeReadScope(raw.readScope)
  return Object.keys(out).length ? out : null
}
