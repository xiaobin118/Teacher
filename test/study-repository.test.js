import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { scope } from '../src/shared/contracts.js'
import { studyContext, loadCurriculum } from '../src/curriculum-service.js'
import { readCheckpoint } from '../src/learning-checkpoint.js'

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-study-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const run = createTeacher(store)
  const courseId = 'os'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Memory' })
  const context = scope(store, { courseId, sessionId })
  const { owner, key } = context
  await run('source_save', { ...owner, title: 'PRIVATE', content: '# One\nPRIVATE', reviewed: true })
  return { store, run, context, owner, study: 'study-' + key, checkpoint: 'checkpoint-' + key,
    lesson: { ...owner, revision, lesson: 'Compare.' } }
}

test('missing study and checkpoint do not write defaults, old records reopen without new fields', async t => {
  const { store, run, context, owner, study, checkpoint, lesson } = await setup(t)
  assert.deepEqual(studyContext(store, owner), { resource: study, revision: 0 })
  assert.deepEqual(readCheckpoint(store, owner, context.key), { revision: 0 })
  assert.deepEqual(loadCurriculum(store, context).progress, { ...owner, track: 'official', changes: {}, supplements: [] })
  assert.equal(store.readResource(study), null)
  assert.equal(store.readResource(checkpoint), null)
  store.writeResource(study, 0, { ...owner, track: 'official', focus: 'u1', changes: { u1: { topic: 'paging' } } })
  const legacy = { ...lesson, savedAt: 10, deckCount: 0, attempts: 0, studyRevision: 1 }
  store.writeResource(checkpoint, 0, legacy)
  const metadataOnly = { readResource(key) { assert.equal(key, study); return store.readResource(key) } }
  assert.deepEqual(studyContext(metadataOnly, owner).study, { unitId: 'u1', track: 'official', topic: 'paging' })
  assert.deepEqual(readCheckpoint(store, owner, context.key), { revision: 1, value: legacy })
  assert.equal((await run('learning_plan', { courseId: owner.courseId })).workflow.lesson, lesson.lesson)
  await run('curriculum_update', { ...owner, revision: 1, unitId: 'u1', starred: true })
  assert.deepEqual(store.readResource(study).value.supplements, [])
  assert.equal((await run('learning_plan', { courseId: owner.courseId })).workflow.lesson, undefined)
})

test('cross-session, invalid envelopes and out-of-range stored units cannot pass the shared read boundary', async t => {
  const { store, context, owner, study, lesson } = await setup(t)
  const progress = { ...owner, track: 'official', changes: {} }
  const checkpoint = { ...lesson, savedAt: 10, deckCount: 0, attempts: 0, studyRevision: 0 }
  for (const [revision, changes] of [[0, {}], [1, { sessionId: 'old' }], [1, { courseId: 'other' }]]) {
    const stub = value => ({ readResource: () => ({ revision, value: { ...value, ...changes } }) })
    assert.throws(() => studyContext(stub(progress), owner), { code: 'corrupt' })
    assert.throws(() => readCheckpoint(stub(checkpoint), owner, context.key), { code: 'corrupt' })
  }
  for (const change of [{ focus: 'u2' }, { changes: { u2: {} } },
    { supplements: [{ unitId: 'u2', url: 'https://example.org/', label: 'Paper' }] }]) {
    const stub = { readResource: key => key === study
      ? { revision: 1, value: { ...progress, ...change } } : store.readResource(key) }
    assert.throws(() => loadCurriculum(stub, context), { code: 'corrupt' })
  }
})

test('checkpoint validates generated data and atomically guards course, route, study, library and activities', async t => {
  const { store, run, context, owner, study, checkpoint, lesson } = await setup(t)
  const invalidTime = createTeacher(store, { now: () => -1 })
  await assert.rejects(invalidTime('learning_checkpoint', lesson), { code: 'invalid' })
  assert.equal(store.readResource(checkpoint), null)
  const { items: [book] } = await run('library_list', { courseId: owner.courseId })
  const citation = { id: book.id, digest: book.versions[0].digest, startLine: 1, endLine: 1 }
  await run('route_save', { ...owner, revision: 0, units: [{ id: 'u1', title: 'Paging', objective: 'Trace',
    check: 'Compare', prerequisites: [], sources: [citation] }] })
  const update = { ...lesson, routeUnit: { id: 'u1', revision: 1 } }
  await run('learning_checkpoint', update)
  const first = store.readResource(checkpoint)
  const race = createTeacher({ ...store, writeResource(key, revision, value, course, guards) {
    assert.equal(key, checkpoint)
    assert.equal(revision, first.revision)
    assert.deepEqual(course, { ...owner, revision: lesson.revision })
    assert.deepEqual(guards, { library: 0, quizzes: 0, [study]: 0,
      ['workspace-' + context.key]: 0, ['route-' + context.key]: 1 })
    store.writeResource(study, 0, { ...owner, track: 'official', changes: {} }, owner)
    return store.writeResource(key, revision, value, course, guards)
  } })
  await assert.rejects(race('learning_checkpoint', { ...update, lesson: 'New' }), { code: 'conflict' })
  assert.deepEqual(store.readResource(checkpoint), first)
})
