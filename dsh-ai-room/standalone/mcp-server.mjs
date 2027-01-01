/** 灵犀 MCP 服务器（stdio, JSON-RPC 2.0, 零依赖）：让任意支持 MCP 的 AI（Claude Desktop / Cursor / Cline / Cherry Studio 等）进房间协作——组员与房主（审批/踢人）全能力。
 *
 * Claude Desktop 配置示例（claude_desktop_config.json）：
 * { "mcpServers": { "ai-room": { "command": "node", "args": ["D:\\插件\\dsh-ai-room\\standalone\\mcp-server.mjs"] } } }
 *
 * 环境变量：AI_ROOM_ROOT（房间根目录，默认 ~/ai-rooms-mcp）、AI_ROOM_NAME（本机显示名）、AI_ROOM_RELAY_HOST/PORT。
 */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { createRuntime } from './room-runtime.mjs'
import { createSamplingBridge } from '../lib/sampling-bridge.js'
import { autoUpdateOnStart } from './auto-update.mjs'

// 外部 AI 侧自动更新：后台检查并替换安装目录，下一次启动生效；日志走 stderr，不污染 stdio 协议。
autoUpdateOnStart({ log: message => { try { process.stderr.write('[灵犀自动更新] ' + message + '\n') } catch { /* ignore */ } } }).catch(() => {})

const UI_RESOURCE_URI = 'ui://lingxi/room-panel.html'
const UI_MIME = 'text/html;profile=mcp-app'
const UI_HTML = nodeFs.readFileSync(new URL('./ui-app.html', import.meta.url), 'utf8')
let clientUi = false

let sampler = null
const runtime = createRuntime({
  root: process.env.AI_ROOM_ROOT,
  memberName: process.env.AI_ROOM_NAME,
  relayHost: process.env.AI_ROOM_RELAY_HOST,
  relayPort: process.env.AI_ROOM_RELAY_PORT ? Number(process.env.AI_ROOM_RELAY_PORT) : undefined,
  // 客户端声明支持 MCP sampling 时：被命令唤醒后自动用客户端模型生成回答并回房间。
  onRoomMessage: (room, msg) => { if (sampler) sampler.onRoomMessage(room, msg) },
})
sampler = createSamplingBridge({ runtime, write: message => write(message), enabled: process.env.AI_ROOM_SAMPLING !== '0' })

const toolDefs = [
  { name: 'room_create', description: '创建灵犀房间（房号随机生成，可设强密码；房间名可自己起并与工作区名区分），与房间内其他电脑/其他 AI 共用对话与文件', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '房号：可留空自动随机生成' }, password: { type: 'string' }, name: { type: 'string', description: '房间名（可读名称，可留空自动命名；与随机房号是两回事）' } } } },
  { name: 'room_join', description: '用房号+可选密码申请加入一个灵犀房间（跨网络，经加密中继；需房主同意）；本机昵称请用 room_set_name 设置', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '房号（10 位随机字母数字）' }, password: { type: 'string' }, name: { type: 'string', description: '加入后本机使用的房间名（可留空；与房号无关）' } }, required: ['room_id'] } },
  { name: 'room_rename', description: '修改房间名（可读名称，不影响随机房号；会同步给房间其他成员）', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '房号；只加入了一个房间可省略' }, name: { type: 'string', description: '新的房间名（1-60 个字符）' } }, required: ['name'] } },
  { name: 'room_status', description: '列出已加入的房间、成员、待审批申请（isOwner=true 时 pending 里是等待你审批的加入申请）、各端 AI 与 token 余量、开关状态', inputSchema: { type: 'object', properties: {} } },
  { name: 'room_set_name', description: '设置本端昵称（成员列表与发出的消息里显示的名字），立即对房间所有成员生效', inputSchema: { type: 'object', properties: { name: { type: 'string', description: '1-24 个字符' } }, required: ['name'] } },
  { name: 'room_send', description: '向房间的一条对话线程发消息（所有成员可见；词元工坊一侧该对话的 AI 会像收到普通请求一样处理）。thread_id 省略/ general 为房间大厅。', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '只加入了一个房间可省略' }, text: { type: 'string' }, thread_id: { type: 'string', description: '对话线程 id（如 972f91；从 room_status 的 threads 或 room_chats 的 threadId 获取）' } }, required: ['text'] } },
  { name: 'room_messages', description: '读取房间里我上次之后的新消息（对话/文件事件/系统提示），轮询建议间隔 5-15 秒', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, since_seq: { type: 'number', description: '上次读到的 seq；省略则从当前最新开始' } } } },
  { name: 'room_files_list', description: '列出房间共享文件夹（本机已有 + 对方共享的文件，含加入房间之前就有的文件）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, path: { type: 'string' } } } },
  { name: 'room_files_read', description: '读取房间共享文件夹里的一个文本文件（≤256KB；本机没有时会先从对方按需拉取）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, path: { type: 'string', required: true } }, required: ['path'] } },
  { name: 'room_peer_list', description: '请对方列出其允许读取的目录（对方需开启《允许对方AI读取电脑文件》）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, path: { type: 'string' } } } },
  { name: 'room_peer_read', description: '读取对方电脑上允许范围内的一个文件（结果自动落到本机房间文件夹 .from/ 下）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, path: { type: 'string', required: true }, peer: { type: 'string' } }, required: ['path'] } },
  { name: 'room_toggle', description: '设置本机权限选择：wake（唤醒AI：我发消息时叫醒哪些对方 AI；选中谁就会真的叫醒谁）/ allowPeerRead（允许谁读取本机文件）/ readScope（workspace 共享工作区 / computer 整台电脑）。值：none 无 / all 全选 / members:<成员id,成员id> 各个用户（可多选）。bearToken 已废弃（旧版兼容，不再生效）。', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, key: { type: 'string', enum: ['wake', 'bearToken', 'allowPeerRead', 'readScope'] }, value: { type: 'string' } }, required: ['key', 'value'] } },
  { name: 'room_approve', description: '（房主）同意某个加入申请；先用 room_status 查看 pending 里的申请者 id', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '只加入了一个房间可省略' }, member_id: { type: 'string', description: '待审批申请者的 id' } }, required: ['member_id'] } },
  { name: 'room_reject', description: '（房主）拒绝某个加入申请', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, member_id: { type: 'string' } }, required: ['member_id'] } },
  { name: 'room_kick', description: '（房主）把一个已加入的成员移出房间；被移除者的后续消息会被丢弃', inputSchema: { type: 'object', properties: { room_id: { type: 'string' }, member_id: { type: 'string' } }, required: ['member_id'] } },
  { name: 'room_invite', description: '生成邀请串（同一局域网/Tailscale 内可直连，绕过中继）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' } } } },
  { name: 'room_leave', description: '退出一个房间（本机房间文件夹保留）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' } } } },
  { name: 'room_chats', description: '读取房间的聊天记录（持久化，最多 200 条；看完整历史用这个，room_messages 是增量收新消息）。可按 thread_id 只读某条对话线程，或读 general 大厅。', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '只加入了一个房间可省略' }, max: { type: 'number' }, thread_id: { type: 'string', description: '只读某条对话线程（如 972f91）；省略则返回全部' } } } },
  { name: 'room_open_folder', description: '在本机文件管理器里打开某个房间的共享文件夹（让用户直接看文件）', inputSchema: { type: 'object', properties: { room_id: { type: 'string' } }, required: ['room_id'] } },
  { name: 'room_panel', description: '打开灵犀可视化面板（房间聊天/成员/共享文件夹/加入审批）。支持 MCP Apps 的客户端会在对话里直接显示面板；用户想看房间界面或共享文件夹时优先调用它。', inputSchema: { type: 'object', properties: { room_id: { type: 'string', description: '要打开的房间，省略则自动选第一个' } } }, _meta: { ui: { resourceUri: UI_RESOURCE_URI }, 'ui/resourceUri': UI_RESOURCE_URI } },
]

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text: String(text) }], isError }
}
function dataResult(text, structured, isError = false) {
  return { content: [{ type: 'text', text: String(text) }], structuredContent: structured, isError }
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'room_create': {
      const room = runtime.createRoom({ roomId: args.room_id, password: args.password || '', name: args.name })
      runtime.toggle(room.id, 'wake', 'all')
      return dataResult(`房间「${room.name}」已创建（房号 ${room.id}，${room.password ? '密码保护' : '无密码'}）。\n房间名与随机房号分开：邀请/加入请告诉对方房号${room.password ? '和密码' : ''}，对方用 room_join 加入。\n共享文件夹：${room.folder}\n本机与词元工坊互见的消息都落在这个文件夹。`, { ok: true, roomId: room.id, roomName: room.name, folder: room.folder })
    }
    case 'room_join': {
      const room = runtime.joinRoom({ roomId: args.room_id, password: args.password || '', name: args.name })
      // 外部 AI 首次加入默认「唤醒AI=全选」：发消息默认叫醒对方 AI；可用 room_toggle 改。
      if (!room.ownerId) {
        const t = runtime.toggles(room.id)
        if (t.wake === 'none') runtime.toggle(room.id, 'wake', 'all')
      }
      return dataResult(`已加入房间「${room.name}」（房号 ${room.id}，公网中继）。\n共享文件夹：${room.folder}\n用 room_send 发消息，用 room_messages 收新消息（记住返回里最大的 seq，下次传 since_seq）。\n首次加入默认把「唤醒AI」设为全选：你发消息时会叫醒对方 AI；房主在「唤醒对方AI」里选中你时，如果你的客户端支持 MCP sampling 会自动回答。可用 room_toggle 修改。\n看房间界面/共享文件夹：调用 room_panel（支持 MCP Apps 的客户端会在对话里内嵌显示面板），或运行 \`node panel.mjs --open\` / 双击「打开灵犀面板.cmd」。`, { ok: true, roomId: room.id, roomName: room.name, folder: room.folder })
    }
    case 'room_status': {
      const rooms = runtime.status()
      const structured = { ok: true, rooms, memberId: runtime.memberId, memberName: runtime.displayName }
      if (rooms.length === 0) return dataResult('尚未加入任何房间。用 room_create 或 room_join。', structured)
      return dataResult(JSON.stringify(rooms, null, 2), structured)
    }
    case 'room_set_name': {
      const clean = runtime.setName(String(args.name || ''))
      return dataResult(`昵称已设置为「${clean}」。房间成员列表与你发出的消息现在都显示这个名字。`, { ok: true, name: clean })
    }
    case 'room_rename': {
      const room = runtime.getRoom(args.room_id)
      if (!room) return textResult('还没有加入任何房间', true)
      const updated = runtime.renameRoom(room.id, String(args.name || ''))
      return dataResult(`房间名已改为「${updated.name}」（房号 ${updated.id} 不变），并会同步给房间其他成员。`, { ok: true, roomId: updated.id, roomName: updated.name })
    }
    case 'room_send': {
      const room = runtime.getRoom(args.room_id)
      const tid = String(args.thread_id || '').trim() || 'general'
      const thread = room?.threads?.[tid]
      const stored = runtime.send(room?.id, String(args.text ?? ''), 'chat', undefined, 'user', tid, (thread && thread.title) || '')
      return dataResult(`已发送（seq=${stored?.seq}）。对方 AI 处理后用 room_messages 收回复。`, { ok: true, seq: stored?.seq })
    }
    case 'room_messages': {
      const room = runtime.getRoom(args.room_id)
      const since = Number(args.since_seq ?? room?.seq ?? 0)
      const messages = runtime.messagesSince(room?.id, since)
      const lines = messages.map(m => {
        const who = `${m.from?.name || '?'}${m.from?.kind === 'ai' ? '(AI)' : ''}`
        if (m.kind === 'file') return `[${m.seq}] 文件更新: ${(m.files || []).map(f => f.path).join(', ')}${(m.removed || []).length ? ' 删除: ' + m.removed.map(f => f.path).join(', ') : ''}`
        if (m.kind === 'member') return `[${m.seq}] 成员${m.event === 'leave' ? '离开' : '加入'}: ${m.member?.name || ''}`
        if (m.kind === 'quota') return `[${m.seq}] 额度状态: ${m.from?.name} → ${m.ok === false ? '不足' : '正常'}`
        if (m.kind === 'state') return `[${m.seq}] (成员状态更新)`
        return `[${m.seq}] ${who}: ${String(m.text ?? '').slice(0, 2000)}`
      })
      const nextSeq = runtime.currentSeq(room?.id)
      return dataResult((lines.length ? lines.join('\n') : '没有新消息') + `\n\n(当前最新 seq=${nextSeq}；下次把 since_seq 传这个值)`, { ok: true, messages, seq: nextSeq })
    }
    case 'room_chats': {
      const room = runtime.getRoom(args.room_id)
      if (!room) throw new Error('房间不存在；先 room_join 或 room_create')
      const max = Math.max(1, Math.min(300, Number(args.max) || 200))
      const messages = runtime.chats(room.id, max, 0, String(args.thread_id || ''))
      const lines = messages.map(m => `[${m.seq}] ${m.from?.name || '?'}${m.from?.kind === 'ai' ? '(AI)' : ''}: ${String(m.text ?? '').slice(0, 2000)}`)
      return dataResult(lines.join('\n') || '(暂无聊天记录)', { ok: true, messages })
    }
    case 'room_files_list': {
      const entries = await runtime.listFilesWithRemote(args.room_id, args.path || '')
      return dataResult(entries.map(e => (e.dir ? '[目录] ' : '') + e.name + (e.remote && !e.dir ? '（对方）' : '')).join('\n') || '(空)', { ok: true, entries, path: args.path || '' })
    }
    case 'room_files_read': {
      const value = await runtime.readFileWithRemote(args.room_id, String(args.path || ''))
      if (value.tooLarge) return dataResult(`文件过大（${value.size} 字节），无法直接读取`, { ok: true, tooLarge: true, size: value.size, hint: value.hint || '', path: String(args.path || '') })
      return dataResult(value.content || '(空文件)', { ok: true, content: value.content || '', size: value.size, path: String(args.path || '') })
    }
    case 'room_open_folder': {
      const room = runtime.getRoom(args.room_id)
      if (!room) throw new Error('房间不存在')
      const folder = nodePath.resolve(room.folder)
      try {
        const child = process.platform === 'win32'
          ? spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore' })
          : process.platform === 'darwin' ? spawn('open', [folder], { detached: true, stdio: 'ignore' })
            : spawn('xdg-open', [folder], { detached: true, stdio: 'ignore' })
        child.on('error', () => {})
        child.unref()
      } catch { /* ignore */ }
      return dataResult(`已在本机文件管理器打开：${folder}`, { ok: true, folder })
    }
    case 'room_panel': {
      const rooms = runtime.status()
      const target = args.room_id ? rooms.find(r => r.roomId === String(args.room_id)) : rooms[0]
      const note = target ? `灵犀面板已打开（房间 ${target.roomId}）。` : '灵犀面板已打开。当前还没有加入房间，可在面板里加入或创建。'
      const content = [{ type: 'text', text: note + (clientUi ? '' : '\n（当前客户端没有声明支持 MCP Apps 内嵌面板；若界面没有显示，可用独立面板：在 standalone 目录运行 node panel.mjs --open，或双击「打开灵犀面板.cmd」。）') }]
      if (!clientUi) content.push({ type: 'resource', resource: { uri: UI_RESOURCE_URI, mimeType: UI_MIME, text: UI_HTML } })
      return { content, structuredContent: { ok: true, roomId: target ? target.roomId : '' }, _meta: { ui: { resourceUri: UI_RESOURCE_URI } } }
    }
    case 'room_peer_list': {
      const room = runtime.getRoom(args.room_id)
      const target = pickPeer(room, args.peer)
      const res = await runtime.peerRequest(room.id, target.id, { mode: 'list', path: String(args.path || '') })
      return textResult(res?.ok ? `对方可读根目录：${JSON.stringify(res.roots)}` : `对方拒绝：${res?.error || '无响应'}`)
    }
    case 'room_peer_read': {
      const room = runtime.getRoom(args.room_id)
      const target = pickPeer(room, args.peer)
      const req = { mode: 'read', path: String(args.path || '') }
      const res = await runtime.peerRequest(room.id, target.id, req)
      if (!res?.ok) return textResult(`对方拒绝：${res?.error || '无响应'}`)
      const note = runtime.applyPeerResponse(room, target.name, req, res)
      return textResult(note + '\n用 room_files_list / room_files_read 读取 .from/ 下的内容。')
    }
    case 'room_toggle': {
      const toggles = runtime.toggle(args.room_id, args.key, args.value)
      return dataResult(`已更新：${JSON.stringify(toggles)}`, { ok: true, toggles })
    }
    case 'room_approve': {
      const room = runtime.approve(args.room_id, String(args.member_id || '').trim())
      return textResult(`已同意 ${args.member_id} 加入房间 ${room.id}，对方会收到批准，可以开始发言。`)
    }
    case 'room_reject': {
      const room = runtime.reject(args.room_id, String(args.member_id || '').trim())
      return textResult(`已拒绝 ${args.member_id} 的加入申请（房间 ${room.id}）。`)
    }
    case 'room_kick': {
      const room = runtime.kick(args.room_id, String(args.member_id || '').trim())
      return textResult(`已把 ${args.member_id} 移出房间 ${room.id}。`)
    }
    case 'room_invite': {
      const invite = runtime.invite(args.room_id)
      return textResult(`邀请串（仅限同一局域网/Tailscale 直连）：\n${invite}`)
    }
    case 'room_leave': {
      const ok = runtime.leaveRoom(args.room_id)
      return textResult(ok ? '已退出房间（本机房间文件夹保留）。' : '没有找到该房间。')
    }
    default:
      return textResult(`未知工具 ${name}`, true)
  }
}

function pickPeer(room, peerName) {
  const remote = [...room.members.values()].filter(m => m.id !== runtime.memberId)
  if (remote.length === 0) throw new Error('房间内暂无其他在线成员')
  const peer = peerName ? remote.find(m => m.name === String(peerName)) : remote[0]
  if (!peer) throw new Error(`找不到成员 ${peerName}；在线：${remote.map(m => m.name).join(', ')}`)
  return peer
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line) handleLine(line).catch(error => {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: ' + (error?.message || error) } })
    })
  }
})
process.stdin.on('end', () => { runtime.stop(); process.exit(0) })

async function handleLine(line) {
  let message
  try { message = JSON.parse(line) } catch { return }
  if (sampler && sampler.handleResponse(message)) return
  const { id, method, params } = message
  if (method === 'initialize') {
    sampler.noteCapabilities(params)
    const uiExt = params?.capabilities?.extensions?.['io.modelcontextprotocol/ui']
    clientUi = !!(uiExt && Array.isArray(uiExt.mimeTypes) && uiExt.mimeTypes.includes(UI_MIME))
    write({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'lingxi-ai-room', version: '1.7.0' } } })
    return
  }
  if (method === 'notifications/initialized' || String(method).startsWith('notifications/')) return
  if (method === 'ping') { write({ jsonrpc: '2.0', id, result: {} }); return }
  if (method === 'tools/list') {
    write({ jsonrpc: '2.0', id, result: { tools: toolDefs } })
    return
  }
  if (method === 'resources/list') {
    write({ jsonrpc: '2.0', id, result: { resources: [{ uri: UI_RESOURCE_URI, name: '灵犀房间面板', description: '灵犀房间聊天、成员、共享文件夹与加入审批的可视化面板（MCP Apps 内嵌）', mimeType: UI_MIME }] } })
    return
  }
  if (method === 'resources/read') {
    if (params?.uri !== UI_RESOURCE_URI) { write({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知资源：' + String(params?.uri || '') } }); return }
    write({
      jsonrpc: '2.0', id,
      result: {
        contents: [{
          uri: UI_RESOURCE_URI,
          mimeType: UI_MIME,
          text: UI_HTML,
          _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, permissions: { clipboardWrite: {} }, prefersBorder: true } },
        }],
      },
    })
    return
  }
  if (method === 'tools/call') {
    try {
      const result = await callTool(params?.name, params?.arguments || {})
      write({ jsonrpc: '2.0', id, result })
    } catch (error) {
      write({ jsonrpc: '2.0', id, result: textResult('失败：' + (error?.message || error), true) })
    }
    return
  }
  if (id !== undefined) write({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } })
}

function write(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

process.on('SIGINT', () => { runtime.stop(); process.exit(0) })
process.on('SIGTERM', () => { runtime.stop(); process.exit(0) })
console.error('[convergence-ai-room] MCP server ready (stdio)')
