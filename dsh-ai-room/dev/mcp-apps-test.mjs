/** MCP Apps 协议测试：UI 资源、工具元数据、结构化返回、旧版 MCP-UI 内嵌兼容。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'

const sleep = ms => new Promise(r => setTimeout(r, ms))
let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }

function makeClient(root, extraCapabilities) {
  const child = spawn(process.execPath, ['D:/插件/dsh-ai-room/standalone/mcp-server.mjs'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AI_ROOM_ROOT: root, AI_ROOM_NAME: 'UiAI' },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  let buf = ''
  const waiters = new Map()
  let seq = 1
  let stderr = ''
  child.stderr.on('data', d => { stderr += d })
  child.stdout.on('data', d => {
    buf += d
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1)
      if (!line) continue
      let msg; try { msg = JSON.parse(line) } catch { continue }
      if (msg.id !== undefined && waiters.has(msg.id)) { const w = waiters.get(msg.id); waiters.delete(msg.id); w(msg) }
    }
  })
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = seq++
    waiters.set(id, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    setTimeout(() => { if (waiters.has(id)) { waiters.delete(id); reject(new Error('timeout ' + method + '; stderr=' + stderr.slice(-300))) } }, 15000)
  })
  const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  return {
    child, request, notify,
    async init() {
      const res = await request('initialize', { protocolVersion: '2024-11-05', capabilities: extraCapabilities || {}, clientInfo: { name: 'test', version: '1' } })
      notify('notifications/initialized', {})
      return res
    },
  }
}

const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-apps-test-'))
const rootUi = nodePath.join(tmp, 'ui')
const rootPlain = nodePath.join(tmp, 'plain')
nodeFs.mkdirSync(rootUi, { recursive: true })
nodeFs.mkdirSync(rootPlain, { recursive: true })
const ui = makeClient(rootUi, { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } })
const plain = makeClient(rootPlain, {})
try {
  // --- UI-capable client ---
  const init = await ui.init()
  check('initialize advertises tools + resources', !!init.result.capabilities.tools && !!init.result.capabilities.resources, JSON.stringify(init).slice(0, 200))
  const tools = (await ui.request('tools/list', {})).result.tools
  const panelTool = tools.find(t => t.name === 'room_panel')
  check('room_panel tool has MCP Apps resourceUri metadata', panelTool && panelTool._meta?.ui?.resourceUri === 'ui://lingxi/room-panel.html', JSON.stringify(panelTool && panelTool._meta))
  check('room_chats / room_open_folder tools present', tools.some(t => t.name === 'room_chats') && tools.some(t => t.name === 'room_open_folder'))
  const resources = (await ui.request('resources/list', {})).result.resources
  check('resources/list exposes UI resource', resources.some(r => r.uri === 'ui://lingxi/room-panel.html' && r.mimeType === 'text/html;profile=mcp-app'), JSON.stringify(resources))
  const read = (await ui.request('resources/read', { uri: 'ui://lingxi/room-panel.html' })).result
  const html = read.contents?.[0]?.text || ''
  check('resources/read returns self-contained HTML UI', read.contents?.[0]?.mimeType === 'text/html;profile=mcp-app' && html.includes('ui/initialize') && html.includes('data-action="join"') && html.includes('legacy'), 'len=' + html.length)
  check('resources/read declares clipboard permission + border meta', read.contents?.[0]?._meta?.ui?.permissions?.clipboardWrite !== undefined && read.contents?.[0]?._meta?.ui?.prefersBorder === true, JSON.stringify(read.contents?.[0]?._meta))
  const missing = await ui.request('resources/read', { uri: 'ui://nope' })
  check('unknown resource returns error', !!missing.error, JSON.stringify(missing).slice(0, 120))
  // --- structured tool results ---
  const created = (await ui.request('tools/call', { name: 'room_create', arguments: {} })).result
  const roomId = created.structuredContent?.roomId
  check('room_create returns structuredContent', !created.isError && /^[A-HJ-NP-Z2-9]{10}$/.test(roomId || ''), JSON.stringify(created).slice(0, 200))
  const status = (await ui.request('tools/call', { name: 'room_status', arguments: {} })).result
  check('room_status structuredContent has rooms + member', status.structuredContent?.rooms?.some(r => r.roomId === roomId) && status.structuredContent?.memberId, JSON.stringify(status.structuredContent).slice(0, 200))
  const createdRoom = status.structuredContent.rooms.find(r => r.roomId === roomId)
  check('room_create defaults wake=all and no bearToken', createdRoom?.toggles?.wake === 'all' && createdRoom?.toggles?.bearToken === undefined, JSON.stringify(createdRoom?.toggles))
  const toggleRes = (await ui.request('tools/call', { name: 'room_toggle', arguments: { room_id: roomId, key: 'wake', value: 'none' } })).result
  check('room_toggle returns structured toggles', toggleRes.structuredContent?.toggles?.wake === 'none', JSON.stringify(toggleRes.structuredContent))
  await ui.request('tools/call', { name: 'room_toggle', arguments: { room_id: roomId, key: 'wake', value: 'all' } })
  const folder = status.structuredContent.rooms.find(r => r.roomId === roomId).sharedFolder
  const sent = (await ui.request('tools/call', { name: 'room_send', arguments: { room_id: roomId, text: '面板里的消息' } })).result
  check('room_send structuredContent has seq', typeof sent.structuredContent?.seq === 'number' && sent.structuredContent.seq > 0, JSON.stringify(sent.structuredContent))
  const chats = (await ui.request('tools/call', { name: 'room_chats', arguments: { room_id: roomId } })).result
  check('room_chats returns chat history', chats.structuredContent?.messages?.some(m => m.text === '面板里的消息'), JSON.stringify(chats.structuredContent).slice(0, 200))
  nodeFs.writeFileSync(nodePath.join(folder, 'note.txt'), '共享文件内容', 'utf8')
  const list = (await ui.request('tools/call', { name: 'room_files_list', arguments: { room_id: roomId } })).result
  check('room_files_list structuredContent has entries', list.structuredContent?.entries?.some(e => e.name === 'note.txt'), JSON.stringify(list.structuredContent))
  const file = (await ui.request('tools/call', { name: 'room_files_read', arguments: { room_id: roomId, path: 'note.txt' } })).result
  check('room_files_read structuredContent has content', file.structuredContent?.content === '共享文件内容', JSON.stringify(file.structuredContent))
  const panel = (await ui.request('tools/call', { name: 'room_panel', arguments: { room_id: roomId } })).result
  check('room_panel for UI client returns text + meta, no embedded HTML', panel.content?.length === 1 && panel._meta?.ui?.resourceUri === 'ui://lingxi/room-panel.html' && !panel.content.some(c => c.type === 'resource'), JSON.stringify(panel).slice(0, 200))
  // --- plain client (legacy MCP-UI embedded resource fallback) ---
  const init2 = await plain.init()
  check('plain client initialize still works', !!init2.result.capabilities.tools)
  const panel2 = (await plain.request('tools/call', { name: 'room_panel', arguments: {} })).result
  const embedded = panel2.content?.find(c => c.type === 'resource')
  check('room_panel for non-UI client embeds legacy MCP-UI resource', !!embedded && embedded.resource?.uri === 'ui://lingxi/room-panel.html' && String(embedded.resource?.text || '').includes('ui/initialize'), JSON.stringify(panel2).slice(0, 160))
} catch (error) {
  console.error('TEST-FAIL', error?.stack || error)
  process.exitCode = 1
} finally {
  try { ui.child.kill() } catch { /* ignore */ }
  try { plain.child.kill() } catch { /* ignore */ }
  await sleep(200)
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log(`RESULT: ${ok}/${total}`)
  if (process.exitCode || ok !== total) process.exitCode = 1
  process.exit(process.exitCode || 0)
}
