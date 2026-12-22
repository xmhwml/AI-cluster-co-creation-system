/** 灵犀（ai-room）面板 + 对话区房间聊天：每个对话只显示自己的记录；用交接单延续进展。 */
window.__ModuleLoader__.load({
  id: 'dsh-ai-room',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // 复用 DSH 自己的 Markdown 气泡/状态点，让房间聊天和原生态聊天保持一致；宿主没提供时退回纯文本。
    let uiPrimitives = null
    try { uiPrimitives = require('@deepseek-ai/dsh-client-ui-primitives/client') } catch { uiPrimitives = null }
    const MarkdownText = uiPrimitives && uiPrimitives.MarkdownText ? uiPrimitives.MarkdownText : null
    const UserMessageBubble = uiPrimitives && uiPrimitives.UserMessageBubble ? uiPrimitives.UserMessageBubble : null
    const StateDot = uiPrimitives && uiPrimitives.StateDot ? uiPrimitives.StateDot : null
    const MARKDOWN_LABELS = {
      code: {
        copyLabel: '复制', copiedLabel: '已复制',
        toolbarLabels: { codeLabel: '代码', wrapLabel: '自动换行', unwrapLabel: '取消换行' },
      },
      footnotes: '脚注',
    }

    const PANEL_ID = 'ai-room'
    const API = '/ai-room-ui'
    const BRAND = '灵犀'
    const SUBTITLE = '多机 AI 协作 · 心有灵犀 · 共用对话与文件'
    const ACCENT = 'var(--dsw-alias-color-primary, #5b7cfa)'
const BORDER = 'var(--dsw-alias-color-border-secondary, #e3e3ea)'
const LATEST_TGZ_URL = 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz'
const INDEX_URL = 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json'
    const TEXT = 'var(--dsw-alias-color-text-primary, inherit)'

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
    function RoomChat({ messages, memberId, showAuthors = false, running = false, quotaOk = true, hasMore = false, onLoadMore = null, loadingMore = false, emptyTitle = '', emptyHint = '', emptyRoom = '', emptyAction = null }) {
      const list = Array.isArray(messages) ? messages : []
      const [atBottom, setAtBottom] = React.useState(true)
      const listRef = React.useRef(null)
      const scrollStateRef = React.useRef({ initialized: false })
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
          const body = MarkdownText
            ? h(MarkdownText, { text: fullText, labels: MARKDOWN_LABELS, variant: 'body' })
            : h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, fullText)
          rows.push(h('div', { key, style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 } },
            showAuthor ? h(AuthorLine, { name: from.name || '对方', isAi: true, color: c, time: fullTime }) : null,
            h('div', { style: { minWidth: 0, fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))', color: 'var(--dsw-alias-label-primary)' } }, body)))
        } else {
          const bubble = UserMessageBubble
            ? h(UserMessageBubble, { 'data-message-bubble': '', style: { maxWidth: '100%' } }, fullText)
            : h('div', { style: { maxWidth: '100%', background: 'var(--dsw-specific-bubble, rgba(127,127,127,.12))', borderRadius: 'var(--dsw-radius-xl, 16px)', padding: '10px 16px', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(22px + var(--dsh-content-font-delta, 0px))', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, fullText)
          rows.push(h('div', { key, title: fullTime, style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, minWidth: 0 } },
            showAuthor ? h(AuthorLine, { name: from.name || '对方', isAi: false, color: c, time: fullTime }) : null,
            h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, minWidth: 0, maxWidth: 'min(calc(var(--dsh-chat-content-width, 748px) * 0.702), 82%)' } }, bubble)))
        }
      })
      if (quotaOk === false) {
        rows.push(h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 6, color: 'var(--dsw-alias-state-warn-primary, #b45309)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))' } },
          h('span', { 'aria-hidden': true, style: { width: 6, height: 6, marginTop: 9, borderRadius: '50%', background: 'currentColor', flexShrink: 0 } }),
          h('span', { style: { minWidth: 0 } }, '本机额度暂时用尽：房间消息已暂停注入 AI；恢复后在本对话发一条消息即可自动补上。')))
      }
      if (running) {
        rows.push(h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minHeight: 28, color: 'var(--dsw-alias-label-deep-diving, var(--dsw-alias-label-tertiary))', fontSize: 'calc(var(--dsh-content-font-size, 14px) - 2px)', lineHeight: 'calc(22px + var(--dsh-content-font-delta, 0px))', userSelect: 'none' } },
          StateDot ? h(StateDot, { state: 'ongoing', size: 14 }) : h('span', { className: 'lingxi-running-dot', 'aria-hidden': true }),
          h('span', null, 'AI 正在回复…')))
      }
      if (list.length === 0) {
        rows.push(h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '48px 12px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size, 14px)', lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))' } },
          emptyRoom ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-caption)' } }, emptyRoom) : null,
          h('div', null, emptyTitle || '这个对话还没有消息'),
          emptyHint ? h('div', { style: { fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))', maxWidth: 420 } }, emptyHint) : null,
          emptyAction ? h('div', { style: { marginTop: 6 } }, emptyAction) : null))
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

    const pageStyle = { padding: '20px 22px 36px', width: '100%', fontFamily: 'inherit', color: TEXT, height: '100%', overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box', minHeight: 0 }
    const heroStyle = { display: 'flex', alignItems: 'center', gap: 12, padding: '16px 18px', borderRadius: 16, background: 'linear-gradient(135deg, rgba(91,124,250,.16), rgba(139,92,246,.10) 55%, rgba(56,189,248,.10))', border: '1px solid ' + BORDER }
    const heroIconStyle = { width: 42, height: 42, borderRadius: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #6b8afd, #8b5cf6)', color: '#fff', boxShadow: '0 4px 12px rgba(91,124,250,.35)', flexShrink: 0 }
    const titleStyle = { fontSize: 19, fontWeight: 700, letterSpacing: 2 }
    const subtitleStyle = { fontSize: 12, opacity: 0.65, marginTop: 3 }
    const sectionStyle = { border: '1px solid ' + BORDER, borderRadius: 14, padding: '14px 16px', marginTop: 14, background: 'var(--dsw-alias-color-bg-secondary, transparent)' }
    const roomSectionStyle = { ...sectionStyle, marginTop: 16 }
    const sectionTitleStyle = { fontWeight: 700, fontSize: 13, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }
    const rowStyle = { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }
    const labelStyle = { fontSize: 13 }
    const hintStyle = { fontSize: 12, opacity: 0.62 }
    const errorStyle = { background: 'rgba(211,47,47,.10)', color: '#d33', borderRadius: 10, padding: '8px 12px', fontSize: 12, marginTop: 10, border: '1px solid rgba(211,47,47,.25)' }
    const cardStyle = { border: '1px solid ' + BORDER, borderRadius: 16, padding: '14px 16px', marginTop: 16, background: 'var(--dsw-alias-color-bg-secondary, transparent)', boxShadow: '0 1px 2px rgba(0,0,0,.04)' }
    const memberStyle = { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }
    const dotStyle = { width: 8, height: 8, borderRadius: '50%', flexShrink: 0 }
    const chipStyle = { fontSize: 11, borderRadius: 7, padding: '2px 8px', whiteSpace: 'nowrap', border: '1px solid ' + BORDER, opacity: 0.9 }
    const chipAccentStyle = { ...chipStyle, borderColor: ACCENT, color: ACCENT, opacity: 1 }
    const chipWarnStyle = { ...chipStyle, borderColor: '#d97706', color: '#b45309', opacity: 1 }
    const inputBase = { flex: 1, minWidth: 0, padding: '8px 11px', borderRadius: 9, border: '1px solid ' + BORDER, background: 'transparent', color: 'inherit', fontSize: 13, outline: 'none' }
    const ghostButton = { padding: '6px 12px', borderRadius: 9, border: '1px solid ' + BORDER, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap' }
    const smallButton = { ...ghostButton, padding: '3px 9px', fontSize: 12, borderRadius: 7 }
    const primaryButton = { padding: '9px 0', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg, #5b7cfa, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600, width: '100%', marginTop: 4, letterSpacing: 0.5, boxShadow: '0 2px 8px rgba(91,124,250,.30)' }
    const pickerItem = { display: 'flex', gap: 8, alignItems: 'center', width: '100%', textAlign: 'left', padding: '8px 10px', borderRadius: 9, border: '1px solid ' + BORDER, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12, marginBottom: 6 }
    const convRowStyle = { display: 'flex', gap: 8, alignItems: 'center', padding: '5px 8px', borderRadius: 9, marginBottom: 3, background: 'rgba(91,124,250,.06)' }
    const bannerWarnStyle = { marginTop: 8, padding: '7px 10px', borderRadius: 9, fontSize: 12, background: 'rgba(245,158,11,.12)', color: '#b45309', border: '1px solid rgba(245,158,11,.30)' }
    const bannerDangerStyle = { marginTop: 8, padding: '7px 10px', borderRadius: 9, fontSize: 12, background: 'rgba(211,47,47,.10)', color: '#d33', border: '1px solid rgba(211,47,47,.25)' }
    const pendingBoxStyle = { marginTop: 10, padding: '10px 12px', borderRadius: 12, background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.30)' }
    const linkPathStyle = { fontSize: 12, opacity: 0.6, wordBreak: 'break-all', lineHeight: 1.5 }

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
      '.lingxi-empty-action:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)) !important; }',
    ].join('\n')

    /** 原生会话标题栏里的「生成/读取交接单」按钮（只在房间会话中出现；空白会话由聊天区的按钮兜底）。 */
    function HandoverActions({ sessionId }) {
      const [state, setState] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      React.useEffect(() => {
        let cancelled = false
        api('/state').then(st => { if (!cancelled) setState(st) }).catch(() => {})
        const onState = ev => { if (!cancelled && ev && ev.detail) setState(ev.detail) }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('lingxi:room-state', onState)
        return () => {
          cancelled = true
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('lingxi:room-state', onState)
        }
      }, [])
      const room = state && Array.isArray(state.rooms)
        ? state.rooms.find(x => x.localSessionId === sessionId || (Array.isArray(x.sessions) && x.sessions.includes(sessionId)))
        : null
      if (!room || !sessionId) return null
      const exists = !!(room.handover && room.handover.exists)
      const notify = text => {
        if (typeof window !== 'undefined' && window.dispatchEvent) {
          window.dispatchEvent(new CustomEvent('lingxi:notice', { detail: { text } }))
        }
      }
      const act = action => {
        if (busy) return
        setBusy(true)
        api('/handover', { roomId: room.roomId, action, sessionId })
          .then(v => notify(action === 'generate' ? '已让 AI 整理交接单（写入 ' + (v.file || '交接单.md') + '）…' : '已让 AI 读取交接单…'))
          .catch(e => notify('操作失败：' + e.message))
          .finally(() => setBusy(false))
      }
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 2, marginLeft: 4 } },
        h('style', null, '.lingxi-hd-btn{height:26px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:26px;white-space:nowrap;cursor:pointer}.lingxi-hd-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.lingxi-hd-btn:disabled{opacity:.45;cursor:default}'),
        h('button', { type: 'button', className: 'lingxi-hd-btn', disabled: busy, title: '让当前对话的 AI 把进展总结成交接单，写入共享文件夹的 交接单.md', onClick: () => act('generate') }, '生成交接单'),
        h('button', { type: 'button', className: 'lingxi-hd-btn', disabled: busy || !exists, title: exists ? '让当前对话的 AI 读取共享文件夹里的 交接单.md' : '共享文件夹里还没有 交接单.md', onClick: () => act('read') }, '读取交接单'))
    }

    function RoomFrame({ children }) {
      const rootRef = React.useRef(null)
      const noticeTimerRef = React.useRef(null)
      const [sessionId, setSessionId] = React.useState('')
      const [room, setRoom] = React.useState(null)
      const [memberId, setMemberId] = React.useState('')
      const [sessionLatest, setSessionLatest] = React.useState([])
      const [sessionOlder, setSessionOlder] = React.useState([])
      const [sessionHasMore, setSessionHasMore] = React.useState(false)
      const [loadingOlder, setLoadingOlder] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [sessionRunning, setSessionRunning] = React.useState(false)
      const [isChatView, setIsChatView] = React.useState(true)
      React.useEffect(() => {
        const onNotice = ev => {
          const text = ev && ev.detail && ev.detail.text
          if (!text) return
          setNotice(text)
          if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
          noticeTimerRef.current = setTimeout(() => { setNotice(''); noticeTimerRef.current = null }, 6000)
        }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('lingxi:notice', onNotice)
        return () => {
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('lingxi:notice', onNotice)
          if (noticeTimerRef.current) { clearTimeout(noticeTimerRef.current); noticeTimerRef.current = null }
        }
      }, [])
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
        setNotice('')
        setSessionRunning(false)
        if (!sessionId) { setRoom(null); return undefined }
        let cancelled = false
        const loadState = () => {
          api('/state').then(st => {
            if (cancelled) return
            const rows = st.rooms || []
            const found = rows.find(x => x.localSessionId === sessionId || (Array.isArray(x.sessions) && x.sessions.includes(sessionId)))
            setMemberId(st.memberId || '')
            setRoom(found || null)
            if (typeof window !== 'undefined' && window.dispatchEvent) {
              window.dispatchEvent(new CustomEvent('lingxi:room-state', { detail: st }))
            }
          }).catch(() => {})
        }
        loadState()
        const timer = setInterval(loadState, 4000)
        return () => { cancelled = true; clearInterval(timer) }
      }, [sessionId])
      // 只显示当前对话自己的记录（不加载整个房间的日志）。
      React.useEffect(() => {
        if (!room || !sessionId) return undefined
        let cancelled = false
        const fetchChat = () => {
          api('/session-chat?roomId=' + encodeURIComponent(room.roomId) + '&sessionId=' + encodeURIComponent(sessionId) + '&max=120')
            .then(v => {
              if (cancelled) return
              setSessionLatest(v.messages || [])
              setSessionHasMore(!!v.hasMore)
              setSessionRunning(v.running === true)
            }).catch(() => {})
        }
        fetchChat()
        const timer = setInterval(fetchChat, 2500)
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
        const url = '/session-chat?roomId=' + encodeURIComponent(room.roomId) + '&sessionId=' + encodeURIComponent(sessionId) + '&max=120&beforeSeq=' + base
        api(url)
          .then(v => {
            setSessionOlder(prev => (v.messages || []).concat(prev))
            setSessionHasMore(!!v.hasMore)
          })
          .catch(() => {})
          .finally(() => setLoadingOlder(false))
      }
      const readFromEmpty = () => {
        if (!room || !sessionId) return
        setNotice('已让 AI 读取交接单…')
        api('/handover', { roomId: room.roomId, action: 'read', sessionId })
          .then(() => setNotice('已让 AI 读取交接单…'))
          .catch(e => setNotice('操作失败：' + e.message))
      }
      if (!room || !isChatView) return h('div', { ref: rootRef, style: { display: 'contents' } }, children)
      const handoverExists = !!(room.handover && room.handover.exists)
      const emptyAction = handoverExists
        ? h('button', {
            type: 'button', className: 'lingxi-empty-action',
            onClick: readFromEmpty,
            style: { height: 32, padding: '0 14px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-button-elevated-fill, var(--dsw-alias-interactive-bg-hover-solid))', color: 'var(--dsw-alias-label-primary)', fontSize: 13, cursor: 'pointer' },
          }, '读取交接单')
        : null
      return h('div', { ref: rootRef, className: 'ai-room-chat-frame', style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%', width: '100%' } },
        h('style', null, ROOM_FRAME_CSS),
        h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
          h(RoomChat, {
            key: 'session-' + sessionId,
            messages, memberId,
            showAuthors: Array.isArray(room.members) && room.members.length > 1,
            running: sessionRunning, quotaOk: room.quotaOk !== false,
            hasMore, onLoadMore: loadOlder, loadingMore: loadingOlder,
            emptyRoom: '灵犀 ' + room.roomId + (room.members && room.members.length ? ' · ' + room.members.length + ' 人' : ''),
            emptyTitle: '这个对话还没有消息',
            emptyHint: handoverExists
              ? '需要延续之前的进展？先读取共享文件夹里的交接单。'
              : '在下方输入框说句话开始吧；开始后顶部会出现「生成交接单 / 读取交接单」。',
            emptyAction,
          })),
        notice
          ? h('div', { style: { flexShrink: 0, textAlign: 'center', color: 'var(--dsw-alias-label-tertiary)', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 'calc(18px + var(--dsh-content-font-delta-secondary, 0px))', padding: '4px 16px 0' } }, notice)
          : null,
        h('div', { style: { flexShrink: 0 } }, children))
    }

    function Toggle({ label, checked, onChange, hint }) {
      return h('label', { style: { ...rowStyle, marginBottom: 8, cursor: 'pointer' }, title: hint || '' },
        h('span', { style: { flex: 1 } },
          h('div', { style: labelStyle }, label),
          hint ? h('div', { style: hintStyle }, hint) : null),
        h('span', {
          role: 'switch', 'aria-checked': checked, tabIndex: 0,
          onClick: () => onChange(!checked),
          onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(!checked) } },
          style: {
            width: 36, height: 20, borderRadius: 10, cursor: 'pointer', flexShrink: 0,
            background: checked ? 'linear-gradient(135deg, #5b7cfa, #8b5cf6)' : 'var(--dsw-alias-color-fill-tertiary, #c9c9d1)',
            position: 'relative', transition: 'background .15s',
          },
        }, h('span', {
          style: {
            position: 'absolute', top: 2, left: checked ? 18 : 2, width: 16, height: 16,
            borderRadius: '50%', background: '#fff', transition: 'left .15s', boxShadow: '0 1px 2px rgba(0,0,0,.25)',
          },
        })))
    }

    function MemberRow({ member, isOwner, busy, onKick, isSelf }) {
      return h('div', { style: memberStyle },
        h('span', { style: { ...dotStyle, background: member.side === 'local' ? '#34c77b' : '#5b7cfa' } }),
        h('span', { style: { ...labelStyle, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
          member.name + (member.side === 'local' ? '（本机）' : ''),
          isSelf ? h('span', { style: chipAccentStyle }, '我') : null),
        h('span', { style: hintStyle }, 'token ' + (member.quota || '未知')),
        member.fallback ? h('span', { style: chipStyle }, '代答') : null,
        member.allowPeerRead ? h('span', { style: chipWarnStyle }, '可读文件') : null,
        isOwner && !isSelf
          ? h('button', { style: { ...smallButton, color: '#d33', borderColor: 'rgba(211,47,47,.35)' }, disabled: busy, onClick: () => onKick(member.id) }, '移除')
          : null)
    }

    function SessionPicker({ onPick, onClose, exclude = [] }) {
      const [sessions, setSessions] = React.useState(null)
      const [error, setError] = React.useState('')
      React.useEffect(() => {
        api('/sessions').then(v => setSessions((v.sessions || []).filter(s => !s.blank && !exclude.includes(s.sessionId)))).catch(e => setError(e.message))
      }, [])
      return h('div', { style: { marginTop: 8, padding: '10px 12px', borderRadius: 12, border: '1px solid ' + BORDER } },
        h('div', { style: { ...labelStyle, fontWeight: 600, marginBottom: 8 } }, '选择要载入的已有对话（它的记录会被复制到房间工作区的某个对话里，原对话不变）'),
        error ? h('div', { style: errorStyle }, error) : null,
        sessions === null ? h('div', { style: hintStyle }, '加载中…') : null,
        Array.isArray(sessions) && sessions.length === 0 ? h('div', { style: hintStyle }, '本机没有可载入的对话') : null,
        Array.isArray(sessions) ? sessions.map(s => h('button', {
          key: s.sessionId, style: pickerItem,
          onClick: () => onPick(s.sessionId),
        }, [
          h('span', { style: { ...labelStyle, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            (s.title || '未命名对话') + ' · ' + (s.cwd ? s.cwd.split(/[\\/]/).pop() : '')),
          h('span', { style: hintStyle }, new Date(s.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })),
        ])) : null,
        h('button', { style: { ...ghostButton, marginTop: 2 }, onClick: onClose }, '取消'))
    }

    function RoomCard({ room, memberId, busy, onToggle, onLeave, onOpen, onNewSession, onSetPrimary, onDelete, onApprove, onReject, onKick, onImport, titles = {} }) {
      const self = room.members.find(m => m.id === memberId)
      const [picking, setPicking] = React.useState(false)
      const [importSource, setImportSource] = React.useState(null)
      const [copied, setCopied] = React.useState('')
      const [showPw, setShowPw] = React.useState(false)
      const convs = Array.isArray(room.sessions) ? room.sessions : []
      const cleanTitle = text => (/^【(房间|载入的历史对话|灵犀交接)/.test(text || '') ? ('灵犀 ' + room.roomId) : (text || ''))
      const convName = sid => cleanTitle(titles[sid]) || ('对话 ' + String(sid).replace(/^session-/, '').slice(0, 6))
      const pending = Array.isArray(room.pending) ? room.pending : []
      const awaiting = !room.isOwner && room.approved === false && !room.kicked
      const isOwner = room.isOwner === true
      const copyInvite = () => {
        api('/invite', { roomId: room.roomId }).then(v => navigator.clipboard.writeText(v.invite))
          .then(() => { setCopied('已复制邀请串'); setTimeout(() => setCopied(''), 2000) })
          .catch(() => setCopied('复制失败'))
      }
      const copyRoomInfo = () => {
        const lines = ['【灵犀】邀请你加入我的房间', '房号：' + room.roomId]
        if (room.password) lines.push('密码：' + room.password)
        lines.push('在「灵犀」面板 → 加入房间，填房号' + (room.password ? ' + 密码' : '') + '，点「发送加入申请」，由房主同意。')
        lines.push('还没装灵犀插件？词元工坊 → 插件 → 添加插件，粘贴这个地址安装：')
        lines.push(LATEST_TGZ_URL)
        navigator.clipboard.writeText(lines.join('\n'))
          .then(() => { setCopied('已复制房间信息'); setTimeout(() => setCopied(''), 2000) })
          .catch(() => setCopied('复制失败'))
      }
      return h('div', { style: cardStyle },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('div', { style: { fontSize: 15, fontWeight: 700, letterSpacing: 0.5, marginRight: 2 } }, '房间 ' + room.roomId),
          room.hasPassword ? h('span', { style: chipStyle, title: '设置了密码' }, '🔒 加密') : null,
          isOwner ? h('span', { style: chipAccentStyle }, '房主') : null,
          h('span', { style: chipStyle }, room.relay ? '公网中继' : '直连'),
          room.handover && room.handover.exists ? h('span', { style: chipStyle, title: '共享文件夹里已有 交接单.md' }, '有交接单') : null,
          h('span', { style: { flex: 1 } }),
          h('button', { style: { ...smallButton, color: '#d33', borderColor: 'rgba(211,47,47,.35)' }, disabled: busy, onClick: () => onLeave(room.roomId) }, '退出')),
        h('div', { style: { ...linkPathStyle, marginTop: 6 } }, '共享文件夹：' + room.sharedFolder),
        h('div', { style: { ...linkPathStyle, marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          h('span', null, '房号：' + room.roomId + (room.password ? ' · 密码：' + (showPw ? room.password : '••••••••') : ' · 无密码')),
          room.password ? h('button', { style: smallButton, onClick: () => setShowPw(v => !v) }, showPw ? '隐藏密码' : '显示密码') : null),
        awaiting ? h('div', { style: bannerWarnStyle }, '⏳ 已发送加入申请，等待房主同意…（房主在面板里点「同意」后即可参与）') : null,
        room.kicked ? h('div', { style: bannerDangerStyle }, '⛔ 已被房主移出/拒绝加入，无法参与此房间。') : null,
        room.quotaOk === false ? h('div', { style: { ...hintStyle, marginTop: 6 } }, '本机额度暂时用尽：房间消息已暂停注入 AI（仍会显示在聊天里），恢复额度后在本对话发一条消息即可自动补上。') : null,

        h('div', { style: { ...sectionTitleStyle, marginTop: 12 } }, '对话（房间工作区 · 可开多个对话）'),
        h('div', { style: { ...hintStyle, marginBottom: 6 } }, '与左侧「灵犀 ' + room.roomId + '」工作区的对话同步；每个对话只保留自己的记录，新对话不会自动载入旧记录。要延续进展：在旧对话里点「生成交接单」，新对话里点「读取交接单」' + (room.handover && room.handover.exists ? '（已有交接单）' : '')),
        convs.length === 0 ? h('div', { style: hintStyle }, '还没有对话：点下方「＋ 新建对话」，或到左侧「灵犀 ' + room.roomId + '」工作区新建一个对话') : null,
        ...convs.map(sid => h('div', { key: sid, style: convRowStyle },
          h('span', { style: { ...dotStyle, background: sid === room.localSessionId ? '#34c77b' : '#9aa4b2' } }),
          h('span', { style: { ...labelStyle, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, convName(sid)),
          sid === room.localSessionId ? h('span', { style: chipAccentStyle, title: '接收房间消息的对话' }, '主对话') : null,
          sid !== room.localSessionId
            ? h('button', { style: smallButton, disabled: busy, onClick: () => onSetPrimary(room.roomId, sid) }, '设为接收')
            : null,
          h('button', { style: smallButton, onClick: () => onOpen(sid) }, '打开'),
          h('button', { style: { ...smallButton, color: '#d33', borderColor: 'rgba(211,47,47,.35)' }, disabled: busy, title: '删除这个对话（左侧工作区同步移除）', onClick: () => {
            const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
              ? window.confirm('删除对话「' + convName(sid) + '」？\n它会从房间工作区和左侧工作区移除（归档，不再显示）；聊天记录仍保留在房间日志里。')
              : true
            if (ok) onDelete(room.roomId, sid)
          } }, '删除'))),
        h('div', { style: { ...rowStyle, marginTop: 6, marginBottom: 0, flexWrap: 'wrap' } },
          h('button', { style: ghostButton, disabled: busy, onClick: () => onNewSession(room.roomId) }, '＋ 新建对话'),
          h('button', { style: ghostButton, disabled: busy, onClick: () => setPicking(v => !v) }, picking ? '收起列表' : '导入其他对话记录…'),
          h('button', { style: ghostButton, onClick: copyRoomInfo, title: '复制房号+密码，直接发给朋友' }, '复制房间信息'),
          h('button', { style: ghostButton, onClick: copyInvite }, '复制邀请串'),
          copied ? h('span', { style: { ...hintStyle, color: '#2f7d4f' } }, copied) : null),
        picking ? h(SessionPicker, {
          exclude: convs,
          onPick: sessionId => { setPicking(false); setImportSource(sessionId) },
          onClose: () => setPicking(false),
        }) : null,
        importSource ? h('div', { style: { marginTop: 8, padding: '10px 12px', borderRadius: 12, border: '1px solid ' + BORDER } },
          h('div', { style: { ...labelStyle, fontWeight: 600, marginBottom: 8 } }, '把所选对话的记录载入到房间工作区的哪个对话？'),
          ...convs.map(sid => h('button', {
            key: sid, style: pickerItem, disabled: busy,
            onClick: () => { const src = importSource; setImportSource(null); onImport(room.roomId, src, sid) },
          }, convName(sid) + (sid === room.localSessionId ? '（主对话）' : ''))),
          h('button', { style: { ...ghostButton, marginTop: 2 }, onClick: () => setImportSource(null) }, '取消')) : null,

        isOwner && pending.length
          ? h('div', { style: pendingBoxStyle },
              h('div', { style: { fontWeight: 700, fontSize: 13, marginBottom: 6, color: '#b45309' } }, '加入申请（待审批）· ' + pending.length),
              ...pending.map(p => h('div', { key: p.id, style: { ...rowStyle, marginBottom: 6 } },
                h('span', { style: { ...labelStyle, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (p.name || p.id) + (p.machine ? ' · ' + p.machine : '')),
                h('button', { style: { ...smallButton, background: 'linear-gradient(135deg, #5b7cfa, #8b5cf6)', color: '#fff', border: 'none' }, disabled: busy, onClick: () => onApprove(room.roomId, p.id) }, '同意'),
                h('button', { style: { ...smallButton, color: '#d33', borderColor: 'rgba(211,47,47,.35)' }, disabled: busy, onClick: () => onReject(room.roomId, p.id) }, '拒绝'))))
          : null,

        h('div', { style: { ...sectionTitleStyle, marginTop: 14 } }, '成员 · ' + room.members.length),
        ...room.members.map(member => h(MemberRow, { key: member.id, member, isOwner, busy, isSelf: member.id === memberId, onKick: id => onKick(room.roomId, id) })),
        h('div', { style: { ...sectionTitleStyle, marginTop: 12 } }, '本机开关'),
        h(Toggle, {
          label: '承担对方 token', checked: self?.fallback === true,
          hint: '对方 token 不足时，由本机 AI 代答（消耗本机额度，回复标注【代答】）',
          onChange: v => onToggle(room.roomId, 'fallback', v),
        }),
        h(Toggle, {
          label: '允许对方 AI 读取电脑文件', checked: self?.allowPeerRead === true,
          hint: '开启后对方 AI 只能列出/读取房间共享文件夹（共享工作区）里的文件；本机其他目录永远不可读',
          onChange: v => onToggle(room.roomId, 'allowPeerRead', v),
        }))
    }

    function Panel() {
      const [state, setState] = React.useState(null)
      const [titles, setTitles] = React.useState({})
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [newPassword, setNewPassword] = React.useState('')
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
        Promise.all([
          api('/state'),
          api('/sessions').then(v => v.sessions || []).catch(() => []),
        ]).then(([stateValue, sessions]) => {
          setState(stateValue)
          const map = {}
          for (const s of sessions) map[s.sessionId] = s.title || ''
          setTitles(map)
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
      const openSession = sessionId => {
        if (!sessionId) return
        try { ctx.uiWorkspace.openSession(sessionId) } catch (e) { setError('打开对话失败：' + (e?.message || e)) }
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
      const ownedCount = rooms.filter(r => r.isOwner).length
      const savedName = state?.myName || state?.machine || ''
      const nickValue = nickDirty ? nick : savedName

      return h('div', { style: pageStyle },
        h('div', { style: heroStyle },
          h('div', { style: heroIconStyle }, h(RoomIcon, { size: 22 })),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: titleStyle }, BRAND),
            h('div', { style: subtitleStyle }, SUBTITLE)),
          rooms.length ? h('span', { style: chipAccentStyle }, rooms.length + ' 个房间') : null,
          ownedCount ? h('span', { style: chipStyle, title: '我创建的（房主）' }, '房主 ' + ownedCount) : null),
        error ? h('div', { style: errorStyle }, error) : null,
        notice ? h('div', { style: { ...errorStyle, background: 'rgba(52,199,123,.12)', color: '#2f7d4f', borderColor: 'rgba(52,199,123,.35)' } }, notice) : null,

        state && rooms.length === 0 ? h('div', { style: sectionStyle },
          h('div', { style: sectionTitleStyle }, '三步开始'),
          h('div', { style: hintStyle }, '① 在下方创建房间（自动生成 10 位强房号，可设强密码）'),
          h('div', { style: hintStyle }, '② 把房号+密码发给朋友（建房成功会自动复制到剪贴板）'),
          h('div', { style: hintStyle }, '③ 对方在「加入房间」发送申请，你在这里点「同意」即可开始'),
          h('div', { style: hintStyle }, '已有房间？直接用下方「加入房间」填房号申请加入。')) : null,

        rooms.length
          ? rooms.map(room => h(RoomCard, {
              key: room.roomId, room, memberId: state.memberId, busy, titles,
              onImport: (roomId, sourceSessionId, targetSessionId) => runQuiet(() => api('/import-session', { roomId, sourceSessionId, targetSessionId })),
              onToggle: (roomId, key, value) => runQuiet(() => api('/toggle', { roomId, key, value })),
              onLeave: roomId => runQuiet(() => api('/leave', { roomId })),
              onOpen: openSession,
              onNewSession: roomId => runQuiet(async () => {
                const v = await api('/new-session', { roomId })
                if (v.sessionId) openSession(v.sessionId)
                return v
              }),
              onSetPrimary: (roomId, sessionId) => runQuiet(() => api('/set-primary', { roomId, sessionId })),
              onDelete: (roomId, sessionId) => runQuiet(() => api('/delete-session', { roomId, sessionId })),
              onApprove: (roomId, memberId) => runQuiet(() => api('/approve', { roomId, memberId })),
              onReject: (roomId, memberId) => runQuiet(() => api('/reject', { roomId, memberId })),
              onKick: (roomId, memberId) => runQuiet(() => api('/kick', { roomId, memberId })),
            }))
          : h('div', { style: { ...hintStyle, marginTop: 16, textAlign: 'center', padding: '18px 0' } }, '还没有房间：创建一个，或输入对方给的房间号加入。'),

        h('div', { style: sectionStyle },
          h('div', { style: sectionTitleStyle }, '我的昵称'),
          h('div', { style: rowStyle },
            h('input', { style: inputBase, placeholder: '给自己起个名字（对方看到的就是它）', value: nickValue, onChange: e => { setNick(e.target.value); setNickDirty(true) } }),
            h('button', {
              style: ghostButton, disabled: busy || !(nickValue || '').trim() || nickValue === savedName,
              onClick: () => runQuiet(async () => {
                const v = await api('/name', { name: (nickValue || '').trim() })
                setNickDirty(false)
                setNotice('昵称已保存：' + (v.name || nickValue) + '。房间成员现在看到的就是这个名字。')
                setTimeout(() => setNotice(''), 8000)
              }).catch(() => {}),
            }, '保存')),
          h('div', { style: hintStyle }, '昵称显示在成员列表和发出的消息里；不填则用机器名。保存后立即对房间内所有成员生效。')),

        h('div', { style: sectionStyle },
          h('div', { style: sectionTitleStyle }, '创建房间'),
          h('div', { style: rowStyle },
            h('input', { style: { ...inputBase, letterSpacing: 2, fontWeight: 600 }, value: nextRoomId, readOnly: true, title: '强房号：10 位字母数字混合，可点「换一个」重新生成' }),
            h('button', { style: ghostButton, onClick: () => setNextRoomId(genRoomId()), title: '换一个强房号' }, '换一个')),
          h('div', { style: { ...hintStyle, marginBottom: 8 } }, '房号已增强：10 位字母+数字混合（约 1 千万亿种组合），不易被猜到'),
          h('div', { style: rowStyle },
            h('input', { style: inputBase, placeholder: '密码（可选；≥8 位且含字母和数字）', value: newPassword, onChange: e => setNewPassword(e.target.value) }),
            h('button', { style: ghostButton, onClick: () => setNewPassword(genStrongPassword()), title: '自动生成 14 位强密码' }, '生成强密码')),
          h('button', {
            style: primaryButton, disabled: busy,
            onClick: () => run(async () => {
              const v = await api('/create', { roomId: nextRoomId, password: newPassword })
              setNewPassword('')
              setNextRoomId(genRoomId())
              const r = v.room || {}
              if (r.roomId) {
                const lines = ['【灵犀】邀请你加入我的房间', '房号：' + r.roomId]
                if (r.password) lines.push('密码：' + r.password)
                lines.push('在「灵犀」面板 → 加入房间，填房号' + (r.password ? ' + 密码' : '') + '，点「发送加入申请」，由房主同意。')
                lines.push('还没装灵犀插件？词元工坊 → 插件 → 添加插件，粘贴这个地址安装：')
                lines.push(LATEST_TGZ_URL)
                try {
                  await navigator.clipboard.writeText(lines.join('\n'))
                  setNotice('房间 ' + r.roomId + ' 已创建，房间信息（房号' + (r.password ? '+密码' : '') + '）已复制到剪贴板，发给朋友即可加入。')
                } catch {
                  setNotice('房间 ' + r.roomId + ' 已创建。复制房间信息失败，可在房间卡片里点「复制房间信息」。')
                }
                setTimeout(() => setNotice(''), 10000)
              }
              return v
            }).catch(() => {}),
          }, '创建房间（自动建工作区）')),

        h('div', { style: sectionStyle },
          h('div', { style: sectionTitleStyle }, '加入房间'),
          h('div', { style: rowStyle },
            h('input', { style: inputBase, placeholder: '房间号', value: joinId, onChange: e => setJoinId(e.target.value) }),
            h('input', { style: inputBase, placeholder: '密码（可选）', value: joinPassword, onChange: e => setJoinPassword(e.target.value) })),
          h('button', {
            style: primaryButton, disabled: busy || joinId.trim() === '',
            onClick: () => run(async () => {
              const v = await api('/join', { roomId: joinId.trim(), password: joinPassword })
              setJoinId(''); setJoinPassword('')
              return v
            }).catch(() => {}),
          }, '发送加入申请（需房主同意）'),
        h('div', { style: { ...hintStyle, marginTop: 6 } }, '每个对话只显示自己的记录；新对话不会自动载入旧记录，需要延续时在旧对话点「生成交接单」、新对话点「读取交接单」。')),

        h('div', { style: { ...hintStyle, marginTop: 18, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          h(SparkIcon),
          '灵犀 · 每个房间 = 一个工作区，可开多个对话；只有房主同意的人才能进入，房主可随时移除成员。',
          h('span', { style: { flex: 1 } }),
          h('button', { style: { ...smallButton, padding: '3px 9px' }, onClick: copyInstallGuide, title: '复制给朋友的安装步骤（含索引地址）' }, '复制朋友的安装指引')))
    }

    return {
      inject: ['slots', 'uiWorkspace'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 25, label: BRAND,
        }, RoomIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, Panel))
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame', id: 'ai-room-chat-frame', order: 1000,
        }, RoomFrame))
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions', id: 'ai-room-handover', order: 30,
        }, HandoverActions))
      },
    }
  },
})
