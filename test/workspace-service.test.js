import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'
import { runWorkspace } from '../src/workspace-service.js'
import { hash } from '../src/source-service.js'

const file = { kind: 'code', title: 'OS', content: 'private source\n  code()' }
const note = { offset: 0, quote: '', question: 'Why?', answer: 'private answer' }
const thread = { id: '01943601-99ac-7812-bf04-f11ba04407b1', title: 'private thread' }
const empty = { revision: 0, files: [], notes: [], threads: [] }

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const teacher = createTeacher(store)
  const { courseId, sessionId } = await teacher('start', { courseId: 'os', goal: 'Study OS' })
  const owner = { courseId, sessionId }
  const run = (name, args = {}) => runWorkspace(createDesktopStore(root), 'workspace_' + name,
    { ...owner, ...args }, () => 42)
  return { owner, run, teacher, store }
}

test('files stay separate across restart and are only read by ID within the originating session', async t => {
  const { run, teacher, owner } = await setup(t)
  assert.deepEqual(run('get'), empty)
  const first = run('add', { ...file, revision: 0 })
  assert.doesNotMatch(JSON.stringify(first), /private source/)
  assert.deepEqual(run('add', { ...file, revision: 1 }), first)
  const second = run('add', { ...file, content: 'different', revision: 1 })
  assert.equal(second.files.length, 2)
  assert.deepEqual(run('get'), second)
  const fileId = first.files[0].id
  assert.deepEqual(run('file', { fileId }), { id: fileId, ...file })
  const other = await teacher('start', { courseId: 'math', goal: 'Math' })
  const target = { courseId: 'math', sessionId: other.sessionId }
  assert.deepEqual(run('get', target), empty)
  assert.throws(() => run('file', { ...target, fileId }), { code: 'not_found' })
  assert.throws(() => run('note', { ...target, fileId, ...note, revision: 0 }), { code: 'not_found' })
  await teacher('step', { ...owner, revision: 1, action: 'finish' })
  await teacher('archive', { ...owner, revision: 2 })
  const next = await teacher('start', { courseId: 'os', goal: 'Again' })
  assert.throws(() => run('get'), { code: 'conflict' })
  assert.deepEqual(run('get', { sessionId: next.sessionId }), empty)
})

test('explicit note and thread saves are idempotent and isolated from teaching and quiz evidence', async t => {
  const { run, owner, teacher, store } = await setup(t)
  const before = store.read(owner.courseId)
  const fileId = run('add', { ...file, revision: 0 }).files[0].id
  const saved = run('note', { fileId, ...note, revision: 1 })
  const id = saved.notes[0].id
  assert.deepEqual(saved.notes, [{ id, fileId, ...note, timestamp: 42 }])
  assert.deepEqual(run('note', { fileId, ...note, revision: 2 }), saved)
  const bound = run('thread', { ...thread, revision: 2 })
  assert.deepEqual(bound.threads, [thread])
  assert.deepEqual(run('thread', { ...thread, id: thread.id.toUpperCase(), revision: 3 }), bound)
  assert.throws(() => run('remove', { type: 'thread', id: thread.id, revision: 2 }), { code: 'conflict' })
  assert.deepEqual(store.read(owner.courseId), before)
  assert.equal(store.readResource('quizzes'), null)
  const context = await teacher('context', { courseId: owner.courseId })
  assert.doesNotMatch(JSON.stringify(context), /private|01943601/)
  assert.deepEqual(run('remove', { type: 'thread', id: thread.id, revision: 3 }).notes, saved.notes)
  const removed = run('remove', { type: 'note', id, revision: 4 })
  assert.deepEqual(removed, { ...empty, revision: 5, files: saved.files })
  assert.deepEqual(run('get'), removed)
})

test('unit notes preserve the page offset and learner excerpt without assuming rendered math equals source', async t => {
  const { run, teacher, owner } = await setup(t)
  await teacher('source_save', { ...owner, title: 'Unit', content: 'x'.repeat(2400) + '$x^2$', reviewed: true })
  const fields = { ...note, unitId: 'u1', offset: 2400, quote: 'x²', revision: 0 }
  assert.throws(() => run('note', { ...fields, unitId: 'u2' }), { code: 'not_found' })
  assert.throws(() => run('note', { ...fields, offset: 2406 }), { code: 'invalid' })
  const [row] = run('note', fields).notes
  assert.deepEqual([row.offset, row.unitId, row.quote], [2400, 'u1', 'x²'])
})

test('invalid inputs, unexpected host fields and corrupt resources cannot overwrite local data', async t => {
  const { run, store, owner } = await setup(t)
  for (const [command, fields] of [
    ['thread', { ...thread, history: ['secret'] }], ['thread', { ...thread, id: '../private' }],
    ['add', { ...file, path: 'secret' }], ['add', { ...file, content: '\0' }],
    ['add', { ...file, content: 'x'.repeat(3000001) }], ['add', { ...file, kind: 'binary' }],
    ['note', note], ['note', { ...note, fileId: thread.id, unitId: 'u1' }],
    ['note', { ...note, fileId: thread.id, offset: 1 }], ['note', { ...note, unitId: 'u1', answer: ' ' }],
  ]) assert.throws(() => run(command, { ...fields, revision: 0 }), { code: 'invalid' })
  assert.deepEqual(run('get'), empty)
  const key = 'workspace-' + hash(JSON.stringify([owner.courseId, owner.sessionId]))
  store.writeResource(key, 0, { ...owner, sessionId: 'elsewhere', files: [], notes: [], threads: [] }, owner)
  assert.throws(() => run('get'), { code: 'corrupt' })
  assert.throws(() => run('add', { ...file, revision: 1 }), { code: 'corrupt' })
  assert.equal(store.readResource(key).revision, 1)
})

test('the thread limit does not prevent renaming or removing an existing reference', async t => {
  const { run } = await setup(t)
  for (let revision = 0; revision < 32; revision++) {
    const id = thread.id.slice(0, -2) + revision.toString(16).padStart(2, '0')
    run('thread', { id, title: 'Course ' + revision, revision })
  }
  assert.throws(() => run('thread', { ...thread, revision: 32 }), { code: 'capacity' })
  const { id } = run('get').threads[0]
  const renamed = run('thread', { id, title: 'New title', revision: 32 })
  assert.equal(renamed.threads[0].title, 'New title')
  assert.equal(run('remove', { type: 'thread', id, revision: 33 }).threads.length, 31)
  assert.equal(run('thread', { ...thread, revision: 34 }).threads.length, 32)
})

test('all workspace reads and writes require the authenticated local browser', async t => {
  const { owner, teacher } = await setup(t)
  const server = await startWorkspace(teacher, {})
  t.after(() => server.close())
  const { origin, hash } = new URL(server.url)
  const post = (command, args = {}, token = hash.slice(1)) => fetch(origin + '/api/workspace_' + command, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-teacher': token },
    body: JSON.stringify({ ...owner, ...args }),
  })
  for (const command of ['get', 'file', 'add', 'note', 'thread', 'remove']) {
    assert.equal((await post(command, {}, 'wrong')).status, 403)
  }
  assert.deepEqual(await (await post('get')).json(), empty)
  const content = '课'.repeat(25000)
  const added = await (await post('add', { ...file, content, revision: 0 })).json()
  const fileId = added.files[0].id
  assert.equal((await (await post('file', { fileId })).json()).content, content)
  const saved = await (await post('note', { ...note, fileId, revision: 1 })).json()
  assert.equal(saved.notes[0].answer, note.answer)
  assert.equal((await post('thread', { ...thread, revision: 1 })).status, 409)
  assert.equal((await post('thread', { ...thread, revision: 2 })).status, 200)
  const removed = await (await post('remove', { type: 'note', id: saved.notes[0].id, revision: 3 })).json()
  assert.deepEqual(removed, { ...added, threads: [thread], revision: 4 })
})
