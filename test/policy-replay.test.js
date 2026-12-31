import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence, runQuiz } from '../src/quiz-service.js'
import { policyReplay } from '../src/core/policy-replay.js'
import { recent } from '../src/core/evidence.js'

test('current policy compares the same quiz prefix with and without diagnosis, without exposing answers', () => {
  const store = quizStore()
  const gap = 'sign'
  function submit(timestamp, correct, extra = {}, assisted = false, knowledgeId = 'slope') {
    const quizId = 'private-deck-' + timestamp
    const { revision } = runQuiz(store, 'quiz_save', {
      courseId: 'gd', quizId, title: 'PRIVATE', questions: [{
        type: 'single', prompt: 'PRIVATE question ' + timestamp, options: ['PRIVATE correct', 'PRIVATE distractor'],
        correct: [0], explanation: 'PRIVATE explanation', knowledgeId, familyId: 'private-family-' + timestamp, ...extra,
      }],
    })
    runQuiz(store, 'quiz_submit', { quizId, revision, answers: [[correct ? 0 : 1]], assisted }, () => timestamp)
  }
  submit(1, true, {}, false, 'axis')
  submit(2, true, {}, true)
  const tag = { optionMisconceptions: [null, gap] }
  submit(3, false, tag)
  submit(4, false, tag)
  submit(5, true)
  submit(6, true, { verificationTargets: [gap] }, true)
  submit(7, true, { verificationTargets: [gap] })
  const history = Object.freeze(readEvidence(store, 'gd').map(Object.freeze))
  const result = policyReplay(history, 7)
  const { rows } = result
  assert.equal(result.mode, 'simulated')
  assert.equal(result.total, 7)
  assert.deepEqual(rows.map(r => r.suggestion.reason),
    ['transfer', 'independent', 'contrast', 'counterexample', 'counterexample', 'counterexample', 'transfer'])
  assert.deepEqual(rows.map(r => r.baseline.reason),
    ['transfer', 'independent', 'recheck', 'recheck', 'transfer', 'transfer', 'transfer'])
  assert.deepEqual(rows.map(r => r.changed), [false, false, true, true, true, true, false])
  assert.deepEqual(rows.map(r => r.diagnosis[0]?.state),
    [undefined, undefined, 'suspected', 'needs_verification', 'needs_verification', 'needs_verification', 'improving'])
  assert.equal(rows[1].assisted, 1)
  assert.equal(rows[1].independent, 0)
  assert.equal(rows[5].diagnosis[0].counterevidenceCount, 0)
  assert.deepEqual(rows[6].diagnosis, [{ topic: 'slope', misconceptionId: gap, state: 'improving',
    supportingEvidenceCount: 2, counterevidenceCount: 1 }])
  assert.doesNotMatch(JSON.stringify(result), /private|answer|option|familyId|quizId|sessionId|verificationTargets/i)
  for (const { timestamp } of rows) {
    const prefix = history.filter(e => e.timestamp <= timestamp)
    assert.deepEqual(policyReplay(history, timestamp), policyReplay(prefix, timestamp))
    assert.deepEqual(policyReplay(prefix, timestamp).rows, rows.slice(0, timestamp))
  }
})

function event(time, changes = {}) {
  return { courseId: 'one', sessionId: 'first', quizId: 'q' + time, attempt: 1, index: 0, timestamp: time,
    familyId: 'f' + time, topic: 'slope', retry: false, assisted: false, correct: true, ...changes }
}

test('one simultaneous miss and targeted check produce one conservative decision regardless of order', () => {
  const miss = event(1, { correct: false, misconceptionIds: ['sign'] })
  const check = event(1, { index: 1, familyId: 'new', verificationTargets: ['sign'] })
  const { rows } = policyReplay([miss, check], 1)
  assert.deepEqual(rows, policyReplay([check, miss, miss], 1).rows)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].independent, 2)
  assert.equal(rows[0].misses, 1)
  assert.equal(rows[0].correct, 1)
  assert.equal(rows[0].diagnosis[0].state, 'needs_reassessment')
  assert.equal(rows[0].suggestion.reason, 'contrast')
  assert.equal(rows[0].baseline.reason, 'recheck')
})

test('replay keeps previous evidence beyond the displayed window but expires diagnoses at each decision time', () => {
  const miss = event(0, { correct: false, misconceptionIds: ['gap'] })
  const events = [miss, ...Array.from({ length: 21 }, (_, i) => event(i + 1, { assisted: true })), event(recent + 1)]
  const { total, rows } = policyReplay(events, recent + 1)
  assert.equal(total, 23)
  assert.equal(rows.length, 20)
  assert.equal(rows[0].timestamp, 3)
  assert.equal(rows[0].diagnosis[0].state, 'suspected')
  assert.deepEqual(rows.at(-1).diagnosis, [])
  assert.equal(rows.at(-1).changed, false)
})

test('replay rejects mixed sessions, ignores future results and separates exclusions from independent grades', () => {
  assert.throws(() => policyReplay([event(1), event(2, { sessionId: 'second' })], 2), TypeError)
  assert.throws(() => policyReplay([event(1), event(2, { courseId: 'other' })], 2), TypeError)
  assert.deepEqual(policyReplay([event(2)], 1), { mode: 'simulated', total: 0, rows: [] })
  const duplicate = { ...event(1), timestamp: 2, correct: false }
  for (const cutoff of [1, 2]) {
    assert.deepEqual(policyReplay([duplicate, event(1)], cutoff), policyReplay([event(1)], cutoff))
  }
  const events = [{ retry: true, assisted: true }, { familiar: true }, { assisted: null }, { familyId: undefined },
    { externalHelp: true }, { hintLevel: 1 }].map((changes, index) => event(0, { index, ...changes }))
  const { rows: [row] } = policyReplay(events, 0)
  assert.equal(row.excluded, 4)
  assert.equal(row.assisted, 2)
  assert.equal(row.independent, 0)
  assert.equal(row.suggestion.reason, 'independent')
  assert.equal(row.changed, false)
})
