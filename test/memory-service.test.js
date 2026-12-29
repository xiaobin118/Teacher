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
    const quizId = 'private.' + role
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'Private title', questions: [{
      knowledgeId: topic, role, familyId: quizId, prompt: quizId, type: 'single', options: ['A', 'B'],
      correct: [0], explanation: 'Private key', misconceptionId: 'private.mistake',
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
  assert.equal(report.courses.length, 2)
  assert.deepEqual(report.retention, { total: 1, correct: 0 })
  assert.doesNotMatch(JSON.stringify(report), /private|sessionId|quizId|explanation|familyId|answers|options/i)
  await run('step', { courseId: 'systems', sessionId: first.sessionId, revision: first.revision, action: 'finish' })
  await run('archive', { courseId: 'systems', sessionId: first.sessionId, revision: 2 })
  await run('start', { courseId: 'systems', goal: 'Other' })
  const updated = await read()
  assert.equal(updated.courses.length, 1)
  assert.equal(updated.state, 'unverified')
  assert.equal(updated.history[0].kind, 'noBaseline')
  assert.deepEqual(updated.retention, { total: 0, correct: 0 })
})
