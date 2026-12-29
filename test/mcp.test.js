import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const script = name => fileURLToPath(new URL('../bin/' + name + '.js', import.meta.url))
function workspace(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-mcp-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { TEACHER_DATA_DIR: root }
}
function cli(env, command, input) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script('teacher'), command],
    { input, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status, result: JSON.parse(status ? stderr : stdout) }
}
test('MCP clients and a local CLI share one course across process restarts', async t => {
  const env = workspace(t)
  async function connect() {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [script('mcp')], env }))
    t.after(() => client.close())
    return client
  }
  async function call(client, name, args) {
    const response = await client.callTool({ name: 'teacher_' + name, arguments: args })
    assert.ok(!response.isError, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  const first = await connect()
  const { tools } = await first.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ['teacher_list', 'teacher_open', 'teacher_path', 'teacher_start', 'teacher_step'])
  assert.ok(!JSON.stringify(tools).includes(env.TEACHER_DATA_DIR))
  const path = await call(first, 'path', { nodes: [{ id: 'bits' }, { id: 'page', prerequisites: ['bits'] }],
    startId: 'bits', goalId: 'page' })
  assert.deepEqual(path.path, ['bits', 'page'])
  const courseId = 'systems'
  const start = await call(first, 'start', { courseId, goal: 'TLB', topics: ['os.tlb'], language: 'zh' })
  assert.ok(start.prompt)
  await first.close()
  const second = await connect()
  const opened = await call(second, 'open', { courseId, language: 'en' })
  assert.notEqual(opened.prompt, start.prompt)
  const args = { courseId, sessionId: opened.sessionId, revision: 1, action: 'hint' }
  const hinted = await call(second, 'step', args)
  assert.equal(hinted.revision, 2)
  const stale = await second.callTool({ name: 'teacher_step', arguments: args })
  assert.equal(stale.isError, true)
  assert.deepEqual(JSON.parse(stale.content[0].text), { error: 'conflict' })
  const openedCli = cli(env, 'open', JSON.stringify({ courseId }))
  assert.deepEqual(openedCli.result, hinted)
  const invalid = await second.callTool({ name: 'teacher_start',
    arguments: { courseId: 'other', goal: 'x', 'sensitive key': 'secret answer' } })
  assert.equal(invalid.isError, true)
  assert.doesNotMatch(JSON.stringify(invalid.content), /sensitive key|secret answer/)
  assert.deepEqual(await call(second, 'list', {}), [{ courseId, revision: 2, status: 'active' }])
})

test('CLI rejects broken UTF-8 before persisting a goal', t => {
  const env = workspace(t)
  const input = Buffer.concat([Buffer.from('{"courseId":"os","goal":"x'), Buffer.from([255]), Buffer.from('"}')])
  assert.deepEqual(cli(env, 'start', input), { status: 1, result: { error: 'invalid' } })
  assert.deepEqual(cli(env, 'list', '').result, [])
})

test('CLI accepts a large bounded graph and rejects oversized input', t => {
  const env = workspace(t)
  const ids = Array.from({ length: 200 }, (_, i) => String(i).padStart(80, 'a'))
  const nodes = ids.map((id, i) => ({ id, prerequisites: ids.slice(Math.max(0, i - 20), i) }))
  const input = JSON.stringify({ nodes, goalId: ids.at(-1), startId: ids[0] })
  assert.equal(cli(env, 'path', input).status, 0)
  assert.equal(cli(env, 'path', input + ' '.repeat(1024 * 1024)).status, 1)
})

test('CLI rejects duplicate input keys, including escaped spellings', t => {
  const env = workspace(t)
  const bad = cli(env, 'start', String.raw`{"courseId":"bad","courseId":"os","goal":"ignored","go\u0061l":"TLB"}`)
  assert.equal(bad.status, 1)
  assert.deepEqual(bad.result, { error: 'invalid' })
  assert.deepEqual(cli(env, 'list', '').result, [])
})
