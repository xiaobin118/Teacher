import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

const lesson = 'Compare the two mappings. Which table is consulted first?'
const quizId = 'probe'
const question = { type: 'single', prompt: 'PRIVATE question', options: ['A', 'B'],
  knowledgeId: 'vm', familyId: 'vm.one', correct: [1], explanation: 'PRIVATE key' }
async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-flow-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let time = 1000
  const run = (name, fields) => createTeacher(createDesktopStore(root), { now: () => time })(name, fields)
  const courseId = 'os'
  const { sessionId, revision } = await run('start', { courseId, goal: 'OS', topics: ['vm'] })
  const owner = { courseId, sessionId }
  const check = fields => run('learning_checkpoint', { ...owner, revision, lesson, ...fields })
  const workflow = async (fields = { courseId }) => (await run('learning_plan', fields)).workflow
  const quiz = id => run('quiz_save', { courseId: id, quizId, title: 'Check', questions: [question] })
  return { owner, run, check, workflow, quiz, tick: () => { time += 86400000 } }
}

test('live workflow restores the latest lesson with its pending artifacts until a real submission', async t => {
  const { owner, run, check, workflow, quiz } = await setup(t)
  const { revision } = await quiz(owner.courseId)
  assert.equal((await workflow()).quizId, quizId)
  const { fileId } = await run('workspace_ui', { ...owner, revision: 0, title: 'Demo', source: 'PRIVATE source' })
  await check({ fileId, lesson: 'previous' })
  assert.equal((await workflow()).stage, 'interactive')
  assert.deepEqual(await check({ quizId, fileId }), { saved: true })
  const current = await workflow()
  assert.equal(current.stage, 'practice')
  assert.equal(current.lesson, lesson)
  assert.equal(current.quizId, quizId)
  assert.equal(current.fileId, fileId)
  assert.doesNotMatch(JSON.stringify(current), /PRIVATE|previous/)
  await run('quiz_submit', { quizId, revision, answers: [[0]], assisted: false })
  const review = await workflow()
  assert.equal(review.stage, 'review')
  assert.equal(review.target, 'vm')
  assert.equal(review.lesson, undefined)
  assert.equal(review.quizId, undefined)
  assert.deepEqual((await run('learning_plan', { courseId: owner.courseId })).reviewFamilies, ['vm.one'])
  await assert.rejects(check({ quizId }), { code: 'conflict' })
  await run('quiz_save', { courseId: owner.courseId, quizId: 'next', title: 'Follow-up',
    questions: [{ ...question, familyId: 'vm.two', prompt: 'New situation' }] })
  assert.equal((await workflow()).quizId, 'next')
  assert.equal((await workflow()).stage, 'practice')
  assert.equal((await run('open', { courseId: owner.courseId })).revision, 1)
})

test('a correct check invalidates even a lesson-only checkpoint and becomes due on the review clock', async t => {
  const { owner, run, check, workflow, quiz, tick } = await setup(t)
  await check({})
  assert.equal((await workflow()).lesson, lesson)
  const { revision } = await quiz(owner.courseId)
  assert.equal((await workflow()).stage, 'practice')
  await check({})
  assert.equal((await workflow()).lesson, lesson)
  await run('quiz_submit', { quizId, revision, answers: [[1]], assisted: false })
  const fresh = await workflow()
  assert.equal(fresh.lesson, undefined)
  assert.equal(fresh.quizId, undefined)
  assert.notEqual(fresh.stage, 'review')
  tick()
  assert.equal((await workflow()).stage, 'review')
})

test('a unit progress change invalidates the saved lesson without touching the course revision', async t => {
  const { run, owner, check, workflow } = await setup(t)
  await run('source_save', { ...owner, title: 'VM', content: '# Paging\nPage tables', reviewed: true })
  await check({})
  await run('curriculum_update', { ...owner, revision: 0, focus: 'u1' })
  assert.equal((await workflow()).lesson, undefined)
  assert.equal((await run('open', { courseId: owner.courseId })).revision, 1)
})

test('checkpoint writes reject wrong owners, stale revisions and non-interactive files', async t => {
  const { run, check, owner, quiz, workflow } = await setup(t)
  const { sessionId } = await run('start', { courseId: 'other', goal: 'Other' })
  await quiz('other')
  const { fileId } = await run('workspace_ui', { courseId: 'other', sessionId, revision: 0,
    title: 'Other', source: 'PRIVATE' })
  const { files } = await run('workspace_add', { ...owner, revision: 0, kind: 'code', title: 'Code', content: 'PRIVATE' })
  for (const fields of [{ quizId }, { fileId }, { fileId: files[0].id }]) {
    await assert.rejects(check(fields), { code: 'not_found' })
  }
  for (const fields of [{ sessionId }, { revision: 2 }]) await assert.rejects(check(fields), { code: 'conflict' })
  await assert.rejects(check({ answers: ['PRIVATE'] }), { code: 'invalid' })
  await assert.rejects(check({ lesson: ' ' }), { code: 'invalid' })
  assert.equal((await workflow()).lesson, undefined)
})

test('progress changes and archived courses cannot resurrect the old checkpoint', async t => {
  const { run, check, owner, workflow } = await setup(t)
  assert.equal((await workflow({ goal: 'New' })).stage, 'start')
  await check({})
  await run('step', { ...owner, revision: 1, action: 'respond' })
  assert.equal((await workflow()).stage, 'discuss')
  assert.equal((await workflow()).lesson, undefined)
  await assert.rejects(check({}), { code: 'conflict' })
  await run('step', { ...owner, revision: 2, action: 'pause' })
  assert.equal((await workflow()).stage, 'resume')
  assert.equal((await workflow({})).stage, 'clarify')
  await run('step', { ...owner, revision: 3, action: 'resume' })
  await run('step', { ...owner, revision: 4, action: 'finish' })
  await run('archive', { ...owner, revision: 5 })
  await run('start', { courseId: owner.courseId, goal: 'OS' })
  assert.equal((await workflow()).lesson, undefined)
  await assert.rejects(check({}), { code: 'conflict' })
})

test('recent continuation follows saved steps and actual submissions across courses without a tutorial step', async t => {
  const { run, check, quiz, tick } = await setup(t)
  const recent = async () => (await run('learning_plan', {})).courseId
  tick()
  await run('start', { courseId: 'math', goal: 'Math' })
  assert.equal(await recent(), 'math')
  tick()
  await check({})
  assert.equal(await recent(), 'os')
  const { revision } = await quiz('math')
  tick()
  await run('quiz_submit', { quizId, revision, answers: [[0]], assisted: false })
  assert.equal(await recent(), 'math')
  assert.equal((await run('open', { courseId: 'math' })).revision, 1)
})
