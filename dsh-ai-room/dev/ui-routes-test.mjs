/** /ai-room-ui 路由回归测试：每个 GET/POST 路由 → 调用对应 actions 并返回正确 JSON。 */
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'
const { RouteServer } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/transport-server.js').href)

const calls = []
const tmpPngPath = nodePath.join(nodeOs.tmpdir(), `lx-ui-routes-${process.pid}.png`)
nodeFs.writeFileSync(tmpPngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
process.on('exit', () => { try { nodeFs.rmSync(tmpPngPath, { force: true }) } catch { /* ignore */ } })
const room = {
  id: 'KXANSWSAQ4', key: 'khex', folder: 'C:/fake-room', password: 'pw', name: '机械臂',
  members: new Map([
    ['m-me', { id: 'm-me', name: '我', kind: 'owner', side: 'local' }],
    ['m-peer', { id: 'm-peer', name: 'Peer', kind: 'owner', side: 'remote' }],
  ]),
  toggles: () => ({ wake: 'all', bearToken: 'none', allowPeerRead: 'all', readScope: 'computer' }),
}
const actions = {
  createRoom: async (arg) => { calls.push(['createRoom', arg]); return room },
  joinRoom: async (arg) => { calls.push(['joinRoom', arg]); return room },
  leaveRoom: async (id) => { calls.push(['leaveRoom', id]); return true },
  setToggle: async (r, key, value) => { calls.push(['setToggle', key, value]); return { [key]: value } },
  bindSession: async (r, sid) => { calls.push(['bindSession', sid]); return r },
  createRoomSession: async (r) => { calls.push(['createRoomSession']); return { room: r, sessionId: 'session-new' } },
  readSessionChat: async (r, sid, opts) => { calls.push(['readSessionChat', sid, opts]); return { messages: [{ seq: 7, ts: 2, from: { id: 'm-me', name: '我', kind: 'user' }, text: 'hello' }], hasMore: false, oldestSeq: 7, running: true } },
  readThreadChat: async (r, tid, opts) => { calls.push(['readThreadChat', tid, opts]); return { messages: [{ seq: 8, ts: 3, from: { id: 'm-me', name: '我', kind: 'user' }, text: 'thread hello', threadId: tid }], hasMore: true, oldestSeq: 8, running: false } },
  readSessionLive: async (r, sid) => { calls.push(['readSessionLive', sid]); return { running: true, thinking: 'The user greeted in Chinese', answer: '', startedAt: 1000, elapsedMs: 1500, active: true, updatedAt: 2000 } },
  ensureRoomFile: async (r, p) => { calls.push(['ensureRoomFile', p]); return p === 'room-raw.png' ? { path: tmpPngPath, rel: p, size: 4 } : { path: 'C:\\room\\' + p, rel: p, size: 42 } },
  setPrimarySession: async (r, sid) => { calls.push(['setPrimarySession', sid]); return r },
  deleteSession: async (r, sid) => { calls.push(['deleteSession', sid]); return r },
  approveMember: (r, mid) => { calls.push(['approveMember', mid]); return r },
  rejectMember: (r, mid) => { calls.push(['rejectMember', mid]); return r },
  kickMember: (r, mid) => { calls.push(['kickMember', mid]); return r },
  setName: (name) => { calls.push(['setName', name]); return '测试昵称' },
  renameRoom: async (r, name) => { calls.push(['renameRoom', name]); r.name = name; return r },
  importSession: async (r, src, tgt) => { calls.push(['importSession', src, tgt]); return { imported: 3, targetSessionId: tgt || r.id, room: r } },
  readMessages: (r, max) => { calls.push(['readMessages', max]); return [{ seq: 1, ts: 1, from: { id: 'm-peer', name: 'P', kind: 'user' }, text: 'hi' }] },
}
const hub = {
  machine: 'TESTBOX', memberId: 'm-me',
  listRooms: () => [room],
  getRoom: (id) => (id === room.id ? room : undefined),
  roomOfSession: (sid) => (sid === 'session-1' ? room : undefined),
  roomView: (r) => ({ roomId: r.id, name: r.name, hasPassword: true, password: 'pw', members: [] }),
}
const ctx = {
  logger: () => ({ info() {}, warn() {}, error() {} }),
  timer: { interval: () => () => {} },
  webServer: { getOrigin: () => 'http://127.0.0.1:12345' },
  workspaceRegistry: { list: () => [{ sessionIds: ['session-1', 'session-2'] }] },
  sessionController: {
    list: async () => ({ items: [
      { sessionId: 'session-1', cwd: 'C:/x', updatedAt: 1, running: false, blank: false, projections: { values: { title: 'T1' } } },
      { sessionId: 'session-2', blank: true },
      { sessionId: 'session-3', blank: false, projections: { values: { title: '已删除' } } },
    ] }),
  },
}
const server = new RouteServer(ctx, { hub, actions }, { chunkKB: 512 })
const bridgeSubs = []
server.bridge = {
  subscribeChanges: fn => {
    bridgeSubs.push(fn)
    return () => { const i = bridgeSubs.indexOf(fn); if (i >= 0) bridgeSubs.splice(i, 1) }
  },
}

function makeRes() {
  const res = new EventEmitter()
  res.status = 0; res.headers = null; res.body = ''; res.writableEnded = false
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers }
  res.write = (chunk) => { res.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || ''); return true }
  res.end = (body) => { if (body !== undefined) res.body += Buffer.isBuffer(body) ? body.toString('utf8') : String(body); res.writableEnded = true; res.emit('finish') }
  return res
}
async function call(method, route, body) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]
  const req = Readable.from(payload, { objectMode: false })
  req.method = method
  req.url = route
  const res = makeRes()
  try { await server.handleUi(req, res) } catch (error) { return { status: 999, json: null, error } }
  let json = null
  try { json = JSON.parse(res.body) } catch { /* not json */ }
  return { status: res.status, json }
}

let ok = 0
let total = 0
const check = (label, cond, detail) => {
  total += 1
  if (cond) ok += 1
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || '')))
}
const lastCall = () => calls[calls.length - 1] || []

let r
r = await call('GET', '/ai-room-ui/state')
check('GET state lists rooms with distinct room name + room id', r.status === 200 && r.json.ok && r.json.rooms.length === 1 && r.json.rooms[0].roomId === 'KXANSWSAQ4' && r.json.rooms[0].name === '机械臂' && r.json.memberId === 'm-me' && r.json.myName === 'TESTBOX', JSON.stringify(r.json))

r = await call('GET', '/ai-room-ui/session-room?sessionId=session-1')
check('GET session-room returns room permissions and room name for a room session', r.status === 200 && r.json.ok && r.json.room && r.json.room.roomId === 'KXANSWSAQ4' && r.json.room.name === '机械臂' && r.json.room.myMemberId === 'm-me' && r.json.room.toggles.wake === 'all' && r.json.room.toggles.readScope === 'computer' && r.json.room.members.length === 2, JSON.stringify(r.json))
r = await call('GET', '/ai-room-ui/session-room?sessionId=session-other')
check('GET session-room returns null outside rooms', r.status === 200 && r.json.ok && r.json.room === null, JSON.stringify(r.json))

r = await call('GET', '/ai-room-ui/sessions')
check('GET sessions only lists live non-blank workspace sessions', r.status === 200 && r.json.sessions.length === 1 && r.json.sessions[0].title === 'T1', JSON.stringify(r.json))

  r = await call('GET', '/ai-room-ui/messages?roomId=KXANSWSAQ4')
  check('GET messages returns room chat list', r.status === 200 && r.json.ok && r.json.messages.length === 1 && lastCall()[0] === 'readMessages', JSON.stringify(r.json))
  r = await call('GET', '/ai-room-ui/session-chat?roomId=KXANSWSAQ4&sessionId=session-1&max=50&beforeSeq=10')
  check('GET session-chat returns only that conversation messages', r.status === 200 && r.json.ok && r.json.messages.length === 1 && r.json.messages[0].text === 'hello' && r.json.running === true && lastCall()[0] === 'readSessionChat' && lastCall()[1] === 'session-1' && lastCall()[2].max === 50 && lastCall()[2].beforeSeq === 10, JSON.stringify(r.json))
  r = await call('GET', '/ai-room-ui/thread-chat?roomId=KXANSWSAQ4&threadId=972f91&sessionId=session-972f91db&max=50&beforeSeq=10')
  check('GET thread-chat returns the selected conversation thread', r.status === 200 && r.json.ok && r.json.messages.length === 1 && r.json.messages[0].text === 'thread hello' && r.json.messages[0].threadId === '972f91' && r.json.hasMore === true && r.json.running === false && lastCall()[0] === 'readThreadChat' && lastCall()[1] === '972f91' && lastCall()[2].max === 50 && lastCall()[2].beforeSeq === 10 && lastCall()[2].sessionId === 'session-972f91db', JSON.stringify(r.json))
  r = await call('GET', '/ai-room-ui/thread-chat?roomId=KXANSWSAQ4')
  check('GET thread-chat missing threadId is 400', r.status === 400, JSON.stringify(r.json))
    r = await call('GET', '/ai-room-ui/session-chat?roomId=KXANSWSAQ4')
    check('GET session-chat missing sessionId is 400', r.status === 400, JSON.stringify(r.json))
    r = await call('GET', '/ai-room-ui/session-live?roomId=KXANSWSAQ4&sessionId=session-1')
    check('GET session-live returns live reasoning + running state', r.status === 200 && r.json.ok === true && r.json.running === true && r.json.thinking === 'The user greeted in Chinese' && r.json.elapsedMs === 1500 && lastCall()[0] === 'readSessionLive' && lastCall()[1] === 'session-1', JSON.stringify(r.json))
    r = await call('GET', '/ai-room-ui/session-live?roomId=KXANSWSAQ4')
    check('GET session-live missing sessionId is 400', r.status === 400, JSON.stringify(r.json))
    r = await call('GET', '/ai-room-ui/ensure-file?roomId=KXANSWSAQ4&path=' + encodeURIComponent('发送的文件/a.txt'))
    check('GET ensure-file returns local path (pulling when missing)', r.status === 200 && r.json.ok === true && r.json.rel === '发送的文件/a.txt' && r.json.path === 'C:\\room\\发送的文件/a.txt' && lastCall()[0] === 'ensureRoomFile', JSON.stringify(r.json))
    r = await call('GET', '/ai-room-ui/ensure-file?roomId=KXANSWSAQ4')
    check('GET ensure-file missing path is 400', r.status === 400, JSON.stringify(r.json))
    // room-raw：图片按需拉取后以正确 MIME 流式返回（DSH 房间聊天的远端图片显示依赖它）
    const rawReq = Readable.from([], { objectMode: false }); rawReq.method = 'GET'; rawReq.url = '/ai-room-ui/room-raw?roomId=KXANSWSAQ4&path=room-raw.png'
    const rawRes = makeRes()
    await server.handleUi(rawReq, rawRes)
    await new Promise(resolve => setTimeout(resolve, 60))
    check('GET room-raw streams pulled image bytes with MIME', rawRes.status === 200 && String(rawRes.headers?.['Content-Type'] || '').startsWith('image/png') && rawRes.body.includes('PNG') && lastCall()[0] === 'ensureRoomFile', rawRes.status + ' ' + JSON.stringify(rawRes.headers) + ' body=' + rawRes.body.slice(0, 20))
    // DSH 房间对话 SSE：只把指定会话的变化推给 RoomFrame；客户端关闭后取消订阅
    const evReq = Readable.from([], { objectMode: false }); evReq.method = 'GET'; evReq.url = '/ai-room-ui/events?roomId=KXANSWSAQ4&sessionId=session-1'
    const evRes = makeRes()
    await server.handleUi(evReq, evRes)
    await new Promise(resolve => setTimeout(resolve, 20))
    bridgeSubs.slice().forEach(fn => fn({ roomId: 'KXANSWSAQ4', sessionId: 'session-1', kind: 'chat' }))
    bridgeSubs.slice().forEach(fn => fn({ roomId: 'KXANSWSAQ4', sessionId: '', kind: 'state' }))
    bridgeSubs.slice().forEach(fn => fn({ roomId: 'KXANSWSAQ4', sessionId: 'other', kind: 'chat' }))
    await new Promise(resolve => setTimeout(resolve, 20))
    const evText = evRes.body
    evRes.emit('close')
    check('GET events SSE pushes chat/state events only for requested session + unsubscribes', evRes.status === 200 && String(evRes.headers?.['Content-Type'] || '').startsWith('text/event-stream') && evText.includes('event: chat') && evText.includes('event: state') && !evText.includes('"other"') && bridgeSubs.length === 0, evText.slice(0, 200))

r = await call('POST', '/ai-room-ui/create', { roomId: 'ABC234', password: 'Pw123456', name: '绘画' })
check('POST create passes room name + random room id + password to action', r.status === 200 && r.json.ok && lastCall()[0] === 'createRoom' && lastCall()[1].roomId === 'ABC234' && lastCall()[1].password === 'Pw123456' && lastCall()[1].name === '绘画', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/join', { roomId: 'ABC234', password: 'Pw123456' })
check('POST join calls joinRoom', r.status === 200 && r.json.ok && lastCall()[0] === 'joinRoom' && lastCall()[1].roomId === 'ABC234', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/leave', { roomId: 'KXANSWSAQ4' })
check('POST leave calls leaveRoom', r.status === 200 && r.json.ok === true && lastCall()[0] === 'leaveRoom', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/name', { name: '  测试昵称  ' })
check('POST name calls setName trimmed', r.status === 200 && r.json.ok && r.json.name === '测试昵称' && lastCall()[0] === 'setName' && lastCall()[1] === '  测试昵称  ', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/rename', { roomId: 'KXANSWSAQ4', name: '机械臂 2' })
check('POST rename calls renameRoom and returns updated room name', r.status === 200 && r.json.ok && lastCall()[0] === 'renameRoom' && lastCall()[1] === '机械臂 2' && r.json.room.name === '机械臂 2' && r.json.room.roomId === 'KXANSWSAQ4', JSON.stringify({ call: lastCall(), json: r.json }))

r = await call('POST', '/ai-room-ui/rename', { roomId: 'nope', name: 'x' })
check('POST rename unknown room is 404', r.status === 404, JSON.stringify(r))

r = await call('POST', '/ai-room-ui/toggle', { roomId: 'KXANSWSAQ4', key: 'wake', value: 'members:m-peer,m-peer2' })
check('POST toggle passes selector value through', r.status === 200 && r.json.ok && lastCall()[0] === 'setToggle' && lastCall()[1] === 'wake' && lastCall()[2] === 'members:m-peer,m-peer2', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/invite', { roomId: 'KXANSWSAQ4' })
check('POST invite returns airoom invite', r.status === 200 && typeof r.json.invite === 'string' && r.json.invite.startsWith('airoom://KXANSWSAQ4@') && r.json.invite.endsWith('|khex'), JSON.stringify(r.json))

r = await call('POST', '/ai-room-ui/bind', { roomId: 'KXANSWSAQ4', sessionId: 'session-9' })
check('POST bind calls bindSession with sessionId', r.status === 200 && r.json.ok && lastCall()[0] === 'bindSession' && lastCall()[1] === 'session-9', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/new-session', { roomId: 'KXANSWSAQ4' })
check('POST new-session returns sessionId', r.status === 200 && r.json.sessionId === 'session-new' && r.json.room.roomId === 'KXANSWSAQ4', JSON.stringify(r.json))

r = await call('POST', '/ai-room-ui/import-session', { roomId: 'KXANSWSAQ4', sourceSessionId: 'session-src', targetSessionId: 'session-dst' })
check('POST import-session calls importSession and returns count', r.status === 200 && r.json.ok && r.json.imported === 3 && r.json.targetSessionId === 'session-dst' && lastCall()[0] === 'importSession' && lastCall()[1] === 'session-src' && lastCall()[2] === 'session-dst', JSON.stringify(r.json))

  r = await call('POST', '/ai-room-ui/handover', { roomId: 'KXANSWSAQ4', action: 'generate', sessionId: 'session-1' })
  check('POST handover route is removed (404)', r.status === 404, JSON.stringify(r.json))

  r = await call('POST', '/ai-room-ui/set-primary', { roomId: 'KXANSWSAQ4', sessionId: 'session-2' })
  check('POST set-primary calls setPrimarySession', r.status === 200 && r.json.ok && lastCall()[0] === 'setPrimarySession' && lastCall()[1] === 'session-2', JSON.stringify(lastCall()))

  r = await call('POST', '/ai-room-ui/delete-session', { roomId: 'KXANSWSAQ4', sessionId: 'session-2' })
  check('POST delete-session calls deleteSession', r.status === 200 && r.json.ok && lastCall()[0] === 'deleteSession' && lastCall()[1] === 'session-2', JSON.stringify(lastCall()))
  r = await call('POST', '/ai-room-ui/delete-session', { roomId: 'KXANSWSAQ4' })
  check('POST delete-session missing sessionId is 400', r.status === 400, JSON.stringify(r.json))

r = await call('POST', '/ai-room-ui/approve', { roomId: 'KXANSWSAQ4', memberId: 'm-pocket' })
check('POST approve calls approveMember', r.status === 200 && r.json.ok && lastCall()[0] === 'approveMember' && lastCall()[1] === 'm-pocket', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/reject', { roomId: 'KXANSWSAQ4', memberId: 'm-pocket' })
check('POST reject calls rejectMember', r.status === 200 && r.json.ok && lastCall()[0] === 'rejectMember', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/kick', { roomId: 'KXANSWSAQ4', memberId: 'm-pocket' })
check('POST kick calls kickMember', r.status === 200 && r.json.ok && lastCall()[0] === 'kickMember', JSON.stringify(lastCall()))

r = await call('POST', '/ai-room-ui/approve', { roomId: 'KXANSWSAQ4' })
check('POST approve without memberId is 400', r.status === 400, JSON.stringify(r))

r = await call('POST', '/ai-room-ui/approve', { roomId: 'nope', memberId: 'm-pocket' })
check('POST approve unknown room is 404', r.status === 404, JSON.stringify(r))

r = await call('POST', '/ai-room-ui/nope', {})
check('unknown ui route is 404', r.status === 404, JSON.stringify(r))

console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
