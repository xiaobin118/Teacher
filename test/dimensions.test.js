import test from 'node:test'
import assert from 'node:assert/strict'
import { dimensions } from '../src/core/dimensions.js'
import { recent } from '../src/core/evidence.js'
import { topicMemory } from '../src/core/memory.js'

const day = 86_400_000
const nodes = [{ id: 'cache' }, { id: 'tlb', prerequisites: ['cache'] }]
const event = (days, fields = {}) => ({
  topic: 'cache', timestamp: days * day, courseId: 'os', familyId: 'f' + days,
  quizId: 'q' + days, correct: true, retry: false, assisted: false, ...fields,
})
const empty = { correct: 0, total: 0 }

test('only observed topics appear, including topics outside the graph', () => {
  const rows = [-1, 1.5, NaN, Infinity, '0', null, day + 1].map(timestamp => event(0, { timestamp }))
  assert.deepEqual(dimensions(rows, nodes, day), new Map())
  const privateFields = { topic: 'other', courseId: 'private', quizId: 'private',
    familyId: 'private', prompt: 'private', answers: [1], explanation: 'private' }
  const report = dimensions([...rows, event(0, privateFields)], nodes, day)
  assert.deepEqual([...report.values()], [{
    topic: 'other', independent: { correct: 1, total: 1 }, practice: { correct: 1, total: 1 },
    near: empty, debug: empty, retention: empty, transfer: empty,
    assisted: 0, excluded: 0, recentMiss: false,
  }])
})

test('each independent answer counts once overall and once in its role, matching topic memory', () => {
  const transfer = { role: 'transfer', topic: 'tlb', sourceTopic: 'cache' }
  const rows = [event(0, { courseId: 'architecture' }), event(0, transfer), event(1, transfer),
    event(2, { role: 'near', correct: false }), event(3, { role: 'debug' }),
    event(9, { role: 'retention' }), event(16, { role: 'retention', correct: false })]
  const before = structuredClone(rows)
  const report = dimensions(rows, nodes, 16 * day)
  assert.deepEqual(report.get('cache'), {
    topic: 'cache', independent: { correct: 2, total: 4 }, practice: { correct: 1, total: 1 },
    near: { correct: 0, total: 1 }, debug: { correct: 1, total: 1 },
    retention: { correct: 0, total: 1 }, transfer: empty,
    assisted: 0, excluded: 1, recentMiss: true,
  })
  assert.deepEqual(report.get('tlb').transfer, { correct: 1, total: 1 })
  assert.equal(report.get('tlb').excluded, 1)
  assert.deepEqual(dimensions(rows, [], 16 * day).get('tlb').independent, empty)
  for (const [topic, row] of report) {
    const memory = topicMemory(rows, nodes, topic, 16 * day)
    for (const key of ['independent', 'retention', 'transfer']) assert.deepEqual(row[key], memory[key])
  }
  assert.deepEqual(rows, before)
})

test('assistance and other exclusions are disjoint and count as neither hits nor misses', () => {
  const rows = [
    { role: 'near' }, { retry: true, assisted: true }, { familiar: true }, { assisted: null },
    { familyId: undefined }, { role: 'unknown' }, { role: 'transfer', sourceTopic: 'tlb' },
    { assisted: true }, { hintLevel: 1 }, { solutionSeen: true }, { externalHelp: true },
  ].map((fields, i) => event(i, { correct: false, ...fields }))
  const row = dimensions(rows, nodes, 10 * day).get('cache')
  assert.deepEqual(row.independent, empty)
  assert.equal(row.excluded, 7)
  assert.equal(row.assisted, 4)
  assert.equal(row.recentMiss, false)
})

test('latest independent miss wins ties, expires after 30 days and clears on a later independent hit', () => {
  const rows = [event(0, { correct: false }), event(0, { familyId: 'other' }),
    event(1, { assisted: true }), event(2, { retry: true }), event(3, { role: 'retention' })]
  const report = dimensions(rows, nodes, recent)
  assert.deepEqual(dimensions(rows.toReversed(), nodes, recent), report)
  assert.equal(report.get('cache').recentMiss, true)
  assert.equal(dimensions(rows, nodes, recent + 1).get('cache').recentMiss, false)
  assert.equal(dimensions([...rows, event(4)], nodes, recent).get('cache').recentMiss, false)
})
