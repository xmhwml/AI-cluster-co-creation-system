/** 房间名与随机房号：命名/校验/默认名/占位名识别/旧数据补名/持久化。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { RoomHub, cleanRoomName, validateRoomName, isPlaceholderRoomTitle, nextDefaultRoomName } from '../lib/room-core.js'

let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
const logger = () => ({ info: () => {}, warn: () => {}, error: () => {} })
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-room-name-'))
try {
  check('cleanRoomName trims/collapses whitespace', cleanRoomName('  机械臂   一号  ') === '机械臂 一号', JSON.stringify(cleanRoomName('  机械臂   一号  ')))
  check('cleanRoomName limits to 60 unicode chars', [...cleanRoomName('房'.repeat(80))].length === 60)
  let emptyError = ''
  try { validateRoomName('   ') } catch (error) { emptyError = error.message }
  check('validateRoomName rejects empty', emptyError.includes('不能为空'), emptyError)
  let longError = ''
  try { validateRoomName('房'.repeat(61)) } catch (error) { longError = error.message }
  check('validateRoomName rejects > 60 chars', longError.includes('60'), longError)
  check('validateRoomName returns trimmed name', validateRoomName('  绘画  ') === '绘画')
  check('old id-as-name placeholders are recognized', isPlaceholderRoomTitle('灵犀 ROOMNAME12', 'ROOMNAME12') && isPlaceholderRoomTitle('房间 ROOMNAME12', 'ROOMNAME12') && isPlaceholderRoomTitle('', 'X') && !isPlaceholderRoomTitle('机械臂', 'ROOMNAME12'))
  check('default names avoid duplicates', nextDefaultRoomName([]) === '灵犀房间' && nextDefaultRoomName([{ name: '灵犀房间' }]) === '灵犀房间 2' && nextDefaultRoomName([{ name: '灵犀房间' }, { name: '灵犀房间 2' }]) === '灵犀房间 3')

  const hub = new RoomHub({ logger }, { roomsRoot: tmp })
  await hub.load()
  const room = hub.createRoom('ROOMNAME12', '机械臂', '')
  check('createRoom keeps separate name and random room id', room.id === 'ROOMNAME12' && room.name === '机械臂' && hub.roomView(room).name === '机械臂' && hub.roomView(room).roomId === 'ROOMNAME12', JSON.stringify(hub.roomView(room)))
  const unnamed = hub.createRoom('ROOMNAME34', '', '')
  const unnamed2 = hub.createRoom('ROOMNAME56', '', '')
  check('createRoom auto-names unnamed rooms uniquely', unnamed.name === '灵犀房间' && unnamed2.name === '灵犀房间 2', JSON.stringify({ a: unnamed.name, b: unnamed2.name }))

  // 旧数据：名字仍是「灵犀 <房号>」占位时，ensureRoomNames 补成可读名并记录改名时间。
  const legacy = hub.createRoom('ROOMNAME78', '旧房间', '')
  const oldTs = legacy.nameUpdatedAt
  legacy.name = '灵犀 ROOMNAME78'
  hub.save()
  hub.ensureRoomNames()
  check('ensureRoomNames replaces legacy placeholder with readable name', legacy.name !== '灵犀 ROOMNAME78' && legacy.name !== '' && legacy.nameUpdatedAt >= oldTs, JSON.stringify({ name: legacy.name, ts: legacy.nameUpdatedAt }))

  legacy.name = '机械臂'
  legacy.nameUpdatedAt = 2000
  hub.save()
  const reloaded = new RoomHub({ logger }, { roomsRoot: tmp })
  await reloaded.load()
  check('room name + nameUpdatedAt persist across restart', reloaded.getRoom('ROOMNAME12')?.name === '机械臂' && reloaded.getRoom('ROOMNAME78')?.name === '机械臂' && reloaded.getRoom('ROOMNAME78')?.nameUpdatedAt === 2000, JSON.stringify(reloaded.getRoom('ROOMNAME78')?.toMeta?.()))
} catch (error) {
  check('room-name test run', false, error.stack || String(error))
} finally {
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
}
console.log(`RESULT: ${ok}/${total}`)
if (ok !== total) process.exitCode = 1
