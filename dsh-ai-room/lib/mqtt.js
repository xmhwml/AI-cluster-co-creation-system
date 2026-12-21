/** Minimal MQTT 3.1.1 client over plain TCP (QoS 0 + QoS 1 publish with PUBACK/retry), no dependencies — used inside the Electron main process where WebSocket inbound proved unreliable. Payloads are end-to-end encrypted by the relay layer. @module */

import nodeCrypto from 'node:crypto'
import nodeNet from 'node:net'

function encodeLength(len) {
  const out = []
  do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 0x80; out.push(d) } while (len > 0)
  return out
}
function str(s) { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]) }
function packet(type, flags, body) { return Buffer.concat([Buffer.from([type << 4 | flags, ...encodeLength(body.length)]), body]) }

/**
 * One broker connection over TCP: connect, subscribe, publish qos0, ping, reconnect with backoff.
 * TCP streams may coalesce/split packets, so a buffered frame parser feeds handle().
 */
export class MqttClient {
  constructor({ host, port, onMessage, log = () => {}, keepalive = 60 }) {
    this.host = host
    this.port = port
    this.onMessage = onMessage
    this.log = log
    this.keepalive = keepalive
    this.subscriptions = new Set()
    this.stopped = false
    this.socket = null
    this.backoffMs = 1000
    this.pingTimer = null
    this.retryTimer = null
    this.connected = false
    this.buffer = Buffer.alloc(0)
    this.onStateChange = null
    /** 断线期间待发消息：CONNACK 后补发（QoS0 无重传，插件重载/断网窗口不丢）。 */
    this.outbox = []
    /** QoS1 待确认发布：packetId → {topic, text, tries, timer}；PUBACK 前定时重传（dup=1）。 */
    this.pendingAck = new Map()
    this.nextPacketId = 1
  }

  start() {
    this.stopped = false
    this.dial()
  }

  stop() {
    this.stopped = true
    for (const entry of this.pendingAck?.values?.() ?? []) { if (entry.timer) clearTimeout(entry.timer) }
    this.pendingAck?.clear?.()
    this.clearTimers()
    try { this.socket?.destroy() } catch { /* gone */ }
    this.socket = null
    this.connected = false
    this.reportState()
  }

  subscribe(topic) {
    if (this.subscriptions.has(topic)) return
    this.subscriptions.add(topic)
    if (this.connected) this.sendSubscribe(topic)
  }

  publish(topic, text, qos = 0) {
    if (!this.connected) {
      if (this.outbox.length < 200) this.outbox.push([topic, text, qos > 0 ? 1 : 0])
      return false
    }
    if (qos > 0) return this.publishQos1(topic, text, false)
    this.send(packet(3, 0, Buffer.concat([str(topic), Buffer.from(text, 'utf8')])))
    return true
  }

  /** QoS1 publish: packet id + PUBACK tracking; retry with dup after 5s, up to 3 retries. */
  publishQos1(topic, text, dup, existingId) {
    let pid = existingId
    if (!pid) {
      pid = this.nextPacketId
      let guard = 0
      while (this.pendingAck.has(pid) && guard < 65535) { pid = (pid % 65535) + 1; guard += 1 }
      if (this.pendingAck.has(pid)) return false // table full: drop (should never happen)
      this.nextPacketId = (pid % 65535) + 1
    }
    const body = Buffer.concat([str(topic), Buffer.from([pid >> 8, pid & 255]), Buffer.from(text, 'utf8')])
    this.send(packet(3, (dup ? 0x08 : 0) | 0x02, body))
    if (!existingId) {
      const entry = { topic, text, tries: 0, timer: null }
      entry.timer = setTimeout(() => this.retryQos1(pid), 5000)
      this.pendingAck.set(pid, entry)
    }
    return true
  }

  retryQos1(pid) {
    const entry = this.pendingAck.get(pid)
    if (!entry || this.stopped) return
    // 断线期间暂停计数：重连后 CONNACK 会统一重发（不在这里消耗 tries）。
    if (!this.connected) { entry.timer = setTimeout(() => this.retryQos1(pid), 5000); return }
    entry.tries += 1
    if (entry.tries > 3) {
      this.log('relay QoS1 publish gave up pid=' + pid + ' tries=' + entry.tries)
      this.pendingAck.delete(pid)
      return
    }
    this.publishQos1(entry.topic, entry.text, true, pid)
    entry.timer = setTimeout(() => this.retryQos1(pid), 5000)
  }

  send(frame) {
    if (this.socket && !this.socket.destroyed) this.socket.write(frame)
  }

  sendSubscribe(topic) {
    const id = 1 + (nodeCrypto.randomInt(0x7fff))
    const body = Buffer.concat([Buffer.from([id >> 8, id & 255]), str(topic), Buffer.from([0])])
    this.send(packet(8, 2, body))
  }

  dial() {
    if (this.stopped) return
    try { this.socket?.destroy() } catch { /* gone */ }
    this.buffer = Buffer.alloc(0)
    const socket = nodeNet.createConnection({ host: this.host, port: this.port })
    this.socket = socket
    socket.setNoDelay(true)
    socket.on('connect', () => {
      const body = Buffer.concat([str('MQTT'), Buffer.from([4, 0x02, 0, this.keepalive]), str('air-' + nodeCrypto.randomBytes(6).toString('hex'))])
      this.send(packet(1, 0, body))
    })
    socket.on('data', chunk => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.drain()
    })
    socket.on('error', error => { this.log('relay socket error', error?.message || error) })
    socket.on('close', () => {
      this.connected = false
      this.reportState()
      this.clearTimers()
      if (!this.stopped) this.retry(new Error('connection closed'))
    })
  }

  /** Extract every complete MQTT frame from the stream buffer. */
  drain() {
    for (;;) {
      if (this.buffer.length < 2) return
      const first = this.buffer[0]
      const type = first >> 4
      const flags = first & 0x0f
      let len = 0
      let mul = 1
      let headerEnd = 1
      for (;;) {
        if (headerEnd >= this.buffer.length) return // remaining-length bytes incomplete
        const d = this.buffer[headerEnd]
        len += (d & 127) * mul
        headerEnd += 1
        if (!(d & 128)) break
        mul *= 128
        if (headerEnd > 4) return
      }
      if (this.buffer.length < headerEnd + len) return
      const body = this.buffer.subarray(headerEnd, headerEnd + len)
      this.buffer = this.buffer.subarray(headerEnd + len)
      this.handle(type, body, flags)
    }
  }

  handle(type, body, flags = 0) {
    if (type === 2) { // CONNACK
      if (body[1] !== 0) { this.log('relay CONNACK refused rc=' + body[1]); this.retry(new Error('CONNACK rc=' + body[1])); return }
      this.connected = true
      this.backoffMs = 1000
      this.reportState()
      for (const topic of this.subscriptions) this.sendSubscribe(topic)
      const queued = this.outbox
      this.outbox = []
      for (const [topic, text, qos] of queued) this.publish(topic, text, qos === 1 ? 1 : 0)
      for (const [pid, entry] of this.pendingAck) { entry.tries = 0; try { this.publishQos1(entry.topic, entry.text, true, pid) } catch { /* retry later */ } }
      this.pingTimer = setInterval(() => { try { this.send(packet(12, 0, Buffer.alloc(0))) } catch { /* closing */ } }, (this.keepalive - 10) * 1000)
    } else if (type === 3) { // PUBLISH: body = [topicLenHi, topicLenLo, topic..., (packetId if qos>0), payload...]
      const qos = (flags >> 1) & 0x03
      const tlen = (body[0] << 8) | body[1]
      const topic = body.slice(2, 2 + tlen).toString('utf8')
      let pos = 2 + tlen
      if (qos > 0) {
        const packetId = (body[pos] << 8) | body[pos + 1]
        pos += 2
        if (qos === 1) this.send(packet(4, 0, Buffer.from([packetId >> 8, packetId & 255])))
        // qos 2 未使用（订阅始终 QoS0），收到也按内容处理，不做完整四步握手
      }
      const payload = body.slice(pos).toString('utf8')
      try { this.onMessage(topic, payload) } catch (error) { this.log('relay handler error', error?.message || error) }
    } else if (type === 4) { // PUBACK
      const packetId = (body[0] << 8) | body[1]
      const entry = this.pendingAck.get(packetId)
      if (entry) {
        if (entry.timer) clearTimeout(entry.timer)
        this.pendingAck.delete(packetId)
      }
    }
  }


  retry(error) {
    if (this.stopped) return
    this.log('relay retry in ' + this.backoffMs + 'ms:', error?.message || error)
    this.clearTimers()
    this.retryTimer = setTimeout(() => { this.backoffMs = Math.min(this.backoffMs * 2, 60000); this.dial() }, this.backoffMs)
  }

  clearTimers() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
  }

  reportState() { if (this.onStateChange) try { this.onStateChange(this.connected) } catch { /* handler gone */ } }
}
