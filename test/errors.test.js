import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fail } from '../src/shared/contracts.js'
import { publicError } from '../src/service.js'

test('public errors preserve supported codes and never consult exception text or getters', () => {
  for (const code of ['invalid', 'conflict', 'corrupt', 'capacity', 'busy', 'unavailable',
    'quota', 'stale', 'illegal', 'not_found', 'unsupported']) {
    assert.throws(() => fail(code), { code })
    assert.deepEqual(publicError(Object.assign(new Error('PRIVATE'), { code })), { error: code })
  }
  let reads = 0
  const getter = { get code() { reads++; return 'invalid' } }
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  for (const error of [null, undefined, 'invalid', { code: 'PRIVATE' }, { code: '__proto__' },
    { code: { toString: () => 'invalid' } }, getter, proxy]) {
    assert.deepEqual(publicError(error), { error: 'unavailable' })
  }
  assert.equal(reads, 0)
})

// Capture the actual file descriptors in a child. Changing logging or
// simulating a broken pipe must not affect the test runner or other transports.
function invoke(args, input, setting) {
  const env = { ...process.env }
  if (setting === undefined) delete env.TEACHER_LOG
  else env.TEACHER_LOG = setting
  const child = spawnSync(process.execPath, args, {
    cwd: new URL('../', import.meta.url), env, encoding: 'utf8', input,
  })
  assert.ifError(child.error)
  return child
}

test('logging is opt-in, preserves CLI stdout and leaves the final error response intact', () => {
  const args = ['bin/teacher.js', 'PRIVATE-command']
  const body = JSON.stringify({ answer: 'PRIVATE answer' })
  for (const setting of [undefined, 'error']) {
    const { status, stdout, stderr } = invoke(args, body, setting)
    assert.equal(status, 1)
    assert.equal(stdout, '')
    const lines = stderr.trim().split(/\r?\n/).map(line => JSON.parse(line))
    assert.deepEqual(lines.pop(), { error: 'invalid' })
    assert.deepEqual(lines, setting ? [
      { level: 'error', event: 'command_failed', command: 'unknown', code: 'invalid' },
    ] : [])
  }
})

test('one diagnostic per failed outer command, with no input or exception details, even for asynchronous failures', () => {
  const script = `
    import assert from 'node:assert/strict'
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { Client } from '@modelcontextprotocol/sdk/client/index.js'
    import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
    import { createServer } from './src/mcp.js'
    import { createTeacher } from './src/service.js'
    const failure = Object.assign(new Error('PRIVATE path'), { code: 'PRIVATE code' })
    const run = createTeacher({
      readResource() {},
      list() { return [] },
      async dashboard() { throw failure },
    })
    const input = { goal: 'PRIVATE answer' }
    assert.deepEqual(await run('list', {}), [])
    await assert.rejects(run('learning_plan', input), error => error === failure)
    await assert.rejects(run('open', input), { code: 'invalid' })
    await assert.rejects(run('constructor', input), { code: 'invalid' })
    await assert.rejects(run({ toString() { throw failure } }, input), { code: 'invalid' })
    const server = createServer(run)
    const client = new Client({ name: 'PRIVATE', version: '1' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    await client.connect(b)
    const result = await client.callTool({ name: 'teacher_learning_plan', arguments: input })
    assert.equal(result.isError, true)
    assert.deepEqual(JSON.parse(result.content[0].text), { error: 'unavailable' })
    await client.close()
    let attempted = 0
    fs.writeSync = () => { attempted++; throw new Error('broken pipe') }
    syncBuiltinESMExports()
    await assert.rejects(run('learning_plan', input), error => error === failure)
    assert.equal(attempted, 1)
    assert.deepEqual(await run('list', {}), [])
  `
  const { status, stdout, stderr } = invoke(['--input-type=module'], script, 'error')
  assert.equal(status, 0, stderr)
  assert.equal(stdout, '')
  const record = (command, code) => ({ level: 'error', event: 'command_failed', command, code })
  assert.deepEqual(stderr.trim().split(/\r?\n/).map(line => JSON.parse(line)), [
    record('learning_plan', 'unavailable'), record('open', 'invalid'),
    record('unknown', 'invalid'), record('unknown', 'invalid'),
    record('learning_plan', 'unavailable'),
  ])
})
