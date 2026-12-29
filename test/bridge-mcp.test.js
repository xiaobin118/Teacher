import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const server = fileURLToPath(new URL('../bin/mcp.js', import.meta.url))
async function connect(t, root, name) {
  const client = new Client({ name, version: '1' })
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [server], env: { TEACHER_DATA_DIR: root },
  }))
  t.after(() => client.close())
  async function call(tool, args = {}, signal) {
    const result = await client.callTool({ name: 'teacher_' + tool, arguments: args }, undefined, { signal })
    const body = JSON.parse(result.content[0].text)
    assert.equal(Boolean(result.isError), Boolean(body.error))
    return body
  }
  assert.deepEqual(await call('bridge_wait', { timeoutSeconds: 1 }), { error: 'unavailable' })
  const { url } = await call('workspace')
  const { origin, hash } = new URL(url)
  const headers = { origin, 'x-teacher': hash.slice(1), 'content-type': 'application/json' }
  async function post(command, data = {}, override = {}, signal = AbortSignal.timeout(10000)) {
    const res = await fetch(origin + '/api/bridge_' + command, {
      method: 'POST', headers: { ...headers, ...override }, body: JSON.stringify(data), signal,
    })
    return { status: res.status, body: await res.json() }
  }
  async function state(expected, host) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { body, status } = await post('status')
      assert.equal(status, 200)
      if (body.state === expected) {
        assert.deepEqual(body, { mode: 'harness', host, state: expected })
        return
      }
      await delay(20)
    }
    assert.fail('Bridge state never became ' + expected)
  }
  return { client, call, post, state, headers }
}

test('two stdio harnesses sharing a store isolate browser questions, replies and cancellation', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-bridge-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // These are simulated client labels. No external AI app or model is launched.
  const a = await connect(t, root, 'codex_cli_rs')
  const b = await connect(t, root, 'ChatGPT')
  await a.state('idle', 'Codex')
  await b.state('idle', 'ChatGPT')
  const tools = (await a.client.listTools()).tools
  const wait = tools.find(item => item.name === 'teacher_bridge_wait')
  assert.equal(wait.inputSchema.properties.timeoutSeconds.maximum, 45)
  assert.equal(wait.annotations.readOnlyHint, false)
  const request = { id: randomUUID(), question: 'private question', context: 'my excerpt' }
  const reply = { id: request.id, answer: 'private hint' }
  assert.equal((await a.post('wait')).status, 404)
  assert.equal((await a.post('reply', reply)).status, 404)
  assert.equal((await a.post('status', {}, { 'x-teacher': b.headers['x-teacher'] })).status, 403)
  assert.deepEqual(await a.post('ask', request), { status: 503, body: { error: 'unavailable' } })

  const listener = a.call('bridge_wait')
  await a.state('listening', 'Codex')
  assert.equal((await a.post('ask', request, { origin: b.headers.origin })).status, 403)
  assert.equal((await a.post('ask', request, { 'x-teacher': b.headers['x-teacher'] })).status, 403)
  assert.deepEqual(await b.post('ask', request), { status: 503, body: { error: 'unavailable' } })
  const result = a.post('ask', request)
  assert.deepEqual(await listener, { state: 'request', ...request })
  await a.state('answering', 'Codex')
  await b.state('idle', 'ChatGPT')
  assert.deepEqual(await b.call('bridge_reply', reply), { error: 'conflict' })
  assert.deepEqual(await a.call('bridge_reply', reply), { accepted: true })
  assert.deepEqual(await result, { status: 200, body: { answer: reply.answer } })
  assert.deepEqual(await a.call('bridge_reply', reply), { error: 'conflict' })

  const mcp = new AbortController()
  const canceled = assert.rejects(a.call('bridge_wait', {}, mcp.signal))
  await a.state('listening', 'Codex')
  assert.deepEqual(await a.post('ask', request), { status: 409, body: { error: 'conflict' } })
  mcp.abort()
  await canceled
  await a.state('idle', 'Codex')

  const browser = new AbortController()
  const second = a.call('bridge_wait')
  await a.state('listening', 'Codex')
  const id = randomUUID()
  const stopped = assert.rejects(a.post('ask', { id, question: 'stop' }, {}, browser.signal), { name: 'AbortError' })
  assert.deepEqual(await second, { state: 'request', id, question: 'stop' })
  browser.abort()
  await stopped
  await a.state('idle', 'Codex')
  assert.deepEqual(await a.call('bridge_reply', { ...reply, id }), { error: 'conflict' })

  const third = a.call('bridge_wait')
  await a.state('listening', 'Codex')
  // EOF may close the socket before the 503 is sent. A timeout is not a clean close.
  const interrupted = a.post('ask', { id: randomUUID(), question: 'left unanswered' })
    .catch(error => ({ disconnected: error.name }))
  assert.equal((await third).state, 'request')
  await a.client.close()
  const end = await interrupted
  if (end.disconnected) assert.equal(end.disconnected, 'TypeError')
  else assert.deepEqual(end, { status: 503, body: { error: 'unavailable' } })
  await assert.rejects(a.post('status'), { name: 'TypeError' })
  await b.state('idle', 'ChatGPT')
  await b.client.close()
  assert.deepEqual(readdirSync(root), [])
})
