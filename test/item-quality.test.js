import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore, upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence, runQuiz } from '../src/quiz-service.js'
import { itemQuality } from '../src/core/item-quality.js'

const { NOW, loadClient, sampleDeck, sampleQuestion } = await upstreamModule('test/learning-helpers.mjs')
const { callJson, memory } = loadClient()

test('retained attempt and first independent counts agree with DSH for comparable attempts', () => {
  const question = sampleQuestion({ id: 'one', prompt: 'PRIVATE', answer: 0 })
  const deck = sampleDeck({ questions: [question] })
  for (const first of [{}, { explanationViewedBefore: true }, { mode: 'review' }, { attemptNumber: 2 }]) {
    for (const right of [true, false]) {
      const attempts = [first, { mode: 'retry', attemptNumber: 3 }].map((fields, i) =>
        callJson('buildLearningAttempt', { deck, question, id: 'a' + i, submittedAt: NOW + i,
          eventSchemaVersion: 2, selected: [right || i ? 0 : 1], ...fields }))
      const before = { ...memory.stats }
      const expected = callJson('buildItemQuality', [deck], [...attempts, attempts[0]], [])
      assert.deepEqual(memory.stats, before)
      const events = attempts.map((a, i) => ({
        courseId: 'os', sessionId: 's', quizId: 'quiz', index: 0, topic: 'vm', timestamp: NOW + i,
        attempt: a.attemptNumber, correct: a.isCorrect, assisted: a.explanationViewedBefore,
        retry: a.attemptNumber > 1 || a.mode === 'review',
      }))
      const { rows: [row] } = itemQuality([...events.toReversed(), events[0]], NOW + 1)
      for (const key of ['number', 'attemptCount', 'independentCount', 'correctCount']) {
        assert.equal(row[key], expected.rows[0][key], key)
      }
    }
  }
})

function fixture() {
  const store = quizStore()
  const question = { type: 'multiple', prompt: 'PRIVATE', options: ['A', 'B', 'C', 'D'],
    correct: [0, 2], explanation: 'PRIVATE', knowledgeId: 'gd', familyId: 'sign',
    optionMisconceptions: [null, 'private-tag', null, 'private-tag'] }
  const save = (quizId, fields = {}) => runQuiz(store, 'quiz_save', { courseId: 'gd', quizId,
    title: 'PRIVATE', questions: [{ ...question, familyId: quizId, prompt: 'PRIVATE ' + quizId, ...fields }] })
  const submit = (quizId, answer, assisted = false) => {
    const { revision } = store.readResource('quizzes')
    runQuiz(store, 'quiz_submit', { quizId, revision, answers: [answer], assisted }, () => NOW + revision)
  }
  return { store, save, submit, report: () => itemQuality(readEvidence(store, 'gd'), NOW + 1000) }
}

test('different choices can repeat a tag, omissions and legacy hypotheses cannot identify a chosen distractor', () => {
  const { save, submit, report } = fixture()
  save('a')
  save('b')
  save('c', { familyId: undefined, optionMisconceptions: undefined, misconceptionId: 'legacy' })
  assert.deepEqual(report(), { rows: [], flaggedCount: 0 })
  submit('a', [0, 2])
  submit('b', [1, 3])
  submit('b', [0])
  assert.deepEqual(report().rows[0].flags, ['repeated-miss'])
  submit('b', [3])
  submit('c', [1])
  submit('c', [1])
  const result = report()
  assert.equal(result.flaggedCount, 2)
  assert.deepEqual(result.rows.map(r => [r.quizId, r.flags]), [
    ['b', ['repeated-miss', 'repeated-tag']], ['c', ['repeated-miss']], ['a', []],
  ])
  assert.equal(result.rows[0].independentCount, 1)
  assert.equal(result.rows[0].missCount, 3)
  assert.equal(result.rows[1].familyId, null)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private-tag|legacy|selected|options|answers|distractor|prompt/)
})

test('only independent first misses in distinct families of one topic support cross-family review', () => {
  const { store, save, submit, report } = fixture()
  for (const [id, fields] of [['first', {}], ['copy', { familyId: 'first' }],
    ['assisted', {}], ['other', { knowledgeId: 'elsewhere' }], ['second', {}]]) {
    save(id, fields)
    submit(id, [1], id === 'assisted')
    if (id !== 'second') assert.equal(report().flaggedCount, 0)
  }
  const snapshot = JSON.stringify(store.readResource('quizzes'))
  const result = report()
  assert.equal(result.flaggedCount, 2)
  assert.deepEqual(result.rows.slice(0, 2).map(row => [row.quizId, row.flags]),
    [['first', ['cross-family']], ['second', ['cross-family']]])
  assert.equal(result.rows.find(r => r.quizId === 'copy').independentCount, 0)
  const events = readEvidence({ read: store.read, readResource: () => JSON.parse(snapshot) }, 'gd')
  assert.deepEqual(itemQuality([...events, ...events].reverse(), NOW + 1000), result)
  assert.equal(itemQuality(events, events[0].timestamp - 1).flaggedCount, 0)
  assert.equal(JSON.stringify(store.readResource('quizzes')), snapshot)
})
