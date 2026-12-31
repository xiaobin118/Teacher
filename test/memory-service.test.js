import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

const day = 86_400_000
test('topic memory is a read-only projection of current sessions across restart, archive and course reuse', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-memory-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  let clock = 100 * day
  const restart = () => createTeacher(createDesktopStore(root), { now: () => clock })
  const run = restart()
  const topic = 'cs.cache'
  const read = () => restart()('topic_memory', { topic })
  const files = () => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => [f.name, readFileSync(join(f.parentPath, f.name))])
  for (const bad of [{}, { topic, sessionId: 'leak' }, { topic: '../os' }]) {
    await assert.rejects(run('topic_memory', bad), { code: 'invalid' })
  }
  assert.equal((await read()).state, 'empty')
  const first = await run('start', { courseId: 'systems', goal: 'Private goal' })
  await run('start', { courseId: 'os', goal: 'Private goal' })
  async function attempt(courseId, role, correct) {
    const quizId = 'cache.' + role
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'Private title', questions: [{
      knowledgeId: topic, role, familyId: quizId, prompt: 'Private prompt ' + quizId, type: 'single', options: ['A', 'B'],
      correct: [0], explanation: 'Private key', misconceptionId: 'cache.mistake',
    }] })
    await run('quiz_submit', { quizId, revision, answers: [[correct ? 0 : 1]], assistance: [false] })
  }
  await attempt('systems', 'practice', true)
  clock += 7 * day
  await attempt('os', 'retention', false)
  const snapshot = files()
  const report = await read()
  assert.deepEqual(files(), snapshot)
  assert.equal(report.state, 'lapsed')
  const latest = { courseId: 'os', quizId: 'cache.retention', number: 1, timestamp: clock }
  const prior = { courseId: 'systems', quizId: 'cache.practice', number: 1, timestamp: clock - 7 * day }
  assert.deepEqual(report.basis, { latest, prior, retention: latest, review: latest, model: latest,
    stale: false, excluded: {} })
  assert.equal(report.courses.length, 2)
  assert.deepEqual(report.retention, { total: 1, correct: 0 })
  assert.deepEqual(report.review, { status: 'refresh', intervalDays: 0, dueAt: clock,
    courseId: 'os', quizId: 'cache.retention', timestamp: clock })
  assert.doesNotMatch(JSON.stringify(report), /private|sessionId|prompt|explanation|answers|options/i)
  await run('step', { courseId: 'systems', sessionId: first.sessionId, revision: first.revision, action: 'finish' })
  await run('archive', { courseId: 'systems', sessionId: first.sessionId, revision: 2 })
  await run('start', { courseId: 'systems', goal: 'Other' })
  const updated = await read()
  assert.deepEqual(updated.basis, { latest: null, retention: null, prior: null, review: latest,
    model: latest, stale: false, excluded: { noBaseline: 1 } })
  assert.equal(updated.courses.length, 1)
  assert.equal(updated.state, 'unverified')
  assert.equal(updated.history[0].kind, 'noBaseline')
  assert.deepEqual(updated.retention, { total: 0, correct: 0 })
})

test('desktop restart 31 days later traces a cross-course check and separates repeated families from retention', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-revisit-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const firstDay = 100 * day
  let clock = firstDay
  const restart = () => createTeacher(createDesktopStore(root), { now: () => clock })
  const topic = 'optics.speed'
  const familyId = 'speed.ratio'
  const question = (prompt, fields = {}) => ({
    type: 'single', prompt, options: ['PRIVATE A', 'PRIVATE B'], correct: [0],
    explanation: 'PRIVATE key', knowledgeId: topic, familyId, role: 'practice', ...fields,
  })
  async function submit(run, courseId, quizId, questions) {
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'PRIVATE title', questions })
    await run('quiz_submit', { quizId, revision, answers: questions.map(() => [0]), assisted: false })
  }
  const initial = restart()
  await initial('start', { courseId: 'physics', goal: 'PRIVATE paper' })
  await submit(initial, 'physics', 'paper', [question('PRIVATE formula')])
  clock += 31 * day
  const later = restart()
  const unknown = await later('topic_memory', { topic: 'unseen' })
  assert.equal(unknown.state, 'empty')
  assert.equal(unknown.model, null)
  assert.equal(unknown.referenceReview, null)
  assert.equal(unknown.review, null)
  assert.deepEqual(unknown.history, [])
  assert.deepEqual(unknown.basis, { latest: null, retention: null, prior: null, model: null,
    review: null, stale: false, excluded: {} })
  const before = await later('topic_memory', { topic })
  assert.equal(before.model.evidenceStatus, 'insufficient_evidence')
  assert.equal(before.model.calibrated, false)
  assert.equal(before.basis.stale, true)
  assert.equal(before.basis.latest.timestamp, firstDay)
  assert.deepEqual(before.review, { status: 'due', intervalDays: 1, dueAt: firstDay + day,
    courseId: 'physics', quizId: 'paper', timestamp: firstDay })
  assert.equal((await later('daily_plan', {})).items[0].kind, 'retention')
  await later('start', { courseId: 'simulation', goal: 'PRIVATE program' })
  // Both questions share a submission time. The familiar variant cannot
  // count independently or establish the baseline for its new sibling.
  await submit(later, 'simulation', 'program', [
    question('PRIVATE changed wording', { role: 'retention' }),
    question('PRIVATE inspect code', { role: 'retention', familyId: 'speed.trace' }),
  ])
  const after = await restart()('topic_memory', { topic })
  assert.equal(after.state, 'retained')
  const last = { courseId: 'simulation', quizId: 'program', number: 2, timestamp: clock }
  assert.deepEqual(after.basis, { latest: last, retention: last, model: last, review: last, prior: null,
    stale: false, excluded: { familiar: 1 } })
  assert.deepEqual(after.independent, { total: 2, correct: 2 })
  assert.deepEqual(after.retention, { total: 1, correct: 1 })
  assert.equal(after.model.independentEvidenceCount, 2)
  assert.equal(after.model.totalEvidenceCount, 3)
  assert.deepEqual(after.courses, [
    { courseId: 'physics', total: 1, correct: 1 },
    { courseId: 'simulation', total: 1, correct: 1 },
  ])
  assert.deepEqual(after.history, [
    { courseId: 'simulation', quizId: 'program', number: 2, familyId: 'speed.trace', timestamp: clock,
      kind: 'retention', correct: true },
    { courseId: 'simulation', quizId: 'program', number: 1, familyId, timestamp: clock, kind: 'familiar', correct: true },
    { courseId: 'physics', quizId: 'paper', number: 1, familyId, timestamp: firstDay, kind: 'practice', correct: true },
  ])
  assert.deepEqual(after.review, { status: 'scheduled', intervalDays: 3, dueAt: clock + 3 * day,
    courseId: 'simulation', quizId: 'program', timestamp: clock })
  assert.doesNotMatch(JSON.stringify(after), /private|sessionId|prompt|explanation|answers|options/i)
})
