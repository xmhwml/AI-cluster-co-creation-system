/** 房间工具：room_manage（建房/加入/邀请/状态/退出）与 room_peer_files（读取对方允许范围内的文件）。@module */

import { deriveRoomKey } from './crypto.js'
import { applyPeerResponse } from './peer-files.js'

const PARAMETERS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['create', 'join', 'invite', 'status', 'leave', 'toggle', 'bind', 'new_session', 'set_primary', 'approve', 'reject', 'kick', 'rename'], description: 'create 建房；join 加入；invite 补邀请；status 状态；leave 退出；toggle 开关；bind 绑已有对话；new_session 新建对话；set_primary 设主对话；approve/reject/kick 审批或移除成员；rename 修改房间名。' },
    roomId: { type: 'string', description: '房号：10 位随机字母数字，加入/邀请/退出用它；与可读的房间名（name）不是一回事。create 可留空自动生成。' },
    sessionId: { type: 'string', description: '本机会话 id（bind/set_primary）。' },
    memberId: { type: 'string', description: '成员 id（approve/reject/kick）。' },
    password: { type: 'string', description: '房间密码（可选）。' },
    toggleKey: { type: 'string', enum: ['wake', 'bearToken', 'allowPeerRead', 'readScope'], description: 'wake 唤醒对方AI（我发消息时叫醒谁）；allowPeerRead 允许读文件；readScope 可读取类型。bearToken 已废弃（旧版兼容，不再生效）。' },
    toggleValue: { type: 'string', description: '权限选择：none 无 / all 全选 / members:<成员id,成员id> 各个用户（可多选）；readScope：workspace 共享工作区 / computer 整台电脑。' },
    invite: { type: 'string', description: '邀请串 airoom://房间号@地址|密钥。' },
    origin: { type: 'string', description: '对方 GUI 地址（直连）。' },
    key: { type: 'string', description: '邀请串密钥。' },
    name: { type: 'string', description: '房间名（可读名称，与房间工作区标题同步）：create 时可选（留空自动命名）；join 时可给本机显示的副本起名；rename 时必填，为新的房间名。' },
  },
  required: ['action'],
  additionalProperties: false,
}

const PEER_PARAMETERS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'read'], description: 'list 列表；read 读取一个文件（8MB 内）。' },
    roomId: { type: 'string', description: '房间号（只有一个房间时可省略）。' },
    path: { type: 'string', description: '相对路径；list 首次留空。' },
    peer: { type: 'string', description: '对端成员名（只有一个对端时可省略）。' },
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
    description: '管理灵犀（ai-room）共享房间：建房、加入、邀请、状态、审批/踢人、切开关、绑定或新建对话、改房间名。用户说建房/加入房间/房间状态/在房间开新对话/改房间名时使用。注意区分：房间名（name）是可读名称，与房间工作区标题同步；房号（roomId）是随机 10 位加入凭证，加入/邀请/退出都用它。房间=共享工作区；新对话不会自动带旧记录，需要时用普通文件工具读写共享文件夹里的交接单.md。',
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
            roomName: room.name,
            hasPassword: password !== '',
            sharedFolder: room.folder,
            localSessionId: sessionId,
            invite: inviteLine(room, origin(), machine),
            hint: `房间名「${room.name}」只用于本机显示，并会与房间工作区标题同步；邀请/加入请用随机房号 ${room.id}${password ? ' + 密码' : ''}。对方在插件面板或对话里用「加入房间 + 房号」申请，房主同意（approve）后才能进入。同一局域网也可用邀请串直连。`,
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
            result = { ok: true, roomId: room.id, roomName: room.name, sessionId: created.sessionId, hint: '已在房间工作区新建对话并设为接收房间消息的主对话；左侧「' + (room.name || '灵犀房间') + '」工作区里可见。' }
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
        } else if (action === 'join') {
          const parsed = args.invite ? parseInvite(args.invite) : undefined
          if (parsed) {
            const room = await actions.joinRoom({ roomId: String(parsed.roomId), origin: String(parsed.origin), key: String(parsed.key), name: args.name || '' })
            result = { ok: true, roomId: room.id, roomName: room.name, sharedFolder: room.folder, mode: '直连', approved: room.approved, hint: room.approved ? '已进入房间（直连）。' : '已发送加入申请（直连），等待房主同意。' }
          } else if (args.roomId) {
            const room = await actions.joinRoom({ roomId: String(args.roomId).trim(), password: args.password ? String(args.password) : '', name: args.name || '' })
            result = { ok: true, roomId: room.id, roomName: room.name, sharedFolder: room.folder, mode: '公网中继', approved: room.approved, hint: room.approved ? '已进入房间。' : '已发送加入申请，等待房主同意（面板或对话里由房主 approve）。' }
          } else {
            result = { ok: false, error: '需要房号（+可选密码），或邀请串' }
          }
        } else if (action === 'invite') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else result = { ok: true, invite: inviteLine(room, origin(), machine), hint: '房号+密码加入走公网中继；邀请串走直连（需网络互通）。' }
        } else if (action === 'rename') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (typeof args.name !== 'string' || args.name.trim() === '') result = { ok: false, error: '需要 name（新的房间名）' }
          else {
            const updated = await actions.renameRoom(room, args.name)
            result = { ok: true, roomId: updated.id, roomName: updated.name, hint: `房间名已改为「${updated.name}」，并同步到房间工作区标题；房号 ${updated.id} 保持不变。` }
          }
        } else if (action === 'status') {
          result = { ok: true, machine, quota: hub.selfQuota ?? '未知', rooms: hub.listRooms().map(room => hub.roomView(room)) }
        } else if (action === 'toggle') {
          const room = hub.getRoom(String(args.roomId || ''))
          if (!room) result = { ok: false, error: `房间 ${args.roomId} 不存在` }
          else if (!['wake', 'bearToken', 'allowPeerRead', 'readScope', 'fallback', 'autoReplyPeer'].includes(args.toggleKey)) result = { ok: false, error: 'toggleKey 必须是 wake、allowPeerRead 或 readScope（bearToken 已废弃）' }
          else {
            const toggles = room.setToggle(args.toggleKey, args.toggleValue, config, hub.memberId)
            hub.save()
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
    description: '读取房间内对方允许你读取的文件（对方「允许读文件」选中你）；对方选了「整台电脑」时可读全部文件，否则仅共享工作区。list=列表，read=取回文件到本机 .from/。用户说"看看对方电脑上的…"时使用。',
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
  return `airoom://${room.id}@${base}|${room.key}  （房间名：${room.name || '未命名房间'}；房号：${room.id} @ ${machine}${room.password ? '，密码保护' : ''}）`
}

export function parseInvite(text) {
  const match = /airoom:\/\/([^@]+)@(.+?)\|([A-Za-z0-9_\-]+)/.exec(String(text || '').trim())
  if (!match) return undefined
  return { roomId: match[1], origin: match[2].trim(), key: match[3] }
}
