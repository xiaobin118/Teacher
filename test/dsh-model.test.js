import test from 'node:test'
import assert from 'node:assert/strict'
import { upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { studentModel } from '../src/core/student-model.js'
import { dshReview, reviewQueue } from '../src/core/review.js'

const { loadClient, makeAttempt, NOW, DAY } = await upstreamModule('test/learning-helpers.mjs')
const { callJson } = loadClient()
const event = (quizId, days, extra = {}) => ({
  courseId: 'os', sessionId: 's', quizId, index: 0, attempt: 1, topic: 'os.vm',
  timestamp: NOW + DAY * days, correct: true, retry: false, assisted: false, ...extra,
})

// Only construct equivalent inputs for fields available to both implementations.
function upstream(events, now) {
  const attempts = events.map(e => makeAttempt({
    id: e.quizId + '-' + e.attempt, deckId: e.quizId, questionId: 'q0',
    knowledgeIds: [e.topic], submittedAt: e.timestamp, attemptNumber: e.attempt,
    eventSchemaVersion: 2, misconceptionSnapshots: [],
    ...(e.verificationTargets && { verificationTargets: e.verificationTargets }),
    explanationViewedBefore: Boolean(e.solutionSeen), isCorrect: e.correct,
    selected: [e.correct ? 0 : 1], correctAnswers: [0],
  }))
  const { evidence, counts } = callJson('deriveQuizEvidence', attempts, now)
  assert.equal(counts.invalid, 0)
  const queue = callJson('buildReviewSchedule', evidence, now)
  assert.deepEqual(dshReview(events, now), queue.map(({ knowledgeId, ...row }) => ({ topic: knowledgeId, ...row })))
  return { model: callJson('buildStudentModel', evidence), queue }
}

test('BKT matches retained DSH observations, including retries, clock cutoff and duplicate replay', () => {
  const events = [
    event('a', 0, { correct: false }), event('a', 1, { retry: true, attempt: 2, solutionSeen: true }),
    event('b', 2), event('c', 3, { topic: 'io' }), event('later', 4),
  ]
  const now = NOW + 3 * DAY
  const replay = [...events, ...structuredClone(events)].reverse()
  const { model } = upstream(replay, now)
  assert.equal(model.length, 2)
  const rows = studentModel(replay, now)
  assert.deepEqual(rows, studentModel(events, now))
  assert.deepEqual(rows, model.map(({ knowledgeId, subject, misconceptionReferences, ...row }) => ({
    ...row, topic: knowledgeId, policyVersion: 'teacher-independent-v1', calibrated: false,
  })))
})

test('desktop exclusions never reveal the BKT prior or move a review deadline', () => {
  for (const fields of [
    { assisted: null }, { assisted: true }, { hintLevel: 1 }, { externalHelp: true },
    { solutionSeen: true }, { familiar: true }, { retry: true, attempt: 2 },
  ]) {
    const input = [event('help', 0, fields)]
    const [row] = studentModel(input, NOW)
    assert.deepEqual([row.independentEvidenceCount, row.masteryEstimate, row.evidenceStatus], [0, null, 'unknown'])
    assert.equal(reviewQueue(input, NOW)[0].dueAt, null)
    assert.equal(dshReview(input, NOW)[0].reviewReason, 'insufficient_evidence')
  }
  assert.deepEqual(studentModel([event('future', 1)], NOW), [])
})

test('a long streak can reverse even after rounding to probability one', () => {
  const events = Array.from({ length: 160 }, (_, i) => event('q' + i, i, { correct: i < 90 }))
  assert.equal(studentModel(events, NOW + 89 * DAY)[0].masteryEstimate, 1)
  const now = NOW + 160 * DAY
  const [row] = studentModel(events, now)
  assert.ok(row.masteryEstimate < 0.01)
  assert.equal(row.masteryEstimate, upstream(events, now).model[0].masteryEstimate)
})

test('elapsed intervals agree on early, due, overdue and capped successes', () => {
  const events = []
  for (const days of [0, 0.5, 1, 6, 13, 27, 57]) {
    const now = NOW + days * DAY
    events.push(event('q' + events.length, days))
    const [expected] = upstream(events, now).queue
    const [actual] = reviewQueue(events, now)
    assert.equal(actual.dueAt, expected.nextReviewAt)
    assert.equal(Math.min(actual.delayedChecks + 1, 5), expected.stage)
  }
  const late = NOW + 88 * DAY
  assert.equal(upstream(events, late).queue[0].status, 'overdue')
  assert.equal(reviewQueue(events, late)[0].status, 'due')
})

test('desktop keeps its full day after failure even when DSH already restarts', () => {
  const events = [event('miss', 0, { correct: false }), event('early', 0.5)]
  const now = NOW + DAY
  assert.equal(upstream(events, now).queue[0].nextReviewAt, NOW + 1.5 * DAY)
  assert.equal(reviewQueue(events, now)[0].status, 'refresh')
  events.push(event('new', 1))
  assert.equal(reviewQueue(events, now)[0].dueAt, NOW + 2 * DAY)
})

test('DSH ranks targeted failures and due checks using the last independent result', () => {
  const verificationTargets = ['swap']
  const input = [
    event('a', 0, { topic: 'a', correct: false }),
    event('b', 0, { topic: 'b', correct: false, verificationTargets }),
    event('c', 0, { topic: 'c', verificationTargets }),
    event('c', 1, { topic: 'c', retry: true, attempt: 2, solutionSeen: true }),
    event('d', 0, { topic: 'd' }),
  ]
  const { queue } = upstream(input, NOW + DAY)
  assert.deepEqual(queue.map(row => [row.knowledgeId, row.priority]), [
    ['b', 401], ['a', 400], ['c', 201], ['d', 200],
  ])
})

test('review replay honors the first retained copy before applying the clock cutoff', () => {
  const events = [event('same', 1), event('same', 0)]
  assert.deepEqual(upstream(events, NOW).queue, [])
  assert.deepEqual(reviewQueue(events, NOW), [])
  assert.deepEqual(studentModel(events, NOW), [])
})
