/**
 * MCP sampling 自动应答：当外部 MCP 客户端声明支持 sampling 时，收到命令唤醒消息后
 * 由服务器向客户端发 `sampling/createMessage` 请求，用客户端自己的模型生成回答并自动发回房间。
 * 客户端不支持 sampling 时静默跳过（消息仍可通过 room_messages 轮询获取）。
 *
 * @module ai-room/sampling-bridge
 */

import { bridgeHistory, buildBridgePrompt, isWokenMessage } from './bridge-core.js'

function extractText(result) {
  const content = result?.content
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    const text = content.filter(part => part && part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    return text.trim()
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text.trim()
  return ''
}

/**
 * @param {object} deps
 * @param {object} deps.runtime standalone runtime
 * @param {(message: object) => void} deps.write 向 MCP 客户端写一条 JSON-RPC 消息
 * @param {boolean} [deps.enabled]
 * @param {number} [deps.maxWaitMs]
 */
export function createSamplingBridge({ runtime, write, enabled = true, maxWaitMs = 180000 }) {
  let canSample = false
  let nextId = 100000
  const pending = new Map()
  const queue = []
  let busy = false

  function noteCapabilities(params) {
    canSample = !!params?.capabilities?.sampling
  }

  /** 处理客户端对服务器请求的响应；返回 true 表示已消费。 */
  function handleResponse(message) {
    if (!message || message.id === undefined || message.method !== undefined) return false
    if (message.result === undefined && message.error === undefined) return false
    const waiting = pending.get(message.id)
    if (!waiting) return false
    pending.delete(message.id)
    clearTimeout(waiting.timer)
    if (message.error) waiting.resolve({ ok: false, error: message.error.message || 'sampling 失败' })
    else waiting.resolve({ ok: true, result: message.result })
    return true
  }

  function requestSampling(prompt) {
    return new Promise(resolve => {
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve({ ok: false, error: '等待客户端 sampling 响应超时' })
      }, maxWaitMs)
      pending.set(id, { resolve, timer })
      write({
        jsonrpc: '2.0',
        id,
        method: 'sampling/createMessage',
        params: {
          messages: [{ role: 'user', content: { type: 'text', text: prompt } }],
          maxTokens: 2000,
        },
      })
    })
  }

  async function drain() {
    if (busy) return
    busy = true
    try {
      while (queue.length) {
        const { room, msg } = queue.shift()
        const prompt = buildBridgePrompt({
          room,
          msg,
          history: bridgeHistory(room, { beforeSeq: msg.seq }),
          selfName: runtime.displayName,
        })
        const res = await requestSampling(prompt)
        if (!res.ok) { console.error('[convergence-ai-room] sampling failed: ' + (res.error || 'unknown')); continue }
        const text = extractText(res.result)
        if (!text) { console.error('[convergence-ai-room] sampling returned empty text'); continue }
        try { runtime.send(room.id, text, 'chat', runtime.displayName, 'ai') } catch (error) { console.error('[convergence-ai-room] send sampling reply failed: ' + (error?.message || error)) }
      }
    } finally {
      busy = false
    }
  }

  /** 收到房间入站消息时调用；返回 true 表示已排队自动应答。 */
  function onRoomMessage(room, msg) {
    if (!enabled || !canSample) return false
    try {
      if (!isWokenMessage(room, runtime.config, msg, runtime.memberId)) return false
    } catch { return false }
    queue.push({ room, msg })
    drain().catch(error => console.error('[convergence-ai-room] sampling drain failed: ' + (error?.message || error)))
    return true
  }

  return {
    noteCapabilities,
    handleResponse,
    onRoomMessage,
    get canSample() { return canSample },
    get pendingCount() { return pending.size },
    get queueLength() { return queue.length },
  }
}
