// 更新插件市场索引 dsh-ai-room/market/index.json（npm 源，自定义静态 registry 指向 jsDelivr）。
// 用法（在仓库根目录已提交后运行）：node scripts/make-index.mjs
// 读取 dsh-ai-room/package.json 的 version，取 git HEAD 的提交时间，
// 生成静态 npm registry（npm/dsh-ai-room），upsert 索引 versions（保留旧版本条目），然后写回索引文件。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'dsh-ai-room', 'package.json'), 'utf8'))
const commit = git('rev-parse', 'HEAD')
const ts = Number(git('show', '-s', '--format=%ct', commit))
const registryUrl = `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@v${pkg.version}/npm/`
execFileSync(process.execPath, [path.join(root, 'scripts', 'make-npm-registry.mjs')], { stdio: 'inherit' })
const indexPath = path.join(root, 'dsh-ai-room', 'market', 'index.json')
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
const plugin = index.plugins.find(p => p.name === pkg.name)
if (!plugin) throw new Error('index.json 里没有插件 ' + pkg.name)
const entry = {
  version: pkg.version,
  publishTimestamp: ts,
  source: {
    type: 'npm',
    registry: registryUrl,
  },
}
if (pkg.engines && pkg.engines.dsh) entry.engines = { dsh: pkg.engines.dsh }
plugin.versions = [entry, ...plugin.versions.filter(v => v.version !== pkg.version)]
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8')
// 仓库根目录也放一份 index.json：朋友在 Discover 里直接填仓库地址（不填路径）也能读到。
const rootIndexPath = path.join(root, 'index.json')
fs.writeFileSync(rootIndexPath, JSON.stringify(index, null, 2) + '\n', 'utf8')
// 自动更新用的最新版本信息（插件与外部 AI 侧都读取它；@v<version> 版本化链接不受 @main 缓存影响）。
const releaseBase = `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@v${pkg.version}/releases/`
const latestPath = path.join(root, 'releases', 'latest.json')
fs.writeFileSync(latestPath, JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  publishedAt: new Date(ts * 1000).toISOString(),
  tgz: `${releaseBase}${pkg.name}-${pkg.version}.tgz`,
  zip: `${releaseBase}${pkg.name}-${pkg.version}.zip`,
  registry: registryUrl,
  commit,
}, null, 2) + '\n', 'utf8')
console.log('updated index.json + root index.json: ' + pkg.name + ' ' + pkg.version + ' @ ' + commit.slice(0, 7) + ' (npm registry ' + registryUrl + ')')
console.log('updated releases/latest.json: ' + pkg.version)
