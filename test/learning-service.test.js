import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-learning-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let time = 1000
  const store = createDesktopStore(root)
  const restart = () => createTeacher(createDesktopStore(root), { now: () => time })
  return { root, store, restart, run: restart(), tick: ms => { time += ms } }
}
const defaults = { instructions: '', method: 'guided', pace: 'normal', interactive: 'auto',
  questions: 3, hints: 2, auto: true }

test('personal style uses a separate revision, persists and rejects stale or malformed edits', async t => {
  const { root, store, run, restart } = setup(t)
  assert.deepEqual(await run('learning_style', {}), { revision: 0, style: defaults })
  assert.equal((await run('learning_plan', {})).recommendation.action, 'clarify')
  assert.deepEqual(readdirSync(root), [])
  const style = { instructions: '# 示例\n先推导', pace: 'slow', method: 'example', interactive: 'never',
    questions: 0, hints: 1, auto: false }
  for (const bad of [{ hints: 0 }, { questions: 9 }, { auto: 1 }, { instructions: 'x'.repeat(6001) },
    { method: 'wrong' }, { instructions: 'a\0b' }, { url: 'secret' }]) {
    await assert.rejects(run('learning_style_save', { revision: 0, style: { ...style, ...bad } }), { code: 'invalid' })
  }
  const saved = await run('learning_style_save', { revision: 0, style })
  assert.deepEqual(saved, { revision: 1, style })
  assert.deepEqual(await restart()('learning_style', {}), saved)
  await assert.rejects(run('learning_style_save', { revision: 0, style }), { code: 'conflict' })
  assert.deepEqual((await run('learning_plan', { goal: 'Test' })).style, style)
  store.writeResource('learning-style', 1, { ...style, hints: 5 })
  await assert.rejects(run('learning_style_save', { revision: 2, style }), { code: 'corrupt' })
})

test('new and existing lesson plans use the detailed default without rewriting personal preferences or compact recall', async t => {
  const { run, restart } = setup(t)
  const goal = 'CS336'
  const courseId = 'course'
  const { style } = await run('learning_plan', { goal })
  assert.match(style.instructions, /多章节/)
  assert.match(style.instructions, /图解/)
  await run('start', { courseId, goal })
  assert.deepEqual((await restart()('learning_plan', { courseId })).style, style)
  assert.deepEqual(await run('learning_style', {}), { revision: 0, style: defaults })
  const compact = await run('learning_plan', { courseId, compact: true })
  assert.ok(!('style' in compact))
  await run('learning_style_save', { revision: 0, style: { ...defaults, instructions: '只给提示' } })
  assert.equal((await restart()('learning_plan', { courseId })).style.instructions, '只给提示')
  const socratic = { ...defaults, method: 'socratic' }
  await run('learning_style_save', { revision: 1, style: socratic })
  assert.deepEqual((await run('learning_plan', { courseId })).style, socratic)
  await run('learning_style_save', { revision: 2, style: { ...defaults, instructions: '  ' } })
  assert.deepEqual((await restart()('learning_plan', { courseId })).style, style)
})

test('course selection is exact, tie-safe and never starts or advances a lesson', async t => {
  const { run, tick } = setup(t)
  const start = (courseId, goal) => run('start', { courseId, goal })
  const plan = args => run('learning_plan', args)
  await start('a', 'Math')
  await start('b', 'Physics')
  assert.equal((await plan({})).recommendation.action, 'clarify')
  tick(1)
  await start('c', 'Math')
  assert.equal((await plan({})).courseId, 'c')
  assert.equal((await plan({ goal: 'Physics' })).courseId, 'b')
  assert.equal((await plan({ goal: 'Math' })).candidates.length, 2)
  assert.equal((await plan({ courseId: 'a', goal: 'Math' })).courseId, 'a')
  await assert.rejects(plan({ courseId: 'a', goal: 'Physics' }), { code: 'conflict' })
  await assert.rejects(plan({ courseId: 'missing' }), { code: 'not_found' })
  const fresh = await plan({ goal: 'Math II' })
  assert.equal(fresh.courseId, undefined)
  assert.equal(fresh.recommendation.action, 'start')
  assert.deepEqual((await run('list', {})).map(row => row.revision), [1, 1, 1])
})

test('plans reuse pending artifacts and derive independent evidence without exposing private text', async t => {
  const { run, tick } = setup(t)
  const courseId = 'os'
  const { sessionId } = await run('start', { courseId, goal: 'OS', topics: ['cache'] })
  const owner = { courseId, sessionId }
  await run('source_save', { ...owner, title: 'Book', content: '# PRIVATE\nNotes', reviewed: true })
  await run('curriculum_update', { ...owner, revision: 0, focus: 'u1' })
  const profile = await run('learner_profile', { ...owner, unitId: 'u1' })
  const { fileId } = await run('workspace_ui', { ...owner, revision: 0, title: 'Demo', source: 'PRIVATE UI' })
  const quizId = 'check'
  const question = { type: 'single', knowledgeId: profile.topic, familyId: 'vm', prompt: 'PRIVATE',
    options: ['PRIVATE A', 'B'], correct: [0], explanation: 'PRIVATE' }
  const { revision } = await run('quiz_save', { courseId, quizId, title: 'Check', questions: [question] })
  const plan = () => run('learning_plan', { courseId })
  const pending = await plan()
  const [book] = pending.resume.sources
  assert.equal(book.startLine, 1)
  assert.equal(book.endLine, 2)
  assert.equal(book.title, 'Book')
  assert.deepEqual(pending.profile, profile.decision)
  assert.deepEqual(pending.interactive, [{ id: fileId, title: 'Demo' }])
  assert.equal(pending.recommendation.quizId, quizId)
  assert.doesNotMatch(JSON.stringify(pending), /PRIVATE|sessionId|prompt|answer/)
  await run('quiz_submit', { quizId, revision, answers: [[0]], assisted: false })
  tick(86400000)
  const due = await plan()
  assert.deepEqual(due.evidence.independent, { total: 1, correct: 1 })
  assert.equal(due.daily[0].topic, profile.topic)
  assert.equal(due.recommendation.quizId, undefined)
  assert.equal((await run('open', { courseId })).revision, 1)
})

test('preferences affect the recommendation without authorizing creation or changing pending work', async t => {
  const { run } = setup(t)
  const courseId = 'os'
  const { sessionId } = await run('start', { courseId, goal: 'OS' })
  const { fileId } = await run('workspace_ui', { courseId, sessionId, revision: 0, title: 'Demo', source: 'PRIVATE' })
  const plan = () => run('learning_plan', {})
  const style = { ...defaults, interactive: 'always', auto: false }
  await run('learning_style_save', { revision: 0, style })
  assert.deepEqual((await plan()).recommendation, { action: 'interactive', reason: 'reuse', fileId })
  await run('learning_style_save', { revision: 1, style: { ...style, interactive: 'never', questions: 0 } })
  assert.equal((await plan()).recommendation.action, 'example')
  await run('step', { courseId, sessionId, revision: 1, action: 'respond' })
  assert.equal((await plan()).recommendation.action, 'discuss')
  await run('step', { courseId, sessionId, revision: 2, action: 'pause' })
  assert.equal((await plan()).recommendation.action, 'clarify')
  assert.equal((await run('learning_plan', { courseId })).recommendation.action, 'resume')
  assert.deepEqual((await run('quiz_list', { courseId })).quizzes, [])
})

test('plan selects a targeted ninth pending deck before clipping and respects a different saved lesson', async t => {
  const { run, restart, tick } = setup(t)
  const courseId = 'os'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Virtual memory' })
  const save = (quizId, extra) => run('quiz_save', { courseId, quizId, title: quizId, questions: [{
    type: 'single', prompt: 'PRIVATE ' + quizId, knowledgeId: 'vm', familyId: quizId,
    options: ['A', 'B'], correct: [0], explanation: 'PRIVATE key', ...extra,
  }] })
  for (const quizId of ['one', 'two']) {
    const deck = await save(quizId, { optionMisconceptions: [null, 'translation'] })
    await run('quiz_submit', { quizId, revision: deck.revision, answers: [[1]], assisted: false })
    tick(100)
  }
  for (let i = 0; i < 8; i++) await save('ordinary-' + i)
  await save('probe', { verificationTargets: ['translation'] })
  const plan = await restart()('learning_plan', { courseId })
  assert.equal(plan.quizzes.length, 8)
  assert.equal(plan.quizzes[0].quizId, 'probe')
  assert.equal(plan.workflow.quizId, 'probe')
  assert.equal(plan.recommendation.selectionReason, 'failure')
  assert.doesNotMatch(JSON.stringify(plan), /PRIVATE|translation|verificationTargets/)
  await run('learning_checkpoint', { courseId, sessionId, revision, quizId: 'ordinary-4', lesson: 'Finish this one' })
  const resumed = await restart()('learning_plan', { courseId })
  assert.equal(resumed.workflow.quizId, 'ordinary-4')
  assert.equal(resumed.recommendation.selectionReason, undefined)
  assert.equal(resumed.workflow.lesson, 'Finish this one')
})
