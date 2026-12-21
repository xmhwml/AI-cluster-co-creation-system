/** 公网中继传输：共享一条 MQTT/WSS 连接，房载荷 AES-256-GCM 加密；与直连互补，消息按 id 去重。@module */

import { deriveRoomKey, relayTopic, seal, open } from './crypto.js'
import { MqttClient } from './mqtt.js'

/** Shared relay for every room; one broker connection, per-room subscriptions. */
export class Relay {
  constructor(ctx, hub, config) {
    this.ctx = ctx
    this.hub = hub
    this.config = config
    /** reqId → {resolve, timer}. */
    this.pending = new Map()
    this.topics = new Map() // topicBase → roomId
    this.log = ctx.logger?.('ai-room') ?? { info: () => {}, warn: () => {}, error: () => {} }
  }

  start() {
    this.client = new MqttClient({
      host: this.config.relayHost,
      port: this.config.relayPort,
      log: (...a) => this.log.warn(...a),
      onMessage: (topic, payload) => this.receive(topic, payload),
    })
    this.client.onStateChange = connected => {
      for (const roomId of this.topics.values()) {
        const room = this.hub.getRoom(roomId)
        if (room) { room.relayConnected = connected; room.setMemberState('__relay', { relay: connected }) }
      }
    }
    this.client.start()
  }

  /** Subscribe one room on the shared connection (idempotent). */
  joinRoom(room) {
    const base = relayTopic(room.id)
    this.topics.set(base, room.id)
    room.relayConnected = this.client.connected
    room.setMemberState('__relay', { relay: room.relayConnected })
    this.client.subscribe(base + '/b')
    this.client.subscribe(base + '/' + this.hub.memberId)
  }

  leaveRoom(room) {
    const base = relayTopic(room.id)
    this.topics.delete(base)
    // MQTT clean session 重连后订阅自动清空；这里仅需丢弃映射。
  }

  publish(room, targetMemberId, inner, qos = 1) {
    const base = relayTopic(room.id)
    const topic = base + '/' + (targetMemberId || 'b')
    const envelope = { f: this.hub.memberId, ...seal(this.hub.keyBytesOf(room), inner) }
    // QoS1：控制消息（审批/踢人/历史）与聊天都走 PUBACK+超时重传，重传重复由消息 id 去重兜底。
    return this.client.publish(topic, JSON.stringify(envelope), qos > 0 ? 1 : 0)
  }

  broadcast(room, stored) { return this.publish(room, null, { kind: 'msg', msg: stored }) }

  /** One request/response round trip over the relay; rejects on timeout. */
  request(room, targetMemberId, payload, timeoutMs = 30000) {
    const reqId = 'req-' + Math.random().toString(36).slice(2, 10)
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(reqId); reject(new Error('对端未响应（超时）')) }, timeoutMs)
      this.pending.set(reqId, { resolve, timer })
    })
    this.publish(room, targetMemberId, { kind: 'peer-req', reqId, replyTo: this.hub.memberId, req: payload })
    return promise
  }

  receive(topic, text) {
    let envelope
    try { envelope = JSON.parse(text) } catch { return }
    const parts = topic.split('/')
    if (parts.length !== 3 || parts[0] !== 'airoom') return
    const room = this.hub.getRoom(this.topics.get(parts[0] + '/' + parts[1]) || '')
    if (!room) return
    const inner = open(this.hub.keyBytesOf(room), envelope)
    if (!inner) return // wrong key or damaged payload: ignore silently
    if (inner.kind === 'msg' && inner.msg) {
      this.handlers?.onRemoteMsg(room, inner.msg, envelope.f)
      return
    }
    if (inner.kind === 'peer-req') {
      this.handlers?.onPeerRequest(room, envelope.f, inner, (res) => {
        this.publish(room, inner.replyTo, { kind: 'peer-resp', reqId: inner.reqId, res })
      })
      return
    }
    if (inner.kind === 'peer-resp' && this.pending.has(inner.reqId)) {
      const entry = this.pending.get(inner.reqId)
      this.pending.delete(inner.reqId)
      clearTimeout(entry.timer)
      entry.resolve(inner.res)
      return
    }
    if (inner.kind === 'state' && inner.state) {
      this.handlers?.onMemberState(room, envelope.f, inner.state)
    }
  }

  dispose() { this.client?.stop() }
}
