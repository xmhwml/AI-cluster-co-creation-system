/** QoS1 自环测试：连 broker.emqx.io:1883，用 MqttClient 发 QoS1，验证「收到 PUBACK（pendingAck 清零）+ 订阅端收到消息」。 */
import nodeCrypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const { MqttClient } = await import('file:///D:/插件/dsh-ai-room/lib/mqtt.js')

const topic = 'lingxi-test/qos1/' + nodeCrypto.randomBytes(4).toString('hex')
const received = []
const logs = []
const client = new MqttClient({
  host: 'broker.emqx.io', port: 1883,
  log: (...a) => { logs.push(a.join(' ')); console.log('[log]', ...a) },
  onMessage: (t, payload) => { received.push({ t, payload }) },
})
client.start()

let ok = 0
const check = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (cond) ok += 1 }

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('connect timeout')), 20000)
  const wait = () => {
    if (client.connected) { clearTimeout(timer); resolve() }
    else setTimeout(wait, 200)
  }
  wait()
})

client.subscribe(topic)
await new Promise(r => setTimeout(r, 800))

const published = client.publish(topic, 'qos1-hello-' + Date.now(), 1)
check('publish returned true (QoS1)', published === true)
check('pendingAck has 1 entry right after publish', client.pendingAck.size === 1)

// 等 PUBACK + 回环消息
await new Promise(r => setTimeout(r, 3000))
check('PUBACK cleared pendingAck (within 3s)', client.pendingAck.size === 0)
check('subscriber received the QoS1 message', received.some(m => m.t === topic && String(m.payload).startsWith('qos1-hello-')))
check('connected still true', client.connected === true)

client.stop()
console.log(`RESULT: ${ok}/5`)
process.exit(ok === 5 ? 0 : 1)
