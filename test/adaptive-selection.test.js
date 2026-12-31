import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore, upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { runQuiz, selectPendingQuiz } from '../src/quiz-service.js'
import { selectAdaptiveDeck } from '../src/core/adaptive-selection.js'

const { loadClient, makeAttempt, NOW, DAY } = await upstreamModule('test/learning-helpers.mjs')
const { callJson } = loadClient()

test('the winning deck matches DSH ranking across every tier, gain and stable ties', () => {
  const topics = ['failure', 'overdue', 'due', 'diagnostic', 'upcoming', 'a', 'b', 'a']
  const events = topics.map((topic, i) => ({
    topic, quizId: 'past-' + i, index: 0, timestamp: NOW - [0, 3, 1, 0, 0, 0, 0, 0][i] * DAY,
    correct: !['failure', 'a', 'b'].includes(topic), retry: topic === 'diagnostic', assisted: false,
  }))
  const attempts = events.map(e => makeAttempt({
    id: e.quizId, deckId: e.quizId, questionId: 'q0', knowledgeIds: [e.topic], submittedAt: e.timestamp,
    mode: e.retry ? 'retry' : 'practice', selected: [e.correct ? 0 : 1], isCorrect: e.correct,
  }))
  const student = callJson('buildStudentReviewView', attempts, NOW)
  const choices = [...new Set([...topics, 'new'])].map(knowledgeId => ({ quizId: knowledgeId, knowledgeId }))
  choices.unshift({ quizId: 'z', knowledgeId: 'b' })
  while (choices.length) {
    const decks = choices.map(({ quizId, knowledgeId }) =>
      ({ id: quizId, questions: [{ id: 'q1', knowledgeIds: [knowledgeId] }] }))
    const [top] = callJson('selectAdaptiveQuestions', { decks, attempts, student })
    const expected = { quizId: top.deckId, reason: top.reason }
    assert.deepEqual(selectAdaptiveDeck(choices, events, NOW), expected)
    assert.deepEqual(selectAdaptiveDeck(choices.toReversed(), events.toReversed(), NOW), expected)
    choices.splice(choices.findIndex(q => q.quizId === top.deckId), 1)
  }
})

function fixture() {
  const store = quizStore('os')
  store.read = courseId => ({ session: { sessionId: courseId + '-session' } })
  const action = (command, quizId, fields) => runQuiz(store, 'quiz_' + command,
    { quizId, revision: store.readResource('quizzes').revision, ...fields }, () => NOW + store.readResource('quizzes').revision)
  return {
    store,
    save(quizId, extra = {}, courseId = 'os') {
      const question = { type: 'single', prompt: 'PRIVATE ' + quizId, knowledgeId: 'vm', familyId: quizId,
        options: ['A', 'B'], correct: [0], explanation: 'PRIVATE key', hints: ['first'], ...extra }
      runQuiz(store, 'quiz_save', { courseId, quizId, title: quizId, questions: [question] })
    },
    submit: (id, answer) => action('submit', id, { answers: [[answer]], assisted: false }),
    hint: id => action('hint', id, { index: 0 }),
    select: () => selectPendingQuiz(store, 'os', NOW + DAY / 2),
  }
}

test('unanswered decks retain insertion order until evidence exists, hints and familiar variants are excluded', () => {
  const { store, save, submit, hint, select } = fixture()
  assert.equal(select(), undefined)
  save('z')
  save('a', { knowledgeId: 'io' })
  assert.deepEqual(select(), { quizId: 'z', reason: 'untried' })
  hint('z')
  assert.deepEqual(select(), { quizId: 'a', reason: 'untried' })
  submit('z', 0)
  save('same', { familyId: 'z' })
  save('copy', { prompt: ' private  Z ', options: ['B', 'A'] })
  save('fresh')
  assert.deepEqual(select(), { quizId: 'fresh', reason: 'diagnostic' })
  submit('fresh', 0)
  assert.deepEqual(select(), { quizId: 'a', reason: 'new' })
  submit('a', 0)
  assert.equal(select(), undefined)
  store.read = () => ({ session: { sessionId: 'replacement' } })
  assert.equal(select(), undefined)
})

test('targeted checks outrank ordinary questions beyond the display cap until independent counterevidence', () => {
  const { store, save, submit, select } = fixture()
  for (const id of ['first', 'second']) {
    save(id, { optionMisconceptions: [null, 'translation'] })
    submit(id, 1)
  }
  for (let i = 0; i < 8; i++) save('generic-' + i)
  save('target', { verificationTargets: ['translation'] })
  save('z-other-check', { verificationTargets: ['translation'] })
  const before = JSON.stringify(store.readResource('quizzes'))
  assert.deepEqual(select(), { quizId: 'target', reason: 'failure' })
  const restart = { read: store.read, readResource: () => JSON.parse(before) }
  assert.deepEqual(selectPendingQuiz(restart, 'os', NOW + DAY / 2), select())
  assert.equal(JSON.stringify(store.readResource('quizzes')), before)
  submit('target', 0)
  assert.deepEqual(select(), { quizId: 'generic-0', reason: 'upcoming' })
})

test('cross-course hints block exposure, but another course cannot create local priority', () => {
  const { save, submit, hint, select } = fixture()
  save('abroad', {}, 'other')
  hint('abroad')
  save('copy', { familyId: 'abroad' })
  save('transfer', { familyId: 'abroad', knowledgeId: 'paging', role: 'transfer', sourceTopic: 'vm' })
  assert.equal(select(), undefined)
  submit('abroad', 1)
  save('miss', {}, 'other')
  submit('miss', 1)
  save('first', { knowledgeId: 'io' })
  save('next')
  assert.deepEqual(select(), { quizId: 'first', reason: 'untried' })
})
