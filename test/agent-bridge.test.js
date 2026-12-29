import { randomUUID } from 'node:crypto'
import { getEventListeners } from 'node:events'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentBridge } from '../src/agent-bridge.js'

function setup(t) {
  const bridge = createAgentBridge('Codex')
  t.after(() => bridge.close())
  return bridge
}

test('one explicit listen authorizes one question, status never discloses content', async t => {
  const bridge = setup(t)
  const id = randomUUID()
  const state = state => assert.deepEqual(bridge.status(), { mode: 'harness', host: 'Codex', state })
  state('idle')
  await assert.rejects(bridge.ask({ id, question: 'test' }), { code: 'unavailable' })
  const listen = bridge.wait()
  state('listening')
  await assert.rejects(bridge.wait(), { code: 'busy' })
  const result = bridge.ask({ id, question: '  Why? ', context: '  x = 3 ' })
  assert.deepEqual(await listen, { state: 'request', id, question: 'Why?', context: 'x = 3' })
  state('answering')
  await assert.rejects(bridge.ask({ id: randomUUID(), question: 'test' }), { code: 'busy' })
  await assert.rejects(bridge.wait(), { code: 'busy' })
  assert.throws(() => bridge.reply({ id: randomUUID(), answer: 'no' }), { code: 'conflict' })
  assert.deepEqual(bridge.reply({ id, answer: '  Try n=1.  ' }), { accepted: true })
  assert.deepEqual(await result, { answer: 'Try n=1.' })
  state('idle')
  assert.throws(() => bridge.reply({ id, answer: 'late' }), { code: 'conflict' })
  await assert.rejects(bridge.ask({ id: id.toUpperCase(), question: 'replay' }), { code: 'conflict' })
})

test('invalid shapes and oversized content cannot consume either side of a turn', async t => {
  const bridge = setup(t)
  for (const timeoutSeconds of [0, 46, 2.5, '3']) {
    await assert.rejects(bridge.wait({ timeoutSeconds }), { code: 'invalid' })
  }
  const listen = bridge.wait({ timeoutSeconds: 45 })
  const id = randomUUID()
  const request = { id, question: 'Q'.repeat(1200) }
  for (const fields of [{ id: 'bad' }, { question: '   ' }, { question: 'x'.repeat(1201) },
    { context: 42 }, { context: 'x'.repeat(3001) }, { extra: 'private' }]) {
    await assert.rejects(bridge.ask({ ...request, ...fields }), { code: 'invalid', message: 'invalid' })
  }
  const result = bridge.ask(request)
  assert.deepEqual(await listen, { state: 'request', ...request })
  for (const answer of [' ', 'x'.repeat(4001), { text: 'private' }]) {
    assert.throws(() => bridge.reply({ id, answer }), { code: 'invalid', message: 'invalid' })
  }
  const answer = 'x'.repeat(4000)
  bridge.reply({ id, answer })
  assert.deepEqual(await result, { answer })
})

test('aborts detach listeners, cannot consume a later request and do not leak across sessions', async t => {
  const a = setup(t), b = setup(t)
  const mcp = new AbortController()
  const browser = new AbortController()
  const request = { id: randomUUID(), question: 'Question' }
  const old = a.wait({}, mcp.signal)
  mcp.abort()
  await assert.rejects(old, { code: 'unavailable' })
  const waiting = a.wait()
  await assert.rejects(a.ask(request, mcp.signal), { code: 'unavailable' })
  await assert.rejects(b.ask(request), { code: 'unavailable' })
  const result = a.ask(request, browser.signal)
  await waiting
  browser.abort()
  await assert.rejects(result, { code: 'unavailable' })
  const listener = new AbortController()
  const current = a.wait({}, listener.signal)
  await assert.rejects(a.ask(request), { code: 'conflict' })
  const id = randomUUID()
  const answer = a.ask({ ...request, id })
  assert.equal((await current).id, id)
  assert.equal(getEventListeners(listener.signal, 'abort').length, 0)
  listener.abort()
  assert.throws(() => a.reply({ id: request.id, answer: 'old' }), { code: 'conflict' })
  assert.throws(() => b.reply({ id, answer: 'other' }), { code: 'conflict' })
  a.reply({ id, answer: 'ok' })
  assert.deepEqual(await answer, { answer: 'ok' })
})

test('listener and reply deadlines are bounded, including the default wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const bridge = setup(t)
  const expired = bridge.wait()
  t.mock.timers.tick(44999)
  assert.equal(bridge.status().state, 'listening')
  t.mock.timers.tick(1)
  assert.deepEqual(await expired, { state: 'timeout' })
  const listen = bridge.wait({ timeoutSeconds: 1 })
  const id = randomUUID()
  const result = bridge.ask({ id, question: 'Q' })
  await listen
  t.mock.timers.tick(119999)
  assert.equal(bridge.status().state, 'answering')
  t.mock.timers.tick(1)
  await assert.rejects(result, { code: 'unavailable' })
  assert.throws(() => bridge.reply({ id, answer: 'late' }), { code: 'conflict' })
  assert.equal(bridge.status().state, 'idle')
})

test('closing either side disposes pending work and prevents further use', async t => {
  const a = setup(t), b = setup(t)
  const waiting = a.wait()
  const listen = b.wait()
  const result = b.ask({ id: randomUUID(), question: 'Q' })
  await listen
  a.close()
  b.close()
  await assert.rejects(waiting, { code: 'unavailable' })
  await assert.rejects(result, { code: 'unavailable' })
  await assert.rejects(a.wait(), { code: 'unavailable' })
  assert.throws(() => b.reply({ id: randomUUID(), answer: 'late' }), { code: 'unavailable' })
})
