import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { openRepository } from '../src/shared/repository.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

// Like quiz exposures, a recorded position cannot be ahead of its envelope.
const schema = z.strictObject({ revision: z.int(), value: z.array(z.int().positive()) })
  .refine(({ revision, value }) => value.every(n => n <= revision))
const open = store => openRepository(store, 'quizzes', schema, [])

test('only null denotes absence, malformed stored revisions and payloads fail closed', () => {
  assert.throws(() => open({}), { code: 'unsupported' })
  const empty = open({ readResource: () => null })
  assert.equal(empty.revision, 0)
  assert.deepEqual(empty.value, [])
  assert.throws(() => empty.save([1]), { code: 'unsupported' })
  for (const bad of [undefined, {}, { revision: 0, value: [] }, { revision: 1, value: [2] },
    { revision: 1, value: ['private invalid data'] }]) {
    assert.throws(() => open({ readResource: () => bad }), { code: 'corrupt', message: 'corrupt' })
  }
})

test('save checks the proposed next revision before passing the owner and dependencies to the adapter', () => {
  const owner = { courseId: 'os', sessionId: 'one', revision: 3 }
  const guards = { graph: 5 }
  const calls = []
  const store = {
    readResource: () => ({ revision: 1, value: [1] }),
    writeResource(...args) { calls.push(args); return { revision: 2 } },
  }
  const snapshot = open(store)
  assert.throws(() => snapshot.save([3]), { code: 'invalid' })
  assert.equal(snapshot.save([1, 2], owner, guards), 2)
  assert.deepEqual(calls, [['quizzes', 1, [1, 2], owner, guards]])
  assert.equal(snapshot.revision, 1)
  store.readResource = () => ({ revision: Number.MAX_SAFE_INTEGER, value: [] })
  assert.throws(() => open(store).save([]), { code: 'capacity' })
  assert.equal(calls.length, 1)
})

test('independent desktop handles reject stale resource, dependency and owner revisions atomically', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-repository-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = createDesktopStore(root)
  const b = createDesktopStore(root)
  const run = createTeacher(a)
  const courseId = 'os'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Operating systems' })
  const owner = { courseId, sessionId, revision }
  const stale = open(a)
  assert.equal(open(b).save([1], owner, { graph: 0 }), 1)
  assert.throws(() => stale.save([], owner), { code: 'conflict' })
  const current = open(a)
  b.writeResource('graph', 0, { nodes: [] })
  assert.throws(() => current.save([], owner, { graph: 0 }), { code: 'conflict' })
  await run('step', { ...owner, action: 'finish' })
  assert.throws(() => current.save([], owner), { code: 'conflict' })
  assert.deepEqual(b.readResource('quizzes'), { revision: 1, value: [1] })
})
