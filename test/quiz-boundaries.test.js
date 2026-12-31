import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore } from '../scripts/dsh-test-helpers.mjs'
import { runQuiz, quizSignals } from '../src/quiz-service.js'
import { applyAttempt } from '../src/quiz/attempt.js'
import { collectEvidence, exposureIndex } from '../src/quiz/evidence.js'
import { stored } from '../src/quiz/schema.js'

const quiz = {
  courseId: 'gd', quizId: 'one', title: 'Check',
  questions: [{ type: 'single', prompt: 'PRIVATE prompt', options: ['A', 'B'],
    correct: [0], explanation: 'PRIVATE answer', hints: ['PRIVATE hint'], knowledgeId: 'slope',
    familyId: 'lines', optionMisconceptions: [null, 'sign'] }],
}
const answers = { quizId: 'one', revision: 2, answers: [[1]], assisted: false }

test('a pure hint and submission leave inputs intact and retain only compact attempt data', () => {
  const initial = { ...quiz, attempts: 0, latest: null, missed: [], sessionId: 'session' }
  const before = structuredClone(initial)
  const open = applyAttempt(initial, 'quiz_open', {}, 1)
  assert.equal(open.updated, undefined)
  assert.doesNotMatch(JSON.stringify(open.result), /PRIVATE answer|PRIVATE hint|sign/)
  const hint = applyAttempt(initial, 'quiz_hint', { index: 0 }, 1)
  assert.deepEqual(initial, before)
  const hinted = structuredClone(hint.updated)
  const next = applyAttempt(hint.updated, 'quiz_submit', answers, 2, 500)
  assert.deepEqual(hint.updated, hinted)
  assert.equal(next.result.feedback[0].explanation, 'PRIVATE answer')
  assert.deepEqual(next.updated.history, [{ attempt: 1, timestamp: 500,
    assisted: { external: '0', levels: '1' }, outcomes: '0', hits: '01' }])
  assert.deepEqual(next.updated.exposed, [2])
  const bank = stored.parse({ revision: 3, value: [next.updated] })
  const events = collectEvidence(exposureIndex(bank.value), 'gd')
  assert.equal(events[0].assisted, true)
  assert.deepEqual(events[0].misconceptionIds, ['sign'])
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE|answers|feedback/)
})

test('a rejected commit receives the original revision and session, never feedback or learner choices', () => {
  const store = quizStore()
  runQuiz(store, 'quiz_save', quiz)
  runQuiz(store, 'quiz_hint', { quizId: 'one', revision: 1, index: 0 })
  const before = structuredClone(store.readResource('quizzes'))
  const racing = { ...store, writeResource(key, revision, value, owner) {
    assert.equal(key, 'quizzes')
    assert.equal(revision, 2)
    assert.deepEqual(owner, { courseId: 'gd', sessionId: 'session' })
    assert.doesNotMatch(JSON.stringify(value), /"feedback"|"answers"/)
    throw Object.assign(new Error('conflict'), { code: 'conflict' })
  } }
  assert.throws(() => runQuiz(racing, 'quiz_submit', answers), { code: 'conflict' })
  assert.deepEqual(store.readResource('quizzes'), before)
  runQuiz(store, 'quiz_submit', answers)
  const signals = quizSignals(store, 'gd', 'session')
  assert.equal(signals.evidence().length, 1)
  store.sessionId = 'replacement'
  assert.deepEqual(signals.evidence(), [])
})
