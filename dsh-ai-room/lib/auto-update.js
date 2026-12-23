/**
 * 灵犀（dsh-ai-room）DSH 插件自动更新。
 *
 * 检查发布在 GitHub / jsDelivr 上的最新版本；如果有新版，用 DSH 官方 pluginManager
 * 安装（registry 安装走 updateBundle，tarball 安装走 installBundle）。开发用 link:
 * 安装（本机开发目录）不自动替换，避免把开发源码覆盖成线上版本。
 *
 * 注意：插件的 apply() 运行在 DSH HMR 事务的 AsyncLocalStorage 上下文里，直接调用
 * pluginManager 的安装/更新操作会被 HMR 判为 "HMR transactions cannot be nested"。
 * 所以这里把真正的更新放进一个由 Host webServer 承载的匿名本机路由（带随机密钥），
 * 由它在根上下文里调用 pluginManager；定时器只负责检查版本并自请求该路由。
 * @module
 */

import nodeCrypto from 'node:crypto'
import nodeFs from 'node:fs'
import nodePath from 'node:path'

const REPO_SLUG = 'xmhwml/AI-cluster-co-creation-system'
const LATEST_URLS = [
  `https://cdn.jsdelivr.net/gh/${REPO_SLUG}@main/releases/latest.json`,
  `https://xmhwml.github.io/AI-cluster-co-creation-system/releases/latest.json`,
]
const INDEX_URLS = [
  `https://cdn.jsdelivr.net/gh/${REPO_SLUG}@main/dsh-ai-room/market/index.json`,
  `https://xmhwml.github.io/AI-cluster-co-creation-system/dsh-ai-room/market/index.json`,
]

/** 比较 x.y.z 版本（忽略预发布后缀），a>b 返回 1。 */
export function compareVersions(a, b) {
  const parse = v => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

/** 某个版本发布物的固定 URL（@v<version> 版本化链接，不受 @main 缓存影响）。 */
export function releaseUrls(version) {
  const base = `https://cdn.jsdelivr.net/gh/${REPO_SLUG}@v${version}`
  return {
    tgz: `${base}/releases/dsh-ai-room-${version}.tgz`,
    zip: `${base}/releases/dsh-ai-room-${version}.zip`,
    registry: `${base}/npm/`,
    githubTgz: `https://github.com/${REPO_SLUG}/releases/download/v${version}/dsh-ai-room-${version}.tgz`,
  }
}

async function fetchJson(fetchImpl, url, timeoutMs) {
  const res = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return await res.json()
}

/**
 * 读取最新发布信息：同时查 releases/latest.json 与插件市场索引，取版本号最高的一个。
 * 这样单个 CDN 路径缓存滞后（例如 @main/latest.json 还是旧版本）时也能发现新版本。
 */
export async function fetchLatestRelease(options = {}) {
  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = options.timeoutMs || 8000
  const errors = []
  const tasks = []
  for (const url of options.latestUrls || LATEST_URLS) {
    tasks.push((async () => {
      const data = await fetchJson(fetchImpl, url, timeoutMs)
      if (!data || typeof data.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version)) throw new Error(`${url}: 缺少 version`)
      const fallback = releaseUrls(data.version)
      return {
        version: data.version,
        tgz: typeof data.tgz === 'string' && data.tgz ? data.tgz : fallback.tgz,
        zip: typeof data.zip === 'string' && data.zip ? data.zip : fallback.zip,
        registry: typeof data.registry === 'string' && data.registry ? data.registry : fallback.registry,
        source: url,
      }
    })().catch(error => { errors.push(error?.message || String(error)); return null }))
  }
  for (const url of options.indexUrls || INDEX_URLS) {
    tasks.push((async () => {
      const data = await fetchJson(fetchImpl, url, timeoutMs)
      const plugin = (data?.plugins || []).find(p => p && p.name === 'dsh-ai-room')
      const versions = (plugin?.versions || []).map(v => v && v.version).filter(v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v))
      versions.sort(compareVersions)
      const version = versions[versions.length - 1]
      if (!version) throw new Error(`${url}: 索引里没有版本`)
      const entry = (plugin.versions || []).find(v => v.version === version) || {}
      const fallback = releaseUrls(version)
      return {
        version,
        tgz: fallback.tgz,
        zip: fallback.zip,
        registry: (entry.source && typeof entry.source.registry === 'string' && entry.source.registry) || fallback.registry,
        source: url,
      }
    })().catch(error => { errors.push(error?.message || String(error)); return null }))
  }
  const candidates = (await Promise.all(tasks)).filter(Boolean)
  if (!candidates.length) throw new Error('无法获取灵犀最新版本：' + errors.join('; '))
  candidates.sort((a, b) => compareVersions(a.version, b.version))
  return candidates[candidates.length - 1]
}

function summarizeResult(result) {
  if (!result || typeof result !== 'object') return { value: String(result) }
  const out = {}
  for (const key of ['application', 'stage', 'changed', 'enabled', 'version', 'reason']) {
    if (result[key] !== undefined) out[key] = result[key]
  }
  if (result.error) out.error = { code: result.error.code, diagnostic: result.error.diagnostic, message: result.error.message }
  return out
}

/**
 * 用官方 pluginManager 把一个新版本装上：
 * - registry 安装 → updateBundle(name, version, { registry })
 * - tarball URL 安装 → installBundle(最新 tgz, { expected })
 * - link/file 开发安装 → 跳过（不覆盖开发源码）
 * 必须在非 HMR 事务上下文（本机路由 handler）里调用。
 */
export async function applyBundleUpdate(pm, latest, options = {}) {
  const name = 'dsh-ai-room'
  const version = latest.version
  if (!pm || typeof pm.listBundles !== 'function') return { application: 'skipped', reason: 'plugin-manager-unavailable' }
  const bundles = await pm.listBundles({ names: [name] })
  const bundle = Array.isArray(bundles) ? bundles.find(b => b && b.name === name) : null
  const source = typeof bundle?.source === 'string' ? bundle.source : ''
  const urls = releaseUrls(version)
  const requestId = 'ai-room-auto-' + Date.now()
  if (bundle?.update === 'registry') {
    const result = await pm.updateBundle(name, version, { registry: latest.registry || urls.registry, requestId })
    return { ...result, target: 'registry' }
  }
  if (/^https?:\/\//i.test(source)) {
    const result = await pm.installBundle(latest.tgz || urls.tgz, { expected: { name, version }, requestId })
    return { ...result, target: 'tarball' }
  }
  return {
    application: 'skipped',
    target: 'none',
    reason: source ? `仅支持自动更新的安装方式（当前：${source.split(':')[0]}）` : '未找到已安装的 dsh-ai-room',
  }
}

function readJson(file) {
  try { return JSON.parse(nodeFs.readFileSync(file, 'utf8')) || {} } catch { return {} }
}

function writeJson(file, value) {
  try {
    nodeFs.mkdirSync(nodePath.dirname(file), { recursive: true })
    nodeFs.writeFileSync(file + '.' + process.pid + '.tmp', JSON.stringify(value, null, 2))
    nodeFs.renameSync(file + '.' + process.pid + '.tmp', file)
  } catch { /* best effort */ }
}

function currentPluginVersion() {
  try { return JSON.parse(nodeFs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0' } catch { return '0.0.0' }
}

/**
 * 启动自动更新检查。
 * @param {object} ctx Cordis 上下文（需要 webServer 与 pluginManager 服务）。
 * @param {{ log?: object, stateDir?: string, enabled?: boolean, currentVersion?: string,
 *   intervalMs?: number, firstDelayMs?: number, fetchImpl?: Function, latestUrls?: string[],
 *   indexUrls?: string[], timeoutMs?: number }} options
 * @returns {() => void} 释放函数（关闭路由与定时器）
 */
export function startAutoUpdate(ctx, options = {}) {
  const log = options.log || { info() {}, warn() {}, error() {} }
  if (options.enabled === false) return () => {}
  const currentVersion = options.currentVersion || currentPluginVersion()
  const stateDir = options.stateDir || process.env.USERPROFILE || process.env.HOME || '.'
  const statePath = nodePath.join(stateDir, '.auto-update.json')
  const intervalMs = options.intervalMs || 6 * 3600 * 1000
  const firstDelayMs = options.firstDelayMs !== undefined ? options.firstDelayMs : 15000
  const fetchImpl = options.fetchImpl || fetch
  const webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : ctx.webServer
  const state = { running: false, disposed: false }

  const readState = () => readJson(statePath)
  const writeState = value => writeJson(statePath, value)

  async function applyFromRoute(version) {
    const pm = typeof ctx.get === 'function' ? ctx.get('pluginManager') : ctx.pluginManager
    const latest = readState().latest || {}
    const info = {
      version,
      tgz: latest.tgz || releaseUrls(version).tgz,
      registry: latest.registry || releaseUrls(version).registry,
    }
    let result
    try {
      result = await applyBundleUpdate(pm, { ...info, version }, options)
    } catch (error) {
      const next = readState()
      next.lastAttemptAt = Date.now()
      next.lastAttemptVersion = version
      next.lastError = String(error?.message || error)
      writeState(next)
      throw error
    }
    const next = readState()
    next.lastAttemptAt = Date.now()
    next.lastAttemptVersion = version
    next.lastAttemptResult = summarizeResult(result)
    if (result?.application === 'skipped') next.lastSkipped = result.reason
    writeState(next)
    return result
  }

  let secret = null
  let disposeRoute = null
  if (webServer && typeof webServer.register === 'function') {
    secret = nodeCrypto.randomBytes(16).toString('hex')
    disposeRoute = webServer.register({
      kind: 'exact',
      path: '/ai-room-auto-update',
      auth: 'anonymous',
      handler: (req, res) => {
        if (req.method !== 'POST' || req.headers['x-ai-room-auto-update'] !== secret) {
          try { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('forbidden') } catch { /* closed */ }
          return
        }
        let body = ''
        req.on('data', chunk => { if (body.length < 4096) body += String(chunk) })
        req.on('end', () => {
          let version = ''
          try { version = String(JSON.parse(body).version || '') } catch { /* bad json */ }
          if (!/^\d+\.\d+\.\d+$/.test(version)) {
            try { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('bad version') } catch { /* closed */ }
            return
          }
          applyFromRoute(version).then(result => {
            try {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: result?.application !== 'skipped' && !result?.error, application: result?.application, skipped: result?.reason, result: summarizeResult(result) }))
            } catch { /* closed */ }
          }).catch(error => {
            log.warn?.('ai-room auto-update apply failed', error?.message || error)
            try {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: false, error: String(error?.message || error) }))
            } catch { /* closed */ }
          })
        })
      },
    })
  }

  async function check(force = false) {
    if (state.disposed || state.running) return
    const now = Date.now()
    const saved = readState()
    if (!force && saved.lastCheck && now - saved.lastCheck < intervalMs) return
    state.running = true
    try {
      if (!webServer || !secret) {
        writeState({ ...saved, lastCheck: now, lastError: 'webServer 不可用，自动更新停用' })
        return
      }
      const latest = await fetchLatestRelease(options)
      const next = {
        ...saved,
        lastCheck: now,
        latest: { version: latest.version, tgz: latest.tgz, registry: latest.registry, source: latest.source, at: now },
        lastError: undefined,
      }
      if (compareVersions(latest.version, currentVersion) <= 0) {
        next.lastSeenCurrent = currentVersion
        delete next.pending
        writeState(next)
        return
      }
      next.pending = latest.version
      writeState(next)
      log.info?.(`ai-room auto-update: 发现新版本 v${latest.version}（当前 v${currentVersion}），开始更新`)
      const origin = webServer.getOrigin()
      if (!origin) throw new Error('webServer 没有本机地址')
      const res = await fetch(origin + '/ai-room-auto-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ai-room-auto-update': secret },
        body: JSON.stringify({ version: latest.version }),
        signal: AbortSignal.timeout(180000),
      })
      const reply = await res.json().catch(() => ({}))
      if (reply.ok) {
        log.info?.(`ai-room auto-update: v${latest.version} ${reply.application || '已应用'}`)
      } else {
        log.warn?.('ai-room auto-update: 更新未完成', reply.error || reply.skipped || ('HTTP ' + res.status))
      }
    } catch (error) {
      const after = readState()
      after.lastCheck = now
      after.lastError = String(error?.message || error)
      writeState(after)
      log.warn?.('ai-room auto-update check failed', error?.message || error)
    } finally {
      state.running = false
    }
  }

  const timers = []
  if (firstDelayMs >= 0) {
    const timer = setTimeout(() => { check().catch(() => {}) }, firstDelayMs)
    timer.unref?.()
    timers.push(timer)
  }
  const interval = setInterval(() => { check().catch(() => {}) }, intervalMs)
  interval.unref?.()
  timers.push(interval)

  const dispose = () => {
    state.disposed = true
    for (const timer of timers) { clearTimeout(timer); clearInterval(timer) }
    try { disposeRoute?.() } catch { /* ignore */ }
  }
  dispose.check = check
  return dispose
}
