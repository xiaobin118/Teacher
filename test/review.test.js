import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewQueue } from '../src/core/review.js'

const day = 86_400_000
const start = Date.UTC(2026, 1, 14, 23, 55)
const event = (quizId, days = 0, fields = {}) => ({
  topic: 'paging', courseId: 'os', sessionId: 'os-1', quizId, index: 0,
  timestamp: start + days * day, retry: false, assisted: false, correct: true, ...fields,
})

test('a fresh unaided check becomes due exactly one elapsed day later', () => {
  const input = [event('intro')]
  const row = { topic: 'paging', courseId: 'os', quizId: 'intro', timestamp: start,
    correct: true, status: 'scheduled', dueAt: start + day, intervalDays: 1, delayedChecks: 0 }
  assert.deepEqual(reviewQueue(input, start - 1), [])
  assert.deepEqual(reviewQueue(input, start + day - 1), [row])
  assert.deepEqual(reviewQueue(input, start + day), [{ ...row, status: 'due' }])
  assert.deepEqual(reviewQueue([], start), [])
})

test('mixed outcomes on one topic prompt targeted refresh irrespective of quiz or question order', () => {
  const input = [
    event('intro'), event('intro', 0, { index: 1, correct: false }),
    event('other', 0, { index: 2, topic: 'cache' }), event('new', 0.5),
  ]
  const before = structuredClone(input)
  const rows = reviewQueue(input, start + day)
  assert.deepEqual(rows[0], { topic: 'paging', courseId: 'os', quizId: 'intro', timestamp: start,
    correct: false, status: 'refresh', dueAt: start, intervalDays: 0, delayedChecks: 0 })
  assert.equal(rows[1].topic, 'cache')
  assert.equal(rows[1].status, 'due')
  assert.deepEqual(reviewQueue(input.toReversed(), start + day), rows)
  assert.deepEqual(input, before)
})

test('early quizzes, repeats and hints cannot postpone a due date or multiply delayed checks', () => {
  const input = [
    event('intro'), event('next', 1), event('extra', 1.5),
    event('extra', 4), event('intro', 4, { retry: true, correct: false }),
    event('hint', 5, { assisted: true }), event('unknown', 6, { assisted: null }),
  ]
  const expected = { topic: 'paging', courseId: 'os', quizId: 'extra', timestamp: start + 1.5 * day,
    correct: true, status: 'due', dueAt: start + 4 * day, intervalDays: 3, delayedChecks: 1 }
  assert.deepEqual(reviewQueue(input, start + 6 * day), [expected])
  assert.deepEqual(reviewQueue(input.toReversed(), start + 6 * day), [expected])
})

test('new on-time quizzes across courses lengthen gaps up to 30 days and preserve the latest context', () => {
  const input = [event('initial')]
  let days = 0
  for (const [count, intervalDays] of [1, 3, 7, 14, 30, 30].entries()) {
    const timestamp = start + days * day
    const [row] = reviewQueue(input, timestamp)
    assert.equal(row.delayedChecks, count)
    assert.equal(row.intervalDays, intervalDays)
    assert.equal(row.dueAt, timestamp + intervalDays * day)
    assert.equal(row.courseId, input.at(-1).courseId)
    assert.equal(row.quizId, input.at(-1).quizId)
    days += intervalDays
    input.push(event('follow-' + count, days, { courseId: 'systems', sessionId: 'sys-1' }))
  }
  input.push(event('mistake', days + 1, { correct: false }))
  const [miss] = reviewQueue(input, start + (days + 1) * day)
  assert.equal(miss.status, 'refresh')
  assert.equal(miss.delayedChecks, 0)
  input.push(event('restart', days + 2))
  const [restart] = reviewQueue(input, start + (days + 2) * day)
  assert.equal(restart.intervalDays, 1)
  assert.equal(restart.delayedChecks, 0)
})

test('unqualified histories have no independent result or deadline and remain distinct from due work', () => {
  const input = [
    event('old', 0, { assisted: null }), event('seen', 3, { assisted: true }),
    event('retake', 1, { topic: 'cache', retry: true }),
    event('anonymous', 0, { topic: 'address', assisted: null, correct: false }),
    event('fresh', 3, { topic: 'table' }), event('due', 0, { topic: 'bits' }),
    event('future', 4, { topic: 'hidden' }),
  ]
  const rows = reviewQueue(input, start + 3 * day)
  assert.deepEqual(rows.map(r => [r.topic, r.status]), [
    ['bits', 'due'], ['address', 'unverified'], ['cache', 'retry'], ['paging', 'assisted'], ['table', 'scheduled'],
  ])
  for (const row of rows.slice(1, 4)) {
    assert.equal(row.correct, null)
    assert.equal(row.dueAt, null)
    assert.equal(row.intervalDays, null)
    assert.equal(row.delayedChecks, 0)
  }
  assert.equal(rows[3].quizId, 'seen')
  assert.deepEqual(reviewQueue(input.toReversed(), start + 3 * day), rows)
})

test('identical timestamps resolve deterministically across courses, with misses first and oldest due topics first', () => {
  const input = [
    event('z'), event('a', 0, { courseId: 'math' }),
    event('miss', 0, { correct: false, topic: 'vm' }),
    event('later', 1, { topic: 'one' }), event('early', 0, { topic: 'two' }),
  ]
  const rows = reviewQueue(input, start + 2 * day)
  assert.deepEqual(rows.map(r => r.topic), ['vm', 'paging', 'two', 'one'])
  assert.equal(rows[1].courseId, 'math')
  assert.equal(rows[1].quizId, 'a')
  assert.deepEqual(reviewQueue(input.toReversed(), start + 2 * day), rows)
})

test('a retry at the same recorded instant cannot convert an assisted result into a new check', () => {
  const input = [event('same', 0, { assisted: true }), event('same', 0, { retry: true })]
  const rows = reviewQueue(input, start)
  assert.equal(rows[0].status, 'retry')
  assert.equal(rows[0].correct, null)
  assert.deepEqual(reviewQueue(input.toReversed(), start), rows)
})
