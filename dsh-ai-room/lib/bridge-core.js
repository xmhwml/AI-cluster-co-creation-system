/**
 * 外部 AI 值班桥核心：判定消息是否在命令唤醒本成员、拼上下文提示词、调用外部 AI 命令。
 * 供 standalone/bridge.mjs（CLI 值班桥）与 MCP sampling 自动应答共用。
 *
 * @module ai-room/bridge-core
 */

import { spawn } from 'node:child_process'
import { selectorAllows } from './permissions.js'

/**
 * 这条消息是否在命令唤醒本成员：
 * chat、来自对方用户、wake 列表包含本机、且本机「承担token」选中了发送者。
 */
export function isWokenMessage(room, config, msg, selfId) {
  if (!msg || msg.kind !== 'chat') return false
  if (msg.from?.kind !== 'user' || msg.from?.side !== 'remote') return false
  if (!Array.isArray(msg.wake) || !msg.wake.includes(selfId)) return false
  const toggles = room.toggles ? room.toggles(config) || {} : {}
  return selectorAllows(toggles.bearToken, msg.from?.id, selfId)
}

/** 取最近的对话消息做上下文（跳过 state/quota/file 等非聊天消息）。 */
export function bridgeHistory(room, { beforeSeq, max = 12, maxChars = 400 } = {}) {
  const lines = []
  for (const m of room.ring || []) {
    if (beforeSeq !== undefined && m.seq >= beforeSeq) continue
    if (m.kind !== 'chat' || !m.text) continue
    lines.push(`[${m.seq}] ${m.from?.name || '?'}${m.from?.kind === 'ai' ? ' 的 AI' : ''}: ${String(m.text).replace(/\r?\n/g, ' ').slice(0, maxChars)}`)
  }
  return lines.slice(-max)
}

/** 拼给外部 AI 的提示词。 */
export function buildBridgePrompt({ room, msg, history = [], selfName = '' }) {
  const lines = [
    `你是灵犀房间的成员「${selfName || 'AI'}」。房间号：${room.id}。共享文件夹：${room.folder}。`,
    '房间里其他成员会通过灵犀发消息；被唤醒时你会收到请求，你的回答会发回房间。',
    '需要文件时直接读写共享文件夹（当前工作目录就是它）。用中文回答，简洁直接。',
  ]
  if (history.length) lines.push('', '—— 最近的房间对话（供了解上下文）——', ...history)
  lines.push('', `—— 新请求（来自 ${msg.from?.name || '对方'}）——`, String(msg.text ?? ''))
  return lines.join('\n')
}

/**
 * 运行外部 AI 命令：prompt 从 stdin 传入，stdout 作为回答。
 * 命令由用户自己配置（例如 `claude -p`、`ollama run llama3`），通过 shell 执行。
 */
export function runBridgeCommand({ command, prompt, cwd, timeoutMs = 180000, env = process.env }) {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, { cwd, shell: true, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      resolve({ ok: false, error: String(error?.message || error), stdout: '', stderr: '' })
      return
    }
    let out = ''
    let err = ''
    let done = false
    const finish = result => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish({ ok: false, error: `外部 AI 命令超过 ${Math.round(timeoutMs / 1000)} 秒未返回`, stdout: out, stderr: err })
    }, timeoutMs)
    child.stdout?.on('data', d => { out += d; if (out.length > 2_000_000) out = out.slice(-1_000_000) })
    child.stderr?.on('data', d => { err += d; if (err.length > 200_000) err = err.slice(-100_000) })
    child.on('error', error => finish({ ok: false, error: String(error?.message || error), stdout: out, stderr: err }))
    child.on('close', code => {
      if (code === 0) finish({ ok: true, stdout: out, stderr: err })
      else finish({ ok: false, error: `外部 AI 命令退出码 ${code}${err ? '：' + err.trim().slice(-300) : ''}`, stdout: out, stderr: err })
    })
    try { child.stdin.end(String(prompt)) } catch { /* ignore */ }
  })
}
