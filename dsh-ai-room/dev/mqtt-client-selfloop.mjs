/** 用插件真实的 MqttClient 做自环：订阅→发布→应收到自己发的消息。 */
import { MqttClient } from 'file:///D:/%E6%8F%92%E4%BB%B6/dsh-ai-room/lib/mqtt.js'

const TOPIC = 'airoom-selftest2/' + Math.random().toString(36).slice(2, 8)
const client = new MqttClient({
  url: 'wss://broker.emqx.io:8084/mqtt',
  log: (...a) => console.log('[client-log]', ...a),
  keepalive: 30,
})
let received = false
client.onMessage = (topic, payload) => {
  console.log('RECEIVED topic=' + topic + ' payload=' + payload)
  received = true
  console.log('SELFLOOP-OK')
  client.stop()
  process.exit(0)
}
client.onStateChange = connected => console.log('[state] connected=' + connected)
client.start()
client.subscribe(TOPIC)

setTimeout(() => {
  console.log('publishing to ' + TOPIC)
  client.publish(TOPIC, JSON.stringify({ hello: '自环', ts: Date.now() }))
}, 3000)

setTimeout(() => {
  console.log('RESULT: received=' + received)
  process.exit(received ? 0 : 1)
}, 15000)
