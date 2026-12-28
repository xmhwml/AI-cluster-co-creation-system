/** Panel 渲染冒烟测试：最小 React stub 实跑 client.js 里的 Panel / RoomCard，确保无运行时错误。 */
import nodeFs from 'node:fs'
import nodeVm from 'node:vm'

const code = nodeFs.readFileSync('D:/插件/dsh-ai-room/client.js', 'utf8')

let loaded = null
const sandbox = {
  window: { __ModuleLoader__: { load: cfg => { loaded = cfg } } },
  console,
  crypto: globalThis.crypto,
  URL: globalThis.URL,
  navigator: { clipboard: { writeText: async () => {} } },
  fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
  setTimeout, clearTimeout, setInterval, clearInterval,
}
const context = nodeVm.createContext(sandbox)
nodeVm.runInContext(code, context, { filename: 'client.js' })
if (!loaded || typeof loaded.factory !== 'function') throw new Error('client.js did not call ModuleLoader.load')

// ---------- 最小 React stub ----------
let hookCursor = 0
let hookOverrides = []
const React = {
  createElement(type, props, ...children) { return { type, props: props || {}, children } },
  useState(init) {
    const i = hookCursor
    hookCursor += 1
    if (hookOverrides[i] !== undefined) return [hookOverrides[i], () => {}]
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useCallback(fn) { return fn },
  useEffect() {},
  useMemo(fn) { return fn() },
  useRef(value) { return { current: value } },
}
function beginHooks(overrides) { hookCursor = 0; hookOverrides = overrides || [] }

// ---------- 宿主 Markdown / 原生思考行组件的最小替身 ----------
let lastDisclosureRow = null
function FakeDisclosureRow(props) {
  lastDisclosureRow = props
  return React.createElement('div', { 'data-fake-disclosure': props.open ? 'open' : 'closed' },
    props.title, props.collapsedContent || null, props.open ? props.children : null)
}
const fakePrimitives = {
  MarkdownText: 'MarkdownTextFake',
  MarkdownDelegateProvider: 'MarkdownDelegateFake',
  DisclosureRow: FakeDisclosureRow,
  IconThinkOutlineRegular: 'ThinkIconFake',
  TextShimmer: 'TextShimmerFake',
  Tooltip: 'TooltipFake',
  IconCopyOutlineRegular: 'CopyIconFake',
  IconCheckOutlineRegular: 'CheckIconFake',
  useClipboardCopy: () => ({ copied: false, onCopy: () => {} }),
}

// ---------- 渲染遍历 ----------
let texts = []
let hostNodes = []
let panelOverrides = []
function walk(node) {
  if (node === null || node === undefined || node === false || node === true) return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { for (const child of node) walk(child); return }
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') {
    const name = node.type.name || ''
    beginHooks(name === 'Panel' ? panelOverrides : [])
    const props = Object.assign({}, node.props || {}, { children: node.children && node.children.length === 1 ? node.children[0] : node.children })
    walk(node.type(props))
    return
  }
  hostNodes.push(node)
  walk(node.children)
  if (node.props && node.props.children && node.props.children !== undefined) walk(node.props.children)
}
let registered = {}
const sidebarOpened = []
const ctx = {
  slots: {
    inject(name, fn) { fn() },
    register(spec, component) { registered[spec.name] = component; return () => {} },
  },
  uiWorkspace: { openSession() {} },
  inject(names, fn) {
    if (names.includes('sidebarRight')) fn({ sidebarRight: { openResource: url => sidebarOpened.push(url) } })
    if (names.includes('fileDrag')) fn({ fileDrag: { actions: { prepare: async () => ({ release() {}, start() { return false } }), reportFailure() {} } } })
  },
}
const plugin = loaded.factory(name => (name === 'react' ? React : name === '@deepseek-ai/dsh-client-ui-primitives/client' ? fakePrimitives : {}))
plugin.apply(ctx)

function renderPanel(overrides) {
  panelOverrides = overrides || []
  texts = []
  beginHooks(panelOverrides)
  const out = registered.main()
  walk(out)
  return texts.join(' ')
}
function renderPanelTree(overrides) {
  panelOverrides = overrides || []
  beginHooks(panelOverrides)
  return registered.main()
}
function collectElements(node, pred, out = []) {
  if (Array.isArray(node)) { for (const child of node) collectElements(child, pred, out); return out }
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (node.children) collectElements(node.children, pred, out)
  return out
}
function nodeText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join(' ')
  if (typeof node === 'object' && node.children) return nodeText(node.children)
  return ''
}

let ok = 0
let total = 0
const check = (label, cond, detail) => {
  total += 1
  if (cond) ok += 1
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || '')))
}

// 1) apply 注册槽位
check('apply registers main + sidebar + conversation frame + composer permission slots (no header actions)', typeof registered.main === 'function' && typeof registered['sidebar.panellist'] === 'function' && typeof registered['conversation.hero.frame'] === 'function' && typeof registered['conversation.input.left'] === 'function' && typeof registered['conversation.session.header.actions'] === 'undefined', Object.keys(registered).join(','))

// 2) 无房间时渲染
try {
  const text = renderPanel([])
  check('Panel renders without rooms', text.includes('灵犀') && text.includes('创建房间') && text.includes('加入房间'), text.slice(0, 200))
  check('Panel renders nickname section', text.includes('我的昵称') && text.includes('保存'), text.slice(0, 300))
  check('Panel styling uses DSH theme tokens (light/dark aware)', text.includes('--dsw-alias-label-primary') && text.includes('--dsw-alias-card-fill') && text.includes('lx-hero'), text.slice(0, 200))
  const guideText = renderPanel([{ memberId: 'm-me', rooms: [], myName: 'me' }])
  check('Panel renders 3-step guide when no rooms', guideText.includes('三步开始') && guideText.includes('①'), guideText.slice(0, 200))
} catch (error) { check('Panel renders without rooms', false, error.stack || String(error)) }

// 3) 有房间时渲染（房主 + 待审批 + 等待同意 + 被移出）
const fakeState = {
  memberId: 'm-me',
  rooms: [
    {
      roomId: 'KXANSWSAQ4', name: '机械臂', hasPassword: true, password: 'zm@4Km4Fr+%w^D',
      sharedFolder: 'C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4',
      localSessionId: 'session-a', workspaceId: 'ws-1', sessions: ['session-a', 'session-b'],
      quotaOk: true, relay: true, isOwner: true, ownerId: 'm-me', approved: true, kicked: false,
      pending: [{ id: 'm-peer', name: 'PeerName', machine: 'mock-machine' }],
      toggles: { wake: 'all', allowPeerRead: 'all', readScope: 'computer' },
      peers: [], members: [
        { id: 'm-me', name: 'LAPTOP', kind: 'owner', side: 'local', ai: 'LAPTOP', quota: '未知', allowPeerRead: 'all' },
        { id: 'm-peer', name: 'PeerName', kind: 'owner', side: 'remote' },
      ],
    },
    {
      roomId: 'WAITINGWB12', name: '等待中的房间', hasPassword: false, password: '',
      sharedFolder: 'C:\\x', localSessionId: 'session-w', workspaceId: 'ws-2', sessions: ['session-w'],
      quotaOk: true, relay: false, isOwner: false, ownerId: 'm-owner', approved: false, kicked: false,
      pending: [], peers: [], members: [{ id: 'm-me', name: 'LAPTOP', kind: 'owner', side: 'local' }],
    },
    {
      roomId: 'KICKEDAB12', name: '被移出的房间', hasPassword: false, password: '',
      sharedFolder: 'C:\\y', localSessionId: 'session-k', workspaceId: 'ws-3', sessions: [],
      quotaOk: true, relay: true, isOwner: false, ownerId: 'm-owner', approved: false, kicked: true,
      pending: [], peers: [], members: [],
    },
  ],
}
try {
  const text = renderPanel([fakeState])
  check('RoomCard masks password by default with 显示密码 button', text.includes('房号：KXANSWSAQ4') && text.includes('密码：••••••••') && !text.includes('zm@4Km4Fr+%w^D') && text.includes('显示密码'), text.slice(0, 300))
  check('RoomCard renders pending approval area', text.includes('加入申请（待审批）') && text.includes('PeerName'), text.slice(0, 500))
  check('RoomCard renders waiting banner', text.includes('等待房主同意'), text.slice(0, 500))
  check('RoomCard renders kicked banner', text.includes('已被房主移出') || text.includes('已被房主移出') || text.includes('已被房主移出/拒绝加入'), text.slice(0, 500))
  check('RoomCard renders 复制房间信息 + 复制邀请串 in the header row', text.includes('复制房间信息') && text.includes('复制邀请串') && text.indexOf('复制房间信息') < text.indexOf('共享文件夹：'), text.slice(0, 500))
  check('RoomCard no longer duplicates 本机权限 controls (only the composer keeps them)', !text.includes('本机权限') && !text.includes('唤醒AI') && !text.includes('允许读文件'), text.slice(0, 600))
  check('RoomCard drops conversation list, new/import/primary/delete buttons and handover chip', !text.includes('对话（房间工作区') && !text.includes('新建对话') && !text.includes('导入其他对话记录') && !text.includes('主对话') && !text.includes('有交接单') && !text.includes('生成交接单') && !text.includes('读取交接单'), text.slice(0, 600))
  check('chat view is no longer in the plugin panel', !text.includes('房间聊天') || !text.includes('你好房间'), text.slice(0, 300))
  const tree = renderPanelTree([fakeState])
  const dialogs = collectElements(tree, node => node.type === 'dialog')
  const dialogTexts = dialogs.map(d => nodeText(d))
  const hasClass = (node, name) => typeof node.type === 'string' && typeof (node.props && node.props.className) === 'string' && node.props.className.split(/\s+/).includes(name)
  const actionRows = collectElements(tree, node => hasClass(node, 'lx-action-card'))
  const nickRows = collectElements(tree, node => hasClass(node, 'lx-nick-row'))
  const roomRows = collectElements(tree, node => hasClass(node, 'lx-room-row'))
  check('setup sections and rooms open as small dialogs (closed by default)', dialogs.length === 6 && dialogs.every(d => d.props.open === undefined) && dialogTexts.some(t => t.includes('加入房间')) && dialogTexts.some(t => t.includes('创建房间')) && dialogTexts.some(t => t.includes('我的昵称')), JSON.stringify({ count: dialogs.length, dialogTexts: dialogTexts.map(t => t.slice(0, 60)) }))
  check('action cards and room rows are compact clickable rows', actionRows.length === 2 && nickRows.length === 1 && roomRows.length === 3 && roomRows.every(r => { const t = nodeText(r); return /房号 [A-Z0-9]{10}/.test(t) && !t.includes('共享文件夹') && !t.includes('复制房间信息') && !t.includes('成员') }), JSON.stringify({ actions: actionRows.length, nicks: nickRows.length, rooms: roomRows.map(r => nodeText(r)) }))
  check('room list shows room name as title and room number as secondary line', (() => { const rows = roomRows.map(r => nodeText(r)); return rows.some(t => t.includes('机械臂') && t.includes('房号 KXANSWSAQ4')) && rows.some(t => t.includes('等待中的房间') && t.includes('房号 WAITINGWB12')) })(), JSON.stringify(roomRows.map(r => nodeText(r))))
  check('room detail shows editable room name synced with workspace', text.includes('房间名：') && text.includes('与工作区名同步') && text.includes('改名') && text.includes('机械臂'), text.slice(0, 900))
  const createDialog = dialogs.find(d => nodeText(d).includes('创建房间'))
  const joinDialog = dialogs.find(d => nodeText(d).includes('加入房间'))
  const inputPlaceholders = dialog => collectElements(dialog, n => n.type === 'input').map(n => String(n.props?.placeholder || ''))
  check('create dialog distinguishes room name and random room number', inputPlaceholders(createDialog).some(p => p.includes('房间名（可留空')) && dialogTexts.some(t => t.includes('房号是随机生成') && t.includes('换一个')) && dialogTexts.some(t => t.includes('输入房主分享的房号') && !t.includes('房间号')), JSON.stringify({ create: inputPlaceholders(createDialog), join: inputPlaceholders(joinDialog), dialogs: dialogTexts.map(t => t.slice(0, 160)) }))
  check('nickname row is above the room list', text.indexOf('我的昵称') > -1 && text.indexOf('我的房间') > -1 && text.indexOf('我的昵称') < text.indexOf('我的房间'), text.slice(0, 260))
} catch (error) { check('Panel renders with rooms', false, error.stack || String(error)) }

// 3b) 输入框权限选择器：房间会话渲染 chip + 选项；「可读取类型」仅在允许读文件选中人后出现；无房间会话返回 null
try {
  const composer = registered['conversation.input.left']
  const composerRoom = {
    roomId: 'KXANSWSAQ4', name: '', myMemberId: 'm-me',
    toggles: { wake: 'members:m-peer,m-peer2', allowPeerRead: 'none', readScope: 'workspace' },
    members: [
      { id: 'm-me', name: 'LAPTOP', kind: 'owner', side: 'local' },
      { id: 'm-peer', name: 'PeerName', kind: 'owner', side: 'remote' },
      { id: 'm-peer2', name: 'PeerTwo', kind: 'ai', side: 'remote' },
    ],
  }
  beginHooks([composerRoom])
  texts = []
  hostNodes = []
  const permTree = composer({ sessionId: 'session-a' })
  walk(permTree)
  const permText = texts.join(' ')
  check('composer permission selectors render for a room session', permText.includes('唤醒对方AI') && !permText.includes('承担token') && permText.includes('允许读文件') && permText.includes('无') && permText.includes('全选') && permText.includes('各个用户（可多选，选谁就对谁生效）') && permText.includes('PeerName、PeerTwo'), permText.slice(0, 700))
  const chipLabels = () => hostNodes.filter(n => n.type === 'button' && String(n.props?.className || '').includes('lx-perm-chip')).map(n => nodeText(n))
  check('read scope selector is hidden while no peer is allowed to read files', chipLabels().length === 2 && !chipLabels().some(t => t.includes('读取范围')), JSON.stringify(chipLabels()))
  const readRoom = { ...composerRoom, toggles: { ...composerRoom.toggles, allowPeerRead: 'members:m-peer', readScope: 'workspace' } }
  beginHooks([readRoom])
  texts = []
  hostNodes = []
  const readTree = composer({ sessionId: 'session-read' })
  walk(readTree)
  const readText = texts.join(' ')
  check('read scope selector appears once a peer is allowed to read files', readText.includes('可读取类型') && readText.includes('共享工作区') && readText.includes('整台电脑'), readText.slice(0, 700))
  check('read scope chip is shown after a peer is allowed to read files', chipLabels().length === 3 && chipLabels().some(t => t.includes('读取范围')), JSON.stringify(chipLabels()))
  // 房间里只有自己且选的是「全选」时，只能有一个「当前」（不能「无」和「全选」同时标当前）
  const soloRoom = {
    roomId: 'SOLOROOM12', name: '', myMemberId: 'm-me',
    toggles: { wake: 'all', allowPeerRead: 'none', readScope: 'workspace' },
    members: [{ id: 'm-me', name: 'LAPTOP', kind: 'owner', side: 'local' }],
  }
  beginHooks([soloRoom])
  texts = []
  walk(composer({ sessionId: 'session-solo' }))
  const soloText = texts.join(' ')
  const currentCount = (soloText.match(/当前/g) || []).length
  check('solo room marks exactly one option as current in each permission dialog', currentCount === 2 && soloText.includes('房间里还没有其他用户'), JSON.stringify({ currentCount, text: soloText.slice(0, 300) }))
  beginHooks([null])
  const none = composer({ sessionId: 'session-x' })
  check('composer permission selectors render nothing outside rooms', none === null, String(none))
} catch (error) { check('composer permission selectors render', false, error.stack || String(error)) }

// 4) 对话区 hoc 层：当前会话属于某个房间时用房间聊天完全顶替默认消息流；非房间会话原样放行
try {
  const frame = registered['conversation.hero.frame']
  const fakeRoom = { roomId: 'KXANSWSAQ4', name: '机械臂', members: [{ id: 'm-me' }, { id: 'm-peer' }], sessions: ['session-a', 'session-b'], localSessionId: 'session-a', quotaOk: true }
  const fakeMessages = [
    { seq: 1, ts: 1797861800000, from: { id: 'm-peer', name: 'zcj', kind: 'user' }, text: '你好房间' },
    { seq: 2, ts: 1797861801000, from: { id: 'm-me', name: 'LAPTOP', kind: 'ai' }, text: '本机 AI 回复', thinking: '这是本机 AI 的思考内容' },
    { seq: 3, ts: 1797861802000, from: { id: 'system', name: 'ai-room', kind: 'system' }, text: '系统备注' },
  ]
  beginHooks(['session-a', fakeRoom, 'm-me', fakeMessages, [], false, false, false, true])
  texts = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  const frameText = texts.join(' ')
  check('room frame uses native-style chat (no custom toolbar, no handover actions)', frameText.includes('你好房间') && frameText.includes('zcj') && frameText.includes('LAPTOP 的 AI') && frameText.includes('系统备注') && frameText.includes('原对话内容') && frameText.includes('[data-composer-seat]') && frameText.includes('思考过程') && frameText.includes('这是本机 AI 的思考内容') && !frameText.includes('房间记录') && !frameText.includes('本对话') && !frameText.includes('生成交接单') && !frameText.includes('读取交接单'), frameText.slice(0, 700))
  // 思考过程用 DSH 原生 DisclosureRow：标题「思考过程」、折叠时只显示首行摘要、展开内容用 compact Markdown
  const thinkingBodyWrap = lastDisclosureRow?.children
  let thinkingBody = thinkingBodyWrap?.type === 'div' ? thinkingBodyWrap.children?.[0] : thinkingBodyWrap
  if (thinkingBody?.type === 'MarkdownDelegateFake') thinkingBody = thinkingBody.children?.[0]
  check('AI thinking uses native disclosure row + compact markdown body',
    lastDisclosureRow?.title === '思考过程'
    && lastDisclosureRow?.open === false
    && typeof lastDisclosureRow?.onToggle === 'function'
    && thinkingBody?.type === 'MarkdownTextFake'
    && thinkingBody?.props?.variant === 'compact'
    && Array.isArray(lastDisclosureRow?.collapsedContent) && lastDisclosureRow.collapsedContent.length === 2
    && !!lastDisclosureRow?.icon,
    JSON.stringify({ title: lastDisclosureRow?.title, open: lastDisclosureRow?.open, wrapType: thinkingBodyWrap?.type, bodyType: thinkingBody?.type, variant: thinkingBody?.props?.variant }))
  check('AI message has native copy action (Tooltip + copy icon)', hostNodes.some(n => n.type === 'TooltipFake' && n.props?.label === '复制'), JSON.stringify(hostNodes.filter(n => n.type === 'TooltipFake').map(n => n.props?.label)))
  // 空对话：只显示房间信息，不再有交接单按钮
  beginHooks(['session-a', fakeRoom, 'm-me', [], [], false, false, false, true])
  texts = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  const emptyText = texts.join(' ')
  check('empty room conversation shows room caption without handover button', emptyText.includes('机械臂') && emptyText.includes('这个对话还没有消息') && !emptyText.includes('读取交接单'), emptyText.slice(0, 400))
  // 离线成员不在 members 里，但历史消息仍要显示作者名
  const loneRoom = { ...fakeRoom, members: [{ id: 'm-me', side: 'local' }] }
  beginHooks(['session-a', loneRoom, 'm-me', fakeMessages, [], false, false, false, true])
  texts = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  const loneText = texts.join(' ')
  check('author labels still appear for offline members in history', loneText.includes('zcj') && loneText.includes('LAPTOP 的 AI'), loneText.slice(0, 400))
  beginHooks(['session-not-room', null, 'm-me', [], [], false, false, false, true])
  texts = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  check('non-room session passes original conversation through', texts.join(' ').includes('原对话内容') && !texts.join(' ').includes('房间聊天'), texts.join(' ').slice(0, 120))

  // 生成中：原生「正在分析请求 · 实时思考摘要」+ 鲸尾「深度求索中，用时 1 秒 ···」，不再是「AI 正在回复…」
  beginHooks(['session-a', fakeRoom, 'm-me', fakeMessages, [], false, false, true, true, {
    running: true,
    thinking: 'The user greeted in Chinese. I should respond in Chinese, politely asking what I can help with.',
    startedAt: 1797861800000,
    elapsedMs: 1500,
  }])
  texts = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  const liveText = texts.join(' ')
  check('running room shows live native thinking + deep diving status',
    liveText.includes('正在分析请求') && liveText.includes('The user greeted in Chinese') && liveText.includes('深度求索中，用时 1 秒') && !liveText.includes('AI 正在回复'),
    liveText.slice(-500))

  // 房间聊天的 AI 回复：图片走 DSH 认证文件路由，本地文件链接交给 MarkdownDelegateProvider 的 openFile，行内路径变可点
  const fileRoom = {
    ...fakeRoom,
    sharedFolder: 'C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4',
    members: [{ id: 'm-me', side: 'local' }, { id: 'm-peer', side: 'remote' }],
  }
  const fileMessages = [{
    seq: 9, ts: 1797861803000, from: { id: 'm-me', name: 'LAPTOP', kind: 'ai' },
    text: '![预览](<C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\预览图.png>)\n[打印版](<C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\打印版STL.zip>)\n`C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\发给代打.txt`',
  }]
  beginHooks(['session-a', fileRoom, 'm-me', fileMessages, [], false, false, false, true])
  texts = []
  hostNodes = []
  walk(frame({ children: React.createElement('div', { key: 'orig' }, '原对话内容') }))
  const mdNode = hostNodes.find(n => n.type === 'MarkdownTextFake')
  const delegateNode = hostNodes.find(n => n.type === 'MarkdownDelegateFake')
  const imageUrl = mdNode && mdNode.props.pathImages ? mdNode.props.pathImages.resolve('C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\预览图.png') : ''
  check('room AI image resolves via room-raw route (pullable for remote files)', typeof imageUrl === 'string' && imageUrl.includes('/ai-room-ui/room-raw?roomId=') && decodeURIComponent(imageUrl).includes('预览图.png'), String(imageUrl))
  check('room AI markdown gets openFile delegate for local file links', !!delegateNode && typeof delegateNode.props.openFile === 'function' && typeof delegateNode.props.openExternalLink === 'function', JSON.stringify(Object.keys(delegateNode?.props || {})))
  const mention = mdNode?.props.fileMentions?.resolve('C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\发给代打.txt')
  check('room AI inline file path becomes clickable mention', !!mention && String(mention.title).endsWith('发给代打.txt') && typeof mention.open === 'function', JSON.stringify(mention))
  // 文件链接交给 DSH 原生右侧栏（dsh-resource://file/session/<sessionId>/<path>），不是浏览器新标签页
  sidebarOpened.length = 0
  await delegateNode.props.openFile('C:\\Users\\LENOVO\\ai-rooms\\room-KXANSWSAQ4\\代打资料\\打印版STL.zip')
  check('room AI local file links open in native DSH sidebar',
    sidebarOpened.length === 1 && sidebarOpened[0].startsWith('dsh-resource://file/session/session-a/') && decodeURIComponent(sidebarOpened[0]).endsWith('打印版STL.zip'),
    JSON.stringify(sidebarOpened))
  const fimg = delegateNode.props.fileImages
  const fimgUrl = typeof fimg?.resolve === 'function' ? fimg.resolve('代打资料/预览图.png') : ''
  check('room AI images get native lightbox/drag + resource address',
    !!fimg && typeof fimg.fileDrag?.prepare === 'function' && typeof fimg.resolve === 'function'
    && typeof fimg.resourceAddress === 'function' && fimg.resourceAddress('代打资料/预览图.png').startsWith('dsh-resource://file/session/session-a/')
    && fimgUrl.includes('/ai-room-ui/room-raw?roomId=') && fimg.labels?.open === '打开图片',
    JSON.stringify({ url: String(fimgUrl), labels: fimg?.labels }))
} catch (error) { check('room frame renders', false, error.stack || String(error)) }

console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
