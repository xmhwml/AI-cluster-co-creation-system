/** 房间工具：room_manage（建房/加入/邀请/状态/退出）与 room_peer_files（读取对方允许范围内的文件）。@module */

import { deriveRoomKey } from './crypto.js'
import { applyPeerResponse } from './peer-files.js'

const PARAMETERS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['create', 'join', 'invite', 'status', 'leave', 'toggle', 'bind', 'new_session', 'set_primary', 'approve', 'reject', 'kick', 'handover', 'read_handover'], description: 'create 建房（可带密码，密码需≥8位含字母和数字）；join 用邀请串或「房号+可选密码」申请加入（等房主同意）；invite 补发邀请串；status 列出房间、待审批申请与成员状态；leave 退出房间；toggle 切换本机开关；bind 把房间绑到已有会话（房主与组员都可用）；new_session 在房间工作区新建一个对话（并设为接收房间消息的主对话）；set_primary 把房间工作区里的某个对话设为接收房间消息的主对话；approve 房主同意某人的加入申请；reject 房主拒绝加入申请；kick 房主移除已加入的成员；handover 让当前对话的 AI 把进展整理成 交接单.md 写入共享文件夹；read_handover 让当前对话的 AI 读取共享文件夹里的 交接单.md 继续工作。' },
    roomId: { type: 'string', description: '房间号（create 可留空自动生成 10 位强房号；自定义需≥8位且含字母和数字）。' },
    sessionId: { type: 'string', description: 'bind/set_primary 用：本机会话 id（面板会话列表或会话引用里可得）。' },
    memberId: { type: 'string', description: 'approve/reject/kick 用：申请加入或要移除的成员 id（status 的 pending/members 里有）。' },
    password: { type: 'string', description: '房间密码，非必选；建房时设置后对方加入须带同一密码。' },
    toggleKey: { type: 'string', enum: ['fallback', 'allowPeerRead'], description: 'toggle 用：fallback=承担对方token；allowPeerRead=允许对方AI读取电脑文件。' },
    toggleValue: { type: 'boolean', description: 'toggle 用：开=true，关=false。' },
    invite: { type: 'string', description: 'join 用：对方发来的邀请串 airoom://房间号@地址|密钥（直连模式）。' },
    origin: { type: 'string', description: 'join 用：对方 GUI 地址（直连模式，如 http://100.x.y.z:PORT）。' },
    key: { type: 'string', description: 'join 用：直连模式的房间密钥（邀请串 | 后那段）。' },
    name: { type: 'string', description: '房间备注名，可选。' },
  },
  required: ['action'],
  additionalProperties: false,
}

const PEER_PARAMETERS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'read'], description: 'list=列出对方允许读取的根与目录内容；read=读取对方一个文件（8MB 内）。' },
    roomId: { type: 'string', description: '房间号；只加入了一个房间时可省略。' },
    path: { type: 'string', description: '相对路径；list 首次可留空（返回可读根目录）。' },
    peer: { type: 'string', description: '对端成员名；只有一个对端时可省略。' },
  },
  required: ['action'],
  additionalProperties: false,
}

const OUTPUT_SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' }, result: {} }, required: ['ok'] }

function textRender(_args, value) {
  return [{ type: 'text', text: typeof value?.result === 'string' ? value.result : JSON.stringify(value, null, 2) }]
}

/** room_manage：建房（随机房号+可选密码，自动建专属工作区与会话）、房号+密码中继加入、邀请串直连加入、绑定已有会话。 */
export function roomManageTool(deps) {
  const { hub, bridge, relay, config, origin, machine, actions } = deps
  return {
    name: 'room_manage',
    description: '管理 AI 跨电脑共享对话房间（灵犀，ai-room 插件）。房间即工作区，可开多个对话；新对话不会自动载入旧记录，需要延续时用 handover 生成 交接单.md，再让新对话用 read_handover 读取。create=建房（随机房号，可设密码）；join=「房号+可选密码」经公网中继申请加入（等房主同意），或用邀请串直连加入；new_session=在房间工作区新建一个对话并设为主对话；set_primary=把房间工作区里的某个对话设为接收房间消息的主对话；bind=把房间绑到本机已有会话；handover=让当前对话的 AI 把进展写成共享文件夹里的 交接单.md；read_handover=让当前对话的 AI 读取 交接单.md；invite=补发邀请串；status=列出房间、对话、成员、AI 与 token 余量；leave=退出房间。用户说"建房/开个房间/加入房间/房间状态/在房间开个新对话/总结成交接单/读交接单"时使用。',
    parameters: PARAMETERS,
    output: { schema: OUTPUT_SCHEMA, render: textRender },
    timeoutMs: 60000,
    async execute(args) {
      const action = args?.action
      try {
        let result
        if (action === 'create') {
          const password = args.password ? String(args.password) : ''
          const id = args.roomId ? String(args.roomId).trim() : ''
          const room = await actions.createRoom({ roomId: id, password, name: args.name || '' })
          const sessionId = room.sessionId
          result = {
            ok: true,
            roomId: room.id,
            hasPassword: password !== '',
            sharedFolder: room.folder,
            localSessionId: sessionId,
            invite: inviteLine(room, origin(), machine),
            hint: `对方在插件面板或对话里用「加入房间 + 房号${password ? ' + 密码' : ''}」申请加入；申请成功后需房主在面板/对话里同意（approve）才能进入。同一局域网也可用邀请串直连。`,
          }
        } else if (action === 'bind') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.sessionId !== 'string' || args.sessionId === '') result = { ok: false, error: '需要 sessionId（要载入的本机已有会话）' }
          else {
            const bound = await actions.bindSession(room, String(args.sessionId).trim())
            result = { ok: true, roomId: bound.id, localSessionId: bound.sessionId, hint: '已把房间绑到该会话，其工作目录已切到共享文件夹。' }
          }
        } else if (action === 'new_session') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else {
            const created = await actions.createRoomSession(room)
            result = { ok: true, roomId: room.id, sessionId: created.sessionId, hint: '已在房间工作区新建对话并设为接收房间消息的主对话；左侧「灵犀 ' + room.id + '」工作区里可见。' }
          }
        } else if (action === 'set_primary') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.sessionId !== 'string' || args.sessionId === '') result = { ok: false, error: '需要 sessionId' }
          else {
            await actions.setPrimarySession(room, String(args.sessionId).trim())
            result = { ok: true, roomId: room.id, localSessionId: room.sessionId, hint: '已设为主对话：房间消息会注入这个对话。' }
          }
        } else if (action === 'approve') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.memberId !== 'string' || args.memberId === '') result = { ok: false, error: '需要 memberId（待审批申请者 id）' }
          else {
            await actions.approveMember(room, args.memberId.trim())
            result = { ok: true, roomId: room.id, memberId: args.memberId, hint: '已同意该成员加入，对方会收到批准。' }
          }
        } else if (action === 'reject') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.memberId !== 'string' || args.memberId === '') result = { ok: false, error: '需要 memberId' }
          else {
            await actions.rejectMember(room, args.memberId.trim())
            result = { ok: true, roomId: room.id, memberId: args.memberId, hint: '已拒绝该加入申请。' }
          }
        } else if (action === 'kick') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.memberId !== 'string' || args.memberId === '') result = { ok: false, error: '需要 memberId' }
          else {
            await actions.kickMember(room, args.memberId.trim())
            result = { ok: true, roomId: room.id, memberId: args.memberId, hint: '已把该成员移出房间。' }
          }
        } else if (action === 'handover' || action === 'read_handover') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else {
            const sessionId = typeof args.sessionId === 'string' && args.sessionId !== '' ? args.sessionId : undefined
            const mode = action === 'handover' ? 'generate' : 'read'
            const done = await actions.handover(room, mode, sessionId)
            result = {
              ok: true, roomId: room.id, sessionId: done.sessionId, file: done.file,
              hint: mode === 'generate'
                ? `已让对话里的 AI 整理交接单，写入共享文件夹的 ${done.file}；完成后可在新对话里用 read_handover 读取。`
                : `已让对话里的 AI 读取 ${done.file} 并接着工作。`,
            }
          }
        } else if (action === 'join') {
          const parsed = args.invite ? parseInvite(args.invite) : undefined
          if (parsed) {
            const room = await actions.joinRoom({ roomId: String(parsed.roomId), origin: String(parsed.origin), key: String(parsed.key), name: args.name || '' })
            result = { ok: true, roomId: room.id, sharedFolder: room.folder, mode: '直连', approved: room.approved, hint: room.approved ? '已进入房间（直连）。' : '已发送加入申请（直连），等待房主同意。' }
          } else if (args.roomId) {
            const room = await actions.joinRoom({ roomId: String(args.roomId).trim(), password: args.password ? String(args.password) : '', name: args.name || '' })
            result = { ok: true, roomId: room.id, sharedFolder: room.folder, mode: '公网中继', approved: room.approved, hint: room.approved ? '已进入房间。' : '已发送加入申请，等待房主同意（面板或对话里由房主 approve）。' }
          } else {
            result = { ok: false, error: '需要房号（+可选密码），或邀请串' }
          }
        } else if (action === 'invite') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else result = { ok: true, invite: inviteLine(room, origin(), machine), hint: '房号+密码加入走公网中继；邀请串走直连（需网络互通）。' }
        } else if (action === 'status') {
          result = { ok: true, machine, quota: hub.selfQuota ?? '未知', rooms: hub.listRooms().map(room => hub.roomView(room)) }
        } else if (action === 'toggle') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (args.toggleKey !== 'fallback' && args.toggleKey !== 'allowPeerRead') result = { ok: false, error: 'toggleKey 必须是 fallback 或 allowPeerRead' }
          else {
            const toggles = room.setToggle(args.toggleKey, args.toggleValue === true, config, hub.memberId)
            bridge.sendState(room)
            result = { ok: true, toggles }
          }
        } else if (action === 'leave') {
          result = { ok: await actions.leaveRoom(String(args.roomId || '')) }
        } else {
          result = { ok: false, error: `未知 action：${action}` }
        }
        return { ok: result.ok !== false, result }
      } catch (error) {
        return { ok: false, result: `失败：${error?.message || error}` }
      }
    },
  }
}

/** room_peer_files：经中继向对方请求目录列表/文件，结果落到本机房间文件夹 .from/ 下。 */
export function peerFilesTool(deps) {
  const { hub, relay, config, machine } = deps
  return {
    name: 'room_peer_files',
    description: '读取房间内对方电脑上允许共享的文件（对方需开启《允许对方AI读取电脑文件》）。list=列对方可读根目录或某目录内容；read=取回一个文件到本机房间文件夹 .from/ 下。用户说"看看对方电脑上的…"时使用。',
    parameters: PEER_PARAMETERS,
    output: { schema: OUTPUT_SCHEMA, render: textRender },
    timeoutMs: 60000,
    async execute(args) {
      try {
        const roomId = args.roomId ? String(args.roomId) : undefined
        const room = roomId ? hub.getRoom(roomId) : hub.listRooms()[0]
        if (!room) return { ok: false, result: '没有已加入的房间，请先建房或加入' }
        const remote = [...room.members.values()].filter(m => m.side === 'remote' && m.id !== hub.memberId)
        if (remote.length === 0) return { ok: false, result: '房间内暂无其他成员在线' }
        const peer = args.peer ? remote.find(m => m.name === String(args.peer)) : remote[0]
        if (!peer) return { ok: false, result: `找不到成员 ${args.peer}；在线：${remote.map(m => m.name).join(', ')}` }
        const mode = args.action === 'read' ? 'read' : 'list'
        const req = { mode, path: String(args.path || '') }
        const res = await relay.request(room, peer.id, req, 45000)
        const note = applyPeerResponse(room, config, peer.name, req, res)
        return { ok: res?.ok === true, result: note }
      } catch (error) {
        return { ok: false, result: `失败：${error?.message || error}` }
      }
    },
  }
}

/** airoom://<roomId>@<origin>|<key> */
function inviteLine(room, originValue, machine) {
  const base = originValue || '（无法确定本机 GUI 地址：请把词元工坊地址栏里的完整地址替换进来）'
  return `airoom://${room.id}@${base}|${room.key}  （房间 ${room.id} @ ${machine}${room.password ? '，密码保护' : ''}）`
}

export function parseInvite(text) {
  const match = /airoom:\/\/([^@]+)@(.+?)\|([A-Za-z0-9_\-]+)/.exec(String(text || '').trim())
  if (!match) return undefined
  return { roomId: match[1], origin: match[2].trim(), key: match[3] }
}
