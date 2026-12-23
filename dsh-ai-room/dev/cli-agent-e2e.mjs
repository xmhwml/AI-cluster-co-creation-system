/** CLI 接入端到端（无需 MCP）：外部 AI 用 CLI 自助加入 → 房主同意 → send → wait 收唤醒 → messages。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-cli-e2e-'))
const hostRoot = nodePath.join(tmp, 'host')
const cliRoot = nodePath.join(tmp, 'cli')
nodeFs.mkdirSync(hostRoot, { recursive: true })
nodeFs.mkdirSync(cliRoot, { recursive: true })
const roomId = 'CLXWAT1234'
const cli = 'D:/插件/dsh-ai-room/standalone/cli.mjs'
const childEnv = { ...process.env, AI_ROOM_ROOT: cliRoot, AI_ROOM_NAME: 'CliAI', ELECTRON_RUN_AS_NODE: '1' }
function runCli(args, timeoutMs = 90000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [cli, ...args], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = '', err = '', done = false
    const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } ; if (!done) { done = true; resolve({ code: null, out, err: err + '\nTIMEOUT', timedOut: true }) } }, timeoutMs)
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('close', code => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err }) })
  })
}
const host = createRuntime({ root: hostRoot, memberName: '房主' })
let ok = 0
let total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
try {
  const room = host.createRoom({ roomId, password: '' })
  // 1) join --wait：等房主同意
  const joinPromise = runCli(['join', roomId, '', 'CliAI', '--wait', '--timeout', '60'])
  let pendingId = null
  for (let i = 0; i < 80; i += 1) {
    await sleep(400)
    const p = host.getRoom(roomId)?.pendingMembers?.values?.().next?.().value
    if (p?.id) { pendingId = p.id; break }
  }
  check('cli join sends join request', !!pendingId)
  if (!pendingId) throw new Error('no join request')
  host.approve(roomId, pendingId)
  const joinRes = await joinPromise
  console.log('JOIN out:', joinRes.out.trim().split('\n').slice(-3).join(' | '), 'err:', joinRes.err.trim().slice(-120))
  check('cli join --wait exits 0 after approval', joinRes.code === 0 && /房主已同意加入/.test(joinRes.out), JSON.stringify({ code: joinRes.code, out: joinRes.out.slice(-200), err: joinRes.err.slice(-200) }))
  let cliState = null
  for (let i = 0; i < 20; i += 1) {
    cliState = host.getRoom(roomId).memberState.get(pendingId)
    if (cliState?.wake === 'all') break
    await sleep(300)
  }
  check('cli join sets wake=all for external AI', cliState?.wake === 'all' && cliState?.bearToken === undefined, JSON.stringify(cliState))
  // 2) send 送达
  const sendRes = await runCli(['send', roomId, '来自CLI的问候'])
  check('cli send exits 0', sendRes.code === 0, sendRes.err.slice(-200))
  let heard = null
  for (let i = 0; i < 40; i += 1) {
    await sleep(300)
    heard = host.messagesSince(roomId, 0).find(m => m.kind === 'chat' && m.from?.id === pendingId && m.text === '来自CLI的问候')
    if (heard) break
  }
  check('host receives CLI chat', !!heard, sendRes.out + sendRes.err)
  // 3) wait 收唤醒
  host.toggle(roomId, 'wake', 'all')
  const waitPromise = runCli(['wait', roomId, '--since', '0', '--timeout', '25'])
  await sleep(2600)
  host.send(roomId, '请CLI回答', 'chat', '房主')
  const waitRes = await waitPromise
  console.log('WAIT out:', waitRes.out.trim().split('\n').slice(-2).join(' | '))
  check('cli wait receives woke message', waitRes.code === 0 && /请CLI回答/.test(waitRes.out), waitRes.out.slice(-300) + waitRes.err.slice(-200))
  // 4) messages 读取
  const msgRes = await runCli(['messages', roomId, '0'])
  check('cli messages lists chat', msgRes.code === 0 && /请CLI回答/.test(msgRes.out) && /来自CLI的问候/.test(msgRes.out), msgRes.out.slice(-300))
} catch (error) {
  console.error('E2E-FAIL', error?.message || error)
  process.exitCode = 1
} finally {
  try { host.stop() } catch { /* ignore */ }
  await sleep(300)
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log(`RESULT: ${ok}/${total}`)
  if (process.exitCode || ok !== total) process.exitCode = 1
  process.exit(process.exitCode || 0)
}
