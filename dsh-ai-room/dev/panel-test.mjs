/** 独立面板端到端：其他 AI 一侧的本地面板（房间列表/聊天/共享文件夹/加入+审批）。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-panel-e2e-'))
const panelRoot = nodePath.join(tmp, 'panel')
const hostRoot = nodePath.join(tmp, 'host')
nodeFs.mkdirSync(panelRoot, { recursive: true })
nodeFs.mkdirSync(hostRoot, { recursive: true })
const panel = spawn(process.execPath, ['D:/插件/dsh-ai-room/standalone/panel.mjs', '--port', '47911', '--name', 'PanelAI'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AI_ROOM_ROOT: panelRoot },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
})
let panelOut = ''
panel.stdout.on('data', d => { panelOut += d; process.stdout.write('[panel] ' + d) })
panel.stderr.on('data', d => { panelOut += d })
let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
let base = ''
for (let i = 0; i < 60; i += 1) {
  await sleep(200)
  const m = panelOut.match(/http:\/\/127\.0\.0\.1:(\d+)\//)
  if (m) { base = 'http://127.0.0.1:' + m[1]; break }
}
const host = createRuntime({ root: hostRoot, memberName: '房主' })
const get = async p => (await fetch(base + p)).json()
const post = async (p, body) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
try {
  check('panel starts and serves page', !!base && (await (await fetch(base + '/')).text()).includes('我的房间'), panelOut.slice(-200))
  if (!base) throw new Error('panel did not start')
  // 昵称 + 创建房间
  const n = await post('/api/name', { name: 'PanelAI' })
  check('set nickname', n.ok === true, JSON.stringify(n))
  const created = await post('/api/create', { password: '', name: '机械臂' })
  check('create room via panel', created.ok === true && /^[A-HJ-NP-Z2-9]{10}$/.test(created.roomId) && created.name === '机械臂', JSON.stringify(created))
  const roomId = created.roomId
  const renamed = await post('/api/rename', { roomId, name: '机械臂二号' })
  check('rename room keeps id and changes name', renamed.ok === true && renamed.room?.roomId === roomId && renamed.room?.name === '机械臂二号', JSON.stringify(renamed))
  const stateWithName = await get('/api/state')
  check('state exposes room name separately from room id', stateWithName.rooms.find(r => r.roomId === roomId)?.name === '机械臂二号', JSON.stringify(stateWithName.rooms.find(r => r.roomId === roomId)))
  const createdToggles = (await get('/api/state')).rooms.find(r => r.roomId === roomId)?.toggles || {}
  check('new room defaults wake=all and no bearToken', createdToggles.wake === 'all' && createdToggles.bearToken === undefined, JSON.stringify(createdToggles))
  const tg = await post('/api/toggle', { roomId, key: 'wake', value: 'none' })
  check('toggle wake via panel API', tg.ok === true && tg.toggles?.wake === 'none', JSON.stringify(tg))
  await post('/api/toggle', { roomId, key: 'wake', value: 'all' })
  check('state lists room + member name', (await get('/api/state')).rooms.some(r => r.roomId === roomId) && (await get('/api/state')).memberName === 'PanelAI')
  // 聊天
  const sent = await post('/api/send', { roomId, text: '面板里发的消息' })
  await sleep(300)
  const chats = await get('/api/chats?roomId=' + encodeURIComponent(roomId))
  check('send + chats through panel', sent.ok === true && chats.messages.some(m => m.text === '面板里发的消息'), JSON.stringify(chats).slice(0, 200))
  const stateLast = await get('/api/state')
  const lastPreview = stateLast.rooms.find(r => r.roomId === roomId)?.lastMessage
  check('state exposes last message preview for room cards', lastPreview?.text === '面板里发的消息' && lastPreview?.from?.name === 'PanelAI' && Number(lastPreview?.ts) > 0, JSON.stringify(lastPreview))
  // SSE 实时推送：面板建立 /api/events 连接后，发消息立即收到 room 事件（面板即时刷新，轮询仅兜底）。
  let sseOk = false, sseBody = ''
  const sseRes = await fetch(base + '/api/events?roomId=' + encodeURIComponent(roomId))
  const sseReader = sseRes.body.getReader(), sseDec = new TextDecoder()
  const sseDone = (async () => {
    try {
      for (;;) {
        const { done, value } = await sseReader.read()
        if (done) break
        sseBody += sseDec.decode(value, { stream: true })
        if (sseBody.includes('event: room')) { sseOk = true; break }
      }
    } catch { /* cancelled */ }
  })()
  await sleep(120)
  const sseSent = await post('/api/send', { roomId, text: 'SSE 推送测试' })
  await Promise.race([sseDone, sleep(3000)])
  await sseReader.cancel().catch(() => {})
  check('SSE pushes room event when a message is sent', sseRes.status === 200 && String(sseRes.headers.get('content-type') || '').startsWith('text/event-stream') && sseOk && sseSent.ok === true, 'status=' + sseRes.status + ' body=' + sseBody.slice(0, 160))
  // 共享房间里的 AI 思考：room-log 里带 thinking 的聊天消息，面板接口原样返回
  const folder = (await get('/api/state')).rooms.find(r => r.roomId === roomId).sharedFolder
  nodeFs.appendFileSync(nodePath.join(folder, 'room-log.jsonl'), JSON.stringify({ id: 'think-1', ts: Date.now(), from: { id: 'm-other', name: '对方', kind: 'ai' }, kind: 'chat', text: '带思考的回复', thinking: '对方的思考过程' }) + '\n', 'utf8')
  await sleep(200)
  const chatsWithThinking = await get('/api/chats?roomId=' + encodeURIComponent(roomId))
  check('panel chats returns AI thinking', chatsWithThinking.messages.some(m => m.text === '带思考的回复' && m.thinking === '对方的思考过程'), JSON.stringify(chatsWithThinking.messages.slice(-2)))
  // 共享文件夹
  nodeFs.writeFileSync(nodePath.join(folder, 'hello.txt'), '你好，共享文件', 'utf8')
  const files = await get('/api/files?roomId=' + encodeURIComponent(roomId))
  const read = await get('/api/read?roomId=' + encodeURIComponent(roomId) + '&path=hello.txt')
  check('files list shows shared file with size/mtime (hides internal logs)', files.ok === true && files.entries.some(e => e.name === 'hello.txt' && Number(e.size) > 0 && Number(e.mtimeMs) > 0) && !files.entries.some(e => e.name === 'room-log.jsonl' || e.name === 'transcript.md'), JSON.stringify(files))
  check('file preview reads shared file', read.ok === true && read.content === '你好，共享文件', JSON.stringify(read))
  // 面板发送文件：POST /api/upload 写入共享文件夹（自动建目录），并能被房间文件接口读到
  const upName = '发给房主的文件.txt', upBody = '来自独立面板的文件'
  const upRes = await fetch(base + '/api/upload?roomId=' + encodeURIComponent(roomId) + '&path=' + encodeURIComponent('上传') + '&name=' + encodeURIComponent(upName), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from(upBody, 'utf8') })
  const upJson = await upRes.json()
  const upRead = await get('/api/read?roomId=' + encodeURIComponent(roomId) + '&path=' + encodeURIComponent('上传/' + upName))
  check('upload writes new file into shared folder (creates subdir)', upRes.status === 200 && upJson.ok === true && upJson.path === '上传/' + upName && upJson.size === Buffer.byteLength(upBody) && upRead.ok === true && upRead.content === upBody, JSON.stringify(upJson))
  // 聊天里的图片/文件：/api/raw 原样返回图片字节（带正确 MIME），路径越界被拒绝
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  nodeFs.writeFileSync(nodePath.join(folder, 'pic.png'), pngBytes)
  const rawRes = await fetch(base + '/api/raw?roomId=' + encodeURIComponent(roomId) + '&path=pic.png')
  const rawBuf = Buffer.from(await rawRes.arrayBuffer())
  check('raw image endpoint returns PNG bytes + mime', rawRes.status === 200 && rawRes.headers.get('content-type') === 'image/png' && rawBuf.equals(pngBytes), rawRes.status + ' ' + rawRes.headers.get('content-type'))
  const traversalRes = await fetch(base + '/api/raw?roomId=' + encodeURIComponent(roomId) + '&path=' + encodeURIComponent('../outside.txt'))
  check('raw endpoint rejects path traversal', traversalRes.status === 404)
  const pageHtml = await (await fetch(base + '/')).text()
  check('panel page renders markdown chat + image/file + native-style thinking + in-page preview helpers', pageHtml.includes('function msgHtml') && pageHtml.includes('function mdBlocks') && pageHtml.includes('msg-table-wrap') && pageHtml.includes('insertAdjacentHTML') && pageHtml.includes('function chatMsgHtml') && pageHtml.includes('msg-pre-copy') && pageHtml.includes('msg-copy') && pageHtml.includes('/api/raw?roomId=') && pageHtml.includes('msg-img') && pageHtml.includes('function thinkHtml') && pageHtml.includes('msg-think-preview') && pageHtml.includes('msg-think-title">思考<') && pageHtml.includes('function openAsset') && pageHtml.includes('function setPreviewActions') && pageHtml.includes('id="pDownload"') && pageHtml.includes('id="pOpen"') && pageHtml.includes('id="threadSidebar"') && pageHtml.includes('class="thread-workspace"') && pageHtml.includes('id="threadTabs"') && pageHtml.includes('function selectThread') && pageHtml.includes('data-action="select-thread"') && pageHtml.includes('threadId: detailThreadId') && pageHtml.includes('data-rel=') && pageHtml.includes('unread-dot') && pageHtml.includes("new EventSource('/api/events')") && pageHtml.includes('roomUnread'))
  // 面板加入房主的房间 → 审批 → 双向聊天
  const hostRoom = host.createRoom({ roomId: 'PANELTEST9', password: '', name: '绘画' })
  nodeFs.mkdirSync(nodePath.join(hostRoom.folder, 'before-join'), { recursive: true })
  nodeFs.writeFileSync(nodePath.join(hostRoom.folder, 'before-join', 'old-note.txt'), '加入前就有的文件', 'utf8')
  nodeFs.writeFileSync(nodePath.join(hostRoom.folder, 'before-join', 'read-me.txt'), '来自对方的文本', 'utf8')
  const joined = await post('/api/join', { roomId: 'PANELTEST9', password: '' })
  check('join room via panel', joined.ok === true, JSON.stringify(joined))
  let pendingId = null
  for (let i = 0; i < 60; i += 1) {
    await sleep(400)
    const p = host.getRoom('PANELTEST9')?.pendingMembers?.values?.().next?.().value
    if (p?.id) { pendingId = p.id; break }
  }
  check('host sees join request', !!pendingId)
  if (pendingId) host.approve('PANELTEST9', pendingId)
  let approved = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(400)
    const s = await get('/api/state')
    if (s.rooms.find(r => r.roomId === 'PANELTEST9')?.approved) { approved = true; break }
  }
  check('panel room becomes approved', approved)
  let syncedName = ''
  for (let i = 0; i < 15; i += 1) {
    await sleep(300)
    const s = await get('/api/state')
    syncedName = s.rooms.find(r => r.roomId === 'PANELTEST9')?.name || ''
    if (syncedName === '绘画') break
  }
  check('joined panel adopts owner room name (separate from room id)', syncedName === '绘画' && (await get('/api/state')).rooms.find(r => r.roomId === 'PANELTEST9')?.roomId === 'PANELTEST9', syncedName)
  await post('/api/rename', { roomId: 'PANELTEST9', name: '绘画·改' })
  let hostSawName = ''
  for (let i = 0; i < 20; i += 1) {
    await sleep(300)
    hostSawName = host.getRoom('PANELTEST9')?.name || ''
    if (hostSawName === '绘画·改') break
  }
  check('room rename propagates to the other side', hostSawName === '绘画·改', hostSawName)
  const beforeList = await get('/api/files?roomId=PANELTEST9&path=' + encodeURIComponent('before-join'))
  check('panel lists pre-join owner files from remote', beforeList.ok === true && beforeList.entries.some(e => e.name === 'old-note.txt' && e.remote === true), JSON.stringify(beforeList))
  const beforeRead = await get('/api/read?roomId=PANELTEST9&path=' + encodeURIComponent('before-join/read-me.txt'))
  check('panel reads pre-join owner text by pulling on demand', beforeRead.ok === true && beforeRead.content === '来自对方的文本', JSON.stringify(beforeRead))
  const beforeRaw = await fetch(base + '/api/raw?roomId=PANELTEST9&path=' + encodeURIComponent('before-join/old-note.txt') + '&download=1')
  const beforeRawText = await beforeRaw.text()
  check('panel downloads pre-join owner file with attachment header', beforeRaw.status === 200 && beforeRawText === '加入前就有的文件' && /attachment/.test(beforeRaw.headers.get('content-disposition') || ''), beforeRaw.status + ' ' + (beforeRaw.headers.get('content-disposition') || ''))
  const joinedToggles = (await get('/api/state')).rooms.find(r => r.roomId === 'PANELTEST9')?.toggles || {}
  check('joined room defaults wake=all and no bearToken', joinedToggles.wake === 'all' && joinedToggles.bearToken === undefined, JSON.stringify(joinedToggles))
  host.send('PANELTEST9', '房主发来的消息', 'chat', '房主')
  let heard = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(400)
    const c = await get('/api/chats?roomId=PANELTEST9')
    if (c.messages.some(m => m.text === '房主发来的消息')) { heard = true; break }
  }
  check('panel shows host chat', heard)
  await post('/api/send', { roomId: 'PANELTEST9', text: '面板这边回复' })
  let hostHeard = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(400)
    if (host.messagesSince('PANELTEST9', 0).some(m => m.text === '面板这边回复')) { hostHeard = true; break }
  }
  check('host receives panel chat', hostHeard)
} catch (error) {
  console.error('E2E-FAIL', error?.message || error)
  process.exitCode = 1
} finally {
  try { panel.kill() } catch { /* ignore */ }
  try { host.stop() } catch { /* ignore */ }
  await sleep(300)
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log(`RESULT: ${ok}/${total}`)
  if (process.exitCode || ok !== total) process.exitCode = 1
  process.exit(process.exitCode || 0)
}
