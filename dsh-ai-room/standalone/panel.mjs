#!/usr/bin/env node
/**
 * 灵犀独立面板（零依赖 HTTP 服务，仅监听 127.0.0.1）：
 * 给没有词元工坊/灵犀插件的「其他 AI」一侧一个可视化房间界面：加入/创建房间、房间聊天、共享文件夹、成员与审批。
 * 页面与 MCP Apps 内嵌面板共用同一份 standalone/ui-app.html，与 standalone MCP 服务器 / CLI 默认共用 ~/ai-rooms-mcp 根目录。
 *
 * 用法：node standalone/panel.mjs [--port 47820] [--open] [--root <目录> --name <昵称>]
 *       --open 启动后用系统默认浏览器打开；Ctrl+C 停止。
 */
import nodeHttp from 'node:http'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { createRuntime } from './room-runtime.mjs'
import { autoUpdateOnStart, readAutoUpdateState } from './auto-update.mjs'

const PANEL_VERSION = (() => { try { return JSON.parse(nodeFs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version } catch { return '' } })()
const logAutoUpdate = message => { try { process.stderr.write('[灵犀自动更新] ' + message + '\n') } catch { /* ignore */ } }
autoUpdateOnStart({ log: logAutoUpdate }).catch(() => {})

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1]
  return fallback
}
const wantOpen = argv.includes('--open')
const runtime = createRuntime({
  root: arg('root', process.env.AI_ROOM_ROOT || undefined),
  memberName: arg('name', process.env.AI_ROOM_NAME || undefined),
  relayHost: arg('relay-host', process.env.AI_ROOM_RELAY_HOST || undefined),
  relayPort: Number(arg('relay-port', process.env.AI_ROOM_RELAY_PORT || 0)) || undefined,
})
const html = nodeFs.readFileSync(new URL('./ui-app.html', import.meta.url), 'utf8')

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body)
}
function readBody(req) {
  return new Promise(resolve => {
    let raw = ''
    req.on('data', d => { raw += d; if (raw.length > 2_000_000) req.destroy() })
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}) } catch { resolve({}) } })
    req.on('error', () => resolve({}))
  })
}
function readRawBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let failed = false
    req.on('data', chunk => {
      if (failed) return
      size += chunk.length
      if (size > limitBytes) { failed = true; reject(new Error('文件超过大小限制')); try { req.destroy() } catch { /* ignore */ } ; return }
      chunks.push(chunk)
    })
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)) })
    req.on('error', error => { if (!failed) { failed = true; reject(error) } })
  })
}
function openWithSystem(target) {
  try {
    const child = process.platform === 'win32'
      ? spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' })
      : process.platform === 'darwin' ? spawn('open', [target], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [target], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch { /* ignore */ }
}

const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8', '.htm': 'text/plain; charset=utf-8', '.js': 'text/plain; charset=utf-8',
  '.stl': 'model/stl', '.3mf': 'application/octet-stream', '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
}
function mimeTypeOf(file) {
  return MIME_BY_EXT[nodePath.extname(String(file || '')).toLowerCase()] || 'application/octet-stream'
}

const server = nodeHttp.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1')
    const p = url.pathname
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return send(res, 200, html, 'text/html; charset=utf-8')
    if (req.method === 'GET' && p === '/api/state') return send(res, 200, { ok: true, memberId: runtime.memberId, memberName: runtime.displayName, rooms: runtime.status(), version: PANEL_VERSION, autoUpdate: readAutoUpdateState() })
    // 实时推送：房间消息/成员变化 → room；文件列表变化 → files（面板以 EventSource 订阅，轮询仅作兜底）。
    if (req.method === 'GET' && p === '/api/events') {
      const wanted = String(url.searchParams.get('roomId') || '')
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no',
      })
      res.setTimeout?.(0)
      res.write('retry: 2000\n\n')
      const sendEvent = (event, data) => {
        if (res.writableEnded) return
        try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n') } catch { /* closed */ }
      }
      const unsubscribe = runtime.subscribe((roomId, kind) => {
        if (wanted && roomId && roomId !== wanted) return
        sendEvent(kind === 'files' ? 'files' : 'room', { roomId, kind })
      })
      const ping = setInterval(() => { if (!res.writableEnded) { try { res.write(': ping\n\n') } catch { /* closed */ } } }, 20000)
      res.on('close', () => { clearInterval(ping); unsubscribe() })
      return
    }
    if (req.method === 'GET' && p === '/api/chats') return send(res, 200, { ok: true, messages: runtime.chats(String(url.searchParams.get('roomId') || ''), 200, 0, String(url.searchParams.get('threadId') || '')) })
    if (req.method === 'GET' && p === '/api/files') {
      const entries = await runtime.listFilesWithRemote(String(url.searchParams.get('roomId') || ''), url.searchParams.get('path') || '')
      return send(res, 200, { ok: true, entries })
    }
    if (req.method === 'GET' && p === '/api/read') {
      const value = await runtime.readFileWithRemote(String(url.searchParams.get('roomId') || ''), url.searchParams.get('path') || '')
      return send(res, 200, { ok: true, ...value })
    }
    if (req.method === 'GET' && p === '/api/raw') {
      const roomId = String(url.searchParams.get('roomId') || '')
      const rel = String(url.searchParams.get('path') || '')
      try {
        let file
        try { file = runtime.resolveFile(roomId, rel) } catch { file = await runtime.pullFile(roomId, rel) }
        const download = url.searchParams.get('download') === '1'
        res.writeHead(200, {
          'Content-Type': mimeTypeOf(file.abs), 'Content-Length': file.size, 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          ...(download ? { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(nodePath.basename(file.abs)) } : {}),
        })
        nodeFs.createReadStream(file.abs).pipe(res)
      } catch (error) {
        send(res, 404, { ok: false, error: String(error?.message || error) })
      }
      return
    }
    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (p === '/api/upload') {
        const roomId = String(url.searchParams.get('roomId') || '')
        const dir = String(url.searchParams.get('path') || '')
        const rawName = String(url.searchParams.get('name') || '')
        const name = nodePath.basename(rawName.replace(/\\/g, '/'))
        if (!roomId || !name || name === '.' || name === '..') return send(res, 400, { ok: false, error: '缺少房间或文件名' })
        try {
          const data = await readRawBody(req, (runtime.config.maxFileMB || 64) * 1024 * 1024)
          const rel = dir ? nodePath.join(dir, name) : name
          const saved = runtime.writeRoomFile(roomId, rel, data)
          return send(res, 200, { ok: true, path: rel.replace(/\\/g, '/'), size: saved.size })
        } catch (error) {
          return send(res, 400, { ok: false, error: String(error?.message || error) })
        }
      }
      const body = await readBody(req)
      const action = p.slice('/api/'.length)
      const roomId = String(body.roomId || '')
      if (action === 'join') {
        const room = runtime.joinRoom({ roomId: roomId.trim().toUpperCase(), password: body.password || '', name: body.name || '' })
        // 其他 AI 一侧首次加入默认「唤醒AI=全选」：从这里发消息默认叫醒对方 AI。
        if (!room.ownerId) {
          const t = runtime.toggles(room.id)
          if (t.wake === 'none') runtime.toggle(room.id, 'wake', 'all')
        }
        return send(res, 200, { ok: true, roomId: room.id, name: room.name })
      }
      if (action === 'create') {
        const room = runtime.createRoom({ roomId: body.roomId || '', password: body.password || '', name: body.name || '' })
        runtime.toggle(room.id, 'wake', 'all')
        return send(res, 200, { ok: true, roomId: room.id, name: room.name })
      }
      if (action === 'rename') {
        const room = runtime.renameRoom(roomId, String(body.name ?? ''))
        return send(res, 200, { ok: true, room: runtime.hub.roomView(room) })
      }
      if (action === 'name') { runtime.setName(String(body.name || '')); return send(res, 200, { ok: true, name: runtime.displayName }) }
      if (action === 'send') { const stored = runtime.send(roomId, String(body.text || ''), 'chat', undefined, 'user', String(body.threadId || ''), String(body.threadTitle || '')); return send(res, 200, { ok: true, seq: stored?.seq, threadId: stored?.threadId || 'general' }) }
      if (action === 'leave') { return send(res, 200, { ok: true, left: runtime.leaveRoom(roomId) }) }
      if (action === 'toggle') { const toggles = runtime.toggle(roomId, String(body.key || ''), String(body.value || '')); return send(res, 200, { ok: true, toggles }) }
      if (action === 'approve' || action === 'reject' || action === 'kick') { runtime[action](roomId, String(body.memberId || '')); return send(res, 200, { ok: true }) }
      if (action === 'open-folder') {
        const room = runtime.getRoom(roomId)
        if (!room) throw new Error('房间不存在')
        const folder = nodePath.resolve(room.folder)
        openWithSystem(folder)
        return send(res, 200, { ok: true, folder })
      }
      return send(res, 404, { ok: false, error: '未知接口：' + action })
    }
    return send(res, 404, { ok: false, error: 'not found' })
  } catch (error) {
    return send(res, 400, { ok: false, error: String(error?.message || error) })
  }
})

const basePort = Math.max(1024, Number(arg('port', '47820')) || 47820)
let port = basePort
let attempted = 0
function listenOn(nextPort) {
  attempted += 1
  if (attempted > 30) { console.error('[灵犀面板] 找不到可用端口'); process.exit(1) }
  const onError = error => {
    if (error.code === 'EADDRINUSE' && attempted <= 30) { server.removeListener('listening', onListening); listenOn(nextPort + 1); return }
    console.error('[灵犀面板] 启动失败：' + (error?.message || error)); process.exit(1)
  }
  const onListening = () => {
    server.removeListener('error', onError)
    port = nextPort
    const url = `http://127.0.0.1:${port}/`
    console.log(`[灵犀面板] 已启动：${url}`)
    console.log(`[灵犀面板] 房间根目录：${runtime.config.roomsRoot || ''}`)
    if (wantOpen) openWithSystem(url)
  }
  server.once('error', onError)
  server.once('listening', onListening)
  server.listen(nextPort, '127.0.0.1')
}
listenOn(basePort)

process.on('SIGINT', () => { try { runtime.stop() } catch { /* ignore */ } process.exit(0) })
process.on('SIGTERM', () => { try { runtime.stop() } catch { /* ignore */ } process.exit(0) })
