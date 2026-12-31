// Opt-in Codex installation. Keep the mutable course data outside plugin caches.
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { executable } from './codex-bin.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const server = join(root, 'bin', 'mcp.js')
const marketplace = 'teacher-local'
const selector = 'teacher@' + marketplace
const data = process.env.TEACHER_DATA_DIR

function samePath(path, expected) {
  if (!path || !isAbsolute(path)) return false
  try { return realpathSync.native(path) === realpathSync.native(expected) }
  catch { return false }
}

function install() {
  const bin = executable()
  function codex(...args) {
    // Never print raw CLI output. Other servers may include secrets.
    const result = execFileSync(bin, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: 'pipe' })
    if (args.includes('--json')) return JSON.parse(result)
  }
  const servers = codex('mcp', 'list', '--json')
  const existing = servers.find(row => row.name === 'teacher')
  const entry = existing?.transport?.args?.[0]
  if (existing && (!existing.enabled || !samePath(entry, server))) {
    console.error('已有 teacher MCP 已停用或指向其他位置，未覆盖配置。')
    if (entry && isAbsolute(entry)) console.error('现有入口', entry)
    console.error('本次入口', server, '\n请先用 codex mcp get teacher 核对配置和学习数据目录。')
    return false
  }
  if (!existing && servers.some(row => samePath(row.transport?.args?.[0], server))) {
    console.error('当前入口已用其他名称注册，请先核对 codex mcp list，避免重复启动。')
    return false
  }
  const { marketplaces } = codex('plugin', 'marketplace', 'list', '--json')
  const local = marketplaces.find(row => row.name === marketplace)
  if (local && !samePath(local.root, root)) {
    console.error('teacher-local 已指向其他目录，请先核对 codex plugin marketplace list。')
    return false
  }
  if (!existing && data !== undefined && !isAbsolute(data)) {
    console.error('TEACHER_DATA_DIR 需要绝对路径。')
    return false
  }
  if (!local) codex('plugin', 'marketplace', 'add', root, '--json')
  if (!existing) {
    const env = data ? ['--env', 'TEACHER_DATA_DIR=' + data] : []
    codex('mcp', 'add', 'teacher', ...env, '--', process.execPath, server)
  }
  console.log(existing ? '复用已注册的 teacher MCP 和原数据配置。' : '已注册 teacher MCP。')
  codex('plugin', 'add', selector, '--json')
  const { installed } = codex('plugin', 'list', '--marketplace', marketplace, '--json')
  if (!installed.some(row => row.pluginId === selector && row.enabled)) throw Error()
  console.log('Teacher 插件已启用。在新的 Codex 会话中说出学习目标，或用 /skills 选择 teacher:学习-learn-and-practice。')
  return true
}

try {
  await import('../src/mcp.js')
  if (!install()) process.exitCode = 1
} catch {
  console.error('安装未完成。请检查依赖、codex plugin --help、codex mcp list 和 codex plugin list，必要时用 CODEX_BIN 指定可执行文件。')
  process.exitCode = 1
}
