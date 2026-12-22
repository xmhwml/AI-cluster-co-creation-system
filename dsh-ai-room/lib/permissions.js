/**
 * 灵犀权限选择器：无 / 各个用户（可多选）/ 全选。
 *
 * 每种权限在房间 meta 里存成一个字符串：
 *   'none'                无
 *   'members:<id1,id2>'   各个用户（勾选了哪些成员就对谁生效，可多选）
 *   'all'                 全选（房间内全部成员）
 * 兼容旧值：'others' → 'all'，'member:<id>' → 'members:<id>'，boolean → 'all' / 'none'。
 *
 * 读取范围（readScope）单独存成 'workspace' | 'computer'。
 *
 * @module ai-room/permissions
 */

export const PERM_KEYS = ['wake', 'bearToken', 'allowPeerRead']
export const PERMISSION_KEYS = [...PERM_KEYS, 'readScope']
export const PERM_NONE = 'none'

function canonicalSelector(value) {
  if (typeof value === 'boolean') return value ? 'all' : 'none'
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (v === 'none') return 'none'
  if (v === 'all' || v === 'others') return 'all'
  if (v.startsWith('member:')) {
    const id = v.slice(7).trim()
    return id !== '' && id.length <= 120 ? 'members:' + id : null
  }
  if (v.startsWith('members:')) {
    const ids = []
    for (const raw of v.slice(8).split(',')) {
      const id = raw.trim()
      if (id !== '' && id.length <= 120 && !ids.includes(id)) ids.push(id)
    }
    return ids.length ? 'members:' + ids.join(',') : 'none'
  }
  return null
}

/** 把任意输入规整为合法选择器；不合法时回落到 fallback。 */
export function normalizeSelector(value, fallback = PERM_NONE) {
  return canonicalSelector(value) ?? canonicalSelector(fallback) ?? PERM_NONE
}

/** 读取范围：共享工作区（默认）或整台电脑。 */
export function normalizeReadScope(value, fallback = 'workspace') {
  if (value === 'computer' || value === 'workspace') return value
  return fallback === 'computer' ? 'computer' : 'workspace'
}

/** 选择器里明确勾选的成员 id 列表（'all' 返回 []；用 selectorAllows 判断是否包含）。 */
export function selectorIds(selector) {
  const sel = canonicalSelector(selector)
  if (sel && sel.startsWith('members:')) return sel.slice(8).split(',').filter(Boolean)
  return []
}

/** 选择器是否包含某个指定成员（不含本机）。 */
export function selectorAllows(selector, memberId, selfId) {
  if (typeof memberId !== 'string' || memberId === '' || memberId === selfId) return false
  const sel = canonicalSelector(selector)
  if (sel === 'none' || sel === null) return false
  if (sel === 'all') return true
  if (sel.startsWith('members:')) return sel.slice(8).split(',').includes(memberId)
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
  const sel = canonicalSelector(selector)
  if (sel === 'none' || sel === null) return []
  const ids = []
  for (const member of members || []) {
    if (member && typeof member.id === 'string' && member.id !== '' && member.id !== selfId) ids.push(member.id)
  }
  if (sel === 'all') return ids
  if (sel.startsWith('members:')) {
    const picked = sel.slice(8).split(',')
    return ids.filter(id => picked.includes(id))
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
