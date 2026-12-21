/** 激活复现：用桩 ctx 跑 index.js 的 apply()，抓第一现场堆栈。 */
import { pathToFileURL } from 'node:url'
import nodePath from 'node:path'

const entry = nodePath.join('D:\\', '插件', 'dsh-ai-room', 'index.js')
const mod = await import(pathToFileURL(entry).href)

const fakeDisposer = () => {}
const ctx = {
  get: () => undefined,
  logger: () => ({ info: () => {}, warn: (...a) => console.log('[warn]', ...a), error: (...a) => console.log('[error]', ...a) }),
  effect: fn => { const d = typeof fn === 'function' ? fn() : undefined; return d || fakeDisposer },
  on: () => fakeDisposer,
  webServer: {
    register: route => { console.log('webServer.register ' + route.path + ' auth=' + String(route.auth)); return fakeDisposer },
    getOrigin: () => 'http://127.0.0.1:60631',
  },
  timer: {
    interval: (cb, ms) => { console.log('timer.interval ' + ms); return fakeDisposer },
    timeout: (cb, ms) => { console.log('timer.timeout ' + ms); return fakeDisposer },
  },
  workspaceRegistry: {
    create: (path, title) => { console.log('workspace.create ' + title); return { id: 'ws-1' } },
    get: () => undefined,
  },
  sessionController: {
    create: async req => { console.log('session.create cwd=' + req.cwd + ' ws=' + (req.workspaceId || '-')); return { sessionId: 's-test' } },
    rename: async () => ({}),
    state: async () => ({ cursor: 0 }),
    prompt: async () => ({ accepted: true }),
    follow: async function* () { /* 空流 */ },
    list: async () => ({ items: [] }),
  },
  tools: { register: tool => { console.log('tools.register ' + tool.name); return fakeDisposer } },
  systemPrompt: {
    getContextOrder: () => 40,
    context: def => { console.log('systemPrompt.context ' + def.name); return fakeDisposer },
  },
}

try {
  await mod.apply(ctx, {})
  console.log('APPLY-OK')
  process.exit(0)
} catch (error) {
  console.error('APPLY-FAIL:', error?.stack || error)
  process.exit(1)
}
