/** E2E：两个独立 MCP 运行时（模拟两台电脑上的其他 AI 软件）——建房/申请/审批/发言/踢人全流程。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)

const root = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lingxi-e2e-'))
const owner = createRuntime({ root: nodePath.join(root, 'owner'), memberName: 'OwnerAI' })
const peer = createRuntime({ root: nodePath.join(root, 'peer'), memberName: 'PeerAI' })

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function waitFor(label, fn, timeoutMs = 60000, step = 2000) {
  const started = Date.now()
  for (;;) {
    let value
    try { value = await fn() } catch { value = undefined }
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error('timeout: ' + label)
    await sleep(step)
  }
}

let ok = 0
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (cond) ok += 1 }

try {
  // 1. 房主建房（自动强房号）
  const room = owner.createRoom({ password: 'E2e9!kLm2Qp4w' })
  check('room id is strong (10 chars, no confusing chars, letters+digits)', /^[A-HJ-NP-Z2-9]{10}$/.test(room.id) && /[0-9]/.test(room.id) && /[A-Z]/.test(room.id))
  check('owner is owner+approved', room.ownerId === owner.memberId && room.approved && room.approvedMembers.has(owner.memberId))

  // 2. 对端申请加入
  const joined = peer.joinRoom({ roomId: room.id, password: 'E2e9!kLm2Qp4w' })
  check('peer starts unapproved', joined.approved === false && joined.ownerId !== peer.memberId)

  // 3. 房主看到待审批申请
  const pending = await waitFor('owner sees pending request', () => {
    const r = owner.getRoom(room.id)
    return r.pendingMembers.has(peer.memberId) ? r.pendingMembers.get(peer.memberId) : undefined
  })
  check('pending request registered with name', pending?.name === 'PeerAI')

  // 4. 房主批准
  owner.approve(room.id, peer.memberId)
  const approved = await waitFor('peer becomes approved', () => (peer.getRoom(room.id).approved ? true : undefined))
  check('peer approved via control message', approved === true)
  check('owner members include peer', owner.getRoom(room.id).members.has(peer.memberId))

  // 5. 对端发言，房主收到
  peer.send(room.id, 'E2E握手测试：其他AI软件已入房')
  const heard = await waitFor('owner hears peer chat', () => {
    const msgs = owner.messagesSince(room.id, 0).filter(m => m.kind === 'chat' && m.from?.id === peer.memberId)
    return msgs.length ? msgs[msgs.length - 1] : undefined
  })
  check('owner received peer chat', String(heard?.text || '').includes('E2E握手测试'))

  // 5b. 共享文件同步（纯公网中继、无直连地址）：房主写文件 → 对端分块拉取；对端写回 → 房主拉取
  const ownerFolder = owner.getRoom(room.id).folder
  const peerFolder = peer.getRoom(room.id).folder
  const payload = Buffer.alloc(150000)
  for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 37 + 11) % 251
  nodeFs.mkdirSync(nodePath.join(ownerFolder, 'sync-test'), { recursive: true })
  nodeFs.writeFileSync(nodePath.join(ownerFolder, 'sync-test', 'big.bin'), payload)
  const gotBig = await waitFor('peer pulls large binary file over relay', () => {
    try {
      const b = nodeFs.readFileSync(nodePath.join(peerFolder, 'sync-test', 'big.bin'))
      return b.length === payload.length && b.equals(payload) ? true : undefined
    } catch { return undefined }
  }, 90000, 1000)
  check('peer pulls large binary file over relay', gotBig === true)
  const note = '对端写回的文件内容-from-peer'
  nodeFs.writeFileSync(nodePath.join(peerFolder, 'peer-note.txt'), note, 'utf8')
  const gotBack = await waitFor('owner pulls peer file over relay', () => {
    try { return nodeFs.readFileSync(nodePath.join(ownerFolder, 'peer-note.txt'), 'utf8') === note ? true : undefined } catch { return undefined }
  }, 60000, 1000)
  check('owner pulls peer file over relay', gotBack === true)

  // 6. 房主踢人
  owner.kick(room.id, peer.memberId)
  const kicked = await waitFor('peer learns it was kicked', () => (peer.getRoom(room.id).kicked ? true : undefined))
  check('peer marked kicked', kicked === true)
  let blocked = false
  try { peer.send(room.id, '被移除后还想说话') } catch { blocked = true }
  check('kicked peer cannot send', blocked)

  // 7. 房主状态收尾
  const view = owner.status().find(r => r.roomId === room.id)
  check('owner view: pending empty, members only self', view.pending.length === 0 && view.members.length === 1)

  console.log(`RESULT: ${ok}/12`)
  process.exitCode = ok === 12 ? 0 : 1
} finally {
  owner.stop()
  peer.stop()
  setTimeout(() => process.exit(process.exitCode || 0), 400)
}
