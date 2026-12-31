import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

async function setup(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-cues-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let time = 10000
  const restart = () => createTeacher(createDesktopStore(dir), { now: () => ++time })
  const run = restart()
  const courseId = 'math'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Calculus' })
  const save = args => run('learning_checkpoint', { courseId, sessionId, revision, lesson: 'PRIVATE ' + 'x'.repeat(2000), ...args })
  const recall = () => restart()('learning_plan', { courseId, compact: true, includeLesson: false })
  return { dir, run, save, recall, courseId, sessionId }
}

test('recall is bounded and read-only across restarts, deduplicates recent labels, and never promotes the cursor', async t => {
  const { dir, save, recall, run, courseId, sessionId } = await setup(t)
  await run('workspace_add', { courseId, sessionId, revision: 0, title: 'PRIVATE book', content: 'PRIVATE', kind: 'paper' })
  for (let n = 1; n <= 10; n++) await save({ point: 'prepared', covered: ['term' + n] })
  await save({ point: 'Chain rule', covered: ['Term5', 'term10'] })
  const files = () => readdirSync(dir).map(name => [name, readFileSync(join(dir, name))])
  const snapshot = files()
  const compact = await recall()
  assert.deepEqual(compact.memory, { current: 'Chain rule',
    topics: ['Term5', 'term10', 'term9', 'term8', 'term7', 'term6', 'term4', 'term3'] })
  assert.doesNotMatch(JSON.stringify(compact), /PRIVATE|prepared|source|fileId|evidence|instructions/)
  const full = await run('learning_plan', { courseId })
  const resume = await run('learning_plan', { courseId, compact: true })
  assert.deepEqual(resume.workflow, full.workflow)
  assert.deepEqual(full.memory, compact.memory)
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 5)
  assert.deepEqual(files(), snapshot)
  assert.equal((await run('topic_memory', { topic: 'term5' })).state, 'empty')
})

test('recording only short cues rejects transcripts, URLs and malformed labels', async t => {
  const { save, recall } = await setup(t)
  await save({ point: '梯度', covered: ['方向导数'] })
  for (const bad of [{ point: 'x'.repeat(33) }, { covered: ['a','b','c','d'] },
    { point: 'https://example.org' }, { covered: ['first\nsecond'] }, { point: ' ' },
    { point: 'a\u202Eb' }, { recentPoints: [] }]) {
    await assert.rejects(save(bad), { code: 'invalid' })
  }
  assert.deepEqual((await recall()).memory, { topics: ['方向导数'], current: '梯度' })
})

test('only submitted questions in this live course add topics, regardless of grade or assistance', async t => {
  const { run, save, recall, courseId, sessionId } = await setup(t)
  await run('graph_save', { revision: 0, nodes: [{ id: 'slope', label: '斜率' }] })
  await run('start', { courseId: 'other', goal: 'Physics' })
  await save({ covered: ['函数'] })
  for (const [id, course] of [['velocity','other'],['slope',courseId]]) {
    const { revision } = await run('quiz_save', { courseId: course, quizId: id, title: 'PRIVATE', questions: [{
      type: 'single', prompt: 'PRIVATE', options: ['A','B'], correct: [1], explanation: 'PRIVATE',
      knowledgeId: id, familyId: id,
    }] })
    assert.deepEqual((await recall()).memory.topics, ['函数'])
    await run('quiz_submit', { quizId: id, revision, answers: [[0]], assisted: true })
  }
  assert.deepEqual((await recall()).memory, { current: '斜率', topics: ['斜率','函数'] })
  await run('step', { courseId, sessionId, revision: 1, action: 'finish' })
  await run('archive', { courseId, sessionId, revision: 2 })
  await run('start', { courseId, goal: 'Calculus' })
  assert.deepEqual((await recall()).memory, { topics: [] })
})
