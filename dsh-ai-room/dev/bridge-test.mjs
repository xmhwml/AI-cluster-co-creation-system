/** 外部 AI 值班桥 / MCP sampling 核心逻辑测试：唤醒判定、上下文、命令执行、自动应答。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { isWokenMessage, bridgeHistory, buildBridgePrompt, runBridgeCommand } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/bridge-core.js').href)
const { createSamplingBridge } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/sampling-bridge.js').href)
const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)

let ok = 0
let total = 0
const check = (label, cond, detail) => {
  total += 1
  if (cond) ok += 1
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || '')))
}

// 1) 唤醒判定
const selfId = 'm-me'
const woken = (bearToken, extra = {}) => ({
  kind: 'chat', text: '帮我看看', from: { id: 'm-sender', name: '对方', kind: 'user', side: 'remote' }, wake: [selfId], ...extra,
})
const roomWith = bearToken => ({ toggles: () => ({ bearToken }) })
check('wake + bearToken member allows wake', isWokenMessage(roomWith('members:m-sender'), {}, woken('members:m-sender'), selfId) === true)
check('bearToken=none blocks wake', isWokenMessage(roomWith('none'), {}, woken('none'), selfId) === false)
check('bearToken other member blocks wake', isWokenMessage(roomWith('members:m-other'), {}, woken('members:m-other'), selfId) === false)
check('wake not including self blocks', isWokenMessage(roomWith('all'), {}, woken('all', { wake: ['m-other'] }), selfId) === false)
check('message without wake blocks', isWokenMessage(roomWith('all'), {}, woken('all', { wake: undefined }), selfId) === false)
check('peer AI message never wakes', isWokenMessage(roomWith('all'), {}, woken('all', { from: { id: 'm-sender', name: '对方', kind: 'ai', side: 'remote' } }), selfId) === false)
check('non-chat message never wakes', isWokenMessage(roomWith('all'), {}, woken('all', { kind: 'file' }), selfId) === false)

// 2) 历史与提示词
const room = {
  id: 'ROOMTEST12', folder: 'C:/shared/room', toggles: () => ({ bearToken: 'all' }),
  ring: [
    { seq: 1, kind: 'chat', from: { name: '甲', kind: 'user' }, text: '第一条' },
    { seq: 2, kind: 'state', from: { name: '乙', kind: 'ai' } },
    { seq: 3, kind: 'chat', from: { name: '乙', kind: 'ai' }, text: '乙的回答' },
    { seq: 4, kind: 'chat', from: { name: '甲', kind: 'user' }, text: '第二条' },
  ],
}
const history = bridgeHistory(room, { beforeSeq: 4 })
check('bridgeHistory keeps chat messages before the wake and skips state', history.length === 2 && history[0].includes('第一条') && history[1].includes('乙的回答'), JSON.stringify(history))
const prompt = buildBridgePrompt({ room, msg: { seq: 4, from: { name: '甲', kind: 'user' }, text: '第二条' }, history, selfName: '外部AI' })
check('prompt includes room, folder, history and request', prompt.includes('ROOMTEST12') && prompt.includes('C:/shared/room') && prompt.includes('第一条') && prompt.includes('第二条') && prompt.includes('外部AI'), prompt.slice(0, 200))

// 3) 外部命令执行（prompt 走 stdin，stdout 作为回答）
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-bridge-test-'))
const echo = nodePath.join(tmp, 'echo.mjs')
nodeFs.writeFileSync(echo, "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{process.stdout.write('ECHO:'+s.trim())})\n", 'utf8')
const result = await runBridgeCommand({ command: `"${process.execPath}" "${echo}"`, prompt: '你好，外部AI', cwd: tmp, timeoutMs: 15000 })
check('runBridgeCommand feeds prompt on stdin and returns stdout', result.ok === true && result.stdout.trim() === 'ECHO:你好，外部AI', JSON.stringify(result))
const bad = await runBridgeCommand({ command: `"${process.execPath}" -e "process.exit(3)"`, prompt: 'x', cwd: tmp, timeoutMs: 15000 })
check('runBridgeCommand reports non-zero exit', bad.ok === false && /退出码 3/.test(bad.error), JSON.stringify(bad))

// 4) MCP sampling 自动应答
let sampler = null
const sent = []
const fakeRuntime = {
  memberId: selfId, displayName: '外部AI', config: {},
  send: (...args) => { sent.push(args) },
}
const samplingMessages = []
sampler = createSamplingBridge({
  runtime: fakeRuntime,
  write: message => {
    samplingMessages.push(message)
    if (message.method === 'sampling/createMessage') {
      setTimeout(() => sampler.handleResponse({ jsonrpc: '2.0', id: message.id, result: { content: { type: 'text', text: '自动回答' } } }), 0)
    }
  },
})
sampler.noteCapabilities({ capabilities: { sampling: {} } })
const wakeMsg = { seq: 4, kind: 'chat', from: { id: 'm-sender', name: '甲', kind: 'user', side: 'remote' }, wake: [selfId], text: '帮我个忙' }
check('sampling bridge queues wake when client supports sampling', sampler.onRoomMessage(room, wakeMsg) === true)
await new Promise(r => setTimeout(r, 80))
check('sampling reply is sent to room as AI message', sent.length === 1 && sent[0][0] === 'ROOMTEST12' && sent[0][1] === '自动回答' && sent[0][4] === 'ai', JSON.stringify(sent))
check('sampling request asks client to generate from prompt', samplingMessages.length === 1 && samplingMessages[0].method === 'sampling/createMessage' && samplingMessages[0].params.messages[0].content.text.includes('帮我个忙'), JSON.stringify(samplingMessages).slice(0, 200))
check('sampling response is consumed, unknown response ignored', sampler.handleResponse({ id: 999999, result: {} }) === false)

let sampler2 = null
sampler2 = createSamplingBridge({ runtime: fakeRuntime, write: () => {}, enabled: true })
sampler2.noteCapabilities({ capabilities: {} })
check('no sampling capability -> wake is not auto-handled', sampler2.onRoomMessage(room, wakeMsg) === false && sampler2.canSample === false)
let sampler3 = null
sampler3 = createSamplingBridge({ runtime: fakeRuntime, write: () => {}, enabled: false })
sampler3.noteCapabilities({ capabilities: { sampling: {} } })
check('AI_ROOM_SAMPLING=0 disables sampling', sampler3.onRoomMessage(room, wakeMsg) === false)

// 5) standalone runtime：AI 回答的 from.kind=ai 且不带 wake；用户消息按 wake 选择器带唤醒目标
const root = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-runtime-test-'))
const rt = createRuntime({ root, memberName: '外部AI' })
try {
  const r = rt.createRoom({ roomId: 'BRIDGE12345', password: '' })
  rt.toggle(r.id, 'wake', 'all')
  r.members.set('m-remote', { id: 'm-remote', name: '对方', kind: 'owner', side: 'remote' })
  const userStored = rt.send(r.id, '用户消息', 'chat', '外部AI')
  const aiStored = rt.send(r.id, 'AI 回答', 'chat', '外部AI', 'ai')
  check('runtime user message carries wake targets from wake selector', Array.isArray(userStored.wake) && userStored.wake.includes('m-remote') && userStored.from.kind === 'user', JSON.stringify(userStored))
  check('runtime AI message has kind=ai and no wake', aiStored.from.kind === 'ai' && !aiStored.wake, JSON.stringify(aiStored))
} finally {
  rt.stop()
  try { nodeFs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
}

console.log(`RESULT: ${ok}/${total}`)
process.exit(ok === total ? 0 : 1)
