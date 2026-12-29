import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyPlan } from '../src/core/daily.js'

const day = 86_400_000
const start = Date.UTC(2026, 5, 30, 23, 59)
const event = (topic, fields = {}) => ({
  topic, courseId: 'os', sessionId: 'session', quizId: 'private', index: 0,
  timestamp: start, correct: true, assisted: false, retry: false, ...fields,
})
const topics = plan => plan.items.map(item => item.topic)

test('revisit a miss until exactly 24h, preserving its deadline despite a later early success', () => {
  const events = [
    event('vm', { correct: false, answer: 'private', misconceptionId: 'private' }),
    event('vm', { timestamp: start + 1, quizId: 'early', courseId: 'systems' }),
    event('cache'),
  ]
  const missed = { topic: 'vm', courseId: 'os', reason: 'refresh', dueAt: start }
  assert.deepEqual(dailyPlan(events, [], start - 1), { items: [], remaining: 0, scheduled: 0 })
  assert.deepEqual(dailyPlan(events, [], start + day - 1), {
    items: [{ ...missed, kind: 'revisit' }], remaining: 0, scheduled: 1,
  })
  assert.deepEqual(dailyPlan(events, [], start + day), {
    items: [{ ...missed, kind: 'near' },
      { topic: 'cache', courseId: 'os', reason: 'due', dueAt: start + day, kind: 'near' }],
    remaining: 0, scheduled: 0,
  })
})

test('retention counts the latest visible submission in any course, independent of the queue deadline', () => {
  const events = [event('vm'), event('vm', { timestamp: start + day, assisted: true }),
    event('vm', { timestamp: start + 2 * day, courseId: 'systems', retry: true }),
    ...[-1, NaN, start + 4 * day + 0.5, start + 10 * day].map(timestamp => event('vm', { timestamp }))]
  const now = start + 9 * day
  assert.equal(dailyPlan(events, [], now - 1).items[0].kind, 'near')
  assert.deepEqual(dailyPlan(events.toReversed(), [], now), {
    items: [{ topic: 'vm', courseId: 'os', kind: 'retention', reason: 'due', dueAt: start + day }],
    remaining: 0, scheduled: 0,
  })
})

test('non-independent histories preserve reasons, the default cap, and separate deferred counts', () => {
  const events = [event('a', { assisted: true }), event('b', { familiar: true }),
    event('c', { assisted: null }), event('d', { retry: true }), event('later', { timestamp: start + day })]
  const plan = dailyPlan(events, [], start + day)
  assert.deepEqual(plan, {
    items: ['assisted', 'retry', 'unverified'].map((reason, i) => ({
      topic: events[i].topic, courseId: 'os', reason, kind: 'independent', dueAt: null,
    })),
    remaining: 1, scheduled: 1,
  })
  assert.deepEqual(dailyPlan(events, [], start + day, 0), { items: [], remaining: 4, scheduled: 1 })
  assert.deepEqual(dailyPlan(events, [], start + 7 * day, 5).items.map(row => row.kind),
    ['near', 'retention', 'retention', 'retention', 'retention'])
})

test('bring only outstanding ancestors forward across a diamond and through scheduled topics', () => {
  const nodes = [
    { id: 'goal', prerequisites: ['right', 'left', 'right'] },
    { id: 'left', prerequisites: ['constructor'] },
    { id: 'right', prerequisites: ['middle'] },
    { id: 'middle', prerequisites: ['constructor'] }, { id: 'constructor' },
    { id: 'cycle', prerequisites: ['cycle'] },
  ]
  const events = [event('goal', { correct: false }), event('constructor', { courseId: 'math', retry: true }),
    event('right'), event('left', { timestamp: start + day }), event('unrelated')]
  const before = structuredClone({ events, nodes })
  const plan = dailyPlan(events, nodes, start + day)
  assert.deepEqual(topics(plan), ['constructor', 'right', 'goal'])
  assert.equal(plan.items[0].courseId, 'math')
  assert.deepEqual(plan.items[1].blockedBy, ['constructor'])
  assert.deepEqual(plan.items[2].blockedBy.toSorted(), ['constructor', 'right'])
  assert.equal(plan.scheduled, 1)
  assert.equal(plan.remaining, 1)
  assert.deepEqual(dailyPlan(events, nodes, start + day, 1).items, plan.items.slice(0, 1))
  assert.deepEqual({ events, nodes }, before)
  const reversed = nodes.toReversed().map(n => n.prerequisites ? { ...n, prerequisites: n.prerequisites.toReversed() } : n)
  assert.deepEqual(dailyPlan(events.toReversed(), reversed, start + day), plan)
})

test('unsafe routes never partially promote ancestors or hide eligible practice', () => {
  const events = [event('goal', { correct: false }), event('base', { assisted: true })]
  const plain = dailyPlan(events, [], start)
  for (const extra of [
    [], [{ id: 'bad', prerequisites: ['goal'] }], [{ id: 'bad', prerequisites: ['bad'] }],
    [{ id: 'bad', prerequisites: ['unknown'] }], [{ id: 'bad', prerequisites: 'base' }],
    [{ id: 'bad' }, { id: 'base', prerequisites: ['bad'] }],
  ]) {
    const nodes = [{ id: 'base' }, { id: 'goal', prerequisites: ['base', 'bad'] }, ...extra]
    assert.deepEqual(dailyPlan(events, nodes, start), plain)
  }
})

test('a deep shared DAG has bounded explanations and needs no recursive or per-topic traversal', () => {
  const size = 12_000
  const nodes = Array.from({ length: size }, (_, i) => ({
    id: String(i), prerequisites: [i - 1, i - 2].filter(p => p >= 0).map(String),
  }))
  const events = nodes.map(({ id }) => event(id, { correct: id !== String(size - 1) }))
  const plan = dailyPlan(events, nodes.toReversed(), start + day, size)
  assert.deepEqual(topics(plan), nodes.map(n => n.id))
  for (const [i, item] of plan.items.entries()) {
    const ids = item.blockedBy ?? []
    assert.equal(ids.length, Math.min(i, 5))
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.every(id => Number(id) < i))
  }
})
