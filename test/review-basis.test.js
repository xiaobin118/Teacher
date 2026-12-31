import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewWithBasis, reviewQueue } from '../src/core/review.js'

function reviewBasis(events, now) {
  const { review, basis } = reviewWithBasis(events, now)
  assert.deepEqual(review, reviewQueue(events, now)[0] ?? null)
  return basis
}

const day = 86_400_000
const attempt = (quizId, timestamp, fields = {}) => ({
  topic: 'vm', courseId: 'os', sessionId: 'session', quizId, timestamp, index: 0,
  attempt: 1, correct: true, retry: false, assisted: false, ...fields,
})

test('simultaneous misses win over correct responses and early recovery does not replace them', () => {
  const events = [
    attempt('intro', 0), attempt('mixed', day), attempt('mixed', day, { index: 2, correct: false }),
    attempt('same-time', day), attempt('too-soon', 2 * day - 1),
  ]
  const expected = { quizId: 'mixed', courseId: 'os', number: 3, timestamp: day }
  assert.deepEqual(reviewBasis(events, 2 * day), expected)
  assert.deepEqual(reviewBasis(events.toReversed(), 2 * day), expected)
  assert.equal(reviewQueue(events, 2 * day)[0].status, 'refresh')
  events.push(attempt('recovery', 2 * day, { index: 1 }))
  assert.deepEqual(reviewBasis(events, 2 * day), { courseId: 'os', quizId: 'recovery', number: 2, timestamp: 2 * day })
})

test('early success updates the queue context without moving the source of the delayed check', () => {
  const events = [attempt('first', 0), attempt('second', day, { courseId: 'arch', index: 4 }),
    attempt('early', day + 1), attempt('hinted', 3 * day, { hintLevel: 1 }),
    attempt('familiar', 4 * day, { familiar: true }), attempt('second', 4 * day, { retry: true, attempt: 2 })]
  const original = structuredClone(events)
  assert.deepEqual(reviewBasis(events, day - 1), { courseId: 'os', quizId: 'first', number: 1, timestamp: 0 })
  assert.deepEqual(reviewBasis(events, 4 * day), { courseId: 'arch', quizId: 'second', number: 5, timestamp: day })
  assert.deepEqual(reviewQueue(events, 4 * day), [{ topic: 'vm', courseId: 'os', quizId: 'early',
    timestamp: day + 1, correct: true, status: 'due', dueAt: 4 * day, intervalDays: 3, delayedChecks: 1 }])
  assert.deepEqual(events, original)
  events.push(attempt('fresh', 4 * day))
  assert.deepEqual(reviewBasis(events, 4 * day), { courseId: 'os', quizId: 'fresh', number: 1, timestamp: 4 * day })
})

test('absent and invalid observations give no basis, non-independent attempts use the queue fallback', () => {
  assert.equal(reviewBasis([], day), null)
  assert.equal(reviewBasis([attempt('future', day + 1), attempt('invalid', -1)], day), null)
  const events = [attempt('unknown', 0, { assisted: null }),
    attempt('repeat', day, { index: undefined, retry: true, attempt: 2 })]
  assert.deepEqual(reviewBasis(events, day), { courseId: 'os', quizId: 'repeat', number: null, timestamp: day })
  assert.equal(reviewQueue(events, day)[0].dueAt, null)
  assert.deepEqual(reviewBasis(events, 0), { courseId: 'os', quizId: 'unknown', number: 1, timestamp: 0 })
})
