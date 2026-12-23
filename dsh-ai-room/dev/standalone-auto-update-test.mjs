/** 外部 AI 侧（standalone）自动更新：版本检查、下载解包、替换安装目录、开发目录跳过、节流。 */
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import nodeZlib from 'node:zlib'
import { pathToFileURL } from 'node:url'

const mod = await import(pathToFileURL('D:/插件/dsh-ai-room/standalone/auto-update.mjs').href)
const { compareVersions, readTarGz, checkAndUpdate, shouldAutoUpdate, fetchLatestRelease, autoUpdateOnStart } = mod
const check = (label, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))); if (!cond) process.exitCode = 1 }

function makeTarGz(files) {
  const blocks = []
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100, 'utf8')
    header.write('0000644\0', 100, 8, 'ascii')
    header.write('0000000\0', 108, 8, 'ascii')
    header.write('0000000\0', 116, 8, 'ascii')
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
    header.write('00000000000\0', 136, 12, 'ascii')
    header.write('        ', 148, 8, 'ascii')
    header.write('0', 156, 1, 'ascii')
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i += 1) sum += header[i]
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return nodeZlib.gzipSync(Buffer.concat(blocks))
}

check('compareVersions', compareVersions('1.10.0', '1.9.9') === 1 && compareVersions('1.9.0', '1.9.0') === 0 && compareVersions('1.8.0', '1.9.0') === -1)

const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-auto-update-'))
try {
  const tgz = makeTarGz({
    'package/package.json': JSON.stringify({ name: 'dsh-ai-room', version: '2.0.0', type: 'module' }),
    'package/index.js': 'export const v = 2\n',
    'package/standalone/panel.mjs': '// panel 2\n',
    'package/lib/new-file.js': '// new\n',
  })
  const entries = readTarGz(tgz)
  check('readTarGz extracts package files', entries.has('package/package.json') && entries.has('package/lib/new-file.js') && entries.get('package/index.js').data.toString() === 'export const v = 2\n')

  // 旧安装目录
  const root = nodePath.join(tmp, 'dsh-ai-room')
  nodeFs.mkdirSync(nodePath.join(root, 'standalone'), { recursive: true })
  nodeFs.writeFileSync(nodePath.join(root, 'package.json'), JSON.stringify({ name: 'dsh-ai-room', version: '1.0.0', type: 'module' }))
  nodeFs.writeFileSync(nodePath.join(root, 'index.js'), 'export const v = 1\n')
  nodeFs.writeFileSync(nodePath.join(root, 'old-only.txt'), 'old')
  let fetched = []
  const fetchImpl = async url => {
    fetched.push(url)
    if (String(url).endsWith('latest.json')) return { ok: true, json: async () => ({ version: '2.0.0', tgz: 'http://fake/pkg.tgz' }) }
    if (String(url) === 'http://fake/pkg.tgz') return { ok: true, arrayBuffer: async () => tgz.buffer.slice(tgz.byteOffset, tgz.byteOffset + tgz.byteLength) }
    return { ok: false, status: 404 }
  }
  const logs = []
  const result = await checkAndUpdate({ root, force: true, skipDevCheck: true, fetchImpl, latestUrls: ['http://fake/latest.json'], indexUrls: [], intervalMs: 0, log: m => logs.push(m) })
  check('checkAndUpdate applies new version', result.updated === true && result.from === '1.0.0' && result.to === '2.0.0', JSON.stringify(result))
  const pkgNow = JSON.parse(nodeFs.readFileSync(nodePath.join(root, 'package.json'), 'utf8'))
  check('installed dir replaced with new version', pkgNow.version === '2.0.0' && nodeFs.existsSync(nodePath.join(root, 'lib', 'new-file.js')) && !nodeFs.existsSync(nodePath.join(root, 'old-only.txt')), JSON.stringify(pkgNow))
  const st = JSON.parse(nodeFs.readFileSync(nodePath.join(tmp, '.auto-update.json'), 'utf8'))
  check('state file records update', st.updatedTo === '2.0.0' && st.lastCheck > 0, JSON.stringify(st))
  const second = await checkAndUpdate({ root, force: false, skipDevCheck: true, fetchImpl, latestUrls: ['http://fake/latest.json'], indexUrls: [], intervalMs: 3600000 })
  check('second check is throttled', second.skipped === 'throttled', JSON.stringify(second))
  check('update log mentions new version', logs.join('').includes('已自动更新到 v2.0.0'), logs.join('|'))

  // 开发目录（有 .git）跳过
  const devRoot = nodePath.join(tmp, 'dev', 'dsh-ai-room')
  nodeFs.mkdirSync(nodePath.join(devRoot, '.git'), { recursive: true })
  nodeFs.writeFileSync(nodePath.join(devRoot, 'package.json'), JSON.stringify({ name: 'dsh-ai-room', version: '1.0.0' }))
  check('shouldAutoUpdate skips .git checkout', shouldAutoUpdate(devRoot, {}) === false)
  check('shouldAutoUpdate skips lingxi-dist', shouldAutoUpdate('X:/工作区/lingxi-dist/dsh-ai-room', {}) === false)
  check('shouldAutoUpdate allows installed dir', shouldAutoUpdate(root, {}) === true)
  check('LINGXI_AUTO_UPDATE=0 disables', shouldAutoUpdate(root, { LINGXI_AUTO_UPDATE: '0' }) === false)
  fetched = []
  const devRes = await checkAndUpdate({ root: devRoot, force: true, fetchImpl, latestUrls: ['http://fake/latest.json'], indexUrls: [], log: () => {} })
  check('dev checkout is not updated', devRes.skipped === 'dev-or-disabled' && fetched.length === 0, JSON.stringify(devRes))
  const startRes = await autoUpdateOnStart({ root: devRoot, fetchImpl, latestUrls: ['http://fake/latest.json'], indexUrls: [] })
  check('autoUpdateOnStart skips dev checkout', startRes.skipped === 'dev-or-disabled', JSON.stringify(startRes))

  // latest.json 读取失败回退市场索引
  const fallbackFetch = async url => {
    if (String(url).includes('latest.json')) throw new Error('cdn down')
    if (String(url).includes('market/index.json')) return { ok: true, json: async () => ({ plugins: [{ name: 'dsh-ai-room', versions: [{ version: '1.8.0' }, { version: '1.9.0' }] }] }) }
    return { ok: false, status: 404 }
  }
  const latest = await fetchLatestRelease({ fetchImpl: fallbackFetch, latestUrls: ['http://fake/latest.json'], indexUrls: ['http://fake/market/index.json'] })
  check('fetchLatestRelease falls back to market index', latest.version === '1.9.0' && latest.tgz.includes('v1.9.0'), JSON.stringify(latest))
  // @main/latest.json 缓存滞后返回旧版，而市场索引已经是新版：取更高的版本
  const staleLatestFetch = async url => {
    if (String(url).includes('latest.json')) return { ok: true, json: async () => ({ version: '1.9.0' }) }
    if (String(url).includes('market/index.json')) return { ok: true, json: async () => ({ plugins: [{ name: 'dsh-ai-room', versions: [{ version: '1.9.0' }, { version: '1.10.0' }] }] }) }
    return { ok: false, status: 404 }
  }
  const newer = await fetchLatestRelease({ fetchImpl: staleLatestFetch, latestUrls: ['http://fake/latest.json'], indexUrls: ['http://fake/market/index.json'] })
  check('stale latest.json does not hide a newer market index version', newer.version === '1.10.0' && newer.tgz.includes('v1.10.0'), JSON.stringify(newer))
} catch (error) {
  console.error('TEST-FAIL', error?.stack || error)
  process.exitCode = 1
} finally {
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log('RESULT: OK')
}
