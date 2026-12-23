/** 外部 AI 侧默认权限迁移：旧房间 wake none → all（一次性）；用户后来改回 none 不再被重置。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { createRuntime } = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/room-runtime.mjs').href)
let ok = 0, total = 0
const check = (label, cond, detail) => { total += 1; if (cond) ok += 1; console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))) }
const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-wake-'))
const roomId = 'WAKE123456'
try {
  const a = createRuntime({ root: tmp })
  a.createRoom({ roomId, password: '' })
  a.toggle(roomId, 'wake', 'none')
  a.stop()
  const marker = nodePath.join(tmp, '.wake-all-v180')
  if (nodeFs.existsSync(marker)) nodeFs.unlinkSync(marker)
  await new Promise(r => setTimeout(r, 300))
  const b = createRuntime({ root: tmp })
  check('old room wake=none migrated to all once', b.getRoom(roomId)?.toggles(b.config).wake === 'all', JSON.stringify(b.getRoom(roomId)?.toggles(b.config)))
  b.toggle(roomId, 'wake', 'none')
  b.stop()
  await new Promise(r => setTimeout(r, 300))
  const c = createRuntime({ root: tmp })
  check('user-selected wake=none is not overwritten after migration', c.getRoom(roomId)?.toggles(c.config).wake === 'none', JSON.stringify(c.getRoom(roomId)?.toggles(c.config)))
  check('migration marker written', nodeFs.existsSync(marker))
  c.stop()
} catch (error) {
  console.error('TEST-FAIL', error?.stack || error)
  process.exitCode = 1
} finally {
  await new Promise(r => setTimeout(r, 200))
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log(`RESULT: ${ok}/${total}`)
  if (process.exitCode || ok !== total) process.exitCode = 1
  process.exit(process.exitCode || 0)
}
