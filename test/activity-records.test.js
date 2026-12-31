import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { ratingRecords } from '../src/insights-service.js'
import { experimentRecords, experimentSummary } from '../src/experiment-service.js'
import { examples } from '../web/experiment.js'

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-activity-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const restart = () => createDesktopStore(root)
  const store = restart()
  const run = createTeacher(store)
  async function start(courseId) {
    const { sessionId } = await run('start', { courseId, goal: 'Private course' })
    return { courseId, sessionId }
  }
  return { store, run, restart, start, owner: await start('os'), other: await start('ml') }
}

test('ratings export only learner labels and clear under the captured revision without changing grades', async t => {
  const { store, run, restart, owner, other } = await setup(t)
  const rate = (who, revision, rating) => run('item_rate', {
    ...who, quizId: who.courseId, number: 1, rating, revision,
  })
  for (const who of [owner, other]) {
    const quizId = who.courseId
    const { revision } = await run('quiz_save', { courseId: who.courseId, quizId, title: 'Private', questions: [{
      type: 'single', prompt: 'Private question', options: ['Private A', 'Private B'], correct: [0],
      explanation: 'Secret', knowledgeId: 'mapping', familyId: quizId,
    }] })
    await run('quiz_submit', { quizId, revision, answers: [[1]] })
    await rate(who, 0, 'unclear')
  }
  const bank = store.readResource('quizzes')
  const before = ratingRecords(store, owner)
  assert.equal(before.count, 1)
  assert.deepEqual(before.exportData(), [{ quizId: 'os', number: 1, rating: 'unclear' }])
  await rate(owner, 1, 'key')
  assert.throws(before.clear, { code: 'conflict' })
  const current = ratingRecords(store, owner)
  assert.equal(current.exportData()[0].rating, 'key')
  current.clear()
  await assert.rejects(rate(owner, current.revision, 'clear'), { code: 'conflict' })
  const empty = ratingRecords(restart(), owner)
  assert.equal(empty.revision, 3)
  assert.equal(empty.count, 0)
  assert.deepEqual(empty.exportData(), [])
  empty.clear()
  assert.equal(ratingRecords(store, owner).revision, 3)
  assert.deepEqual(ratingRecords(store, other).exportData(), [{ quizId: 'ml', number: 1, rating: 'unclear' }])
  assert.deepEqual(store.readResource('quizzes'), bank)
})

test('observation clear preserves experiments, rejects stale tabs and permits fresh observations after restart', async t => {
  const { store, run, restart, owner, other } = await setup(t)
  const spec = examples[0]
  const create = courseId => run('experiment_save', { spec, courseId })
  const observe = ({ experimentId, revision }) =>
    run('experiment_observe', { experimentId, revision, observed: 2, predicted: 1 })
  const open = ({ experimentId }) => run('experiment_open', { experimentId })
  const foreign = await observe(await create(other.courseId))
  const general = await observe(await create())
  const untouched = await create(owner.courseId)
  const first = await observe(await create(owner.courseId))
  const before = experimentRecords(store, owner)
  assert.equal(before.count, 1)
  assert.deepEqual(before.exportData(), [{ experimentId: first.experimentId, steps: first.steps,
    observation: { observed: 2, predicted: 1, complete: first.steps === 2 } }])
  const second = await observe(await create(owner.courseId))
  assert.throws(before.clear, { code: 'conflict' })
  const current = experimentRecords(store, owner)
  assert.equal(current.count, 2)
  current.clear()
  const empty = experimentRecords(restart(), owner)
  assert.deepEqual(empty.exportData(), [])
  assert.equal(empty.revision, current.revision + 1)
  empty.clear()
  assert.equal(experimentRecords(store, owner).revision, empty.revision)
  assert.deepEqual(experimentSummary(store, owner.courseId), { count: 3, latest: null })
  for (const row of [foreign, general, untouched]) assert.deepEqual(await open(row), { ...row, spec })
  for (const row of [first, second]) {
    await assert.rejects(observe(row), { code: 'conflict' })
    const cleared = await open(row)
    assert.deepEqual(cleared, { ...row, spec, revision: row.revision + 1, observation: null })
    await observe(cleared)
  }
  assert.equal(experimentRecords(store, owner).count, 2)
})

test('reusing a course ID does not allow access to an archived session or clearing its observations', async t => {
  const { store, run, owner, start } = await setup(t)
  const { experimentId } = await run('experiment_save', { courseId: owner.courseId, spec: examples[0] })
  await run('experiment_observe', { experimentId, revision: 1, observed: 2, predicted: 0 })
  const old = experimentRecords(store, owner)
  const original = store.readResource('experiments')
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  const replacement = await start(owner.courseId)
  assert.throws(old.clear, { code: 'conflict' })
  for (const records of [ratingRecords, experimentRecords]) {
    assert.throws(() => records(store, owner), { code: 'conflict' })
    assert.equal(records(store, replacement).count, 0)
    records(store, replacement).clear()
  }
  assert.deepEqual(store.readResource('experiments'), original)
})
