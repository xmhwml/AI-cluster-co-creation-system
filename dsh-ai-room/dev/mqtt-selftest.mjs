/** MQTT 3.1.1 over WebSocket 最小验证：连公共 broker，订阅并发布，等环回。QoS0。 */
const URL = process.argv[2] || 'wss://broker.emqx.io:8084/mqtt'
const TOPIC = 'airoom-selftest/' + Math.random().toString(36).slice(2, 8)

function encodeLength(len) {
  const out = []
  do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 0x80; out.push(d) } while (len > 0)
  return out
}
function str(s) { const b = Buffer.from(s, 'utf8'); return [b.length >> 8, b.length & 255, ...b] }
function packet(type, flags, body) { return Buffer.from([type << 4 | flags, ...encodeLength(body.length), ...body]) }

function connect(clientId) {
  const payload = []
  payload.push(...str('MQTT'), 4, 0x02, 0, 60) // name, level, clean session, keepalive 60s
  payload.push(...str(clientId))
  return packet(1, 0, Uint8Array.from(payload))
}
function subscribe(topic, id) {
  const body = [...[id >> 8, id & 255], ...str(topic), 0]
  return packet(8, 2, Uint8Array.from(body))
}
function publish(topic, text) {
  const body = [...str(topic), ...Buffer.from(text, 'utf8')]
  return packet(3, 0, Uint8Array.from(body))
}

let stage = 'connecting'
const ws = new WebSocket(URL, 'mqtt')
const timer = setTimeout(() => { console.log('TIMEOUT at stage:', stage); process.exit(1) }, 20000)

ws.onopen = () => {
  stage = 'ws-open → sending CONNECT'
  ws.send(connect('air-selftest-' + Math.random().toString(36).slice(2, 8)))
}
ws.onmessage = event => {
  event.data.arrayBuffer().then(buf => {
    const p = Buffer.from(buf)
    const type = p[0] >> 4
    if (type === 2) { // CONNACK
      console.log('CONNACK ok, sessionPresent=' + (p[1] & 1) + ' rc=' + p[2])
      stage = 'subscribing ' + TOPIC
      ws.send(subscribe(TOPIC, 1))
    } else if (type === 9) { // SUBACK
      console.log('SUBACK ok')
      stage = 'publishing'
      const text = JSON.stringify({ hello: '自该测试', ts: Date.now() })
      ws.send(publish(TOPIC, text))
      console.log('PUBLISHED:', text)
    } else if (type === 3) { // PUBLISH
      let i = 1, len = 0, mul = 1
      for (;;) { const d = p[i++]; len += (d & 127) * mul; if (!(d & 128)) break; mul *= 128 }
      const tlen = (p[i] << 8) | p[i + 1]
      const topic = p.slice(i + 2, i + 2 + tlen).toString('utf8')
      const payload = p.slice(i + 2 + tlen).toString('utf8')
      console.log('RECEIVED topic=' + topic + ' payload=' + payload)
      console.log('LOOPBACK-OK')
      clearTimeout(timer)
      ws.close()
      process.exit(0)
    } else if (type === 13) { // PINGRESP
      console.log('PINGRESP')
    } else {
      console.log('packet type=' + type)
    }
  })
}
ws.onerror = e => { console.log('WS-ERROR', e?.message || e); process.exit(1) }
ws.onclose = () => { if (stage !== 'done') console.log('WS-CLOSED at stage:', stage) }
