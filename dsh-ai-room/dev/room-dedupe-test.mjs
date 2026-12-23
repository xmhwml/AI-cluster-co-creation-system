/** 同一房间目录被多个本地进程共用时的日志去重（面板 + 值班桥 + MCP 同时在线）。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-dedupe-'))
const sharedRoot = nodePath.join(tmp, 'shared')
const hostRoot = nodePath.join(tmp, 'host')
nodeFs.mkdirSync(sharedRoot, { recursive: true })
nodeFs.mkdirSync(hostRoot, { recursive: true })
let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
const roomId = 'DEDUPE1234'
const host = createRuntime({ root: hostRoot, memberName: '房主' })
const sharedA = createRuntime({ root: sharedRoot, memberName: '外部AI' })
let sharedB = null
try {
  host.createRoom({ roomId, password: '' })
  sharedA.joinRoom({ roomId, password: '', name: '外部AI' })
  let pendingId = null
  for (let i = 0; i < 60; i += 1) {
    await sleep(300)
    const p = host.getRoom(roomId)?.pendingMembers?.values?.().next?.().value
    if (p?.id) { pendingId = p.id; break }
  }
  check('join request reached host', !!pendingId)
  if (pendingId) host.approve(roomId, pendingId)
  for (let i = 0; i < 40; i += 1) { await sleep(300); if (sharedA.getRoom(roomId)?.approved) break }
  check('shared runtime approved', sharedA.getRoom(roomId)?.approved === true)
  // 第二个本地进程：同一 root（同一个 member 身份、同一个房间文件夹）同时在线
  sharedB = createRuntime({ root: sharedRoot, memberName: '外部AI' })
  await sleep(1500)
  host.send(roomId, '只应出现一次', 'chat', '房主')
  await sleep(1800)
  const logPath = nodePath.join(sharedRoot, `room-${roomId}`, 'room-log.jsonl')
  const lines = nodeFs.readFileSync(logPath, 'utf8').trim().split('\n').map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const copies = lines.filter(m => m.kind === 'chat' && m.text === '只应出现一次')
  check('two local runtimes writing same room log keep one copy', copies.length === 1, 'copies=' + copies.length)
  check('readChats returns the message once', sharedA.chats(roomId, 200).filter(m => m.text === '只应出现一次').length === 1)
  // 旧数据里已有的重复行：读取时也要折叠
  const first = lines.find(m => m.kind === 'chat' && m.text === '只应出现一次')
  if (first) nodeFs.appendFileSync(logPath, JSON.stringify(first) + '\n', 'utf8')
  check('readChats collapses old duplicate ids', sharedA.chats(roomId, 200).filter(m => m.text === '只应出现一次').length === 1)
} catch (error) {
  console.error('TEST-FAIL', error?.stack || error)
  process.exitCode = 1
} finally {
  try { sharedB?.stop() } catch { /* ignore */ }
  try { sharedA.stop() } catch { /* ignore */ }
  try { host.stop() } catch { /* ignore */ }
  await sleep(300)
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log(`RESULT: ${ok}/${total}`)
  if (process.exitCode || ok !== total) process.exitCode = 1
  process.exit(process.exitCode || 0)
}
