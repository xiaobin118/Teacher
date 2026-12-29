import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { quizSummary, runQuiz } from '../src/quiz-service.js'

const quiz = {
  courseId: 'os', quizId: 'os.1', title: 'Memory',
  questions: [
    { type: 'single', prompt: 'Resident?', options: ['Yes', 'No'], correct: [0],
      explanation: 'private rationale', knowledgeId: 'os.vm' },
    { type: 'multiple', prompt: 'Select two', options: ['A', 'B', 'C'], correct: [0, 2],
      explanation: 'second rationale', knowledgeId: 'os.tlb' },
  ],
}

function fixture() {
  let state = null
  const store = {
    sessionId: 'os.1',
    read: id => id === 'os' ? { session: { sessionId: store.sessionId } } : null,
    readResource: key => {
      assert.equal(key, 'quizzes')
      return state
    },
    writeResource: (key, revision, value) => {
      assert.equal(key, 'quizzes')
      assert.equal(state?.revision ?? 0, revision)
      return state = { revision: revision + 1, value }
    },
  }
  const run = (cmd, input) => runQuiz(store, 'quiz_' + cmd, input)
  const summary = () => quizSummary(store, 'os')
  return { run, store, summary }
}

test('answer keys stay private until exact-set grading, retries cannot erase unrelated mistakes', () => {
  const { run, summary, store } = fixture()
  const { quizId } = quiz
  assert.equal(summary(), null)
  const saved = run('save', quiz)
  const opened = run('open', { quizId })
  assert.equal(summary().next, 'practice')
  assert.doesNotMatch(JSON.stringify([saved, opened, run('list', {}), summary()]), /"correct"|explanation|rationale/)
  const first = run('submit', { quizId, revision: opened.revision, answers: [[1], [0]] })
  assert.deepEqual(first.latest, { correct: 0, total: 2, retry: false })
  assert.equal(first.feedback[0].explanation, 'private rationale')
  const again = run('submit', { quizId, revision: first.revision, retry: true, answers: [[1], [2, 0]] })
  assert.equal(again.mistakes, 1)
  assert.deepEqual(summary(), { count: 1, latest: { correct: 1, total: 2, retry: true }, weakTopics: ['os.vm'], next: 'retry' })
  const review = run('open', { quizId, retry: true })
  assert.deepEqual(review.questions.map(q => q.index), [0])
  run('submit', { quizId, revision: review.revision, retry: true, answers: [[0]] })
  assert.equal(summary().next, 'transfer')
  assert.throws(() => run('open', { quizId, retry: true }), { code: 'illegal' })
  assert.doesNotMatch(JSON.stringify(store.readResource('quizzes')), /"answers"|"feedback"/)
  assert.doesNotMatch(JSON.stringify([run('list', {}), summary()]), /rationale|Resident|options/)
})

test('session isolation, immutable saves and stale protection across processes', () => {
  const { run, store, summary } = fixture()
  assert.throws(() => run('save', { ...quiz, courseId: 'missing' }), { code: 'not_found' })
  const { revision } = run('save', quiz)
  assert.throws(() => run('save', quiz), { code: 'conflict' })
  const { quizId } = quiz
  const submit = () => run('submit', { quizId, revision, answers: [[0], [1, 0]] })
  assert.equal(submit().latest.correct, 1)
  assert.throws(submit, { code: 'conflict' })
  run('save', { ...quiz, quizId: 'os.2' })
  assert.deepEqual(summary().weakTopics, ['os.tlb'])
  store.sessionId = 'new'
  assert.deepEqual(run('list', {}).quizzes, [])
  assert.equal(summary(), null)
  assert.throws(() => run('open', { quizId }), { code: 'not_found' })
  assert.throws(() => run('submit', { quizId, revision: 3, answers: [[0], [2]] }), { code: 'not_found' })
})

test('malformed decks, invalid choices and corrupt stored state fail closed', () => {
  const { run, store, summary } = fixture()
  for (const change of [{ correct: [0, 0] }, { correct: [1, 0] }, { correct: [2] },
    { type: 'multiple' }, { extra: 1 }, { options: ['yes', ' yes '] }]) {
    assert.throws(() => run('save', { ...quiz, questions: [{ ...quiz.questions[0], ...change }] }), { code: 'invalid' })
  }
  const { revision, quizId } = run('save', quiz)
  for (const answers of [[], [[1]], [[], [0]], [[1, 0], [1]], [[1], [1, 1]], [[0], [3]]]) {
    assert.throws(() => run('submit', { quizId, revision, answers }), { code: 'invalid' })
  }
  assert.equal(store.readResource('quizzes').revision, 1)
  store.readResource = () => ({ revision: 2, value: { quizzes: [null] } })
  assert.throws(summary, { code: 'corrupt' })
})

test('the desktop lock rechecks session identity across archive and recreation', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-quiz-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const run = createTeacher(store)
  const { courseId, quizId } = quiz
  const lesson = await run('start', { courseId, goal: 'Paging' })
  const { revision } = runQuiz(store, 'quiz_save', quiz)
  let delayed
  const pending = { ...store, writeResource(...args) {
    delayed = () => store.writeResource(...args)
    throw Object.assign(new Error('interrupted'), { code: 'busy' })
  } }
  assert.throws(() => runQuiz(pending, 'quiz_submit', { quizId, revision, answers: [[1], [0]] }), { code: 'busy' })
  const { sessionId } = lesson
  const done = await run('step', { courseId, sessionId, revision: lesson.revision, action: 'finish' })
  await run('archive', { courseId, sessionId, revision: done.revision })
  await run('start', { courseId, goal: 'Scheduling' })
  assert.throws(delayed, { code: 'conflict' })
  assert.equal(quizSummary(store, courseId), null)
  assert.equal(store.readResource('quizzes').revision, revision)
})
