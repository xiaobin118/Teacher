import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore } from '../scripts/dsh-test-helpers.mjs'
import { runQuiz, readEvidence } from '../src/quiz-service.js'
import { diagnoseMisconceptions } from '../src/core/diagnosis.js'

const q = {
  type: 'multiple', prompt: 'Choose two', options: ['A', 'B', 'C', 'D', 'E', 'F'], correct: [0, 2],
  explanation: 'Private', knowledgeId: 'gd', familyId: 'updates',
  optionMisconceptions: [null, 'sign', null, 'scale', 'sign', null],
}
const save = (store, fields = {}) => runQuiz(store, 'quiz_save', {
  courseId: 'gd', quizId: 'check', title: 'Topic', questions: [{ ...q, ...fields }],
})
const submit = (store, answers, revision = 1) => runQuiz(store, 'quiz_submit',
  { quizId: 'check', revision, assisted: false, answers: [answers] }, () => revision)

test('only actual selected tags survive reload, even for repeated labels and partial answers', () => {
  const store = quizStore()
  save(store)
  assert.doesNotMatch(JSON.stringify(runQuiz(store, 'quiz_open', { quizId: 'check' })),
    /sign|scale|optionMisconceptions|Private/)
  for (const [i, [selected, expected]] of [
    [[1, 4, 3], ['sign', 'scale']], [[0], []], [[0, 2, 5], []], [[3], ['scale']], [[2, 0], []],
  ].entries()) {
    submit(store, selected, i + 1)
    const saved = JSON.stringify(store.readResource('quizzes'))
    const history = JSON.parse(saved).value[0].history
    assert.doesNotMatch(JSON.stringify(history), /answers|selected|sign|scale|options/)
    const rows = readEvidence({ read: store.read, readResource: () => JSON.parse(saved) })
    assert.deepEqual(rows[0].misconceptionIds, expected)
    assert.deepEqual(diagnoseMisconceptions(rows, 10).map(r => r.supportingEvidenceCount), [1, 1])
  }
})

test('partial retries cannot manufacture hits for skipped questions', () => {
  const store = quizStore()
  runQuiz(store, 'quiz_save', { courseId: 'gd', quizId: 'check', title: 'Mixed',
    questions: [q, { ...q, familyId: 'other', prompt: 'Next' }] })
  runQuiz(store, 'quiz_submit', { quizId: 'check', revision: 1, answers: [[1], [0, 2]], assisted: false })
  runQuiz(store, 'quiz_submit', { quizId: 'check', revision: 2, retry: true, answers: [[3]], assisted: false })
  assert.equal(readEvidence(store).length, 3)
  store.readResource('quizzes').value[0].history[1].hits = '0201'
  assert.throws(() => readEvidence(store), { code: 'corrupt' })
})

test('legacy decks stay unchanged and invalid author mappings fail before saving', () => {
  for (const fields of [
    { optionMisconceptions: [null, 'wrong'] }, { optionMisconceptions: ['wrong', null, null, null, null, null] },
    { misconceptionId: 'legacy' }, { verificationTargets: ['x', 'x'] }, { familyId: undefined },
  ]) assert.throws(() => save(quizStore(), fields), { code: 'invalid' })
  const store = quizStore()
  save(store, { optionMisconceptions: undefined, misconceptionId: 'legacy' })
  submit(store, [1])
  assert.equal(store.readResource('quizzes').value[0].history[0].hits, undefined)
  assert.equal(readEvidence(store)[0].misconceptionId, 'legacy')
  assert.deepEqual(diagnoseMisconceptions(readEvidence(store), 1), [])
})

test('reject missing or impossible tag snapshots, including hits on correct questions', () => {
  for (const hits of [undefined, '0', 'ff', '01', 'zz']) {
    const store = quizStore()
    save(store)
    submit(store, [0, 2])
    store.readResource('quizzes').value[0].history[0].hits = hits
    assert.throws(() => readEvidence(store), { code: 'corrupt' })
  }
})
