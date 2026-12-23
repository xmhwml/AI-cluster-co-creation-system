/** DSH 插件自动更新：版本读取/回退、registry 与 tarball 两种安装方式的更新选择、经本机路由调用 pluginManager。 */
import http from 'node:http'
import nodeFs from 'node:fs'
import nodeOs from 'node:os'
import nodePath from 'node:path'
import { pathToFileURL } from 'node:url'

const { startAutoUpdate, applyBundleUpdate, fetchLatestRelease, compareVersions, releaseUrls } = await import(pathToFileURL('D:/插件/dsh-ai-room/lib/auto-update.js').href)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const check = (label, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : ' :: ' + (detail || ''))); if (!cond) process.exitCode = 1 }

check('compareVersions', compareVersions('1.10.0', '1.9.9') === 1 && compareVersions('2.0.0', '2.0.0') === 0 && compareVersions('1.8.0', '1.9.0') === -1)
check('releaseUrls are versioned', releaseUrls('1.9.0').tgz.includes('@v1.9.0/releases/dsh-ai-room-1.9.0.tgz') && releaseUrls('1.9.0').registry.includes('@v1.9.0/npm/'), JSON.stringify(releaseUrls('1.9.0')))

const tmp = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lx-dsh-auto-'))
let server = null
try {
  // latest.json 失败时回退到市场索引
  const fakeFetch = async url => {
    if (String(url).includes('latest.json')) throw new Error('cdn down')
    if (String(url).includes('market/index.json')) return { ok: true, json: async () => ({ plugins: [{ name: 'dsh-ai-room', versions: [{ version: '1.8.0' }, { version: '1.9.0', source: { registry: 'https://registry.example/npm/' } }] }] }) }
    return { ok: false, status: 404 }
  }
  const latest = await fetchLatestRelease({ fetchImpl: fakeFetch, latestUrls: ['http://fake/latest.json'], indexUrls: ['http://fake/market/index.json'] })
  check('fetchLatestRelease falls back to market index', latest.version === '1.9.0' && latest.registry === 'https://registry.example/npm/', JSON.stringify(latest))
  // @main/latest.json 缓存滞后返回旧版，而市场索引已经是新版：取更高的版本
  const staleFetch2 = async url => {
    if (String(url).includes('latest.json')) return { ok: true, json: async () => ({ version: '1.9.0', tgz: 'https://cdn.example/v1.9.0/dsh-ai-room-1.9.0.tgz', registry: 'https://registry.example/v1.9.0/' }) }
    if (String(url).includes('market/index.json')) return { ok: true, json: async () => ({ plugins: [{ name: 'dsh-ai-room', versions: [{ version: '1.9.0' }, { version: '1.10.0', source: { registry: 'https://registry.example/npm/' } }] }] }) }
    return { ok: false, status: 404 }
  }
  const newer = await fetchLatestRelease({ fetchImpl: staleFetch2, latestUrls: ['http://fake/latest.json'], indexUrls: ['http://fake/market/index.json'] })
  check('stale latest.json does not hide a newer market index version', newer.version === '1.10.0' && newer.tgz.includes('v1.10.0') && newer.registry === 'https://registry.example/npm/', JSON.stringify(newer))

  // registry 安装 → updateBundle
  const calls = []
  const pmRegistry = {
    listBundles: async () => [{ name: 'dsh-ai-room', source: 'dsh-ai-room@1.8.0', update: 'registry' }],
    updateBundle: async (...args) => { calls.push(['updateBundle', ...args]); return { application: 'applied' } },
  }
  const r1 = await applyBundleUpdate(pmRegistry, { version: '1.9.0', registry: 'https://registry.example/npm/' })
  check('registry install uses updateBundle with registry', r1.application === 'applied' && r1.target === 'registry' && calls[0]?.[0] === 'updateBundle' && calls[0]?.[2] === '1.9.0' && calls[0]?.[3]?.registry === 'https://registry.example/npm/', JSON.stringify(calls))

  // tarball 安装 → installBundle(versioned tgz, expected)
  const calls2 = []
  const pmTarball = {
    listBundles: async () => [{ name: 'dsh-ai-room', source: 'https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz' }],
    installBundle: async (...args) => { calls2.push(args); return { application: 'applied' } },
  }
  const r2 = await applyBundleUpdate(pmTarball, { version: '1.9.0', tgz: 'https://cdn.example/v1.9.0/dsh-ai-room-1.9.0.tgz' })
  check('tarball install uses installBundle with expected', r2.application === 'applied' && r2.target === 'tarball' && calls2[0]?.[0].includes('dsh-ai-room-1.9.0.tgz') && calls2[0]?.[1]?.expected?.version === '1.9.0', JSON.stringify(calls2))

  // link 开发安装 → 跳过
  const pmLink = { listBundles: async () => [{ name: 'dsh-ai-room', source: 'link:D:/插件/dsh-ai-room' }] }
  const r3 = await applyBundleUpdate(pmLink, { version: '1.9.0' })
  check('link dev install is skipped', r3.application === 'skipped' && r3.target === 'none', JSON.stringify(r3))
  const r4 = await applyBundleUpdate(null, { version: '1.9.0' })
  check('missing pluginManager is skipped', r4.application === 'skipped', JSON.stringify(r4))

  // 端到端：定时器 → 本机 HTTP 路由 → pluginManager（模拟 HMR 事务内的插件调用）
  let handler = null
  server = http.createServer((req, res) => { if (handler) handler(req, res); else { res.writeHead(404); res.end('not found') } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const webServer = { register(route) { handler = route.handler; return () => { handler = null } }, getOrigin: () => `http://127.0.0.1:${port}` }
  let updatedWith = null
  const pm = {
    listBundles: async () => [{ name: 'dsh-ai-room', source: 'dsh-ai-room@1.8.0', update: 'registry' }],
    updateBundle: async (name, version, opts) => { updatedWith = { name, version, opts }; return { application: 'applied' } },
  }
  const ctx = { get: key => (key === 'webServer' ? webServer : key === 'pluginManager' ? pm : undefined) }
  const fakeLatestFetch = async () => ({ ok: true, json: async () => ({ version: '1.9.0', tgz: 'http://fake/pkg.tgz', registry: 'http://fake/registry/' }) })
  const logs = []
  const dispose = startAutoUpdate(ctx, {
    log: { info: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push('WARN ' + a.join(' ')), error: () => {} },
    stateDir: tmp,
    currentVersion: '1.8.0',
    enabled: true,
    intervalMs: 3600000,
    firstDelayMs: 30,
    fetchImpl: fakeLatestFetch,
    latestUrls: ['http://fake/latest.json'],
    indexUrls: [],
  })
  await sleep(900)
  check('scheduled check triggers update through loopback route', updatedWith?.version === '1.9.0' && updatedWith?.opts?.registry === 'http://fake/registry/', JSON.stringify(updatedWith))
  const state = JSON.parse(nodeFs.readFileSync(nodePath.join(tmp, '.auto-update.json'), 'utf8'))
  check('state records applied update attempt', state.lastAttemptVersion === '1.9.0' && state.lastAttemptResult?.application === 'applied', JSON.stringify(state))
  check('auto-update log mentions new version', logs.join('\n').includes('发现新版本 v1.9.0'), logs.join('\n'))
  dispose()
  const state2 = JSON.parse(nodeFs.readFileSync(nodePath.join(tmp, '.auto-update.json'), 'utf8'))
  await sleep(200)
  check('disposed auto-update does not run again', JSON.stringify(state2) === JSON.stringify(state), 'state changed after dispose')
} catch (error) {
  console.error('TEST-FAIL', error?.stack || error)
  process.exitCode = 1
} finally {
  try { server?.close() } catch { /* ignore */ }
  await sleep(100)
  try { nodeFs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  if (!process.exitCode) console.log('RESULT: OK')
}
