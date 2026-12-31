import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { quizRecords, readEvidence } from '../src/quiz-service.js'
import { checkCapacity } from '../src/quiz/schema.js'

const question = { type: 'single', knowledgeId: 'vm', prompt: 'PRIVATE prompt', correct: [0],
  options: ['PRIVATE A', 'PRIVATE B'], explanation: 'PRIVATE explanation',
  optionMisconceptions: [null, 'secret-tag'], hints: ['PRIVATE hint'], familyId: 'paging' }

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-quiz-records-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const run = createTeacher(store, { now: () => 1000 })
  async function start(courseId) {
    const { sessionId } = await run('start', { courseId, goal: 'PRIVATE goal' })
    return { courseId, sessionId }
  }
  const owner = await start('os')
  const other = await start('net')
  const save = (quizId, courseId = owner.courseId) =>
    run('quiz_save', { courseId, quizId, title: 'PRIVATE title', questions: [question] })
  const records = (target = owner) => quizRecords(store, target)
  const list = (courseId = owner.courseId) => run('quiz_list', { courseId })
  return { run, owner, other, store, start, save, records, list }
}

test('exports grades, actual hint levels and corrected IDs only, then clears the selected session in one write', async t => {
  const { store, run, save, owner, other, records, list } = await setup(t)
  await save('unopened')
  await save('used')
  await run('quiz_hint', { quizId: 'used', index: 0, revision: 2 })
  await run('quiz_submit', { quizId: 'used', revision: 3, assisted: false, answers: [[1]] })
  await run('quiz_topic_save', { ...owner, quizId: 'used', index: 0, topic: 'vm', target: 'tlb', revision: 4 })
  await save('hinted')
  await run('quiz_hint', { quizId: 'hinted', revision: 6, index: 0 })
  const preview = records()
  assert.equal(preview.count, 2)
  assert.equal(preview.revision, 7)
  const data = preview.exportData()
  assert.deepEqual(data, [
    { quizId: 'used', attempts: 1, latest: { correct: 0, total: 1, retry: false }, missedNumbers: [1],
      corrections: [{ number: 1, originalTopic: 'vm', topic: 'tlb' }], hints: [],
      events: [{ number: 1, topic: 'tlb', attempt: 1, correct: false, assisted: true, retry: false,
        hintLevel: 1, timestamp: 1000, familyId: 'paging' }] },
    { quizId: 'hinted', attempts: 0, latest: null, missedNumbers: [], hints: [{ number: 1, level: 1 }],
      corrections: [], events: [] },
  ])
  await save('foreign', other.courseId)
  await run('quiz_submit', { quizId: 'foreign', revision: 8, answers: [[0]], assisted: false })
  assert.deepEqual(records().exportData(), data)
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|secret-tag|foreign|familiar|sessionId|answers|options/)
  assert.throws(() => preview.clear(), { code: 'conflict' })
  const before = store.readResource('quizzes')
  const foreign = records(other).exportData()
  records().clear()
  const after = store.readResource('quizzes')
  assert.equal(after.revision, before.revision + 1)
  assert.deepEqual(after.value[0], before.value[0])
  assert.deepEqual(records(other).exportData(), foreign)
  assert.deepEqual(readEvidence(store, owner.courseId), [])
  const result = await list()
  assert.equal(result.resetRevision, after.revision)
  assert.equal(result.quizzes.length, 3)
  assert.equal((await list(other.courseId)).resetRevision, undefined)
  assert.equal((await run('quiz_list', {})).resetRevision, undefined)
  for (const deck of after.value.slice(1)) {
    assert.deepEqual(deck.questions, [question])
    assert.equal(deck.attempts, 0)
    assert.equal(deck.latest, null)
    assert.deepEqual(deck.missed, [])
    for (const field of ['pending', 'exposed', 'history', 'topicOverrides']) assert.ok(!(field in deck))
  }
  assert.deepEqual(records().exportData(), [])
  records().clear()
  assert.equal(records().revision, after.revision)
  const opened = await run('quiz_open', { quizId: 'used' })
  assert.equal(opened.questions[0].knowledgeId, 'vm')
  assert.equal(opened.questions[0].hintLevel, 0)
  await assert.rejects(run('quiz_submit', { quizId: 'used', revision: before.revision, answers: [[0]] }), { code: 'conflict' })
  await run('quiz_submit', { quizId: 'used', revision: opened.revision, answers: [[0]] })
  assert.equal((await list()).resetRevision, after.revision)
  records().clear()
  assert.equal((await list()).resetRevision, after.revision + 2)
})

test('archiving and reusing an ID prevents a delayed clear even when the bank revision is unchanged', async t => {
  const { run, start, save, records, owner, store } = await setup(t)
  await save('old')
  await run('quiz_hint', { quizId: 'old', revision: 1, index: 0 })
  const delayed = records()
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  assert.throws(() => records(), { code: 'not_found' })
  const active = await start(owner.courseId)
  assert.throws(() => records(), { code: 'conflict' })
  assert.throws(() => delayed.clear(), { code: 'conflict' })
  assert.equal(records(active).count, 0)
  await save('new')
  await run('quiz_hint', { quizId: 'new', revision: 3, index: 0 })
  records(active).clear()
  assert.equal(store.readResource('quizzes').value.find(q => q.quizId === 'old').pending, '1')
})

test('a reset invalidates only its course checkpoint and recomputes exposure without changing another export', async t => {
  const { run, store, owner, other, records, save } = await setup(t)
  await save('local')
  await save('foreign', other.courseId)
  const checkpoint = (who, lesson) => run('learning_checkpoint', { ...who, revision: 1, lesson })
  const plan = who => run('learning_plan', { courseId: who.courseId })
  await checkpoint(owner, 'Before')
  await run('quiz_submit', { quizId: 'local', revision: 2, answers: [[0]], assisted: false })
  await run('quiz_submit', { quizId: 'foreign', revision: 3, answers: [[0]], assisted: false })
  await checkpoint(other, 'Elsewhere')
  const exported = records(other).exportData()
  assert.equal(readEvidence(store, other.courseId)[0].familiar, true)
  records().clear()
  assert.equal(readEvidence(store, other.courseId)[0].familiar, undefined)
  assert.deepEqual(records(other).exportData(), exported)
  assert.equal((await plan(other)).workflow.lesson, 'Elsewhere')
  assert.equal((await plan(owner)).workflow.lesson, undefined)
  await checkpoint(owner, 'After')
  assert.equal((await plan(owner)).workflow.lesson, 'After')
  await run('quiz_hint', { quizId: 'local', revision: 5, index: 0 })
  records().clear()
  assert.equal((await plan(owner)).workflow.lesson, undefined)
})

test('legacy score-only decks can be reset without inventing history or charging the authoring budget', async t => {
  const { save, store, records } = await setup(t)
  await save('legacy')
  const { value } = store.readResource('quizzes')
  Object.assign(value[0], { attempts: 5, latest: { total: 1, correct: 1, retry: false } })
  store.writeResource('quizzes', 1, value)
  assert.deepEqual(records().exportData()[0].events, [])
  records().clear()
  assert.equal(records().count, 0)
  const reset = store.readResource('quizzes')
  reset.value[0].resetRevision = reset.revision + 2
  store.writeResource('quizzes', reset.revision, reset.value)
  assert.throws(records, { code: 'corrupt' })

  const full = [{ questions: [], title: '' }]
  const size = () => Buffer.byteLength(JSON.stringify({ schemaVersion: 1, key: 'quizzes', revision: 2,
    value: [{ ...full[0], attempts: 0, latest: null, missed: [] }] }))
  full[0].title = 'x'.repeat(1024 * 1024 - size())
  checkCapacity(full, 1)
  full[0].resetRevision = 1
  checkCapacity(full, 1)
  full[0].title += 'x'
  assert.throws(() => checkCapacity(full, 1), { code: 'capacity' })
})
