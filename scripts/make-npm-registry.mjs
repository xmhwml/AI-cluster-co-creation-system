// 生成静态 npm registry 的 packument：npm/dsh-ai-room
// 让「发现」用 npm 源（自定义 registry）安装插件，安装流量全部走 jsDelivr，不依赖 GitHub。
// 用法：node scripts/make-npm-registry.mjs（需要 releases/dsh-ai-room-<version>.tgz 已存在）
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'dsh-ai-room', 'package.json'), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const tgzName = `dsh-ai-room-${version}.tgz`
const tgzPath = path.join(root, 'releases', tgzName)
if (!fs.existsSync(tgzPath)) throw new Error('missing release tarball: ' + tgzPath)
const bytes = fs.readFileSync(tgzPath)
const sha512 = crypto.createHash('sha512').update(bytes).digest('base64')
const sha1 = crypto.createHash('sha1').update(bytes).digest('hex')
const ts = Number(execFileSync('git', ['-C', root, 'show', '-s', '--format=%ct', 'HEAD'], { encoding: 'utf8' }).trim())
const iso = new Date(ts * 1000).toISOString()

const dir = path.join(root, 'npm')
fs.mkdirSync(dir, { recursive: true })
const file = path.join(dir, pkg.name)
const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { name: pkg.name, 'dist-tags': {}, versions: {}, time: {} }
doc['dist-tags'] = { ...(doc['dist-tags'] || {}), latest: version }
doc.versions = doc.versions || {}
doc.time = doc.time || {}
doc.versions[version] = {
  name: pkg.name,
  version,
  description: pkg.description,
  license: pkg.license,
  homepage: pkg.homepage,
  repository: pkg.repository,
  engines: pkg.engines,
  dsh: pkg.dsh,
  exports: pkg.exports,
  bin: pkg.bin,
  files: pkg.files,
  dependencies: pkg.dependencies || {},
  dist: {
    tarball: `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@${tag}/releases/${tgzName}`,
    integrity: 'sha512-' + sha512,
    shasum: sha1,
  },
}
doc.time[version] = iso
doc.time.modified = iso
doc.time.created = doc.time.created || iso
fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8')
console.log('updated ' + path.relative(root, file) + ': ' + pkg.name + ' ' + version + ' (' + bytes.length + ' B)')
