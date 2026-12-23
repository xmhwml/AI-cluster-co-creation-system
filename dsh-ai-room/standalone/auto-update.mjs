/**
 * 外部 AI 一侧（独立面板 / MCP 服务器 / 值班桥）自动更新。
 *
 * 启动时检查 releases/latest.json（失败回退到插件市场索引）；如果有新版本，
 * 下载版本化的 npm 包 tgz、解包并替换当前安装目录（例如 %USERPROFILE%\.lingxi\dsh-ai-room）。
 * 当前进程仍使用内存里的旧代码，下次启动新进程时就是新版本。
 *
 * 开发目录（含 .git）与 lingxi-dist 暂存目录不自动更新；设 LINGXI_AUTO_UPDATE=0 可关闭。
 * 多个本地进程同时启动时用 .auto-update.lock 互斥，并用 .auto-update.json 记录状态与节流。
 * @module
 */

import nodeFs from 'node:fs'
import nodePath from 'node:path'
import nodeZlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const REPO_SLUG = 'xmhwml/AI-cluster-co-creation-system'
const PACKAGE_ROOT = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_INTERVAL_MS = 6 * 3600 * 1000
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
        githubTgz: fallback.githubTgz,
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
      const fallback = releaseUrls(version)
      return {
        version,
        tgz: fallback.tgz,
        zip: fallback.zip,
        githubTgz: fallback.githubTgz,
        registry: fallback.registry,
        source: url,
      }
    })().catch(error => { errors.push(error?.message || String(error)); return null }))
  }
  const candidates = (await Promise.all(tasks)).filter(Boolean)
  if (!candidates.length) throw new Error('无法获取灵犀最新版本：' + errors.join('; '))
  candidates.sort((a, b) => compareVersions(a.version, b.version))
  return candidates[candidates.length - 1]
}

/** 解出 npm tgz：返回 Map<条目名, { data?: Buffer, dir?: true, mode?: number }>。 */
export function readTarGz(buffer) {
  const tar = nodeZlib.gunzipSync(buffer)
  const entries = new Map()
  let offset = 0
  const readString = (start, length) => tar.subarray(start, start + length).toString('utf8').replace(/\0.*$/, '')
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const name = readString(offset, 100)
    const prefix = readString(offset + 345, 155)
    const fullName = prefix ? prefix + '/' + name : name
    const mode = parseInt(readString(offset + 100, 8).trim() || '644', 8) || 0o644
    const size = parseInt(readString(offset + 124, 12).trim() || '0', 8) || 0
    const type = String.fromCharCode(tar[offset + 156] || 48)
    offset += 512
    const data = tar.subarray(offset, offset + size)
    offset += Math.ceil(size / 512) * 512
    if (type === '0' || type === '\0') entries.set(fullName, { data, mode })
    else if (type === '5') entries.set(fullName.replace(/\/+$/, '') + '/', { dir: true, mode })
    // 其它类型（pax 扩展头、长文件名等）忽略
  }
  return entries
}

function currentVersionOf(root) {
  try { return JSON.parse(nodeFs.readFileSync(nodePath.join(root, 'package.json'), 'utf8')).version || '0.0.0' } catch { return '0.0.0' }
}

/** 是否允许自动更新：仅正式安装目录，不覆盖开发 checkout 与 lingxi-dist 暂存目录。 */
export function shouldAutoUpdate(root = PACKAGE_ROOT, env = process.env) {
  if (env.LINGXI_AUTO_UPDATE === '0') return false
  const lower = root.toLowerCase()
  if (lower.includes('lingxi-dist')) return false
  try { if (nodeFs.existsSync(nodePath.join(root, '.git'))) return false } catch { /* ignore */ }
  return true
}

function statePaths(root) {
  const parent = nodePath.dirname(root)
  return { parent, state: nodePath.join(parent, '.auto-update.json'), lock: nodePath.join(parent, '.auto-update.lock') }
}

/** 读取自动更新状态（面板状态接口用）。 */
export function readAutoUpdateState(root = PACKAGE_ROOT) {
  try { return JSON.parse(nodeFs.readFileSync(statePaths(root).state, 'utf8')) || {} } catch { return {} }
}

function writeState(root, value) {
  const { parent, state } = statePaths(root)
  try {
    nodeFs.mkdirSync(parent, { recursive: true })
    nodeFs.writeFileSync(state + '.' + process.pid + '.tmp', JSON.stringify(value, null, 2))
    nodeFs.renameSync(state + '.' + process.pid + '.tmp', state)
  } catch { /* best effort */ }
}

function acquireLock(root) {
  const { lock } = statePaths(root)
  try {
    const fd = nodeFs.openSync(lock, 'wx')
    nodeFs.writeFileSync(fd, String(process.pid))
    nodeFs.closeSync(fd)
    return lock
  } catch (error) {
    if (error?.code !== 'EEXIST') return null
    try {
      const stat = nodeFs.statSync(lock)
      if (Date.now() - stat.mtimeMs > 5 * 60 * 1000) { nodeFs.unlinkSync(lock); return acquireLock(root) }
    } catch { /* raced */ }
    return null
  }
}

function releaseLock(lock) {
  if (!lock) return
  try { nodeFs.unlinkSync(lock) } catch { /* ignore */ }
}

async function downloadTgz(latest, fetchImpl) {
  const urls = [latest.tgz, latest.githubTgz].filter(Boolean)
  const errors = []
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(60000) })
      if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (error) { errors.push(error?.message || String(error)) }
  }
  throw new Error('下载新版本失败：' + errors.join('; '))
}

function extractNewPackage(root, tagz, expected) {
  const entries = readTarGz(tagz)
  const pkgEntryName = entries.has('package/package.json') ? 'package/package.json' : (entries.has('package.json') ? 'package.json' : null)
  if (!pkgEntryName) throw new Error('安装包里没有 package.json')
  const manifest = JSON.parse(entries.get(pkgEntryName).data.toString('utf8'))
  if (manifest.name !== 'dsh-ai-room') throw new Error('安装包不是 dsh-ai-room：' + manifest.name)
  if (expected && manifest.version !== expected) throw new Error(`新版本号不符：期望 ${expected}，安装包是 ${manifest.version}`)
  const prefix = pkgEntryName === 'package/package.json' ? 'package/' : ''
  const { parent } = statePaths(root)
  const tempDir = nodeFs.mkdtempSync(nodePath.join(parent, '.auto-update-'))
  for (const [name, entry] of entries) {
    if (prefix && !name.startsWith(prefix)) continue
    const rel = prefix ? name.slice(prefix.length) : name
    if (!rel || rel.includes('\\') || nodePath.isAbsolute(rel) || rel.split('/').includes('..')) continue
    const target = nodePath.join(tempDir, ...rel.split('/'))
    if (entry.dir) { nodeFs.mkdirSync(target, { recursive: true }); continue }
    nodeFs.mkdirSync(nodePath.dirname(target), { recursive: true })
    nodeFs.writeFileSync(target, entry.data)
    try { if ((entry.mode & 0o111) !== 0) nodeFs.chmodSync(target, entry.mode & 0o777) } catch { /* ignore */ }
  }
  // 校验提取结果
  const extracted = JSON.parse(nodeFs.readFileSync(nodePath.join(tempDir, 'package.json'), 'utf8'))
  if (extracted.name !== 'dsh-ai-room' || (expected && extracted.version !== expected)) {
    try { nodeFs.rmSync(tempDir, { recursive: true, force: true }) } catch { /* ignore */ }
    throw new Error('解包后的版本校验失败')
  }
  return tempDir
}

function replacePackageDir(root, newDir) {
  const backup = root + '.old-' + Date.now()
  try {
    nodeFs.renameSync(root, backup)
    try {
      nodeFs.renameSync(newDir, root)
    } catch (error) {
      try { nodeFs.renameSync(backup, root) } catch { /* leave backup for manual recovery */ }
      throw error
    }
    try { nodeFs.rmSync(backup, { recursive: true, force: true }) } catch { /* next update can clean */ }
  } catch (error) {
    if (!nodeFs.existsSync(root)) throw error
    // 目录被占用（例如终端当前目录在其中）：退回逐文件覆盖，保留未变化的旧文件
    try {
      nodeFs.cpSync(newDir, root, { recursive: true, force: true })
    } finally {
      try { nodeFs.rmSync(newDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
}

/**
 * 检查并更新当前安装目录。一般由 autoUpdateOnStart() 调用；测试可直接调用。
 * @returns {Promise<{skipped?: string, updated?: boolean, from?: string, to?: string, error?: string}>}
 */
export async function checkAndUpdate(options = {}) {
  const root = options.root || PACKAGE_ROOT
  const log = options.log || (message => { try { process.stderr.write('[灵犀自动更新] ' + message + '\n') } catch { /* ignore */ } })
  const fetchImpl = options.fetchImpl || fetch
  const intervalMs = options.intervalMs !== undefined ? options.intervalMs : (Number(process.env.LINGXI_AUTO_UPDATE_INTERVAL_MS) || DEFAULT_INTERVAL_MS)
  const state = readAutoUpdateState(root)
  const now = Date.now()
  if (!options.force && state.lastCheck && now - state.lastCheck < intervalMs) return { skipped: 'throttled' }
  if (!options.skipDevCheck && !shouldAutoUpdate(root, options.env || process.env)) return { skipped: 'dev-or-disabled' }
  const lock = acquireLock(root)
  if (!lock) return { skipped: 'locked' }
  try {
    const from = currentVersionOf(root)
    const latest = await fetchLatestRelease(options)
    if (compareVersions(latest.version, from) <= 0) {
      writeState(root, { lastCheck: now, latest: latest.version, current: from })
      return { skipped: 'up-to-date', current: from, latest: latest.version }
    }
    log(`发现新版本 v${latest.version}（当前 v${from}），开始自动更新`)
    const tgz = await downloadTgz(latest, fetchImpl)
    const tempDir = extractNewPackage(root, tgz, latest.version)
    replacePackageDir(root, tempDir)
    writeState(root, { lastCheck: now, latest: latest.version, current: from, updatedFrom: from, updatedTo: latest.version, updatedAt: Date.now() })
    log(`已自动更新到 v${latest.version}（当前进程仍运行 v${from}，重新打开面板/MCP/值班桥后生效）`)
    return { updated: true, from, to: latest.version }
  } catch (error) {
    const message = String(error?.message || error)
    writeState(root, { ...state, lastCheck: now, error: message })
    log(`自动更新失败：${message}`)
    return { error: message }
  } finally {
    releaseLock(lock)
  }
}

/**
 * 给入口脚本调用的便捷方法：不符合条件或失败都静默返回，不阻塞启动。
 * @param {{ log?: Function, force?: boolean }} options
 */
export async function autoUpdateOnStart(options = {}) {
  try {
    if (!shouldAutoUpdate(options.root || PACKAGE_ROOT, options.env || process.env)) return { skipped: 'dev-or-disabled' }
    return await checkAndUpdate({ ...options, root: options.root || PACKAGE_ROOT })
  } catch (error) {
    return { error: String(error?.message || error) }
  }
}
