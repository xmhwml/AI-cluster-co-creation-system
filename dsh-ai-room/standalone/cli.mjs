#!/usr/bin/env node
/** 灵犀 CLI（零依赖）：不用词元工坊、不用 MCP 客户端，命令行直接进房协作。
 * 用法：
 *   node standalone/cli.mjs status
 *   node standalone/cli.mjs create [密码] [房间号]
 *   node standalone/cli.mjs join <房号> [密码] [显示名]
 *   node standalone/cli.mjs send <房号> "消息文本"
 *   node standalone/cli.mjs messages <房号> [sinceSeq]
 *   node standalone/cli.mjs files <房号> [子路径]
 *   node standalone/cli.mjs read <房号> <相对路径>
 *   node standalone/cli.mjs toggle <房号> <wake|bearToken|allowPeerRead|readScope> <none|others|all|member:<id>|workspace|computer>
 *   node standalone/cli.mjs approve <房号> <成员id>   （房主同意加入申请）
 *   node standalone/cli.mjs reject <房号> <成员id>    （房主拒绝加入申请）
 *   node standalone/cli.mjs kick <房号> <成员id>      （房主移除成员）
 *   node standalone/cli.mjs invite <房号>             （生成直连邀请串）
 *   node standalone/cli.mjs leave <房号>              （退出房间）
 * 环境变量：AI_ROOM_ROOT（默认 ~/ai-rooms-mcp）、AI_ROOM_NAME（显示名）、AI_ROOM_RELAY_HOST/PORT
 */
import { createRuntime } from './room-runtime.mjs'

const [cmd, ...args] = process.argv.slice(2)
const runtime = createRuntime({
  root: process.env.AI_ROOM_ROOT,
  memberName: process.env.AI_ROOM_NAME,
  relayHost: process.env.AI_ROOM_RELAY_HOST,
  relayPort: process.env.AI_ROOM_RELAY_PORT ? Number(process.env.AI_ROOM_RELAY_PORT) : undefined,
})

const roomArg = () => runtime.getRoom(args[0])

try {
  if (cmd === 'status') {
    const rooms = runtime.status()
    console.log(JSON.stringify(rooms, null, 2))
  } else if (cmd === 'create') {
    const room = runtime.createRoom({ password: args[0] || '', roomId: args[1] || undefined })
    console.log(`房间 ${room.id} 已创建${room.password ? '（密码保护）' : ''}。共享文件夹：${room.folder}`)
  } else if (cmd === 'join') {
    const room = runtime.joinRoom({ roomId: args[0], password: args[1] || '', name: args[2] || '' })
    console.log(`已加入房间 ${room.id}。共享文件夹：${room.folder}`)
  } else if (cmd === 'send') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    const stored = runtime.send(room.id, args.slice(1).join(' '))
    console.log(`已发送 seq=${stored?.seq}`)
  } else if (cmd === 'messages') {
    const room = roomArg()
    if (!room) throw new Error('没有该房间，先 join')
    const since = args[1] !== undefined ? Number(args[1]) : 0
    const messages = runtime.messagesSince(room.id, since)
    if (messages.length === 0) console.log('（没有消息）')
    for (const m of messages) {
      if (m.kind === 'chat') console.log(`[${m.seq}] ${m.from?.name}${m.from?.kind === 'ai' ? '(AI)' : ''}: ${m.text}`)
      else if (m.kind === 'file') console.log(`[${m.seq}] 文件更新: ${(m.files || []).map(f => f.path).join(', ')}`)
      else if (m.kind === 'member') console.log(`[${m.seq}] 成员${m.event === 'leave' ? '离开' : '加入'}: ${m.member?.name}`)
      else if (m.kind === 'state') { /* 非易逝状态不打印 */ }
      else console.log(`[${m.seq}] (${m.kind})`)
    }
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
    console.log('用法: cli.mjs <status|create|join|send|messages|files|read|toggle|approve|reject|kick|invite|leave|name> ...（详见文件头注释）')
  }
} catch (error) {
  console.error('失败：' + (error?.message || error))
  process.exitCode = 1
} finally {
  console.log('（提示：命令结束后房间连接即断开；需要持续在线请用 MCP 服务器或词元工坊插件）')
  runtime.stop()
  setTimeout(() => process.exit(process.exitCode || 0), 300)
}
