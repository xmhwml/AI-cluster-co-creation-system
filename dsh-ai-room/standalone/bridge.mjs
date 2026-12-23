#!/usr/bin/env node
/**
 * 灵犀值班桥：让任何「没有灵犀插件的 AI」也能被房间里的命令唤醒。
 *
 * 它作为房间成员加入房间，监听消息；当有人在消息里把「唤醒对方AI」选中本成员、
 * 且本成员的「承担token」允许发送者时，把请求交给外部 AI 命令（prompt 从 stdin 传入），
 * 再把命令输出发回房间（AI 身份）。
 *
 * 用法：
 *   node standalone/bridge.mjs --room <房号> [--password <密码>] [--name <昵称>] --cmd "<外部AI命令>"
 * 示例：
 *   node standalone/bridge.mjs --room KXANSWSAQ4 --name "Claude" --cmd "claude -p"
 *   node standalone/bridge.mjs --room KXANSWSAQ4 --name "本地模型" --cmd "ollama run llama3"
 * 也可以把这些参数放进环境变量：AI_ROOM_ID / AI_ROOM_PASSWORD / AI_ROOM_NAME / AI_ROOM_CMD。
 *
 * 其它参数：--root <目录>（默认 ~/ai-rooms-mcp）、--cwd <目录>（默认房间共享文件夹）、
 *   --poll <毫秒>（默认 1500）、--timeout <秒>（默认 180）、
 *   --allow <选择器>（承担token，默认 all）、--allow-read <选择器>（允许读文件，默认 none）、
 *   --read-scope workspace|computer（默认 workspace）、--wake <选择器>（默认 none）。
 */

import nodePath from 'node:path'
import { createRuntime } from './room-runtime.mjs'
import { bridgeHistory, buildBridgePrompt, isWokenMessage, runBridgeCommand } from '../lib/bridge-core.js'
import { autoUpdateOnStart } from './auto-update.mjs'

// 值班桥也会自动检查并更新安装目录（下次启动生效）。
autoUpdateOnStart({ log: message => { try { process.stderr.write('[灵犀自动更新] ' + message + '\n') } catch { /* ignore */ } } }).catch(() => {})

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1]
  return fallback
}
const roomId = arg('room', process.env.AI_ROOM_ID || '')
const password = arg('password', process.env.AI_ROOM_PASSWORD || '')
const name = arg('name', process.env.AI_ROOM_NAME || '外部AI')
const command = arg('cmd', process.env.AI_ROOM_CMD || '')
const cwdOverride = arg('cwd', '')
const root = arg('root', process.env.AI_ROOM_ROOT || undefined)
const pollMs = Math.max(300, Number(arg('poll', '1500')) || 1500)
const timeoutMs = Math.max(1000, (Number(arg('timeout', '180')) || 180) * 1000)
const allow = arg('allow', 'all')
const allowRead = arg('allow-read', 'none')
const readScope = arg('read-scope', 'workspace')
const wake = arg('wake', 'none')
const debug = argv.includes('--debug') || process.env.AI_ROOM_DEBUG === '1'

if (!roomId || !command) {
  console.error('用法: node standalone/bridge.mjs --room <房号> [--password <密码>] [--name <昵称>] --cmd "<外部AI命令>"')
  console.error('示例: node standalone/bridge.mjs --room KXANSWSAQ4 --name "Claude" --cmd "claude -p"')
  process.exit(1)
}

const runtime = createRuntime({
  root,
  memberName: name,
  relayHost: arg('relay-host', process.env.AI_ROOM_RELAY_HOST || undefined),
  relayPort: Number(arg('relay-port', process.env.AI_ROOM_RELAY_PORT || 0)) || undefined,
})
runtime.setName(name)
const room = runtime.joinRoom({ roomId, password, name })

// 值班桥的默认权限：允许房间里任何人用「唤醒对方AI」叫它（承担token=全选），文件默认不让读。
try {
  runtime.toggle(room.id, 'bearToken', allow)
  runtime.toggle(room.id, 'allowPeerRead', allowRead)
  runtime.toggle(room.id, 'readScope', readScope)
  runtime.toggle(room.id, 'wake', wake)
} catch (error) { console.error('[灵犀值班桥] 设置权限失败：' + (error?.message || error)) }

const log = (...args) => console.log('[灵犀值班桥]', ...args)
const dbg = (...args) => { if (debug) console.error('[灵犀值班桥:debug]', ...args) }
log(`已加入房间 ${room.id}，成员 id：${runtime.memberId}，昵称：${runtime.displayName}`)
log(`共享文件夹：${room.folder}`)
log(`外部 AI 命令：${command}（prompt 走 stdin，cwd=${cwdOverride || room.folder}）`)
log('等待房主同意加入申请（在词元工坊灵犀面板里点「同意」）…')

let lastSeq = room.seq
const queue = []
let busy = false
let waitNotice = false
let stopping = false

async function work() {
  if (busy) return
  busy = true
  try {
    while (queue.length && !stopping) {
      const msg = queue.shift()
      const prompt = buildBridgePrompt({
        room,
        msg,
        history: bridgeHistory(room, { beforeSeq: msg.seq }),
        selfName: runtime.displayName,
      })
      log(`收到唤醒请求（来自 ${msg.from?.name || '对方'}，seq=${msg.seq}），调用外部 AI…`)
      const started = Date.now()
      const result = await runBridgeCommand({
        command,
        prompt,
        cwd: cwdOverride || room.folder,
        timeoutMs,
      })
      if (stopping) break
      if (!result.ok) {
        log('外部 AI 执行失败：' + result.error)
        try { runtime.send(room.id, `（${runtime.displayName} 的值班桥执行失败：${result.error}）`, 'chat', runtime.displayName, 'ai') } catch { /* ignore */ }
        continue
      }
      const text = String(result.stdout || '').trim()
      if (!text) {
        log(`外部 AI 没有输出（${Date.now() - started}ms），不发消息`)
        continue
      }
      try {
        runtime.send(room.id, text, 'chat', runtime.displayName, 'ai')
        log(`已把回答发回房间（${text.length} 字，耗时 ${Date.now() - started}ms）`)
      } catch (error) { log('发回房间失败：' + (error?.message || error)) }
    }
  } finally {
    busy = false
  }
}

function tick() {
  if (stopping) return
  let messages = []
  try { messages = runtime.messagesSince(room.id, lastSeq) } catch { return }
  if (debug && messages.length) dbg('tick', messages.map(m => `${m.kind}#${m.seq}`).join(' '), 'approved=' + room.approved, 'kicked=' + room.kicked)
  for (const msg of messages) {
    if (typeof msg.seq === 'number' && msg.seq > lastSeq) lastSeq = msg.seq
    if (msg.kind !== 'chat') continue
    if (!room.approved && room.ownerId !== runtime.memberId) {
      if (!waitNotice) { waitNotice = true; log('已收到消息，但房主还没同意加入，暂时不能处理。') }
      continue
    }
    if (room.kicked) { log('已被房主移出房间，停止。'); shutdown(); return }
    try {
      if (isWokenMessage(room, runtime.config, msg, runtime.memberId)) queue.push(msg)
    } catch { /* ignore malformed message */ }
  }
  if (queue.length) work().catch(error => log('处理失败：' + (error?.message || error)))
}

const timer = setInterval(tick, pollMs)
tick()

function shutdown() {
  if (stopping) return
  stopping = true
  clearInterval(timer)
  try { runtime.stop() } catch { /* ignore */ }
  setTimeout(() => process.exit(0), 100)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
