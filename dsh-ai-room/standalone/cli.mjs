#!/usr/bin/env node
/** 灵犀 CLI（零依赖）：不用词元工坊、不用 MCP 客户端，命令行直接进房协作。
 * 用法：
 *   node standalone/cli.mjs status
 *   node standalone/cli.mjs create [密码] [房间号]
 *   node standalone/cli.mjs join <房号> [密码] [显示名] [--wait [--timeout 秒]]
 *   node standalone/cli.mjs send <房号> "消息文本"
 *   node standalone/cli.mjs messages <房号> [sinceSeq]
 *   node standalone/cli.mjs wait <房号> [--since N] [--timeout 秒] [--all | --wake-only]
 *       （保持在线等新消息；默认只输出命令唤醒本机的消息，--all 输出全部新聊天；配合循环调用即可当值班）
 *   node standalone/cli.mjs files <房号> [子路径]
 *   node standalone/cli.mjs read <房号> <相对路径>
 *   node standalone/cli.mjs toggle <房号> <wake|bearToken|allowPeerRead|readScope> <none|all|members:<id,id>|workspace|computer>
 *   node standalone/cli.mjs approve <房号> <成员id>   （房主同意加入申请）
 *   node standalone/cli.mjs reject <房号> <成员id>    （房主拒绝加入申请）
 *   node standalone/cli.mjs kick <房号> <成员id>      （房主移除成员）
 *   node standalone/cli.mjs invite <房号>             （生成直连邀请串）
 *   node standalone/cli.mjs leave <房号>              （退出房间）
 * 环境变量：AI_ROOM_ROOT（默认 ~/ai-rooms-mcp）、AI_ROOM_NAME（显示名）、AI_ROOM_RELAY_HOST/PORT
 */
import { createRuntime } from './room-runtime.mjs'
import { isWokenMessage } from '../lib/bridge-core.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const [cmd, ...rawArgs] = process.argv.slice(2)
const flags = new Set()
const opts = {}
const args = []
for (let i = 0; i < rawArgs.length; i += 1) {
  const a = rawArgs[i]
  if (a === '--wait' || a === '--all' || a === '--wake-only') { flags.add(a); continue }
  if (a === '--timeout' || a === '--since') { opts[a.slice(2)] = Number(rawArgs[i + 1]); i += 1; continue }
  if (a.startsWith('--timeout=') || a.startsWith('--since=')) { const [k, v] = a.slice(2).split('='); opts[k] = Number(v); continue }
  args.push(a)
}

const runtime = createRuntime({
  root: process.env.AI_ROOM_ROOT,
  memberName: process.env.AI_ROOM_NAME,
  relayHost: process.env.AI_ROOM_RELAY_HOST,
  relayPort: process.env.AI_ROOM_RELAY_PORT ? Number(process.env.AI_ROOM_RELAY_PORT) : undefined,
})

const roomArg = () => runtime.getRoom(args[0])
const printMessage = m => {
  if (m.kind === 'chat') console.log(`[${m.seq}] ${m.from?.name}${m.from?.kind === 'ai' ? '(AI)' : ''}: ${m.text}`)
  else if (m.kind === 'file') console.log(`[${m.seq}] 文件更新: ${(m.files || []).map(f => f.path).join(', ')}`)
  else if (m.kind === 'member') console.log(`[${m.seq}] 成员${m.event === 'leave' ? '离开' : '加入'}: ${m.member?.name}`)
  else if (m.kind === 'state') { /* 非易逝状态不打印 */ }
  else console.log(`[${m.seq}] (${m.kind})`)
}

try {
  if (cmd === 'status') {
    const rooms = runtime.status()
    console.log(JSON.stringify(rooms, null, 2))
  } else if (cmd === 'create') {
    const room = runtime.createRoom({ password: args[0] || '', roomId: args[1] || undefined })
    runtime.toggle(room.id, 'bearToken', 'all')
    runtime.toggle(room.id, 'wake', 'all')
    console.log(`房间 ${room.id} 已创建${room.password ? '（密码保护）' : ''}。共享文件夹：${room.folder}`)
  } else if (cmd === 'join') {
    const room = runtime.joinRoom({ roomId: args[0], password: args[1] || '', name: args[2] || '' })
    console.log(`已加入房间 ${room.id}。共享文件夹：${room.folder}`)
    // 首次加入的外部 AI 默认「承担token=全选」「唤醒AI=全选」：既能被叫醒，发消息默认也叫醒对方 AI。
    if (!room.ownerId) {
      const t = runtime.toggles(room.id)
      if (t.bearToken === 'none') runtime.toggle(room.id, 'bearToken', 'all')
      if (t.wake === 'none') runtime.toggle(room.id, 'wake', 'all')
    }
    if (flags.has('--wait')) {
      const timeoutSec = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : 300
      console.log(`等待房主同意（最多 ${timeoutSec} 秒）…`)
      await runtime.waitRelay(room.id, 15000)
      const end = Date.now() + timeoutSec * 1000
      let approved = room.approved || room.ownerId === runtime.memberId
      while (!approved && !room.kicked && Date.now() < end) {
        await sleep(400)
        approved = room.approved || room.ownerId === runtime.memberId
      }
      if (room.kicked) { console.error('已被房主拒绝或移出房间。'); process.exitCode = 1 }
      else if (approved) console.log('房主已同意加入。')
      else { console.error('等待超时：房主还没同意；可稍后重试，或让房主在灵犀面板同意。'); process.exitCode = 1 }
    }
  } else if (cmd === 'send') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    await runtime.waitRelay(room.id, 15000)
    const stored = runtime.send(room.id, args.slice(1).join(' '))
    console.log(`已发送 seq=${stored?.seq}`)
    await sleep(1200) // 等 QoS1 发布与 PUBACK 完成
  } else if (cmd === 'messages') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    await runtime.waitRelay(room.id, 4000)
    await sleep(250)
    const since = args[1] !== undefined ? Number(args[1]) : 0
    const messages = runtime.messagesSince(room.id, since)
    // 聊天记录从持久化日志读（进程退出后仍可补读）；文件/成员事件从内存环形缓冲补上。
    const chats = runtime.chats(room.id, 500, 0).filter(m => (Number(m.seq) || 0) > since)
    const events = messages.filter(m => m.kind === 'file' || m.kind === 'member')
    if (chats.length === 0 && events.length === 0) console.log('（没有消息）')
    for (const m of chats) console.log(`[${m.seq}] ${m.from?.name}${m.from?.kind === 'ai' ? '(AI)' : ''}: ${m.text}`)
    for (const m of events) printMessage(m)
    console.log(`当前最新 seq=${runtime.currentSeq(room.id)}`)
  } else if (cmd === 'wait') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    const timeoutSec = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : 60
    const since = Number.isFinite(opts.since) ? opts.since : runtime.currentSeq(room.id)
    console.log(`等待新消息（since=${since}，最多 ${timeoutSec} 秒）…`)
    await runtime.waitRelay(room.id, 15000)
    await sleep(600) // 等订阅在 broker 生效，避免刚连上时漏掉立刻发来的消息
    let last = since
    const end = Date.now() + timeoutSec * 1000
    let found = []
    while (Date.now() < end) {
      for (const m of runtime.messagesSince(room.id, last)) {
        if (m.seq > last) last = m.seq
        if (m.kind !== 'chat') continue
        if (flags.has('--all') || isWokenMessage(room, runtime.config, m, runtime.memberId)) found.push(m)
      }
      if (found.length) break
      await sleep(300)
    }
    if (!found.length) console.log('（等待超时，没有新消息）')
    for (const m of found) printMessage(m)
    console.log(`当前最新 seq=${runtime.currentSeq(room.id)}`)
  } else if (cmd === 'files') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    const entries = runtime.listFiles(room.id, args[1] || '')
    for (const e of entries) console.log((e.dir ? '[目录] ' : '') + e.name)
  } else if (cmd === 'read') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    const v = runtime.readFile(room.id, args[1] || '')
    if (v.tooLarge) console.log(`文件过大（${v.size} 字节）`)
    else console.log(v.content)
  } else if (cmd === 'toggle') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    console.log(JSON.stringify(runtime.toggle(room.id, args[1], args[2])))
  } else if (cmd === 'approve' || cmd === 'reject' || cmd === 'kick') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    runtime[cmd](room.id, args[1])
    console.log(cmd === 'approve' ? `已同意 ${args[1]} 加入。` : cmd === 'reject' ? `已拒绝 ${args[1]} 的申请。` : `已把 ${args[1]} 移出房间。`)
  } else if (cmd === 'invite') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    console.log(runtime.invite(room.id))
  } else if (cmd === 'leave') {
    console.log(runtime.leaveRoom(args[0]) ? '已退出房间。' : '没有找到该房间。')
  } else if (cmd === 'name') {
    console.log(`昵称已设置为「${runtime.setName(args.join(' '))}」。`)
  } else {
    console.log('用法: cli.mjs <status|create|join|send|messages|wait|files|read|toggle|approve|reject|kick|invite|leave|name> ...（详见文件头注释）')
  }
} catch (error) {
  console.error('失败：' + (error?.message || error))
  process.exitCode = 1
} finally {
  console.log('（提示：命令结束后房间连接即断开；需要持续在线/自动唤醒请用 MCP 服务器、bridge.mjs，或用 wait 命令循环等待）')
  runtime.stop()
  setTimeout(() => process.exit(process.exitCode || 0), 300)
}
