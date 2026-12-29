import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeAttempts } from '../src/core/outcomes.js'

const day = 86_400_000
const graph = [{ id: 'cache' }, { id: 'tlb', prerequisites: ['cache'] }]
const event = (days, fields = {}) => ({
  courseId: 'os', topic: 'cache', familyId: 'family-' + days, timestamp: days * day,
  retry: false, assisted: false, correct: true, ...fields,
})
const empty = { total: 0, correct: 0 }
const excluded = { retry: 0, familiar: 0, assisted: 0, unknown: 0, untagged: 0, unlinked: 0, noBaseline: 0, early: 0 }

test('empty and invalid-time observations give no scores and no eligible topics', () => {
  const rows = [event(-1), event(12), event(0, { timestamp: NaN })]
  const expected = { metrics: { practice: empty, near: empty, transfer: empty, retention: empty, debug: empty },
    excluded, coverage: { eligible: 0, checked: 0 } }
  assert.deepEqual(summarizeAttempts(rows, graph, day), expected)
  assert.deepEqual(summarizeAttempts([], [], day), expected)
})

test('each role has an independent denominator and only aggregate numbers leave the report', () => {
  const rows = [
    event(0, { prompt: 'PRIVATE', answers: [1], explanation: 'PRIVATE' }),
    event(1, { role: 'near', correct: false }),
    event(2, { role: 'transfer', topic: 'tlb', sourceTopic: 'cache' }),
    event(3, { role: 'debug', topic: 'bug', correct: false }),
    event(8, { role: 'retention', correct: false }),
    event(15, { role: 'retention' }),
  ]
  const before = structuredClone(rows)
  const expected = { metrics: {
    practice: { total: 1, correct: 1 }, near: { total: 1, correct: 0 }, transfer: { total: 1, correct: 1 },
    retention: { total: 2, correct: 1 }, debug: { total: 1, correct: 0 },
  }, excluded, coverage: { eligible: 3, checked: 1 } }
  assert.deepEqual(summarizeAttempts(rows, graph, 15 * day), expected)
  assert.deepEqual(summarizeAttempts(rows.toReversed(), graph, 15 * day), expected)
  assert.deepEqual(rows, before)
})

test('exclusion categories are mutually exclusive and never counted as errors', () => {
  const rows = [
    event(0, { role: 'retention' }), event(1, { role: 'retention' }),
    event(2, { role: 'transfer', topic: 'other', sourceTopic: 'cache' }),
    event(3, { retry: true, familiar: true, assisted: true }), event(4, { familiar: true }),
    event(5, { hintLevel: 1 }), event(6, { assisted: null }), event(7, { familyId: undefined }),
  ].map(e => ({ ...e, correct: false }))
  const result = summarizeAttempts(rows, graph, 7 * day)
  assert.deepEqual(result.excluded, { retry: 1, familiar: 1, assisted: 1, unknown: 1, untagged: 1,
    unlinked: 1, noBaseline: 1, early: 1 })
  for (const counts of Object.values(result.metrics)) assert.deepEqual(counts, empty)
  assert.deepEqual(result.coverage, { eligible: 1, checked: 0 })
})

test('seven elapsed days make a topic eligible exactly once and a valid wrong check counts as checked', () => {
  const rows = [event(0, { assisted: true }), event(0, { familyId: 'second' }), event(7, { role: 'retention', correct: false })]
  assert.deepEqual(summarizeAttempts(rows, graph, 7 * day - 1).coverage, { eligible: 0, checked: 0 })
  const result = summarizeAttempts(rows, graph, 7 * day)
  assert.deepEqual(result.coverage, { eligible: 1, checked: 1 })
  assert.deepEqual(result.metrics.retention, { total: 1, correct: 0 })
})

test('filtering keeps shared prior activity, including intervening practice, but scopes scores and coverage', () => {
  const rows = [
    event(0, { courseId: 'architecture', assisted: true }),
    event(1, { role: 'transfer', topic: 'tlb', sourceTopic: 'cache' }),
    event(7, { role: 'retention' }),
    event(9, { courseId: 'architecture', retry: true }),
    event(14, { role: 'retention' }),
  ]
  const local = summarizeAttempts(rows, graph, 7 * day, 'os')
  assert.deepEqual(local.metrics.transfer, { total: 1, correct: 1 })
  assert.deepEqual(local.metrics.retention, { total: 1, correct: 1 })
  assert.deepEqual(local.excluded, excluded)
  assert.deepEqual(local.coverage, { eligible: 0, checked: 0 })
  assert.deepEqual(summarizeAttempts(rows, graph, 7 * day).coverage, { eligible: 1, checked: 1 })
  const later = summarizeAttempts(rows, graph, 14 * day, 'os')
  assert.deepEqual(later.coverage, { eligible: 2, checked: 1 })
  assert.deepEqual(later.metrics.retention, { total: 1, correct: 1 })
  assert.deepEqual(later.excluded, { ...excluded, early: 1 })
  const other = summarizeAttempts(rows, graph, 14 * day, 'architecture')
  assert.deepEqual(other.coverage, { eligible: 1, checked: 0 })
  assert.deepEqual(other.excluded, { ...excluded, retry: 1, assisted: 1 })
})
