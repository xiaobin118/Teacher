import test from 'node:test'
import assert from 'node:assert/strict'
import { explainTopicMemory } from '../src/core/memory.js'
import { recent } from '../src/core/evidence.js'

const day = 86_400_000
const topic = 'frames'
const event = (timestamp, quizId, overrides = {}) => ({
  courseId: 'os', sessionId: 'PRIVATE', quizId, timestamp, topic, index: 1, attempt: 1,
  familyId: quizId, retry: false, assisted: false, correct: true, ...overrides,
})
const report = (events, now) => explainTopicMemory(events, [], topic, now)

test('an old delayed check and the latest success can both differ from the scheduling source', () => {
  const events = [event(0, 'start'), event(7 * day, 'delayed', { role: 'retention' }),
    event(10 * day, 'interval')]
  for (let i = 1; i <= 14; i++) events.push(event(10 * day + i, 'early' + i))
  const result = report(events, 11 * day)
  assert.equal(result.state, 'retained')
  assert.equal(result.omitted, 5)
  assert.equal(result.basis.retention.quizId, 'delayed')
  assert.equal(result.basis.latest.quizId, 'early14')
  assert.equal(result.review.quizId, 'early14')
  assert.equal(result.basis.review.quizId, 'interval')
  assert.equal(result.dueAt, 17 * day)
  assert.doesNotMatch(JSON.stringify(result.basis), /PRIVATE|sessionId|familyId|correct/)
})

test('a recent helped response cannot freshen old independent evidence or hide exclusions', () => {
  const first = event(0, 'first')
  const events = [first, first, event(2, 'missing', { familyId: undefined }),
    event(3, 'too-soon', { role: 'retention' }), event(4, 'seen', { familiar: true }),
    event(recent, 'help', { assisted: true }), event(recent + 2, 'future')]
  assert.equal(report(events, recent).basis.stale, false)
  const { basis, lastAt } = report(events, recent + 1)
  assert.equal(lastAt, recent)
  assert.equal(basis.stale, true)
  assert.equal(basis.latest.timestamp, 0)
  assert.deepEqual(basis.excluded, { untagged: 1, early: 1, familiar: 1, assisted: 1 })
  assert.equal(basis.retention, null)
  const reset = report([...events, event(recent + 1, 'miss', { correct: false })], recent + 1)
  assert.equal(reset.basis.stale, false)
  assert.equal(reset.basis.latest.quizId, 'miss')
  assert.equal(reset.basis.prior, null)
})
