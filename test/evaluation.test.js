import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateLearning } from '../src/core/evaluation.js'

const day = 86_400_000
const nodes = [{ id: 'cache' }, { id: 'tlb', prerequisites: ['cache'] }]
const event = (topic, days, correct, fields = {}) => ({
  topic, timestamp: days * day, familyId: 'f' + days, correct, retry: false, assisted: false, ...fields,
})
const empty = {
  comparable: 0, improving: 0, stableHigh: 0, stableLow: 0, regressing: 0, excluded: 0,
  retention: { correct: 0, total: 0 }, transfer: { correct: 0, total: 0 },
}

test('no comparison for absent, out-of-scope, invalid-time or baseline-only topics', () => {
  const rows = [event('cache', 0, true), event('cache', 2, false), event('cache', -1, false),
    event('cache', NaN, false), event('other', 0, false), event('other', 1, true, { retry: true })]
  assert.deepEqual(evaluateLearning([], nodes, day, ['cache']), empty)
  assert.deepEqual(evaluateLearning(rows, nodes, 2 * day, []), empty)
  assert.deepEqual(evaluateLearning(rows, nodes, day, ['cache']), empty)
})

test('counts one first-to-latest pair per current topic and returns aggregate numbers only', () => {
  const rows = [
    event('a', 0, false, { courseId: 'private', prompt: 'private' }), event('a', 1, false),
    event('a', 2, true, { role: 'near', courseId: 'other', explanation: 'private' }),
    event('b', 0, true), event('b', 1, false), event('b', 2, true),
    event('c', 0, false), event('c', 1, false),
    event('d', 0, true), event('d', 1, false, { role: 'near' }),
    event('outside', 0, false), event('outside', 1, true),
  ]
  const before = structuredClone(rows)
  const topics = ['a', 'a', 'b', 'c', 'd']
  const expected = { ...empty, comparable: 4, improving: 1, stableHigh: 1, stableLow: 1, regressing: 1 }
  assert.deepEqual(evaluateLearning(rows, [], 2 * day, topics), expected)
  assert.deepEqual(evaluateLearning(rows.toReversed(), [], 2 * day, topics), expected)
  assert.deepEqual(rows, before)
})

test('ties cannot create a pair, mixed submissions preserve misses and reused families are excluded', () => {
  const rows = [
    event('cache', 0, false), event('cache', 0, true, { familyId: 'second' }),
    event('cache', 1, true, { familyId: 'second' }),
    event('cache', 2, false), event('cache', 2, true, { familyId: 'third', role: 'near' }),
    event('cache', 3, true, { familyId: 'third' }),
  ]
  assert.deepEqual(evaluateLearning(rows, nodes, day, ['cache']), { ...empty, excluded: 1 })
  const expected = { ...empty, comparable: 1, stableLow: 1, excluded: 2 }
  assert.deepEqual(evaluateLearning(rows, nodes, 3 * day, ['cache']), expected)
  assert.deepEqual(evaluateLearning(rows.toReversed(), nodes, 3 * day, ['cache']), expected)
})

test('an assisted prior cannot start a comparison and excluded events do not imply errors', () => {
  const rows = [
    { assisted: true }, { role: 'near' }, { retry: true }, { familiar: true }, { assisted: null },
    { externalHelp: true }, { hintLevel: 1 }, { solutionSeen: true }, { familyId: undefined },
    { correct: null }, { role: 'debug' }, { role: 'unknown' },
  ].map((fields, i) => event('cache', i, false, fields))
  rows.push(event('cache', 12, true))
  assert.deepEqual(evaluateLearning(rows, nodes, 12 * day, ['cache']), { ...empty, excluded: 12 })
})

test('separate follow-up counts preserve source history, current links and the full seven-day gap', () => {
  const transfer = { role: 'transfer', sourceTopic: 'cache' }
  const rows = [
    event('cache', 0, true), event('tlb', 0, true, transfer),
    event('tlb', 1, false, transfer), event('tlb', 2, true, transfer),
    event('tlb', 3, false), event('tlb', 4, true, { assisted: true }),
    event('tlb', 10, true, { role: 'retention' }), event('tlb', 17, false, { role: 'retention' }),
    event('tlb', 24, true, { role: 'retention' }),
  ]
  const expected = { ...empty, excluded: 3, retention: { correct: 1, total: 2 }, transfer: { correct: 1, total: 2 } }
  assert.deepEqual(evaluateLearning(rows, nodes, 24 * day, ['tlb']), expected)
  assert.deepEqual(evaluateLearning(rows, [], 24 * day, ['tlb']),
    { ...expected, excluded: 5, transfer: empty.transfer })
  assert.deepEqual(evaluateLearning(rows, nodes, 24 * day, ['cache']), empty)
})
