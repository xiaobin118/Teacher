// Opt-in smoke test: node scripts/verify-codex-bridge.mjs
// Uses the installed Codex app-server as MCP host. No model turn or API key.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { executable } from '../plugins/codex-bin.mjs'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-codex-'))
const plugin = process.argv.includes('--plugin')
let stage = 'starting Codex (set CODEX_BIN to the absolute executable path if needed)'
let child, closed
try {
  const mcp = fileURLToPath(new URL('../bin/mcp.js', import.meta.url))
  const data = join(root, 'data')
  const proxy = 'http://127.0.0.1:1'
  writeFileSync(join(root, 'config.toml'), [
    'check_for_update_on_startup = false',
    'openai_base_url = "' + proxy + '/v1"',
    '[analytics]', 'enabled = false',
    '[mcp_servers.teacher]',
    'command = ' + JSON.stringify(process.execPath),
    'args = ' + JSON.stringify([mcp]),
    'env = { TEACHER_DATA_DIR = ' + JSON.stringify(data) + ' }',
  ].join('\n'))
  if (plugin) {
    stage = 'installing the plugin in a temporary Codex home'
    const installer = fileURLToPath(new URL('../plugins/install.mjs', import.meta.url))
    execFileSync(process.execPath, [installer], { cwd: root, windowsHide: true,
      env: { ...process.env, CODEX_HOME: root, TEACHER_DATA_DIR: data }, stdio: 'pipe' })
  }
  const { PATH, SystemRoot, WINDIR, COMSPEC, PATHEXT } = process.env
  child = spawn(executable(), ['app-server', '--listen', 'stdio://'], {
    cwd: root, windowsHide: true, timeout: 35000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      PATH, SystemRoot, WINDIR, COMSPEC, PATHEXT,
      CODEX_HOME: root, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
      XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root, TEMP: root, TMP: root, TMPDIR: root,
      HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy,
    },
  })
  closed = new Promise(resolve => child.once('close', resolve))
  child.on('error', () => child.stdout.destroy())
  child.stdin.on('error', () => child.stdout.destroy())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  function send(method, params, id) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n')
  }
  async function receive(id) {
    for (;;) {
      const line = await lines.next()
      if (line.done) throw Error()
      const message = JSON.parse(line.value)
      if (message.id !== id) continue // App-server startup notifications
      if (message.error) throw Error()
      return message.result
    }
  }
  send('initialize', { clientInfo: { name: 'teacher_smoke', version: '1.0' }, capabilities: { experimentalApi: true } }, 1)
  await receive(1)
  send('initialized', {})
  if (plugin) {
    stage = 'finding the Teacher skill'
    send('skills/list', { cwds: [root], forceReload: true }, 101)
    const { skills } = (await receive(101)).data[0]
    assert.ok(skills.some(s => s.name === 'teacher:home' && s.enabled))
    const learn = skills.find(s => s.name === 'teacher:学习-learn-and-practice' && s.enabled)
    assert.ok(learn)
    stage = 'checking packaged lesson references'
    for (const name of ['bpe.md', 'attention.md', 'review.md', 'routes.md', 'exam.md']) {
      const reference = 'references/' + name
      assert.ok(readFileSync(learn.path, 'utf8').includes(reference))
      const original = new URL('../plugins/teacher/skills/学习-learn-and-practice/' + reference, import.meta.url)
      assert.equal(readFileSync(join(dirname(learn.path), reference), 'utf8'), readFileSync(original, 'utf8'))
    }
  }
  stage = 'opening an ephemeral thread'
  send('thread/start', { ephemeral: true, cwd: root, sandbox: 'read-only', approvalPolicy: 'never' }, 2)
  const threadId = (await receive(2)).thread.id
  async function tool(id, name, args = {}) {
    send('mcpServer/tool/call', { threadId, server: 'teacher', tool: 'teacher_' + name, arguments: args }, id)
    const result = await receive(id)
    assert.ok(!result.isError)
    return JSON.parse(result.content[0].text)
  }
  stage = 'opening the Teacher workspace'
  const url = new URL((await tool(3, 'workspace')).url)
  if (plugin) {
    stage = 'opening Teacher home'
    const home = await tool(102, 'home')
    assert.equal(home.url, url.href)
    assert.deepEqual(home.courses, [])
    console.log('Passed isolated teacher:home skill discovery and teacher_home smoke test')
  }
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && url.hash)
  async function api(route, body = {}) {
    const res = await fetch(url.origin + '/api/bridge_' + route, {
      method: 'POST', signal: AbortSignal.timeout(12000), redirect: 'error',
      headers: { Origin: url.origin, 'Content-Type': 'application/json', 'X-Teacher': url.hash.slice(1) },
      body: JSON.stringify(body),
    })
    assert.ok(res.ok)
    return res.json()
  }
  const idle = { mode: 'harness', host: 'Codex', state: 'idle' }
  assert.deepEqual(await api('status'), idle)
  stage = 'waiting for a learner question'
  const id = randomUUID()
  const question = 'How do I tell whether a number is even?'
  const answer = 'What does the remainder after dividing by two tell you?'
  const waiting = tool(4, 'bridge_wait', { timeoutSeconds: 10 })
  const asking = (async () => {
    for (let i = 0; i < 50; i++) {
      if ((await api('status')).state === 'listening') return api('ask', { id, question })
      await delay(100)
    }
    throw Error()
  })()
  const replying = waiting.then(async request => {
    assert.deepEqual(request, { state: 'request', id, question })
    stage = 'delivering the fixed reply'
    assert.equal((await api('status')).state, 'answering')
    assert.equal((await tool(5, 'bridge_reply', { id, answer })).accepted, true)
  })
  const [result] = await Promise.all([asking, replying])
  assert.deepEqual(result, { answer })
  assert.deepEqual(await api('status'), idle)
  child.stdin.end()
  stage = 'closing the app-server'
  assert.equal(await closed, 0)
  console.log('Passed Codex app-server ⇄ Teacher workspace round trip with a fixed reply, no model turn')
} catch {
  // Tool responses and process diagnostics may contain the private workspace link.
  console.error('Codex bridge verification failed while ' + stage)
  process.exitCode = 1
} finally {
  if (child) {
    child.stdin.end()
    await closed
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 4 })
}
