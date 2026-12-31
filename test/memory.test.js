import test from 'node:test'
import assert from 'node:assert/strict'
import { topicMemory } from '../src/core/memory.js'
import { reviewQueue } from '../src/core/review.js'

const day = 86_400_000
const nodes = [{ id: 'cache' }, { id: 'tlb', prerequisites: ['cache'] }]
const event = (days, fields = {}) => ({
  topic: 'cache', courseId: 'os', timestamp: days * day, quizId: 'q' + days,
  familyId: 'f' + days, retry: false, assisted: false, correct: true, ...fields,
})
const memory = (rows, topic = 'cache') => topicMemory(rows, nodes, topic, 30 * day)
const empty = { total: 0, correct: 0 }

test('empty topics ignore other topics, future observations and malformed timestamps', () => {
  const invalid = [-1, 1.5, NaN, Infinity, '0', null, 31 * day, Number.MAX_SAFE_INTEGER + 1]
  const rows = invalid.map(timestamp => event(0, { timestamp }))
  rows.push(event(1, { topic: 'tlb' }))
  const expected = { topic: 'cache', state: 'empty', independent: empty, retention: empty,
    transfer: empty, courses: [], lastAt: null, lastIndependentAt: null, dueAt: null, review: null,
    history: [], omitted: 0 }
  assert.deepEqual(memory(rows), expected)
  assert.deepEqual(memory([]), expected)
})

test('excluded responses keep their reasons and courses but establish no independent result', () => {
  const rows = [
    event(0, { role: 'retention' }), event(1, { role: 'retention' }),
    event(2, { role: 'transfer', sourceTopic: 'tlb' }), event(3, { retry: true }),
    event(4, { familiar: true }), event(5, { hintLevel: 1 }),
    event(6, { assisted: null }), event(7, { familyId: undefined, correct: false }),
  ]
  const report = memory(rows)
  assert.equal(report.state, 'unverified')
  assert.deepEqual(report.independent, empty)
  assert.deepEqual(report.courses, [{ courseId: 'os', ...empty }])
  assert.equal(report.lastAt, 7 * day)
  assert.equal(report.lastIndependentAt, null)
  assert.equal(report.dueAt, reviewQueue(rows, 30 * day)[0].dueAt)
  assert.deepEqual(report.history.map(row => row.kind),
    ['untagged', 'unknown', 'assisted', 'familiar', 'retry', 'unlinked', 'early', 'noBaseline'])
})

test('transfer evidence follows the current graph and only counts on the target', () => {
  const target = { topic: 'tlb', role: 'transfer', sourceTopic: 'cache' }
  const rows = [event(0, { courseId: 'architecture' }), event(1, target),
    event(2, { ...target, correct: false }), event(3, { topic: 'tlb', role: 'debug' }),
    event(4, { topic: 'tlb', role: 'near', courseId: 'architecture' }),
    event(5, { topic: 'tlb', courseId: 'lab', assisted: true, correct: false })]
  const before = structuredClone(rows)
  const source = memory(rows)
  assert.deepEqual(source.transfer, empty)
  assert.equal(source.lastIndependentAt, 0)
  assert.equal(source.lastAt, 0)
  const report = memory(rows, 'tlb')
  assert.equal(report.state, 'initial')
  assert.deepEqual(report.transfer, { total: 2, correct: 1 })
  assert.deepEqual(report.independent, { total: 4, correct: 3 })
  assert.deepEqual(report.courses, [
    { courseId: 'architecture', total: 1, correct: 1 },
    { courseId: 'lab', ...empty },
    { courseId: 'os', total: 3, correct: 2 },
  ])
  assert.equal(report.lastAt, 5 * day)
  assert.equal(report.lastIndependentAt, 4 * day)
  assert.equal(report.dueAt, reviewQueue(rows, 30 * day).find(r => r.topic === 'tlb').dueAt)
  assert.deepEqual(topicMemory(rows, [], 'tlb', 30 * day).transfer, empty)
  assert.deepEqual(memory(rows.slice(1), 'tlb').transfer, empty)
  assert.deepEqual(rows, before)
})

test('only a delayed retention miss after an earlier independent success indicates a lapse', () => {
  const miss = event(7, { role: 'retention', correct: false })
  assert.equal(memory([miss]).state, 'unverified')
  assert.equal(memory([event(0, { assisted: true }), miss]).state, 'missed')
  assert.equal(memory([event(0, { correct: false }), miss]).state, 'missed')
  assert.equal(memory([event(0), event(1, { retry: true }), miss]).state, 'initial')
  assert.equal(memory([event(0), event(7, { correct: false })]).state, 'missed')
  const rows = [event(0, { courseId: 'architecture' }), miss, event(8, { retry: true })]
  assert.equal(memory(rows).state, 'lapsed')
  assert.deepEqual(memory(rows).retention, { total: 1, correct: 0 })
  assert.equal(memory([...rows, event(9)]).state, 'initial')
})

test('retention survives later successes and exclusions until an independent miss', () => {
  const rows = [event(0), event(7, { role: 'retention' }), event(8),
    event(9, { assisted: true, correct: false })]
  assert.equal(memory(rows).state, 'retained')
  assert.deepEqual(memory(rows).retention, { total: 1, correct: 1 })
  rows.push(event(10, { correct: false }))
  assert.equal(memory(rows).state, 'missed')
  rows.push(event(11))
  assert.equal(memory(rows).state, 'initial')
})

test('simultaneous misses win across courses and simultaneous successes cannot establish a prior success', () => {
  const mixed = [event(7, { courseId: 'architecture', role: 'retention' }),
    event(7, { correct: false }), event(7, { role: 'retention', correct: false })]
  const rows = [event(0, { assisted: true }), ...mixed]
  assert.equal(memory(rows).state, 'missed')
  assert.deepEqual(memory(rows), memory(rows.toReversed()))
  const prior = [event(0), ...mixed]
  assert.equal(memory(prior).state, 'lapsed')
  assert.deepEqual(memory(prior), memory(prior.toReversed()))
  assert.equal(memory(prior.slice(0, 3)).state, 'missed')
  assert.equal(memory([...prior.slice(0, 3), event(8)]).state, 'initial')
})

test('only the latest twelve redacted observations are shown while all evidence contributes', () => {
  const rows = [event(0), event(7, { role: 'retention' }),
    ...Array.from({ length: 13 }, (_, i) => event(8 + i, { prompt: 'private', answers: [1],
      explanation: 'private', sessionId: 'private', retry: i === 12 }))]
  const report = memory(rows)
  assert.equal(report.state, 'retained')
  assert.deepEqual(report.independent, { total: 14, correct: 14 })
  assert.equal(report.omitted, 3)
  assert.deepEqual(report.history, Array.from({ length: 12 }, (_, i) => ({
    timestamp: (20 - i) * day, courseId: 'os', kind: i ? 'practice' : 'retry', correct: true,
    quizId: 'q' + (20 - i), familyId: 'f' + (20 - i),
  })))
  assert.doesNotMatch(JSON.stringify(report), /private|sessionId|prompt|explanation|answers/)
})

test('source references are optional, one-based and stable when timestamps tie', () => {
  const rows = [event(1, { index: 1 }), event(1, { index: 0 }), event(1, { quizId: 'a', index: 2 }),
    event(2, { quizId: undefined, familyId: undefined })]
  const report = memory(rows)
  assert.deepEqual(report, memory(rows.toReversed()))
  assert.deepEqual(report.history[0], { timestamp: 2 * day, courseId: 'os', kind: 'untagged', correct: true })
  assert.deepEqual(report.history.slice(1).map(r => [r.quizId, r.number, r.familyId]),
    [['a', 3, 'f1'], ['q1', 1, 'f1'], ['q1', 2, 'f1']])
})

test('the latest scheduling source can differ from the last observation and the date that set the deadline', () => {
  const rows = [event(0), event(1), event(2, { courseId: 'lab' }), event(3, { assisted: true })]
  const result = topicMemory(rows, [], 'cache', 3 * day)
  assert.equal(result.history[0].quizId, 'q3')
  assert.deepEqual(result.review, { status: 'scheduled', intervalDays: 3, dueAt: 4 * day,
    courseId: 'lab', quizId: 'q2', timestamp: 2 * day })
  assert.equal(result.dueAt, result.review.dueAt)
  assert.deepEqual(memory([event(0, { assisted: true })]).review, {
    status: 'assisted', intervalDays: null, dueAt: null, courseId: 'os', quizId: 'q0', timestamp: 0,
  })
})
