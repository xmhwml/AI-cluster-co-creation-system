/** 灵犀（ai-room）面板 + 对话区房间聊天：每个对话只显示自己的记录。 */
window.__ModuleLoader__.load({
  id: 'dsh-ai-room',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // 复用 DSH 自己的 Markdown 气泡/状态点，让房间聊天和原生态聊天保持一致；宿主没提供时退回纯文本。
    let uiPrimitives = null
    try { uiPrimitives = require('@deepseek-ai/dsh-client-ui-primitives/client') } catch { uiPrimitives = null }
    const MarkdownText = uiPrimitives && uiPrimitives.MarkdownText ? uiPrimitives.MarkdownText : null
    const MarkdownDelegateProvider = uiPrimitives && uiPrimitives.MarkdownDelegateProvider ? uiPrimitives.MarkdownDelegateProvider : null
    const UserMessageBubble = uiPrimitives && uiPrimitives.UserMessageBubble ? uiPrimitives.UserMessageBubble : null
    const StateDot = uiPrimitives && uiPrimitives.StateDot ? uiPrimitives.StateDot : null
    // 原生「思考过程」用的 DSH 组件：折叠行、思考图标、流光文字（没有时退回 <details>）。
    const DisclosureRow = uiPrimitives && uiPrimitives.DisclosureRow ? uiPrimitives.DisclosureRow : null
    const IconThinkOutlineRegular = uiPrimitives && uiPrimitives.IconThinkOutlineRegular ? uiPrimitives.IconThinkOutlineRegular : null
    const TextShimmer = uiPrimitives && uiPrimitives.TextShimmer ? uiPrimitives.TextShimmer : null
    // 消息级「复制」：复用原生 Tooltip / 复制图标 / 剪贴板 hook，和 DSH 原生消息底部操作一致。
    const Tooltip = uiPrimitives && uiPrimitives.Tooltip ? uiPrimitives.Tooltip : null
    const IconCopyOutlineRegular = uiPrimitives && uiPrimitives.IconCopyOutlineRegular ? uiPrimitives.IconCopyOutlineRegular : null
    const IconCheckOutlineRegular = uiPrimitives && uiPrimitives.IconCheckOutlineRegular ? uiPrimitives.IconCheckOutlineRegular : null
    const useClipboardCopy = uiPrimitives && typeof uiPrimitives.useClipboardCopy === 'function' ? uiPrimitives.useClipboardCopy : null
    const canCopyMessage = !!(Tooltip && IconCopyOutlineRegular && IconCheckOutlineRegular && useClipboardCopy)
    const MARKDOWN_LABELS = {
      code: {
        copyLabel: '复制', copiedLabel: '已复制',
        toolbarLabels: { codeLabel: '代码', wrapLabel: '自动换行', unwrapLabel: '取消换行' },
      },
      footnotes: '脚注',
    }

    const PANEL_ID = 'ai-room'
const API = '/ai-room-ui'
/** 会话短 id = 房间对话线程 id（与房间消息 threadId / from.conv 一致）。 */
function sessionThreadId(sessionId) {
  return String(sessionId || '').replace(/^session-/, '').slice(0, 6)
}
    const BRAND = '灵犀'
    const SUBTITLE = '多机 AI 协作 · 心有灵犀 · 共用对话与文件'
const LATEST_TGZ_URL = 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz'
const INDEX_URL = 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json'
    const JOIN_DIALOG_ID = 'ai-room-dialog-join'
    const CREATE_DIALOG_ID = 'ai-room-dialog-create'
    const NICK_DIALOG_ID = 'ai-room-dialog-nickname'

    /** 本地文件路径 → DSH 认证文件路由（图片/文件预览用，和原生聊天一致）。 */
    function mediaUrlForPath(absPath) {
      const value = String(absPath || '').replace(/^file:\/\//i, '').trim()
      if (!value) return undefined
      if (/^https?:\/\//i.test(value) || value.startsWith('dsh-app://') || value.startsWith('blob:') || value.startsWith('data:')) return value
      if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value)) return undefined
      try {
        const base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/'
        return new URL('api/file?path=' + encodeURIComponent(value), base).href
      } catch { return undefined }
    }

    /** 房间共享文件夹里的相对路径 → 本机绝对路径。 */
    function resolveRoomPath(folder, raw) {
      let value = String(raw == null ? '' : raw).trim()
      if (!value) return ''
      if (/^file:\/\//i.test(value)) value = value.replace(/^file:\/\//i, '')
      try { if (/%[0-9a-f]{2}/i.test(value)) value = decodeURIComponent(value) } catch { /* keep literal */ }
      if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value)) return value
      const base = String(folder || '').replace(/[\\/]+$/, '')
      const rel = value.replace(/^\.?[\\/]+/, '')
      return base ? base + '\\' + rel : rel
    }

    function looksLikeFilePath(value) {
      const v = String(value || '').trim()
      return /^(?:[A-Za-z]:[\\/]|\\\\|\/|\.{1,2}[\\/])/.test(v) || /[\\/][^\\/]+\.[A-Za-z0-9]{1,8}$/.test(v)
    }

    /** dsh-resource://file/session/<sessionId>/<path>：和原生 openFile 一样交给右侧栏打开（不是浏览器新标签页）。 */
    function dshFileResourceAddress(sessionId, absPath) {
      const normalized = String(absPath || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      const encodeSegment = segment => encodeURIComponent(segment).replace(/%3A/gi, ':')
      return 'dsh-resource://file/session/' + encodeSegment(String(sessionId || '')) + '/' + normalized.split('/').map(encodeSegment).join('/')
    }

    // 宿主服务（由 apply 里按需注入；没有时退回浏览器打开）。
    let hostSidebarRight = null
    let hostFileDrag = null
    const safeFileDrag = {
      prepare: () => Promise.resolve({ release() {}, start() { return false } }),
      reportFailure() {},
    }

    /** 打开本地文件：优先用 DSH 原生右侧栏（文件预览/编辑器），与原生聊天一致。 */
    async function openHostFile(rawPath, sessionId, roomFolder, roomId = '') {
      const raw = String(rawPath == null ? '' : rawPath).trim()
      if (!raw) return
      let abs = resolveRoomPath(roomFolder, raw)
      // 对方发来/加入前就有的文件：本机还没有时先让插件从对方按需拉取，再用原生右侧栏打开。
      if (roomId && hostSidebarRight) {
        try {
          const v = await api('/ensure-file?roomId=' + encodeURIComponent(roomId) + '&path=' + encodeURIComponent(raw))
          if (v && typeof v.path === 'string' && v.path) abs = v.path
        } catch { /* 不在共享文件夹或对方不可达：按原路径尝试 */ }
      }
      try {
        if (hostSidebarRight && sessionId && abs) {
          hostSidebarRight.openResource(dshFileResourceAddress(sessionId, abs))
          return
        }
      } catch { /* fall through to browser */ }
      const url = mediaUrlForPath(abs)
      if (url) { try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* ignore */ } }
    }

    async function api(pathname, body) {
      const response = await fetch(API + pathname, body === undefined
        ? { headers: { accept: 'application/json' } }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const value = await response.json().catch(() => ({}))
      if (!response.ok || value.ok === false) throw new Error(value.error || ('HTTP ' + response.status))
      return value
    }

    /** 面板内生成强密码（字母+数字+符号，14 位）。 */
    function genStrongPassword(length = 14) {
      const lower = 'abcdefghijkmnpqrstuvwxyz', upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits = '23456789', symbols = '!@#$%^&*-_=+'
      const all = lower + upper + digits + symbols
      const rnd = () => {
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
          const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296
        }
        return Math.random()
      }
      const pick = s => s[Math.floor(rnd() * s.length)]
      const chars = [pick(lower), pick(upper), pick(digits), pick(symbols)]
      for (let i = chars.length; i < length; i += 1) chars.push(pick(all))
      for (let i = chars.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); const t = chars[i]; chars[i] = chars[j]; chars[j] = t }
      return chars.join('')
    }

    function RoomIcon({ size }) {
      return h('svg', {
        width: size || 20, height: size || 20, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      }, [
        h('path', { d: 'M4 21V8l8-5 8 5v13' }),
        h('path', { d: 'M9 21v-6h6v6' }),
        h('circle', { cx: 12, cy: 9.5, r: 1.4 }),
      ])
    }

    function SparkIcon() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, [
        h('path', { d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z' }),
        h('path', { d: 'M19 15l.9 2.6L22.5 18.5l-2.6.9L19 22l-.9-2.6L15.5 18.5l2.6-.9z' }),
      ])
    }

    function PersonIcon() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, [
        h('circle', { cx: 12, cy: 8, r: 3.6 }),
        h('path', { d: 'M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5' }),
      ])
    }

    function PlusIcon() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, [
        h('path', { d: 'M12 5v14M5 12h14' }),
      ])
    }

    function EnterIcon() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, [
        h('path', { d: 'M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4' }),
        h('path', { d: 'M10 8l4 4-4 4M14 12H3' }),
      ])
    }

    function CloseIcon() {
      return h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', 'aria-hidden': true }, [
        h('path', { d: 'M6 6l12 12M18 6L6 18' }),
      ])
    }

    function roomDialogId(roomId) {
      return 'ai-room-dialog-room-' + roomId
    }

    /** 弹出原生 dialog（和 DSH 设置弹窗一样的小面板）；不依赖 React 状态，关闭后输入值仍保留。 */
    function openDialog(id) {
      if (typeof document === 'undefined') return
      const el = document.getElementById(id)
      if (!el) return
      if (typeof el.showModal === 'function') {
        if (!el.open) el.showModal()
      } else {
        el.setAttribute('open', '')
      }
    }

    function closeDialog(id) {
      if (typeof document === 'undefined') return
      const el = document.getElementById(id)
      if (!el) return
      if (typeof el.close === 'function') {
        if (el.open) el.close()
      } else {
        el.removeAttribute('open')
      }
    }

    /** 生成一个小的原生 dialog（标题 + 关闭按钮 + 内容），样式对齐 DSH 设置弹窗。 */
    function modalNode(id, title, children, wide) {
      const body = Array.isArray(children) ? children : [children]
      return h('dialog', {
        id, className: 'lx-modal' + (wide ? ' lx-modal-room' : ''), 'aria-label': title,
        onClick: e => { if (e && e.target === e.currentTarget) closeDialog(id) },
      },
        h('div', { className: 'lx-modal-panel' },
          h('div', { className: 'lx-modal-head' },
            h('h3', { className: 'lx-modal-title' }, title),
            h('button', { type: 'button', className: 'lx-modal-close', title: '关闭', 'aria-label': '关闭', onClick: () => closeDialog(id) }, h(CloseIcon))),
          h('div', { className: 'lx-modal-body' }, ...body)))
    }

    /** 按成员 id 取稳定颜色；本机成员固定用主色。用户与其 AI 的 from.id 相同，所以同色。 */
    function colorForMember(id, localMemberId) {
      if (localMemberId && id === localMemberId) {
        return { text: '#3b6ff5', bg: 'rgba(59,111,245,.14)', border: 'rgba(59,111,245,.40)' }
      }
      const s = String(id || '')
      let hash = 0
      for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) % 360
      const hue = (hash * 137) % 360
      return {
        text: 'hsl(' + hue + ', 68%, 46%)',
        bg: 'hsla(' + hue + ', 68%, 55%, .15)',
        border: 'hsla(' + hue + ', 68%, 50%, .40)',
      }
    }

    /** 旧日志里可能残留「同一段文字重复两遍」，显示时折叠成一份。 */
    function collapseRepeatedText(text) {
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

    /** 作者小字：只用成员色的小圆点区分人，文字和字号沿用 DSH 原生样式。 */
    function AuthorLine({ name, isAi, color, time }) {
      return h('div', { title: time || '', style: { display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(18px + var(--dsh-content-font-delta-secondary, 0px))' } },
        h('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: color.text, flexShrink: 0 } }),
        h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name + (isAi ? ' 的 AI' : '')))
    }

    /**
     * 房间聊天：视觉沿用 DSH 原生聊天——用户右侧浅色气泡、AI 左侧 Markdown（无气泡）、
     * 原生分隔线/状态行/回到最新按钮。只显示当前对话自己的记录。
     */
    /**
     * 共享房间里的 AI 思考过程：按 DSH 原生 ReasoningRow 的样式渲染——
     * 24px 的过程行（思考图标 +「思考过程」+ 分隔点 + 首行摘要，悬停出现折叠箭头），
     * 点开后用 compact Markdown 显示完整思考（缩进 22px、无边框/无底色卡片）。
     * 宿主没有提供这些原生基础组件时退回 <details>。
     */
    function ThinkingBlock({ text, pathImages, fileMentions, delegate }) {
      const [open, setOpen] = React.useState(false)
      const value = String(text || '').trim()
      if (!value) return null
      const newline = value.indexOf('\n')
      const first = (newline < 0 ? value : value.slice(0, newline)).replaceAll('**', '').trim()
      const bodyMarkdown = MarkdownText
        ? h(MarkdownText, {
          text: value, labels: MARKDOWN_LABELS, variant: 'compact',
          ...(pathImages ? { pathImages, fileMentions } : {}),
        })
        : h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, value)
      const bodyInner = delegate && MarkdownDelegateProvider ? h(MarkdownDelegateProvider, delegate, bodyMarkdown) : bodyMarkdown
      if (DisclosureRow && IconThinkOutlineRegular) {
        const summaryText = TextShimmer ? h(TextShimmer, null, first) : first
        const collapsedContent = [
          h('span', { key: 'sep', className: 'lx-think-sep', 'aria-hidden': true }),
          h('span', { key: 'sum', className: 'lx-think-summary' },
            h('span', { className: 'lx-think-summary-text' }, summaryText)),
        ]
        const body = h('div', { className: 'lx-think-body' }, bodyInner)
        return h('div', {
          className: 'lx-think',
          'data-expanded': open || undefined,
          'data-preview': first ? '' : undefined,
        }, h(DisclosureRow, {
          rowClassName: 'lx-think-row',
          leadingClassName: 'lx-think-leading',
          titleClassName: 'lx-think-title',
          icon: h(IconThinkOutlineRegular, { size: 14 }),
          title: '思考',
          running: false,
          open,
          expandable: true,
          expandOnRowClick: true,
          onToggle: () => setOpen(previous => !previous),
          collapsedContent,
        }, body))
      }
      return h('details', {
        style: {
          margin: '2px 0 6px', minWidth: 0,
          color: 'var(--dsw-alias-label-secondary, #555)',
          fontSize: 'calc(var(--dsh-content-font-size, 14px) - 1px)',
          lineHeight: 'calc(22px + var(--dsh-content-font-delta, 0px))',
        },
      },
        h('summary', {
          style: {
            cursor: 'pointer', userSelect: 'none', width: 'fit-content',
            color: 'var(--dsw-alias-label-tertiary, #777)',
            fontSize: 'calc(var(--dsh-content-font-size, 14px) - 2px)',
          },
        }, '思考'),
        h('div', {
          style: {
            marginTop: 4, padding: '6px 10px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            borderLeft: '2px solid var(--dsw-alias-border-l3, rgba(127,127,127,.25))',
            borderRadius: 6,
            background: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.06))',
            color: 'var(--dsw-alias-label-secondary, #555)',
          },
        }, value))
    }

    /** 原生样式消息操作：复制（图标在复制后变成对勾，Tooltip 提示）。 */
    function MessageCopy({ text }) {
      const { copied, onCopy } = useClipboardCopy(text)
      return h('div', { className: 'lx-msg-actions' },
        h(Tooltip, { label: copied ? '已复制' : '复制', side: 'bottom' },
          h('button', {
            type: 'button', className: 'lx-msg-action',
            'aria-label': copied ? '已复制' : '复制',
            onClick: onCopy,
          }, h(copied ? IconCheckOutlineRegular : IconCopyOutlineRegular))))
    }

    // 原生「深度求索中」的鲸尾图标路径（与 DSH RunningWhaleTail 静态图一致）。
    const WHALE_TAIL_PATH = 'M8.844 13.742C8.967 12.328 8.45 10.4 8.45 9.65C8.45 8.94 8.88 8.43 9.6 8.43C11.285 8.43 12.106 8.281 12.685 8.104C13.71 7.791 14.585 6.768 15.055 5.945C15.137 5.803 14.99 5.641 14.829 5.671C13.829 5.86 12.828 5.376 11.827 4.978C10.659 4.514 9.491 4.707 8.935 4.876C8.805 4.915 8.658 4.819 8.636 4.686C8.468 3.643 7.405 2.615 5.498 2.238C4.54 2.048 3.748 1.574 3.347 1.202C3.252 1.113 3.088 1.125 3.03 1.242C2.628 2.059 2.168 3.82 5.248 6.115C5.82 6.494 6.31 6.785 6.574 7.637C6.72 8.104 6.157 9.168 6.061 9.368C5.157 11.27 5.089 12.19 4.926 13.742'

    /** 正在生成时的思考摘要：取最近一段完整内容的行（与原生运行中思考行一致）。 */
    function liveThinkingSummary(text) {
      const value = String(text || '').replace(/\r/g, '')
      if (!value) return ''
      const paragraphs = value.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean)
      const candidate = paragraphs.length > 1 ? paragraphs[paragraphs.length - 2] : (paragraphs[0] || '')
      const lines = candidate.split('\n').map(l => l.trim()).filter(Boolean)
      return (lines[0] || '').replaceAll('**', '')
    }

    function liveDuration(ms) {
      const seconds = Math.max(1, Math.floor((Number(ms) || 0) / 1000))
      if (seconds < 60) return seconds + ' 秒'
      const minutes = Math.floor(seconds / 60)
      const rest = seconds % 60
      return minutes + ' 分' + (rest ? ' ' + rest + ' 秒' : '')
    }

    /** 生成中的原生状态：上行「正在分析请求 · 实时思考摘要」，下行鲸尾 +「深度求索中，用时 N 秒 ···」。 */
    function LiveRunning({ live, pathImages, fileMentions, delegate }) {
      const [open, setOpen] = React.useState(false)
      const thinking = String(live && live.thinking ? live.thinking : '')
      const summary = liveThinkingSummary(thinking)
      const statusText = '深度求索中，用时 ' + liveDuration(live && live.elapsedMs) + ' ···'
      let thinkingRow = null
      if (DisclosureRow && IconThinkOutlineRegular) {
        const label = '正在分析请求'
        const summaryText = summary ? (TextShimmer ? h(TextShimmer, null, summary) : summary) : null
        const collapsedContent = summary ? [
          h('span', { key: 'sep', className: 'lx-think-sep', 'aria-hidden': true }),
          h('span', { key: 'sum', className: 'lx-think-summary' },
            h('span', { className: 'lx-think-summary-text' }, summaryText)),
        ] : undefined
        const bodyMarkdown = thinking && MarkdownText
          ? h(MarkdownText, { text: thinking, labels: MARKDOWN_LABELS, variant: 'compact', streaming: true, ...(pathImages ? { pathImages, fileMentions } : {}) })
          : (thinking ? h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, thinking) : null)
        const bodyInner = bodyMarkdown && delegate && MarkdownDelegateProvider ? h(MarkdownDelegateProvider, delegate, bodyMarkdown) : bodyMarkdown
        thinkingRow = h(DisclosureRow, {
          rowClassName: 'lx-live-row',
          leadingClassName: 'lx-live-leading',
          titleClassName: 'lx-live-title',
          icon: h(IconThinkOutlineRegular, { size: 14 }),
          title: label,
          running: true,
          open,
          expandable: !!thinking,
          expandOnRowClick: !!thinking,
          onToggle: () => setOpen(previous => !previous),
          ...(collapsedContent ? { collapsedContent } : {}),
        }, bodyInner ? h('div', { className: 'lx-think-body' }, bodyInner) : null)
      } else {
        thinkingRow = h('div', { className: 'lx-live-fallback' },
          h('span', { style: { flex: 'none' } }, '正在分析请求'),
          summary ? h('span', { className: 'lx-live-fallback-summary' }, summary) : null)
      }
      return h('div', { className: 'lx-live' },
        thinkingRow ? h('div', { className: 'lx-live-thinking' }, thinkingRow) : null,
        h('div', { className: 'lx-running', 'data-chat-running': '' },
          h('span', { className: 'lx-running-divider', 'aria-hidden': true }),
          h('span', { className: 'lx-running-content' },
            h('span', { className: 'lx-running-icon', 'aria-hidden': true },
              h('svg', { width: '100%', height: '100%', viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: WHALE_TAIL_PATH, stroke: 'currentColor', strokeWidth: 1 }))),
            TextShimmer ? h(TextShimmer, { active: true, className: 'lx-running-text' }, statusText) : h('span', { className: 'lx-running-text' }, statusText))))
    }

    function RoomChat({ messages, memberId, roomId = '', sessionId = '', roomFolder = '', showAuthors = false, running = false, live = null, quotaOk = true, hasMore = false, onLoadMore = null, loadingMore = false, emptyTitle = '', emptyHint = '', emptyRoom = '' }) {
      const list = Array.isArray(messages) ? messages : []
      const [atBottom, setAtBottom] = React.useState(true)
      const listRef = React.useRef(null)
      const scrollStateRef = React.useRef({ initialized: false })
      // 共享文件夹里的图片走插件自己的 /room-raw：本机还没有时先按需从对方拉取（远端/加入前文件也能显示）。
      const roomImageUrl = value => {
        const abs = resolveRoomPath(roomFolder, value)
        const norm = String(abs || '').replaceAll('\\', '/')
        const folder = String(roomFolder || '').replaceAll('\\', '/').replace(/\/+$/, '')
        const rel = roomId && folder && norm.toLowerCase().startsWith(folder.toLowerCase() + '/') ? norm.slice(folder.length + 1) : ''
        if (rel) return API + '/room-raw?roomId=' + encodeURIComponent(roomId) + '&path=' + encodeURIComponent(rel)
        return mediaUrlForPath(abs)
      }
      const markdownFileImages = MarkdownDelegateProvider && MarkdownText ? {
        fileDrag: hostFileDrag || safeFileDrag,
        resolve: path => roomImageUrl(path),
        resourceAddress: path => (sessionId ? dshFileResourceAddress(sessionId, resolveRoomPath(roomFolder, path)) : undefined),
        labels: { open: '打开图片', loading: '加载中…', failed: '加载失败', dialog: '图片预览', close: '关闭' },
      } : undefined
      const markdownDelegate = MarkdownDelegateProvider && MarkdownText ? {
        openExternalLink: url => { try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* ignore */ } },
        // 原生 Markdown 以字符串路径调用 openFile(path, options)；兼容对象形式。
        openFile: (fileOrPath) => {
          const raw = typeof fileOrPath === 'string' ? fileOrPath : (fileOrPath && fileOrPath.path)
          return openHostFile(raw, sessionId, roomFolder, roomId)
        },
        fileImages: markdownFileImages,
      } : null
      const markdownPathImages = MarkdownDelegateProvider && MarkdownText ? {
        resolve: value => roomImageUrl(value),
      } : undefined
      const markdownFileMentions = MarkdownDelegateProvider && MarkdownText ? {
        resolve: value => {
          const raw = String(value == null ? '' : value).trim()
          if (!raw || !looksLikeFilePath(raw)) return undefined
          const url = mediaUrlForPath(resolveRoomPath(roomFolder, raw))
          if (!url) return undefined
        return { title: raw, label: '打开 ' + raw, open: () => openHostFile(raw, sessionId, roomFolder, roomId) }
        },
      } : undefined
      React.useEffect(() => {
        const el = listRef.current
        if (!el) return
        const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120
        const first = !scrollStateRef.current.initialized
        scrollStateRef.current.initialized = true
        if (first || near) {
          el.scrollTop = el.scrollHeight
          setAtBottom(true)
        }
      }, [list.length, running, quotaOk])
      React.useEffect(() => {
        const el = listRef.current
        if (!el) return undefined
        const onScroll = () => setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80)
        el.addEventListener('scroll', onScroll)
        onScroll()
        return () => el.removeEventListener('scroll', onScroll)
      }, [])
      const dayLabel = ts => {
        if (!ts) return ''
        const d = new Date(ts)
        const now = new Date()
        const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
        if (same(d, now)) return '今天'
        if (same(d, new Date(now.getTime() - 86400000))) return '昨天'
        return (d.getMonth() + 1) + '月' + d.getDate() + '日'
      }
      const rows = []
      let lastDay = ''
      // 有人（含当前离线成员）发过言就显示作者小字，这样离线成员的历史消息也知道是谁说的；
      // 只有自己的房间则保持 DSH 原生的一人一 AI 简洁样式。
      const showAuthorNames = showAuthors || list.some(m => {
        const f = m && m.from ? m.from : {}
        return f.kind !== 'system' && f.id && f.id !== memberId
      })
      list.forEach((m, idx) => {
        const from = m.from || {}
        const fullTime = m.ts ? new Date(m.ts).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
        const day = dayLabel(m.ts)
        if (day && day !== lastDay) {
          lastDay = day
          rows.push(h('div', { key: 'day-' + day + '-' + idx, style: { display: 'flex', alignItems: 'center', gap: 12, padding: '2px 0 8px' } },
            h('span', { 'aria-hidden': true, style: { flex: '1 1 0', minWidth: 16, borderTop: '0.5px solid var(--dsw-alias-border-l2)' } }),
            h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))', whiteSpace: 'nowrap' } }, day),
            h('span', { 'aria-hidden': true, style: { flex: '1 1 0', minWidth: 16, borderTop: '0.5px solid var(--dsw-alias-border-l2)' } })))
        }
        if (from.kind === 'system') {
          rows.push(h('div', { key: 'sys-' + (m.seq || m.ts || idx), title: m.text || '', style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))' } },
            h('span', { 'aria-hidden': true, style: { width: 4, height: 4, borderRadius: '50%', background: 'var(--dsw-alias-label-caption)', flexShrink: 0 } }),
            h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (from.name || '系统') + '：' + m.text)))
          return
        }
        const isAi = from.kind === 'ai'
        const c = colorForMember(from.id, memberId)
        const key = 'm-' + (m.seq || m.ts || idx)
        const fullText = collapseRepeatedText(m.text)
        const prev = list[idx - 1]
        const prevFrom = prev ? (prev.from || {}) : null
        const sameAuthor = !!(prevFrom && prevFrom.kind === from.kind && prevFrom.id === from.id)
        const localUser = !isAi && from.id === memberId
        const showAuthor = showAuthorNames && !sameAuthor && (isAi || !localUser)
        if (isAi) {
          const thinking = typeof m.thinking === 'string' ? m.thinking.trim() : ''
          const markdown = MarkdownText
            ? h(MarkdownText, {
              text: fullText, labels: MARKDOWN_LABELS, variant: 'body',
              ...(markdownPathImages ? { pathImages: markdownPathImages, fileMentions: markdownFileMentions } : {}),
            })
            : null
          const body = MarkdownText
            ? (markdownDelegate ? h(MarkdownDelegateProvider, markdownDelegate, markdown) : markdown)
            : h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, fullText)
          rows.push(h('div', { key, style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 } },
            showAuthor ? h(AuthorLine, { name: from.name || '对方', isAi: true, color: c, time: fullTime }) : null,
            h('div', { style: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16, fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))', color: 'var(--dsw-alias-label-primary)' } },
              thinking ? h(ThinkingBlock, { text: thinking, pathImages: markdownPathImages, fileMentions: markdownFileMentions, delegate: markdownDelegate }) : null,
              body),
            canCopyMessage ? h('div', { style: { display: 'flex', marginTop: 12, marginLeft: -6, minWidth: 0 } }, h(MessageCopy, { text: fullText })) : null))
        } else {
          const bubble = UserMessageBubble
            ? h(UserMessageBubble, { 'data-message-bubble': '', style: { maxWidth: '100%' } }, fullText)
            : h('div', { style: { maxWidth: '100%', background: 'var(--dsw-specific-bubble, rgba(127,127,127,.12))', borderRadius: 'var(--dsw-radius-xl, 16px)', padding: '10px 16px', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(22px + var(--dsh-content-font-delta, 0px))', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, fullText)
          rows.push(h('div', { key, title: fullTime, style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, minWidth: 0 } },
            showAuthor ? h(AuthorLine, { name: from.name || '对方', isAi: false, color: c, time: fullTime }) : null,
            h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, minWidth: 0, maxWidth: 'min(calc(var(--dsh-chat-content-width, 748px) * 0.702), 82%)' } }, bubble),
            canCopyMessage ? h('div', { style: { display: 'flex', justifyContent: 'flex-end', minWidth: 0 } }, h(MessageCopy, { text: fullText })) : null))
        }
      })
      if (quotaOk === false) {
        rows.push(h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 6, color: 'var(--dsw-alias-state-warn-primary, #b45309)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))' } },
          h('span', { 'aria-hidden': true, style: { width: 6, height: 6, marginTop: 9, borderRadius: '50%', background: 'currentColor', flexShrink: 0 } }),
          h('span', { style: { minWidth: 0 } }, '本机额度暂时用尽：房间消息已暂停注入 AI；恢复后在本对话发一条消息即可自动补上。')))
      }
      const liveRunning = live ? live.running === true : running
      if (liveRunning) {
        rows.push(h(LiveRunning, {
          key: 'live-running',
          live: live || { running: true, thinking: '', elapsedMs: 0 },
          pathImages: markdownPathImages, fileMentions: markdownFileMentions, delegate: markdownDelegate,
        }))
      }
      if (list.length === 0) {
        rows.push(h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '48px 12px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))' } },
          emptyRoom ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-caption)' } }, emptyRoom) : null,
          h('div', null, emptyTitle || '这个对话还没有消息'),
          emptyHint ? h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))', maxWidth: 420 } }, emptyHint) : null))
      }
      const column = h('div', { style: { width: '100%', maxWidth: 'var(--dsh-chat-content-width, 880px)', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 } },
        hasMore && onLoadMore
          ? h('div', { style: { display: 'flex', justifyContent: 'center' } },
              h('button', {
                type: 'button', disabled: loadingMore, onClick: onLoadMore,
                style: { display: 'grid', lineHeight: '18px', whiteSpace: 'nowrap', border: 'none', borderRadius: 'var(--dsw-radius-sm)', padding: '4px 12px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-interactive-bg-hover-solid)', cursor: 'pointer', opacity: loadingMore ? 0.6 : 1 },
              }, loadingMore ? '加载中…' : '加载更早的消息'))
          : null,
        ...rows)
      const listNode = h('div', {
        ref: listRef,
        style: {
          flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto',
          marginRight: 2, scrollbarGutter: 'stable',
          paddingTop: 16, paddingBottom: 16,
          paddingLeft: 'calc(var(--dsh-composer-side-clearance, 16px) + 16px)',
          paddingRight: 'calc(var(--dsh-composer-side-clearance, 16px) + 16px + var(--dsh-chat-end-inset, 0px))',
          boxSizing: 'border-box',
        },
      }, column)
      const jump = !atBottom && list.length > 0
        ? h('button', {
            type: 'button', title: '回到最新消息', 'aria-label': '回到最新消息',
            onClick: () => { const el = listRef.current; if (el) { el.scrollTop = el.scrollHeight; setAtBottom(true) } },
            style: {
              position: 'absolute', bottom: 16,
              right: 'max(calc(var(--dsh-composer-side-clearance, 16px) + 16px), calc((100% - var(--dsh-chat-content-width, 880px)) / 2))',
              display: 'flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, padding: 0, border: 0, borderRadius: '100px',
              color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-button-floating-fill, var(--dsw-alias-interactive-bg-hover-solid))',
              boxShadow: 'var(--dsw-elevation-panel, 0 4px 16px rgba(0,0,0,.12))', cursor: 'pointer', zIndex: 8,
            },
          }, h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M12 5v14M6 13l6 6 6-6' })))
        : null
      return h('div', { style: { position: 'relative', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } }, listNode, jump)
    }

    /** 灵犀面板样式：全部走 DSH 主题 token，浅色/深色自动适配。 */
    const PANEL_CSS = `
      .lx-page {
        box-sizing: border-box; height: 100%; min-height: 0; width: 100%;
        overflow-y: auto; overflow-x: hidden; padding: 24px 26px 44px;
        color: var(--dsw-alias-label-primary, inherit); font-family: inherit;
        background: radial-gradient(900px 320px at 50% -140px, color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 9%, transparent), transparent 70%);
      }
      .lx-container { width: 100%; max-width: 900px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
      .lx-hero {
        display: flex; align-items: center; gap: 14px; padding: 18px 20px; border-radius: 18px;
        border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
        background: linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 13%, var(--dsw-alias-card-fill, #fafafa)), var(--dsw-alias-card-fill, #fafafa) 58%);
        box-shadow: 0 1px 2px rgba(0, 0, 0, .03); overflow: hidden;
      }
      .lx-hero-icon {
        width: 46px; height: 46px; border-radius: 14px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: #fff;
        background: linear-gradient(135deg, var(--dsw-alias-state-business-primary, #4d6bfe), color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 52%, #8b5cf6));
        box-shadow: 0 6px 16px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 32%, transparent);
      }
      .lx-hero-text { flex: 1; min-width: 0; }
      .lx-hero-title { font-size: 20px; font-weight: 700; letter-spacing: 2px; line-height: 1.25; }
      .lx-hero-sub { margin-top: 4px; font-size: 12.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-hero-guide { max-width: 52%; padding: 9px 12px; border-radius: 12px; text-align: left; background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .06)); border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .04)); }
      .lx-hero-guide-title { margin-bottom: 2px; font-size: 11.5px; font-weight: 600; letter-spacing: .3px; color: var(--dsw-alias-label-secondary, #555); }
      .lx-hero-guide-text { font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-alert { padding: 10px 13px; border-radius: 11px; font-size: 12.5px; line-height: 1.55; word-break: break-word; }
      .lx-alert-error { color: var(--dsw-alias-state-error-primary, #d33); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d33) 9%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #d33) 24%, transparent); }
      .lx-alert-ok { color: var(--dsw-alias-state-success-primary, #16a34a); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 10%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 26%, transparent); }
      .lx-card { border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1)); border-radius: 16px; padding: 16px 18px; background: var(--dsw-alias-card-fill, #fafafa); box-shadow: 0 1px 2px rgba(0, 0, 0, .02); }
      .lx-action-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; align-items: start; }
      .lx-action-card, .lx-nick-row, .lx-room-row { box-sizing: border-box; appearance: none; -webkit-appearance: none; width: 100%; text-align: left; font: inherit; color: var(--dsw-alias-label-primary, inherit); cursor: pointer; transition: background .15s, border-color .15s, box-shadow .15s; }
      .lx-action-card { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
      .lx-nick-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
      .lx-room-row { display: flex; align-items: center; gap: 12px; padding: 11px 16px; }
      .lx-action-card:hover, .lx-nick-row:hover, .lx-room-row:hover { background: var(--dsw-alias-card-fill-hover, var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .06))); border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, .16)); }
      .lx-action-card:focus-visible, .lx-nick-row:focus-visible, .lx-room-row:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-row-icon { width: 30px; height: 30px; border-radius: 10px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-state-business-primary, #4d6bfe); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent); }
      .lx-row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .lx-row-title { font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
      .lx-row-desc { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-row-value { font-size: 12px; color: var(--dsw-alias-label-tertiary, #666); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-nick-row .lx-row-text { flex-direction: row; align-items: baseline; gap: 8px; }
      .lx-chevron { flex-shrink: 0; width: 7px; height: 7px; margin-left: auto; border-right: 1.8px solid var(--dsw-alias-label-tertiary, #666); border-bottom: 1.8px solid var(--dsw-alias-label-tertiary, #666); transform: rotate(-45deg); }
      .lx-rooms-head { display: flex; align-items: center; gap: 8px; margin: 6px 2px 0; }
      .lx-rooms-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
      .lx-count-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 11.5px; color: var(--dsw-alias-state-business-primary, #4d6bfe); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent); }
      .lx-rooms-hint { margin-left: auto; font-size: 11.5px; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-room-list { display: flex; flex-direction: column; gap: 8px; }
      .lx-empty-sm { padding: 20px 16px; text-align: center; font-size: 12.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-sec-hint { margin: 10px 0 0; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-field-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
      .lx-field-row > .lx-input { flex: 1 1 180px; }
      .lx-join-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
      .lx-input { box-sizing: border-box; flex: 1; min-width: 0; height: 36px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1)); background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 13px; outline: none; transition: border-color .15s, box-shadow .15s; }
      .lx-input::placeholder { color: var(--dsw-alias-label-caption, #999); }
      .lx-input:hover { border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, .16)); }
      .lx-input:focus { border-color: var(--dsw-alias-state-business-primary, #4d6bfe); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 16%, transparent); }
      .lx-input-roomid { letter-spacing: 2.5px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      .lx-btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1)); background: transparent; color: var(--dsw-alias-label-secondary, inherit); font: inherit; font-size: 13px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer; transition: background .15s, color .15s, border-color .15s, opacity .15s; }
      .lx-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .08)); color: var(--dsw-alias-label-primary, inherit); border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, .16)); }
      .lx-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, rgba(127, 127, 127, .12)); }
      .lx-btn:disabled { opacity: .45; cursor: default; }
      .lx-btn:focus-visible, .lx-switch:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-btn-sm { height: 28px; padding: 0 10px; border-radius: 8px; font-size: 12px; }
      .lx-btn-primary { border-color: transparent; background: var(--dsw-alias-button-info-fill, #4d6bfe); color: var(--dsw-alias-label-on-color, #fff); font-weight: 600; box-shadow: 0 4px 12px color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 26%, transparent); }
      .lx-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-info-hover, #6b85ff); color: var(--dsw-alias-label-on-color, #fff); border-color: transparent; }
      .lx-btn-primary:active:not(:disabled) { background: var(--dsw-alias-button-info-hover, #6b85ff); }
      .lx-btn-danger { border-color: transparent; background: transparent; color: var(--dsw-alias-state-error-primary, #d33); }
      .lx-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, rgba(211, 47, 47, .08)); color: var(--dsw-alias-state-error-primary, #d33); border-color: transparent; }
      .lx-btn-block { width: 100%; height: 40px; margin-top: 2px; border-radius: 11px; font-size: 13.5px; }
      .lx-chip { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 11.5px; line-height: 1; white-space: nowrap; color: var(--dsw-alias-label-secondary, #555); background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .08)); }
      .lx-chip-accent { color: var(--dsw-alias-state-business-primary, #4d6bfe); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 12%, transparent); }
      .lx-chip-warn { color: var(--dsw-alias-state-warn-label, #b45309); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 13%, transparent); }
      .lx-room-row-icon { width: 28px; height: 28px; border-radius: 9px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, var(--dsw-alias-state-business-primary, #4d6bfe), color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 48%, #8b5cf6)); }
      .lx-room-row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .lx-room-row-name { min-width: 0; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-room-row-sub { min-width: 0; font-size: 11.5px; line-height: 1.4; color: var(--dsw-alias-label-tertiary, #666); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-room-detail { padding: 12px 16px 16px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .05)); }
      .lx-room-detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .lx-room-detail-id { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
      .lx-room-spacer { flex: 1; min-width: 4px; }
      .lx-copied { font-size: 11.5px; color: var(--dsw-alias-state-success-primary, #16a34a); white-space: nowrap; }
      .lx-room-meta { margin-top: 10px; display: flex; flex-direction: column; gap: 4px; }
      .lx-room-meta-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-room-name-text { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
      .lx-room-name-edit { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lx-input-roomname { flex: 0 1 220px; min-width: 140px; height: 30px; }
      .lx-path { font-size: 11.5px; padding: 1px 6px; border-radius: 5px; color: var(--dsw-alias-label-secondary, #555); background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .06)); word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      .lx-banner { margin-top: 10px; padding: 9px 12px; border-radius: 10px; font-size: 12px; line-height: 1.55; }
      .lx-banner-warn { color: var(--dsw-alias-state-warn-label, #b45309); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 9%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 26%, transparent); }
      .lx-banner-danger { color: var(--dsw-alias-state-error-primary, #d33); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d33) 8%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #d33) 24%, transparent); }
      .lx-pending { margin-top: 10px; padding: 12px 14px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 30%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 7%, transparent); }
      .lx-pending-title { margin-bottom: 6px; font-size: 12.5px; font-weight: 600; color: var(--dsw-alias-state-warn-label, #b45309); }
      .lx-pending-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; flex-wrap: wrap; }
      .lx-pending-name { flex: 1; min-width: 100px; font-size: 12.5px; color: var(--dsw-alias-label-secondary, #555); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-divider { height: 1px; margin: 14px 0 10px; background: var(--dsw-alias-border-l1, rgba(0, 0, 0, .05)); }
      .lx-subhead { display: flex; align-items: center; gap: 6px; margin: 12px 0 6px; font-size: 12px; font-weight: 600; letter-spacing: .3px; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-members { display: flex; flex-direction: column; gap: 1px; }
      .lx-member { display: flex; align-items: center; gap: 10px; padding: 7px 8px; margin: 0 -8px; border-radius: 10px; transition: background .15s; }
      .lx-member:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .05)); }
      .lx-avatar { position: relative; width: 28px; height: 28px; border-radius: 9px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; color: #fff; }
      .lx-avatar-local { background: linear-gradient(135deg, var(--dsw-alias-state-business-primary, #4d6bfe), color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, #22c55e)); }
      .lx-avatar-remote { background: linear-gradient(135deg, #8b5cf6, #ec4899); }
      .lx-avatar-dot { position: absolute; right: -2px; bottom: -2px; width: 9px; height: 9px; border-radius: 50%; background: var(--dsw-alias-state-success-primary, #16a34a); border: 1.5px solid var(--dsw-alias-card-fill, #fafafa); box-sizing: border-box; }
      .lx-member-main { flex: 1; min-width: 0; }
      .lx-member-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lx-member-name { font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-primary, inherit); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
      .lx-member-sub { margin-top: 1px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-toggle-row { display: flex; align-items: flex-start; gap: 14px; padding: 10px 0; cursor: pointer; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .05)); }
      .lx-toggle-row:first-child { border-top: none; padding-top: 2px; }
      .lx-toggle-row:last-child { padding-bottom: 0; }
      .lx-toggle-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .lx-toggle-label { font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-primary, inherit); }
      .lx-toggle-hint { font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-switch { position: relative; flex-shrink: 0; width: 38px; height: 22px; margin-top: 1px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-active, rgba(127, 127, 127, .24)); cursor: pointer; transition: background .18s; }
      .lx-switch[aria-checked="true"] { background: var(--dsw-alias-button-info-fill, #4d6bfe); }
      .lx-switch-thumb { position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: var(--dsw-alias-switch-thumb, #fff); box-shadow: 0 1px 2px rgba(0, 0, 0, .28); transition: transform .18s; }
      .lx-switch[aria-checked="true"] .lx-switch-thumb { transform: translateX(16px); }
      .lx-footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px 2px 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-footer-text { flex: 1; min-width: 200px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lx-modal { box-sizing: border-box; width: min(400px, calc(100vw - 32px)); max-width: none; max-height: min(86vh, 760px); margin: auto; padding: 0; border: 0; border-radius: var(--dsw-radius-panel, 16px); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #fff)); color: var(--dsw-alias-label-primary, inherit); font: inherit; box-shadow: var(--dsw-elevation-prominent, 0 16px 48px rgba(0, 0, 0, .28)); overflow: hidden; }
      .lx-modal::backdrop { background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, .32)); backdrop-filter: var(--dsw-mask-blur, blur(4px)); }
      .lx-modal[open] { animation: lx-modal-in .16s ease-out; }
      .lx-modal:focus { outline: none; }
      .lx-modal-room { width: min(560px, calc(100vw - 32px)); }
      @keyframes lx-modal-in { from { opacity: 0; } to { opacity: 1; } }
      .lx-modal-panel { display: flex; flex-direction: column; max-height: min(86vh, 760px); }
      .lx-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 20px 24px 12px; flex-shrink: 0; }
      .lx-modal-title { margin: 0; min-width: 0; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary, inherit); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-modal-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-secondary, #555); cursor: pointer; transition: background .15s, color .15s; }
      .lx-modal-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .08)); color: var(--dsw-alias-label-primary, inherit); }
      .lx-modal-close:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-modal-body { display: flex; flex-direction: column; gap: 12px; min-height: 0; padding: 0 24px 22px; overflow-y: auto; }
      .lx-modal-desc { margin: 0; font-size: 13px; line-height: 1.65; color: var(--dsw-alias-label-secondary, #555); }
      .lx-modal .lx-room-detail { padding: 0; border-top: 0; }
      .lx-modal .lx-sec-hint { margin-top: 0; }
      @media (prefers-reduced-motion: reduce) { .lx-modal[open] { animation: none; } }
      @media (max-width: 640px) {
        .lx-page { padding: 16px 14px 32px; }
        .lx-hero { padding: 14px 16px; flex-wrap: wrap; }
        .lx-hero-guide { max-width: 100%; width: 100%; }
        .lx-action-grid { grid-template-columns: 1fr; }
        .lx-join-grid { grid-template-columns: 1fr; }
        .lx-rooms-hint { display: none; }
        .lx-modal-head { padding: 16px 18px 10px; }
        .lx-modal-body { padding: 0 18px 18px; }
      }
    `

    /** 房间会话里用我们自己的彩色聊天完全顶替 DSH 默认消息流；非房间会话原样放行。 */
    const ROOM_FRAME_CSS = [
      '.ai-room-chat-frame [data-conversation-scroll] { flex: 0 0 auto !important; height: auto !important; max-height: none !important; overflow: visible !important; display: flex !important; flex-direction: column !important; }',
      '.ai-room-chat-frame [data-conversation-scroll] > *:not([data-composer-seat]) { display: none !important; }',
      '.ai-room-chat-frame [data-composer-seat] { position: static !important; }',
      // 房间会话里把 DSH 空白会话的大标题（“词元成花, It Works”）和工区选择行也藏掉，只留下输入框。
      '.ai-room-chat-frame [data-composer-seat] [class*="composerHero"] > *:not(:last-child) { display: none !important; }',
      '.ai-room-chat-frame [data-composer-seat] [class*="composerHero"] { padding-bottom: 0 !important; }',
      '@keyframes lingxi-pulse { 0%, 100% { opacity: .35 } 50% { opacity: 1 } }',
      '.lingxi-running-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; animation: lingxi-pulse 1.1s ease-in-out infinite; }',
      // 原生「思考过程」行：复刻 DSH ReasoningRow 的布局/字号/间距（DisclosureRow 自带行高、图标和悬停箭头）。
      '.lx-think { display: flex; flex-direction: column; }',
      '.lx-think:not([data-expanded]) { contain: size layout; height: calc(24px + var(--dsh-content-font-delta, 0px)); }',
      '.lx-think-row { overflow: hidden; }',
      '.lx-think[data-expanded] [data-open] [data-disclosure-header] { position: sticky; top: 0; z-index: 1; background: var(--dsw-alias-bg-base); }',
      '.lx-think-leading { flex-shrink: 0; }',
      '.lx-think-title { font-weight: 400; }',
      '.lx-think-sep { flex: none; width: 2px; height: 2px; margin: 0 8px; border-radius: 1px; background: var(--dsw-alias-label-caption); }',
      '.lx-think-summary { min-width: 0; overflow: hidden; flex: 1 1 auto; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); white-space: nowrap; }',
      '.lx-think-summary-text { display: block; overflow: hidden; text-overflow: ellipsis; }',
      '.lx-think:not([data-preview]) .lx-think-sep, .lx-think:not([data-preview]) .lx-think-summary { display: none; }',
      '.lx-think-body { padding: 4px 0 4px calc(22px + var(--dsh-content-font-delta, 0px)); min-width: 0; }',
      // 原生消息操作行（复制）：28px 图标热区，悬停显示，触屏常显。
      '.lx-msg-actions { display: flex; align-items: center; gap: 8px; height: calc(28px + var(--dsh-content-font-delta, 0px)); }',
      '@media (hover: hover) { .lx-msg-actions { opacity: 0; transition: opacity 80ms ease; } .lx-msg-actions:hover, .lx-msg-actions:focus-within { opacity: 1; } }',
      '.lx-msg-action { display: inline-flex; align-items: center; justify-content: center; width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px)); padding: 6px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; transition: background .1s ease, color .1s ease; }',
      '.lx-msg-action:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }',
      '.lx-msg-action svg { width: 16px; height: 16px; }',
      // 生成中的原生状态：实时思考行 + 鲸尾「深度求索中，用时 N 秒 ···」。
      '.lx-live { display: flex; flex-direction: column; align-items: stretch; }',
      '.lx-live-thinking { display: flex; flex-direction: column; }',
      '.lx-live-row { overflow: hidden; }',
      '.lx-live-leading { flex-shrink: 0; }',
      '.lx-live-title { font-weight: 400; }',
      '.lx-live-fallback { display: flex; align-items: center; min-height: 24px; color: var(--dsw-alias-label-tertiary); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); }',
      '.lx-live-fallback-summary { min-width: 0; flex: 1 1 auto; margin-left: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.lx-running { position: relative; display: flex; flex-direction: column; align-items: flex-start; --dsw-alias-label-shimmer: var(--dsw-alias-label-deep-diving-shimmer); color: var(--dsw-alias-label-deep-diving); font-size: calc(var(--dsh-content-font-size, 14px) - 2px); line-height: calc(22px + var(--dsh-content-font-delta, 0px)); user-select: none; }',
      '.lx-running-divider { position: absolute; top: -4px; left: 0; right: 0; height: 0.5px; background: color-mix(in srgb, var(--dsw-alias-border-l1) 75%, var(--dsw-alias-border-l2)); opacity: 1; pointer-events: none; }',
      '.lx-running-content { display: inline-flex; align-items: center; min-width: 0; gap: 6px; margin-top: 4px; height: calc(28px + var(--dsh-content-font-delta, 0px)); }',
      '.lx-running-icon { position: relative; display: inline-flex; flex: none; width: calc(14px + var(--dsh-content-font-delta, 0px)); height: calc(14px + var(--dsh-content-font-delta, 0px)); overflow: hidden; }',
      '.lx-running-icon svg { display: block; width: 100%; height: 100%; }',
      '.lx-running-text { min-width: 0; font-variant-numeric: tabular-nums; }',
    ].join('\n')

    /** 权限选择器（输入框工具行 + 面板房间详情共用）样式：走 DSH 主题 token。 */
    const PERM_CSS = `
      .lx-perm-row { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }
      .lx-perm-chip { box-sizing: border-box; display: inline-flex; align-items: center; gap: 3px; max-width: 200px; height: 24px; padding: 0 6px; border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1)); border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary, #555); font: inherit; font-size: 11px; line-height: 1; white-space: nowrap; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
      .lx-perm-chip:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .08)); border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, .16)); color: var(--dsw-alias-label-primary, inherit); }
      .lx-perm-chip:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-perm-chip-name { flex: none; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-perm-chip-val { min-width: 0; color: var(--dsw-alias-label-primary, inherit); overflow: hidden; text-overflow: ellipsis; }
      .lx-perm-chip-caret { flex-shrink: 0; width: 5px; height: 5px; margin-left: 1px; border-right: 1.5px solid var(--dsw-alias-label-tertiary, #666); border-bottom: 1.5px solid var(--dsw-alias-label-tertiary, #666); transform: rotate(45deg); }
      .lx-perm-opt { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 36px; padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .06)); border-radius: 10px; background: transparent; color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 13px; text-align: left; cursor: pointer; transition: background .15s, border-color .15s; }
      .lx-perm-opt:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .06)); }
      .lx-perm-opt:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-perm-opt[aria-pressed="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 9%, transparent); }
      .lx-perm-opt-desc { font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-perm-opt-mark { flex-shrink: 0; font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-state-business-primary, #4d6bfe); }
      .lx-perm-group { margin: 4px 0 0; font-size: 11.5px; font-weight: 600; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-perm-members { display: flex; flex-direction: column; gap: 6px; }
      .lx-perm-member { box-sizing: border-box; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 6px 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .06)); border-radius: 10px; font-size: 13px; color: var(--dsw-alias-label-primary, inherit); cursor: pointer; transition: background .15s, border-color .15s; }
      .lx-perm-member:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .06)); }
      .lx-perm-member-on { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 9%, transparent); }
      .lx-perm-member input { flex: none; width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-state-business-primary, #4d6bfe); cursor: pointer; }
      .lx-perm-member-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-perm-empty { padding: 4px 2px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #666); }
      .lx-modal { box-sizing: border-box; width: min(400px, calc(100vw - 32px)); max-width: none; max-height: min(86vh, 760px); margin: auto; padding: 0; border: 0; border-radius: var(--dsw-radius-panel, 16px); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #fff)); color: var(--dsw-alias-label-primary, inherit); font: inherit; box-shadow: var(--dsw-elevation-prominent, 0 16px 48px rgba(0, 0, 0, .28)); overflow: hidden; }
      .lx-modal::backdrop { background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, .32)); backdrop-filter: var(--dsw-mask-blur, blur(4px)); }
      .lx-modal[open] { animation: lx-modal-in .16s ease-out; }
      .lx-modal:focus { outline: none; }
      @keyframes lx-modal-in { from { opacity: 0; } to { opacity: 1; } }
      .lx-modal-panel { display: flex; flex-direction: column; max-height: min(86vh, 760px); }
      .lx-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 20px 24px 12px; flex-shrink: 0; }
      .lx-modal-title { margin: 0; min-width: 0; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary, inherit); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx-modal-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-secondary, #555); cursor: pointer; transition: background .15s, color .15s; }
      .lx-modal-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .08)); color: var(--dsw-alias-label-primary, inherit); }
      .lx-modal-close:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 55%, transparent); outline-offset: 2px; }
      .lx-modal-body { display: flex; flex-direction: column; gap: 10px; min-height: 0; padding: 0 24px 22px; overflow-y: auto; }
      .lx-modal-desc { margin: 0; font-size: 13px; line-height: 1.65; color: var(--dsw-alias-label-secondary, #555); }
      @media (prefers-reduced-motion: reduce) { .lx-modal[open] { animation: none; } }
      @media (max-width: 640px) { .lx-modal-head { padding: 16px 18px 10px; } .lx-modal-body { padding: 0 18px 18px; } }
    `

    const PERM_SPECS = {
      wake: {
        name: '唤醒对方AI',
        short: '唤醒AI',
        desc: '发送消息时叫醒哪些对方 AI 来处理这条消息：选中谁，谁那边就会自动回答（由对方承担 token）。选「无」则只同步显示、不叫醒对方 AI。',
      },
      allowPeerRead: {
        name: '允许读文件',
        short: '读文件',
        desc: '允许哪些对方 AI 读取本机文件；可读取的范围由「可读取类型」决定。「各个用户」可多选，选谁就对谁生效。',
      },
      readScope: {
        name: '可读取类型',
        short: '读取范围',
        desc: '对方读取文件的范围：仅共享工作区（房间共享文件夹），或整台电脑的全部文件。',
      },
    }

    /** 选择器里勾选的成员 id（'all' / 旧 'others' 返回全部成员；'members:a,b' 返回勾选的；其余为空）。 */
    function permPicked(value, peers) {
      if (value === 'all' || value === 'others') return (peers || []).map(m => m.id)
      if (typeof value === 'string' && value.startsWith('members:')) return value.slice(8).split(',').filter(Boolean)
      if (typeof value === 'string' && value.startsWith('member:')) return [value.slice(7)].filter(Boolean)
      return []
    }
    function permValueLabel(key, value, peers) {
      if (key === 'readScope') return value === 'computer' ? '整台电脑' : '共享工作区'
      if (value === 'all' || value === 'others') return '全选'
      const ids = permPicked(value, peers)
      const names = ids.map(id => {
        const found = (peers || []).find(m => m.id === id)
        return found ? (found.name || id) : '未知成员'
      })
      return names.length ? names.join('、') : '无'
    }

    /** 三个权限选择器（唤醒AI / 读文件 / 读取范围）：chip 点击后弹小 dialog，选项与 DSH 原生权限选择同风格。 */
    function PermControl({ roomId, toggles, members, selfId, busy, onSet, idPrefix }) {
      const t = toggles && typeof toggles === 'object' ? toggles : {}
      const peers = (members || []).filter(m => m && m.id && m.id !== selfId)
      const dialogId = key => idPrefix + '-' + key
      const choose = (key, value) => {
        try { closeDialog(dialogId(key)) } catch { /* ignore */ }
        if (busy) return
        try { onSet(key, value) } catch { /* ignore */ }
      }
      const optionButton = (key, value, label, desc, active) => h('button', {
          key: key + ':' + value, type: 'button', className: 'lx-perm-opt',
          'aria-pressed': active, disabled: busy === true,
          onClick: () => choose(key, value),
        },
          h('span', null,
            h('span', null, label),
            desc ? h('span', { className: 'lx-perm-opt-desc' }, ' ' + desc) : null),
          active ? h('span', { className: 'lx-perm-opt-mark' }, '当前') : null);
      /** 勾选/取消某个用户（多选）；全选时从全体开始减，取消完变「无」。 */
      const toggleMember = (key, id) => {
        if (busy) return
        const current = permPicked(t[key], peers)
        const next = current.includes(id) ? current.filter(x => x !== id) : [...current, id]
        const value = next.length === 0 ? 'none' : peers.every(m => next.includes(m.id)) ? 'all' : 'members:' + next.join(',')
        try { onSet(key, value) } catch { /* ignore */ }
      }
      const selectorBody = key => {
        const spec = PERM_SPECS[key]
        const picked = permPicked(t[key], peers)
        const allActive = t[key] === 'all' || t[key] === 'others'
        // 注意：全选时如果房间里还没有其他用户，picked 也是空数组，不能因此把「无」也标成当前。
        const noneActive = !allActive && picked.length === 0
        return [
          h('p', { className: 'lx-modal-desc' }, spec.desc),
          optionButton(key, 'none', '无', '谁都不选', noneActive),
          optionButton(key, 'all', '全选', '房间内全部成员', allActive),
          h('div', { className: 'lx-perm-group' }, '各个用户（可多选，选谁就对谁生效）'),
          peers.length === 0
            ? h('div', { className: 'lx-perm-empty' }, '房间里还没有其他用户')
            : h('div', { className: 'lx-perm-members' }, peers.map(m => h('label', {
                key: key + ':' + m.id,
                className: 'lx-perm-member' + (picked.includes(m.id) ? ' lx-perm-member-on' : ''),
              },
                h('input', {
                  type: 'checkbox', checked: picked.includes(m.id), disabled: busy === true,
                  onChange: () => toggleMember(key, m.id),
                }),
                h('span', { className: 'lx-perm-member-name' }, m.name || m.id),
                m.kind === 'ai' ? h('span', { className: 'lx-perm-opt-desc' }, 'AI') : null))),
        ]
      }
      const scopeBody = () => {
        const spec = PERM_SPECS.readScope
        return [
          h('p', { className: 'lx-modal-desc' }, spec.desc),
          optionButton('readScope', 'workspace', '共享工作区', '只能读取房间共享文件夹', t.readScope !== 'computer'),
          optionButton('readScope', 'computer', '整台电脑', '可读取这台电脑上的全部文件', t.readScope === 'computer'),
        ]
      }
      // 「可读取类型」只在「允许读文件」选中了至少一个用户（或全选）后才出现；没允许任何人读文件时不需要选范围。
      const readEnabled = t.allowPeerRead === 'all' || t.allowPeerRead === 'others' || permPicked(t.allowPeerRead, peers).length > 0
      const keys = readEnabled ? ['wake', 'allowPeerRead', 'readScope'] : ['wake', 'allowPeerRead']
      return h('div', { className: 'lx-perm-row' },
        h('style', null, PERM_CSS),
        ...keys.map(key => h('button', {
          key, type: 'button', className: 'lx-perm-chip', 'aria-haspopup': 'dialog',
          title: PERM_SPECS[key].name + '：' + permValueLabel(key, t[key], peers),
          onClick: () => openDialog(dialogId(key)),
        },
          h('span', { className: 'lx-perm-chip-name' }, PERM_SPECS[key].short || PERM_SPECS[key].name),
          h('span', { className: 'lx-perm-chip-val' }, permValueLabel(key, t[key], peers)),
          h('span', { className: 'lx-perm-chip-caret', 'aria-hidden': true }))),
        ...keys.filter(key => key !== 'readScope').map(key => modalNode(dialogId(key), PERM_SPECS[key].name, selectorBody(key))),
        readEnabled ? modalNode(dialogId('readScope'), PERM_SPECS.readScope.name, scopeBody()) : null)
    }

    /** 输入框工具行里的灵犀权限选择：只在房间会话出现。 */
    function ComposerPermissions({ sessionId }) {
      const [room, setRoom] = React.useState(null)
      const refresh = React.useCallback(() => {
        if (!sessionId) { setRoom(null); return }
        fetch(API + '/session-room?sessionId=' + encodeURIComponent(sessionId), { headers: { accept: 'application/json' } })
          .then(r => r.json())
          .then(v => { if (v && v.ok) setRoom(v.room || null) })
          .catch(() => {})
      }, [sessionId])
      React.useEffect(() => {
        setRoom(null)
        refresh()
        const timer = setInterval(refresh, 5000)
        return () => clearInterval(timer)
      }, [refresh])
      if (!room || !room.roomId) return null
      const onSet = (key, value) => {
        api('/toggle', { roomId: room.roomId, key, value })
          .then(v => { if (v && v.toggles) setRoom(prev => (prev ? { ...prev, toggles: v.toggles } : prev)) })
          .catch(() => {})
      }
      return h(PermControl, {
        roomId: room.roomId,
        toggles: room.toggles || {},
        members: room.members || [],
        selfId: room.myMemberId || '',
        onSet,
        idPrefix: 'ai-room-cperm-' + room.roomId,
      })
    }

    function RoomFrame({ children }) {
      const rootRef = React.useRef(null)
      const [sessionId, setSessionId] = React.useState('')
      const [room, setRoom] = React.useState(null)
      const [memberId, setMemberId] = React.useState('')
      const [sessionLatest, setSessionLatest] = React.useState([])
      const [sessionOlder, setSessionOlder] = React.useState([])
      const [sessionHasMore, setSessionHasMore] = React.useState(false)
      const [loadingOlder, setLoadingOlder] = React.useState(false)
      const [sessionRunning, setSessionRunning] = React.useState(false)
      const [isChatView, setIsChatView] = React.useState(true)
      const [sessionLive, setSessionLive] = React.useState(null)
      const [chatTick, setChatTick] = React.useState(0)
      const [stateTick, setStateTick] = React.useState(0)
      const lastChatSigRef = React.useRef('')
      const lastChatCountRef = React.useRef(0)
      // hoc 是 root 作用域，拿不到 sessionId：从宿主对话容器上的 data-conversation-session 读取。
      React.useEffect(() => {
        const read = () => {
          const el = rootRef.current && rootRef.current.closest ? rootRef.current.closest('[data-conversation-session]') : null
          const next = el ? (el.getAttribute('data-conversation-session') || '') : ''
          setSessionId(prev => (prev === next ? prev : next))
          // 只顶替“对话”视图；切到“轨迹”等其他视图时把原生内容放回去。
          const scroller = rootRef.current && rootRef.current.querySelector ? rootRef.current.querySelector('[data-conversation-scroll]') : null
          let chatActive = true
          if (scroller) {
            const seat = scroller.querySelector('[data-composer-seat]')
            let hasView = false
            for (const child of scroller.children) { if (child !== seat) { hasView = true; break } }
            // 空白对话不渲染任何 view，此时仍按“对话”处理；有 view 时只认带 data-chat-flow 的 Chat 视图。
            chatActive = !hasView || !!scroller.querySelector('[data-chat-flow]')
          }
          setIsChatView(prev => (prev === chatActive ? prev : chatActive))
        }
        read()
        const timer = setInterval(read, 400)
        return () => clearInterval(timer)
      }, [])
      // 切换会话时重置本对话消息（每个对话只看自己的记录）。
      React.useEffect(() => {
        setSessionLatest([])
        setSessionOlder([])
        setSessionHasMore(false)
        setSessionRunning(false)
        lastChatCountRef.current = 0
        if (!sessionId) { setRoom(null); return undefined }
        let cancelled = false
        const loadState = () => {
          api('/state').then(st => {
            if (cancelled) return
            const rows = st.rooms || []
            const found = rows.find(x => x.localSessionId === sessionId || (Array.isArray(x.sessions) && x.sessions.includes(sessionId)))
            const nextMember = st.memberId || '', nextRoom = found || null
            setMemberId(previous => (previous === nextMember ? previous : nextMember))
            setRoom(previous => {
              if (previous === nextRoom) return previous
              try { if (previous && nextRoom && JSON.stringify(previous) === JSON.stringify(nextRoom)) return previous } catch { /* 比较失败就更新 */ }
              return nextRoom
            })
          }).catch(() => {})
        }
        loadState()
        const timer = setInterval(loadState, 3000)
        return () => { cancelled = true; clearInterval(timer) }
      }, [sessionId, stateTick])
      // 只显示当前对话自己的记录（不加载整个房间的日志）。
      React.useEffect(() => {
        if (!room || !sessionId) return undefined
        let cancelled = false
        lastChatSigRef.current = ''
        const fetchChat = () => {
          api('/thread-chat?roomId=' + encodeURIComponent(room.roomId) + '&threadId=' + encodeURIComponent(sessionThreadId(sessionId)) + '&sessionId=' + encodeURIComponent(sessionId) + '&max=120')
            .then(v => {
              if (cancelled) return
              const messages = Array.isArray(v.messages) ? v.messages : []
              // 偶发空响应（会话事件读取冲突/压缩中）：同一对话已有记录时不要清空聊天区。
              if (messages.length === 0 && lastChatCountRef.current > 0) return
              const last = messages[messages.length - 1] || {}
              // 内容没变就不 setState：避免每轮轮询把整个房间对话重绘一遍（滚动/选区/图片都不闪）。
              const sig = [
                messages.length,
                last.seq ?? last.id ?? '',
                last.ts ?? '',
                String(last.text || '').length,
                String(last.thinking || '').length,
                v.hasMore === true ? 1 : 0,
                v.running === true ? 1 : 0,
              ].join('|')
              if (sig === lastChatSigRef.current) return
              lastChatSigRef.current = sig
              lastChatCountRef.current = messages.length
              setSessionLatest(messages)
              setSessionHasMore(!!v.hasMore)
              setSessionRunning(v.running === true)
            }).catch(() => {})
        }
        fetchChat()
        const timer = setInterval(fetchChat, 1500)
        return () => { cancelled = true; clearInterval(timer) }
      }, [room && room.roomId, sessionId, chatTick])
      // 实时推送：会话事件到达立刻拉一次当前对话（轮询仍作兜底）；SSE 不支持/断开时自动回退。
      React.useEffect(() => {
        if (typeof EventSource === 'undefined' || !room || !sessionId) return undefined
        let events = null
        try {
          events = new EventSource('/ai-room-ui/events?roomId=' + encodeURIComponent(room.roomId) + '&sessionId=' + encodeURIComponent(sessionId))
          events.addEventListener('chat', () => setChatTick(tick => tick + 1))
          events.addEventListener('state', () => setStateTick(tick => tick + 1))
        } catch { /* 轮询兜底 */ }
        return () => { try { events?.close() } catch { /* ignore */ } }
      }, [room && room.roomId, sessionId])
      // 生成中的实时思考/用时（原生「正在分析请求」+「深度求索中」）：轻量轮询，只在这个房间对话里跑。
      React.useEffect(() => {
        if (!room || !sessionId) { setSessionLive(null); return undefined }
        let cancelled = false
        let wasRunning = false
        const fetchLive = () => {
          api('/session-live?roomId=' + encodeURIComponent(room.roomId) + '&sessionId=' + encodeURIComponent(sessionId))
            .then(v => {
              if (cancelled) return
              const nowRunning = v.running === true
              if (wasRunning && !nowRunning) setChatTick(tick => tick + 1)
              wasRunning = nowRunning
              setSessionLive(previous => {
                const next = {
                  running: nowRunning,
                  thinking: typeof v.thinking === 'string' ? v.thinking : '',
                  startedAt: Number(v.startedAt) || 0,
                  elapsedMs: Number(v.elapsedMs) || 0,
                }
                if (previous && previous.running === next.running && previous.thinking === next.thinking
                  && previous.startedAt === next.startedAt && Math.floor(previous.elapsedMs / 1000) === Math.floor(next.elapsedMs / 1000)) return previous
                return next
              })
            }).catch(() => {})
        }
        fetchLive()
        const timer = setInterval(fetchLive, 500)
        return () => { cancelled = true; clearInterval(timer) }
      }, [room && room.roomId, sessionId])
      const messages = sessionOlder.concat(sessionLatest)
      const hasMore = sessionHasMore
      const loadOlder = () => {
        if (!room || loadingOlder) return
        const first = messages[0]
        const base = first && first.seq ? first.seq : 0
        if (!base) return
        setLoadingOlder(true)
        const url = '/thread-chat?roomId=' + encodeURIComponent(room.roomId) + '&threadId=' + encodeURIComponent(sessionThreadId(sessionId)) + '&sessionId=' + encodeURIComponent(sessionId) + '&max=120&beforeSeq=' + base
        api(url)
          .then(v => {
            setSessionOlder(prev => (v.messages || []).concat(prev))
            setSessionHasMore(!!v.hasMore)
          })
          .catch(() => {})
          .finally(() => setLoadingOlder(false))
      }
      if (!room || !isChatView) return h('div', { ref: rootRef, style: { display: 'contents' } }, children)
      return h('div', { ref: rootRef, className: 'ai-room-chat-frame', style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%', width: '100%' } },
        h('style', null, ROOM_FRAME_CSS),
        h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
          h(RoomChat, {
            key: 'session-' + sessionId,
            messages, memberId, sessionId,
            roomId: room.roomId, roomFolder: room.sharedFolder || '',
            showAuthors: Array.isArray(room.members) && room.members.length > 1,
            running: sessionRunning, live: sessionLive, quotaOk: room.quotaOk !== false,
            hasMore, onLoadMore: loadOlder, loadingMore: loadingOlder,
            emptyRoom: (room.name || '未命名房间') + (room.members && room.members.length ? ' · ' + room.members.length + ' 人' : ''),
            emptyTitle: '这个对话还没有消息',
            emptyHint: '在下方输入框说句话开始吧；每个对话是一条独立的房间聊天。',
          })),
        h('div', { style: { flexShrink: 0 } }, children))
    }

    function Toggle({ label, checked, onChange, hint }) {
      return h('label', { className: 'lx-toggle-row', title: hint || '' },
        h('span', { className: 'lx-toggle-text' },
          h('span', { className: 'lx-toggle-label' }, label),
          hint ? h('span', { className: 'lx-toggle-hint' }, hint) : null),
        h('span', {
          role: 'switch', 'aria-checked': checked, tabIndex: 0,
          className: 'lx-switch',
          onClick: () => onChange(!checked),
          onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(!checked) } },
        }, h('span', { className: 'lx-switch-thumb' })))
    }

    function MemberRow({ member, isOwner, busy, onKick, isSelf }) {
      const displayName = String(member.name || '成员')
      const initial = displayName.trim().slice(0, 1).toUpperCase() || '?'
      return h('div', { className: 'lx-member' },
        h('span', { className: 'lx-avatar ' + (member.side === 'local' ? 'lx-avatar-local' : 'lx-avatar-remote'), 'aria-hidden': true },
          initial,
          h('span', { className: 'lx-avatar-dot' })),
        h('div', { className: 'lx-member-main' },
          h('div', { className: 'lx-member-line' },
            h('span', { className: 'lx-member-name' }, displayName + (member.side === 'local' ? '（本机）' : '')),
            isSelf ? h('span', { className: 'lx-chip lx-chip-accent' }, '我') : null,
            member.allowPeerRead && member.allowPeerRead !== 'none' ? h('span', { className: 'lx-chip lx-chip-warn' }, '可读文件') : null),
          h('div', { className: 'lx-member-sub' }, 'token ' + (member.quota || '未知'))),
        isOwner && !isSelf
          ? h('button', { className: 'lx-btn lx-btn-sm lx-btn-danger', disabled: busy, onClick: () => onKick(member.id) }, '移除')
          : null)
    }

    function RoomCard({ room, memberId, busy, onToggle, onLeave, onApprove, onReject, onKick, onRename }) {
      const self = room.members.find(m => m.id === memberId)
      const [copied, setCopied] = React.useState('')
      const [showPw, setShowPw] = React.useState(false)
      const [editingName, setEditingName] = React.useState(false)
      const [nameDraft, setNameDraft] = React.useState(room.name || '')
      const pending = Array.isArray(room.pending) ? room.pending : []
      const awaiting = !room.isOwner && room.approved === false && !room.kicked
      const isOwner = room.isOwner === true
      React.useEffect(() => {
        if (!editingName) setNameDraft(room.name || '')
      }, [room.name, editingName])
      const cancelName = () => { setEditingName(false); setNameDraft(room.name || '') }
      const saveName = () => {
        const next = (nameDraft || '').trim()
        if (!next) { setCopied('房间名不能为空'); setTimeout(() => setCopied(''), 2000); return }
        if (next === room.name) { setEditingName(false); return }
        Promise.resolve(onRename && onRename(room.roomId, next)).then(() => {
          setNameDraft(next)
          setEditingName(false)
          setCopied('房间名已保存，工作区名已同步')
          setTimeout(() => setCopied(''), 2500)
        }).catch(() => { /* 错误提示由上层 Panel 显示 */ })
      }
      const copyInvite = () => {
        api('/invite', { roomId: room.roomId }).then(v => navigator.clipboard.writeText(v.invite))
          .then(() => { setCopied('已复制邀请串'); setTimeout(() => setCopied(''), 2000) })
          .catch(() => setCopied('复制失败'))
      }
      const copyRoomInfo = () => {
        const lines = ['【灵犀】邀请你加入我的房间', '房间名：' + (room.name || '未命名房间'), '房号：' + room.roomId]
        if (room.password) lines.push('密码：' + room.password)
        lines.push('在「灵犀」面板 → 加入房间，填房号' + (room.password ? ' + 密码' : '') + '，点「发送加入申请」，由房主同意。')
        lines.push('还没装灵犀插件？词元工坊 → 插件 → 添加插件，粘贴这个地址安装：')
        lines.push(LATEST_TGZ_URL)
        navigator.clipboard.writeText(lines.join('\n'))
          .then(() => { setCopied('已复制房间信息'); setTimeout(() => setCopied(''), 2000) })
          .catch(() => setCopied('复制失败'))
      }
      return h('div', { className: 'lx-room-detail' },
        h('div', { className: 'lx-room-detail-head' },
          h('span', { className: 'lx-room-detail-id' }, '房号：' + room.roomId),
          h('button', { className: 'lx-btn lx-btn-sm', onClick: copyRoomInfo, title: '复制房间名+房号+密码，直接发给朋友' }, '复制房间信息'),
          h('button', { className: 'lx-btn lx-btn-sm', onClick: copyInvite }, '复制邀请串'),
          room.hasPassword ? h('span', { className: 'lx-chip', title: '设置了密码' }, '🔒 加密') : null,
          isOwner ? h('span', { className: 'lx-chip lx-chip-accent' }, '房主') : null,
          h('span', { className: 'lx-chip' }, room.relay ? '公网中继' : '直连'),
          h('span', { className: 'lx-room-spacer' }),
          copied ? h('span', { className: 'lx-copied' }, copied) : null,
          h('button', { className: 'lx-btn lx-btn-sm lx-btn-danger', disabled: busy, onClick: () => { closeDialog(roomDialogId(room.roomId)); onLeave(room.roomId) } }, '退出')),
        h('div', { className: 'lx-room-meta' },
          h('div', { className: 'lx-room-meta-line' },
            h('span', null, '房间名：'),
            editingName
              ? h('span', { className: 'lx-room-name-edit' },
                  h('input', {
                    className: 'lx-input lx-input-roomname', value: nameDraft, maxLength: 60,
                    placeholder: '给房间起个名字', autoFocus: true,
                    onChange: e => setNameDraft(e.target.value),
                    onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); saveName() } else if (e.key === 'Escape') { e.preventDefault(); cancelName() } },
                  }),
                  h('button', { className: 'lx-btn lx-btn-sm lx-btn-primary', disabled: busy || nameDraft.trim() === '', onClick: saveName }, '保存'),
                  h('button', { className: 'lx-btn lx-btn-sm', disabled: busy, onClick: cancelName }, '取消'))
              : h('span', { className: 'lx-room-name-text' }, room.name || '未命名房间'),
            !editingName ? h('button', { className: 'lx-btn lx-btn-sm', onClick: () => { setNameDraft(room.name || ''); setEditingName(true) } }, '改名') : null,
            !editingName ? h('span', { style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-caption, #999)' } }, '与工作区名同步') : null),
          h('div', { className: 'lx-room-meta-line' },
            h('span', null, '共享文件夹：'),
            h('span', { className: 'lx-path' }, room.sharedFolder)),
          h('div', { className: 'lx-room-meta-line' },
            h('span', null, '房号：' + room.roomId + (room.password ? ' · 密码：' + (showPw ? room.password : '••••••••') : ' · 无密码')),
            room.password ? h('button', { className: 'lx-btn lx-btn-sm', onClick: () => setShowPw(v => !v) }, showPw ? '隐藏密码' : '显示密码') : null)),
        awaiting ? h('div', { className: 'lx-banner lx-banner-warn' }, '⏳ 已发送加入申请，等待房主同意…（房主在面板里点「同意」后即可参与）') : null,
        room.kicked ? h('div', { className: 'lx-banner lx-banner-danger' }, '⛔ 已被房主移出/拒绝加入，无法参与此房间。') : null,
        room.quotaOk === false ? h('div', { className: 'lx-banner lx-banner-warn' }, '本机额度暂时用尽：房间消息已暂停注入 AI（仍会显示在聊天里），恢复额度后在本对话发一条消息即可自动补上。') : null,

        isOwner && pending.length
          ? h('div', { className: 'lx-pending' },
              h('div', { className: 'lx-pending-title' }, '加入申请（待审批）· ' + pending.length),
              ...pending.map(p => h('div', { key: p.id, className: 'lx-pending-row' },
                h('span', { className: 'lx-pending-name' }, (p.name || p.id) + (p.machine ? ' · ' + p.machine : '')),
                h('button', { className: 'lx-btn lx-btn-sm lx-btn-primary', disabled: busy, onClick: () => onApprove(room.roomId, p.id) }, '同意'),
                h('button', { className: 'lx-btn lx-btn-sm lx-btn-danger', disabled: busy, onClick: () => onReject(room.roomId, p.id) }, '拒绝'))))
          : null,

        h('div', { className: 'lx-divider' }),
        h('div', { className: 'lx-subhead' }, '成员 · ' + room.members.length),
        h('div', { className: 'lx-members' },
          ...room.members.map(member => h(MemberRow, { key: member.id, member, isOwner, busy, isSelf: member.id === memberId, onKick: id => onKick(room.roomId, id) }))))
    }

    function Panel() {
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [newPassword, setNewPassword] = React.useState('')
      const [newRoomName, setNewRoomName] = React.useState('')
      const [joinId, setJoinId] = React.useState('')
      const [joinPassword, setJoinPassword] = React.useState('')
      const [nick, setNick] = React.useState('')
      const [nickDirty, setNickDirty] = React.useState(false)
      const genRoomId = () => {
        const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ'
        const digits = '23456789'
        const alphabet = letters + digits
        const rnd = () => {
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296
          }
          return Math.random()
        }
        for (;;) {
          let out = ''
          for (let i = 0; i < 10; i += 1) out += alphabet[Math.floor(rnd() * alphabet.length)]
          if (/[A-Z]/.test(out) && /[0-9]/.test(out)) return out
        }
      }
      const [nextRoomId, setNextRoomId] = React.useState(genRoomId)

      const refresh = React.useCallback(() => {
        api('/state').then(stateValue => {
          setState(stateValue)
          setError('')
        }).catch(e => setError(e.message))
      }, [])
      React.useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 5000)
        return () => clearInterval(timer)
      }, [refresh])

      const run = fn => {
        setBusy(true)
        return Promise.resolve(fn()).then(v => { refresh(); return v }).catch(e => { setError(e.message); throw e }).finally(() => setBusy(false))
      }
      const runQuiet = fn => {
        setBusy(true)
        return Promise.resolve(fn()).then(refresh).catch(e => setError(e.message)).finally(() => setBusy(false))
      }
      const copyInstallGuide = () => {
        const lines = [
          '【灵犀插件安装】',
          '最快（不用配置索引）：',
          '1. 词元工坊 → 插件 → 添加插件',
          '2. 粘贴下面地址，点安装：',
          '   https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz',
          '',
          '想在「发现」里搜到（一次配置）：',
          '1. 按 Win+R 输入 powershell 回车，在窗口里粘贴运行：',
          '   powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi.ps1 -OutFile install-lingxi.ps1; .\\install-lingxi.ps1"',
          '2. 重启词元工坊 → 插件 → 发现 → 搜 dsh-ai-room 或 灵犀 → 安装',
          '',
          '手动添加索引源：',
          '   插件 → 实验性插件 → 打开「自定义插件索引」→ 发现 → 添加索引源：',
          '   https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json',
          '安装完刷新页面；下载页：https://github.com/xmhwml/AI-cluster-co-creation-system/releases/latest',
        ]
        navigator.clipboard.writeText(lines.join('\n'))
          .then(() => { setNotice('已复制「灵犀插件安装指引」，直接发给朋友即可。'); setTimeout(() => setNotice(''), 4000) })
          .catch(() => setError('复制失败：请手动把索引地址发给朋友'))
      }
      const rooms = state?.rooms || []
      const savedName = state?.myName || state?.machine || ''
      const nickValue = nickDirty ? nick : savedName

      return h('div', { className: 'lx-page' },
        h('style', null, PANEL_CSS),
        h('div', { className: 'lx-container' },
          h('div', { className: 'lx-hero' },
            h('div', { className: 'lx-hero-icon' }, h(RoomIcon, { size: 22 })),
            h('div', { className: 'lx-hero-text' },
              h('div', { className: 'lx-hero-title' }, BRAND),
              h('div', { className: 'lx-hero-sub' }, SUBTITLE)),
            h('div', { className: 'lx-hero-guide' },
              h('div', { className: 'lx-hero-guide-title' }, '三步开始'),
              h('div', { className: 'lx-hero-guide-text' }, '① 创建或加入房间 ② 把房号发给朋友 ③ 对方申请后点「同意」'))),
          error ? h('div', { className: 'lx-alert lx-alert-error' }, error) : null,
          notice ? h('div', { className: 'lx-alert lx-alert-ok' }, notice) : null,

          h('div', { className: 'lx-action-grid' },
            h('button', {
              type: 'button', className: 'lx-card lx-action-card',
              onClick: () => openDialog(JOIN_DIALOG_ID),
            },
              h('span', { className: 'lx-row-icon' }, h(EnterIcon)),
              h('span', { className: 'lx-row-text' },
                h('span', { className: 'lx-row-title' }, '加入房间'),
                h('span', { className: 'lx-row-desc' }, '输入房主分享的房号，申请加入联机')),
              h('span', { className: 'lx-chevron', 'aria-hidden': true })),
            h('button', {
              type: 'button', className: 'lx-card lx-action-card',
              onClick: () => openDialog(CREATE_DIALOG_ID),
            },
              h('span', { className: 'lx-row-icon' }, h(PlusIcon)),
              h('span', { className: 'lx-row-text' },
                h('span', { className: 'lx-row-title' }, '创建房间'),
                h('span', { className: 'lx-row-desc' }, '作为房主开新房间，邀请朋友加入')),
              h('span', { className: 'lx-chevron', 'aria-hidden': true }))),

          h('button', {
            type: 'button', className: 'lx-card lx-nick-row',
            onClick: () => openDialog(NICK_DIALOG_ID),
          },
            h('span', { className: 'lx-row-icon' }, h(PersonIcon)),
            h('span', { className: 'lx-row-text' },
              h('span', { className: 'lx-row-title' }, '我的昵称'),
              h('span', { className: 'lx-row-value' }, savedName || '未设置')),
            h('span', { className: 'lx-chevron', 'aria-hidden': true })),

          h('section', { className: 'lx-rooms' },
            h('div', { className: 'lx-rooms-head' },
              h('h3', { className: 'lx-rooms-title' }, '我的房间'),
              h('span', { className: 'lx-count-pill' }, String(rooms.length)),
              rooms.length ? h('span', { className: 'lx-rooms-hint' }, '点击房间查看详情') : null),
            rooms.length
              ? h('div', { className: 'lx-room-list' },
                  ...rooms.map(room => h('button', {
                    key: room.roomId, type: 'button', className: 'lx-card lx-room-row',
                    onClick: () => openDialog(roomDialogId(room.roomId)),
                  },
                    h('span', { className: 'lx-room-row-icon', 'aria-hidden': true }, h(RoomIcon, { size: 16 })),
                    h('span', { className: 'lx-room-row-text' },
                      h('span', { className: 'lx-room-row-name' }, room.name || '未命名房间'),
                      h('span', { className: 'lx-room-row-sub' }, '房号 ' + room.roomId)),
                    h('span', { className: 'lx-chevron', 'aria-hidden': true }))))
              : h('div', { className: 'lx-card lx-empty-sm' }, '还没有房间：在上方创建或加入一个。')),

          h('div', { className: 'lx-footer' },
            h('span', { className: 'lx-footer-text' },
              h(SparkIcon),
              '灵犀 · 每个对话只保留自己的记录；需要延续时直接让 AI 把进展写成交接单文件、到新对话再让 AI 读取。'),
            h('button', { className: 'lx-btn lx-btn-sm', onClick: copyInstallGuide, title: '复制给朋友的安装步骤（含索引地址）' }, '复制朋友的安装指引')),

          modalNode(JOIN_DIALOG_ID, '加入房间', [
            h('p', { className: 'lx-modal-desc' }, '输入房主分享的房号（和密码），申请加入联机。房间名只用于本机显示，不参与加入。'),
            h('div', { className: 'lx-join-grid' },
              h('input', { className: 'lx-input', placeholder: '房号（10 位字母数字）', value: joinId, onChange: e => setJoinId(e.target.value) }),
              h('input', { className: 'lx-input', placeholder: '密码（可选）', value: joinPassword, onChange: e => setJoinPassword(e.target.value) })),
            h('div', { className: 'lx-sec-hint', style: { margin: '0' } }, '加入后房间名取自本机的房间工作区名；可在房间详情里改名，两边会同步。'),
            h('button', {
              className: 'lx-btn lx-btn-primary lx-btn-block', disabled: busy || joinId.trim() === '',
              onClick: () => run(async () => {
                const v = await api('/join', { roomId: joinId.trim(), password: joinPassword })
                setJoinId(''); setJoinPassword('')
                return v
              }).catch(() => {}).finally(() => closeDialog(JOIN_DIALOG_ID)),
            }, '发送加入申请（需房主同意）'),
          ]),
          modalNode(CREATE_DIALOG_ID, '创建房间', [
            h('p', { className: 'lx-modal-desc' }, '作为房主创建新房间，邀请朋友加入联机。'),
            h('div', { className: 'lx-field-row' },
              h('input', { className: 'lx-input', placeholder: '房间名（可留空，自动命名为「灵犀房间」）', value: newRoomName, maxLength: 60, onChange: e => setNewRoomName(e.target.value) })),
            h('div', { className: 'lx-sec-hint', style: { margin: '0 0 2px' } }, '房间名只用于展示，并会与左侧房间工作区的名字同步；以后可随时在房间详情里改。'),
            h('div', { className: 'lx-field-row' },
              h('input', { className: 'lx-input lx-input-roomid', value: nextRoomId, readOnly: true, title: '房号：随机 10 位字母数字，加入凭证；可点「换一个」重新生成' }),
              h('button', { className: 'lx-btn', onClick: () => setNextRoomId(genRoomId()), title: '换一个随机房号' }, '换一个')),
            h('div', { className: 'lx-sec-hint', style: { margin: '0 0 8px' } }, '房号是随机生成的 10 位字母+数字（约 1 千万亿种组合），专门用于邀请和加入，与房间名无关。'),
            h('div', { className: 'lx-field-row' },
              h('input', { className: 'lx-input', placeholder: '密码（可选；≥8 位且含字母和数字）', value: newPassword, onChange: e => setNewPassword(e.target.value) }),
              h('button', { className: 'lx-btn', onClick: () => setNewPassword(genStrongPassword()), title: '自动生成 14 位强密码' }, '生成强密码')),
            h('button', {
              className: 'lx-btn lx-btn-primary lx-btn-block', disabled: busy,
              onClick: () => run(async () => {
                const v = await api('/create', { roomId: nextRoomId, password: newPassword, name: (newRoomName || '').trim() })
                setNewPassword('')
                setNewRoomName('')
                setNextRoomId(genRoomId())
                const r = v.room || {}
                const roomName = r.name || '未命名房间'
                if (r.roomId) {
                  const lines = ['【灵犀】邀请你加入我的房间', '房间名：' + roomName, '房号：' + r.roomId]
                  if (r.password) lines.push('密码：' + r.password)
                  lines.push('在「灵犀」面板 → 加入房间，填房号' + (r.password ? ' + 密码' : '') + '，点「发送加入申请」，由房主同意。')
                  lines.push('还没装灵犀插件？词元工坊 → 插件 → 添加插件，粘贴这个地址安装：')
                  lines.push(LATEST_TGZ_URL)
                  try {
                    await navigator.clipboard.writeText(lines.join('\n'))
                    setNotice('房间「' + roomName + '」已创建（房号 ' + r.roomId + '）。房间信息（房间名+房号' + (r.password ? '+密码' : '') + '）已复制到剪贴板，发给朋友即可加入。')
                  } catch {
                    setNotice('房间「' + roomName + '」已创建（房号 ' + r.roomId + '）。复制房间信息失败，可在房间详情里点「复制房间信息」。')
                  }
                  setTimeout(() => setNotice(''), 10000)
                }
                return v
              }).catch(() => {}).finally(() => closeDialog(CREATE_DIALOG_ID)),
            }, '创建房间（自动建工作区）'),
          ]),
          modalNode(NICK_DIALOG_ID, '我的昵称', [
            h('p', { className: 'lx-modal-desc' }, '昵称显示在成员列表和发出的消息里；不填则用机器名。保存后立即对房间内所有成员生效。'),
            h('div', { className: 'lx-field-row' },
              h('input', { className: 'lx-input', placeholder: '给自己起个名字（对方看到的就是它）', value: nickValue, onChange: e => { setNick(e.target.value); setNickDirty(true) } }),
              h('button', {
                className: 'lx-btn', disabled: busy || !(nickValue || '').trim() || nickValue === savedName,
                onClick: () => runQuiet(async () => {
                  const v = await api('/name', { name: (nickValue || '').trim() })
                  setNickDirty(false)
                  setNotice('昵称已保存：' + (v.name || nickValue) + '。房间成员现在看到的就是这个名字。')
                  setTimeout(() => setNotice(''), 8000)
                }).catch(() => {}).finally(() => closeDialog(NICK_DIALOG_ID)),
              }, '保存')),
          ]),
          ...rooms.map(room => modalNode(roomDialogId(room.roomId), room.name || '未命名房间', [
            h(RoomCard, {
              room, memberId: state.memberId, busy,
              onToggle: (roomId, key, value) => runQuiet(() => api('/toggle', { roomId, key, value })),
              onLeave: roomId => runQuiet(() => api('/leave', { roomId })),
              onApprove: (roomId, memberId) => runQuiet(() => api('/approve', { roomId, memberId })),
              onReject: (roomId, memberId) => runQuiet(() => api('/reject', { roomId, memberId })),
              onKick: (roomId, memberId) => runQuiet(() => api('/kick', { roomId, memberId })),
              onRename: (roomId, name) => run(async () => {
                const v = await api('/rename', { roomId, name })
                const nextName = (v.room && v.room.name) || name
                setNotice('房间名已改为「' + nextName + '」，左侧工作区名已同步（房号 ' + roomId + ' 不变）。')
                setTimeout(() => setNotice(''), 8000)
                return v
              }),
            }),
          ], true))))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 可选宿主服务：文件用原生右侧栏打开、图片用原生拖拽（没有这些服务时自动退回浏览器）。
        if (typeof ctx.inject === 'function') {
          ctx.inject(['sidebarRight'], scope => { hostSidebarRight = scope.sidebarRight || null })
          ctx.inject(['fileDrag'], scope => { hostFileDrag = (scope.fileDrag && scope.fileDrag.actions) || null })
        }
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 25, label: BRAND,
        }, RoomIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, Panel))
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame', id: 'ai-room-chat-frame', order: 1000,
        }, RoomFrame))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: 'ai-room-permissions', order: 100,
        }, ComposerPermissions))
      },
    }
  },
})
