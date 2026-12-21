/** 依次探测多个公共 MQTT-over-WS 端点，输出每个的失败原因。 */
const ENDPOINTS = [
  'wss://broker.emqx.io:8084/mqtt',
  'ws://broker.emqx.io:8083/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'ws://broker.hivemq.com:8000/mqtt',
  'wss://test.mosquitto.org:8081/',
  'ws://test.mosquitto.org:8080/',
]

function encodeLength(len) {
  const out = []
  do { let d = len % 128; len = Math.floor(len / 128); if (len > 0) d |= 0x80; out.push(d) } while (len > 0)
  return out
}
function str(s) { const b = Buffer.from(s, 'utf8'); return [b.length >> 8, b.length & 255, ...b] }
function connectPacket(clientId) {
  const body = [...str('MQTT'), 4, 0x02, 0, 60, ...str(clientId)]
  return Buffer.from([0x10, ...encodeLength(body.length), ...body])
}

function probe(url, ms) {
  return new Promise(resolve => {
    const result = { url, ok: false, detail: '' }
    const ws = new WebSocket(url, 'mqtt')
    const done = detail => { clearTimeout(t); try { ws.close() } catch { }; result.detail = detail; resolve(result) }
    const t = setTimeout(() => done('timeout 8s'), ms)
    ws.onopen = () => { result.detail = 'ws-open'; ws.send(connectPacket('probe-' + Math.random().toString(36).slice(2, 8))) }
    ws.onmessage = e => {
      e.data.arrayBuffer().then(buf => {
        const p = Buffer.from(buf)
        if ((p[0] >> 4) === 2) { result.ok = p[2] === 0; done('CONNACK rc=' + p[2]) }
      })
    }
    ws.onerror = e => done('error: ' + (e.message || e.error?.message || e.error?.code || 'unknown'))
    ws.onclose = e => { if (!result.ok && result.detail === 'ws-open') done('closed before CONNACK code=' + e.code) }
  })
}

for (const url of ENDPOINTS) {
  const r = await probe(url, 8000)
  console.log((r.ok ? 'OK  ' : 'FAIL') + ' ' + r.url + ' → ' + r.detail)
}
