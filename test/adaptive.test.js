import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

const day = 86_400_000
const courseId = 'os'
const contrast = { reason: 'contrast', goalId: 'tlb' }
const counterexample = { reason: 'counterexample', goalId: 'tlb' }
const identity = ({ sessionId, revision, evidence }) => ({ courseId, sessionId, revision, evidence })
const rejectedFocus = error => ['conflict', 'invalid'].includes(error.code)

async function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-adaptive-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let clock = 180 * day
  const restart = () => createTeacher(createDesktopStore(root), { now: () => clock })
  const run = restart()
  const lesson = await run('start', { courseId, goal: 'Memory', topics: ['tlb'] })
  async function context(client = run, brief = false) {
    const view = await client('context', { courseId, brief })
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|"answers"|"options"|"explanation"|"feedback"/)
    return view
  }
  function save(quizId, fields = {}) {
    return run('quiz_save', { courseId, quizId, title: 'Memory', questions: [{
      type: 'single', prompt: 'PRIVATE question ' + quizId, options: ['A', 'B'], correct: [1],
      explanation: 'PRIVATE solution', knowledgeId: 'tlb', familyId: 'family.' + quizId,
      misconceptionId: 'miss.is.fault', ...fields,
    }] })
  }
  async function answer(quizId, correct = false, assisted = false) {
    const { revision } = await save(quizId)
    return run('quiz_submit', { quizId, revision, answers: [[correct ? 1 : 0]], assistance: [assisted] })
  }
  return { run, restart, lesson, context, save, answer, advance: ms => { clock += ms } }
}

test('independent misses in distinct families move from contrast to a counterexample without advancing the lesson', async t => {
  const { run, lesson, context, answer, advance } = await fixture(t)
  await answer('lookup')
  assert.deepEqual((await context()).suggestion, { action: 'quiz', ...contrast })
  advance(1)
  await answer('mapping')
  const view = await context()
  assert.deepEqual(view.suggestion, { action: 'example', ...counterexample })
  await run('signal', { ...identity(view), request: 'example', focus: counterexample })
  const pending = await context()
  assert.deepEqual(pending.focus, counterexample)
  const card = { message: 'Consider a resident page.', question: 'What can a lookup miss?' }
  await run('teach', { ...identity(pending), ...card })
  const delivered = await context()
  assert.deepEqual(delivered.card, card)
  assert.equal(delivered.request, null)
  assert.ok(delivered.focus == null)
  assert.deepEqual(await run('open', { courseId }), lesson)
})

test('a focused quiz request survives restart and brief refresh until a quiz is saved', async t => {
  const { run, context, restart, answer, save } = await fixture(t)
  await answer('lookup')
  await run('signal', { ...identity(await context()), request: 'quiz', focus: contrast })
  const client = restart()
  for (const brief of [false, true]) {
    const pending = await context(client, brief)
    assert.equal(pending.request, 'quiz')
    assert.deepEqual(pending.focus, contrast)
  }
  await save('mapping')
  const fresh = await context(client)
  assert.equal(fresh.request, null)
  assert.ok(fresh.focus == null)
  assert.equal(fresh.suggestion.reason, 'untried')
})

test('unrelated quizzes and premature teaching cannot erase a focused request', async t => {
  const { run, context, answer, save } = await fixture(t)
  await answer('lookup')
  await run('signal', { ...identity(await context()), request: 'quiz', focus: contrast })
  await save('other', { knowledgeId: 'compiler' })
  const pending = await context()
  assert.deepEqual(pending.focus, contrast)
  await assert.rejects(run('teach', { ...identity(pending), message: 'Ready', question: 'Try?' }), { code: 'conflict' })
  assert.deepEqual(await context(), pending)
  await save('fresh')
  assert.equal((await context()).request, null)
})

test('retention needs a saved retention deck, prior cards do not hide newly eligible topics', async t => {
  const { run, context, answer, save, advance } = await fixture(t)
  await answer('lookup', true)
  await run('teach', { ...identity(await context()), message: 'Look up the mapping', question: 'Why?' })
  assert.equal((await context()).cardPrior, undefined)
  advance(7 * day)
  const due = await context()
  assert.equal(due.cardPrior, true)
  const focus = { reason: 'retention', goalId: 'tlb' }
  await run('signal', { ...identity(due), request: 'quiz', focus })
  await save('practice', { role: 'near' })
  assert.deepEqual((await context()).focus, focus)
  await save('delayed', { role: 'retention' })
  assert.equal((await context()).request, null)
})

test('branch requests match the selected parents across later graph edits', async t => {
  const { run, context, answer, save } = await fixture(t)
  const parents = ['pages', 'cache']
  const nodes = [...parents, 'other'].map(id => ({ id }))
  await run('graph_save', { revision: 0, nodes: [...nodes, { id: 'tlb', prerequisites: parents }] })
  await answer('lookup')
  const focus = { reason: 'branches', goalId: 'tlb' }
  await run('signal', { ...identity(await context()), request: 'quiz', focus })
  await run('graph_save', { revision: 1, nodes: [...nodes, { id: 'tlb', prerequisites: ['other'] }] })
  await save('unrelated', { knowledgeId: 'other' })
  assert.deepEqual((await context()).focus, focus)
  await save('parent', { knowledgeId: 'pages' })
  assert.equal((await context()).request, null)
})

test('a mixed result leads to an experiment, then a fresh check, without creating a second experiment', async t => {
  const { run, restart, context, save, answer, advance } = await fixture(t)
  await answer('first', true)
  advance(1)
  const { revision } = await save('second', { misconceptionId: undefined })
  await run('quiz_submit', { quizId: 'second', revision, assistance: [false], answers: [[0]] })
  const mixed = await context()
  const focus = { goalId: 'tlb', reason: 'apply' }
  assert.deepEqual(mixed.suggestion, { ...focus, action: 'experiment' })
  await run('signal', { ...identity(mixed), request: 'experiment', focus })
  const spec = { title: 'Lookup', question: 'Hit?', transfer: 'Next?', unit: '',
    frames: [{ label: 'A', value: 0, note: 'Empty' }, { label: 'B', value: 1, note: 'Present' }] }
  await run('experiment_save', { spec })
  assert.deepEqual((await context()).focus, focus)
  const lab = await run('experiment_save', { courseId, spec })
  const waiting = await context(restart())
  assert.equal(waiting.request, null)
  assert.deepEqual(waiting.suggestion, { action: 'experiment', reason: 'unfinished' })
  await run('experiment_observe', { experimentId: lab.experimentId, revision: lab.revision, observed: 2, predicted: 1 })
  assert.deepEqual((await context()).suggestion, { action: 'quiz', goalId: 'tlb', reason: 'recheck' })
})

test('a manual signal replaces the focus even for the same request and takes priority', async t => {
  const { run, context, answer } = await fixture(t)
  await answer('lookup')
  await run('signal', { ...identity(await context()), request: 'quiz', focus: contrast })
  await run('signal', { ...identity(await context()), request: 'quiz' })
  const manual = await context()
  assert.deepEqual(manual.suggestion, { action: 'quiz', reason: 'requested' })
  assert.ok(manual.focus == null)
  await assert.rejects(run('signal', { ...identity(manual), request: 'quiz', focus: contrast }), rejectedFocus)
  assert.deepEqual(await context(), manual)
})

test('a lesson step expires both the request and its focus', async t => {
  const { run, context, answer, lesson } = await fixture(t)
  await answer('lookup')
  await run('signal', { ...identity(await context()), request: 'quiz', focus: contrast })
  const { sessionId, revision } = lesson
  await run('step', { courseId, sessionId, revision, action: 'hint' })
  const next = await context()
  assert.equal(next.request, null)
  assert.ok(next.focus == null)
})

test('a focus must match the current action, reason and topic, even when only the clock changes', async t => {
  const { run, context, answer, advance } = await fixture(t)
  await answer('lookup')
  const view = await context()
  assert.deepEqual(view.suggestion, { action: 'quiz', ...contrast })
  const signal = { ...identity(view), request: 'quiz', focus: contrast }
  for (const change of [
    { request: 'example' },
    { focus: counterexample },
    { focus: { ...contrast, goalId: 'paging' } },
    { focus: { ...contrast, answers: [[1]] } },
  ]) {
    await assert.rejects(run('signal', { ...signal, ...change }), rejectedFocus)
    assert.deepEqual(await context(), view)
  }
  advance(31 * day)
  const expired = await context()
  assert.equal(expired.evidence, view.evidence)
  assert.notDeepEqual(expired.suggestion, view.suggestion)
  await assert.rejects(run('signal', signal), rejectedFocus)
  assert.deepEqual(await context(), expired)
})

test('assisted success alone calls for an independent check', async t => {
  const { context, answer } = await fixture(t)
  await answer('lookup', true, true)
  assert.equal((await context()).suggestion.reason, 'independent')
})

test('independent success calls for recall, then a retention quiz after seven elapsed days', async t => {
  const { run, lesson, context, restart, answer, advance } = await fixture(t)
  await answer('lookup', true)
  const first = await context()
  assert.deepEqual(first.suggestion, { action: 'selfExplain', reason: 'recall', goalId: 'tlb' })
  advance(7 * day - 1)
  assert.notEqual((await context()).suggestion?.reason, 'retention')
  advance(1)
  const due = await context(restart(), true)
  assert.equal(due.evidence, first.evidence)
  assert.deepEqual(due.suggestion, { action: 'quiz', reason: 'retention', goalId: 'tlb' })
  assert.deepEqual(await run('open', { courseId }), lesson)
})
