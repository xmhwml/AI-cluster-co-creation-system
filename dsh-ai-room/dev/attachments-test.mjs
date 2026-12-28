/** 用户通过 DSH 输入框发送的文件/图片：提取附件引用 → 复制进共享文件夹 → 房间消息与当前对话都能看到共享链接。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { SessionBridge } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/session-bridge.js').href)
const { attachmentsOf } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/util.js').href)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-attach-'))
const roomFolder = nodePath.join(tmp, 'room')
nodeFs.mkdirSync(roomFolder, { recursive: true })
const sourceFile = nodePath.join(tmp, 'host-source.txt')
nodeFs.writeFileSync(sourceFile, '附件内容', 'utf8')
const sourceFile2 = nodePath.join(tmp, 'host-source2.txt')
nodeFs.writeFileSync(sourceFile2, '第二个版本', 'utf8')
let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
const fileRef1 = { attachmentId: 'a'.repeat(64), name: '说明 文件.txt', bytes: Buffer.byteLength('附件内容') }
const fileRef2 = { attachmentId: 'c'.repeat(64), name: '说明 文件.txt', bytes: Buffer.byteLength('第二个版本') }
const imageRef = { attachmentId: 'b'.repeat(64), name: '图.png', mediaType: 'image/png', bytes: 4, width: 1, height: 1 }
const streamRef = { attachmentId: 'd'.repeat(64), name: '流式.bin', bytes: 3 }
const eventData = { message: { content: [
  { type: 'text', text: '请看我发的文件' },
  { type: 'file', attachment: fileRef1 },
  { type: 'image', attachment: imageRef },
] } }
const extracted = attachmentsOf(eventData)
check('attachmentsOf extracts file + image refs and dedupes', extracted.length === 2 && extracted[0].kind === 'file' && extracted[0].name === '说明 文件.txt' && extracted[1].kind === 'image' && extracted[1].name === '图.png', JSON.stringify(extracted))
check('attachmentsOf extracts from stream/other shapes too', attachmentsOf({ content: [{ type: 'file', attachment: fileRef2 }] }).length === 1)

const frames = [{ type: 'event', event: { type: 'user/message', seq: 1, time: Date.now(), data: eventData } }]
const outbound = []
const ingested = []
const room = {
  id: 'ATTACHTEST', folder: roomFolder, ring: [], sessionId: 'sess-a', seq: 0, historyBySession: {}, suppress: new Map(),
  ownerId: 'me', approved: true, kicked: false, approvedMembers: new Set(['me']), pendingMembers: new Map(),
  members: new Map([['me', { id: 'me', name: '我' }]]),
  setMemberState: () => true, toggles: () => ({ wake: 'none', allowPeerRead: 'none', readScope: 'workspace' }),
}
const hub = {
  memberId: 'me', machine: 'testbox', memberName: '我', log: { info: () => {}, warn: () => {}, error: () => {} },
  broadcast: (r, msg, cb) => { const stored = { ...msg, seq: ++r.seq }; outbound.push(stored); ingested.push(stored); return stored },
  ingest: (r, m) => { ingested.push(m); return true }, save: () => {}, listRooms: () => [room], roomSessionIds: () => ['sess-a'],
}
const ctx = {
  logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
  attachments: {
    fileHostPath: ref => ref.attachmentId === fileRef1.attachmentId ? sourceFile : undefined,
    readFileStream: async function* (ref) { yield Buffer.from(ref.attachmentId === streamRef.attachmentId ? '流式内容' : '第二个版本') },
    readImage: async ref => ({ ref, data: Buffer.from([1, 2, 3, 4]) }),
  },
  sessionController: {
    follow: (req, signal) => (async function* () {
      for (const frame of frames) yield frame
      while (!signal.aborted) await sleep(20)
    })(),
    events: async () => ({ records: frames, hasMore: false }),
  },
}
const bridge = new SessionBridge(ctx, hub, {}, () => {})
try {
  // 1) 通过 follow 流：用户附件消息 → 复制到共享文件夹 + 房间消息带共享文件链接
  const binding = { abort: new AbortController(), fingerprints: new Set(), aiFingerprints: new Set(), lastAssistantText: '', lastAssistantAt: 0, suppressReplies: 0, suppressUntil: 0 }
  const followPromise = bridge.followStream(room, 'sess-a', binding)
  for (let i = 0; i < 40 && outbound.length === 0; i += 1) await sleep(50)
  binding.abort.abort()
  await followPromise.catch(() => {})
  const msg = outbound.find(m => m.kind === 'chat')
  check('attachment user message is broadcast with shared file links', !!msg && msg.text.includes('请看我发的文件') && msg.text.includes('[说明 文件.txt](<发送的文件/说明 文件.txt>)') && msg.text.includes('![图.png](<发送的文件/图.png>)'), JSON.stringify(msg))
  const savedFile = nodePath.join(roomFolder, '发送的文件', '说明 文件.txt')
  const savedImage = nodePath.join(roomFolder, '发送的文件', '图.png')
  check('file attachment copied into shared folder byte-for-byte', nodeFs.existsSync(savedFile) && nodeFs.readFileSync(savedFile, 'utf8') === '附件内容')
  check('image attachment copied into shared folder', nodeFs.existsSync(savedImage) && nodeFs.readFileSync(savedImage).equals(Buffer.from([1, 2, 3, 4])))

  // 2) 当前对话（读 session events）也显示同样链接
  const chat = await bridge.readSessionChat(room, 'sess-a', { max: 20 })
  const chatText = chat.messages.map(m => m.text).join('\n')
  check('readSessionChat shows attachment links for local user messages', chatText.includes('[说明 文件.txt](<发送的文件/说明 文件.txt>)') && chatText.includes('![图.png](<发送的文件/图.png>)'), JSON.stringify(chat.messages))
  check('readSessionChat keeps original user text with attachments', chat.messages.some(m => String(m.text).startsWith('请看我发的文件')), JSON.stringify(chat.messages))

  // 3) 同名文件不同内容：带短哈希保存，不覆盖原文件
  const second = await bridge.saveUserAttachments(room, attachmentsOf({ content: [{ type: 'file', attachment: fileRef2 }] }))
  check('same-name different attachment saved under hashed name', second.length === 1 && second[0].rel !== '发送的文件/说明 文件.txt' && second[0].rel.startsWith('发送的文件/说明 文件-'), JSON.stringify(second))
  check('original same-name file is not overwritten', nodeFs.readFileSync(savedFile, 'utf8') === '附件内容')

  // 4) 宿主没有 fileHostPath 时走 readFileStream
  const streamed = await bridge.saveUserAttachments(room, [{ kind: 'file', ref: streamRef, name: streamRef.name, bytes: streamRef.bytes, mediaType: '' }])
  const streamPath = nodePath.join(roomFolder, '发送的文件', '流式.bin')
  check('file attachment falls back to readFileStream', streamed.length === 1 && nodeFs.existsSync(streamPath) && nodeFs.readFileSync(streamPath, 'utf8') === '流式内容', JSON.stringify(streamed))
} catch (error) {
  check('attachments test run', false, error.stack || String(error))
} finally {
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
}
console.log(`RESULT: ${ok}/${total}`)
if (ok !== total) process.exitCode = 1
