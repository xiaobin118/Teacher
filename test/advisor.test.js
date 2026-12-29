import test from 'node:test'
import assert from 'node:assert/strict'
import { personalOrder, decide } from '../src/core/advisor.js'
const graph = [{ id: 'a' }, { id: 'b', prerequisites: ['a'] }, { id: 'c' }]
const units = [{ topic: 'c' }, { topic: 'b', starred: true }, { topic: 'a' }]
const counts = new Map()
const time = 1000000000
test('a starred goal brings every mapped foundation with it without mutating official units', () => {
  const result = personalOrder(units, graph, counts)
  assert.deepEqual(result.map(u => u.topic), ['a', 'b', 'c'])
  assert.equal(result[0].reason, 'prerequisite')
  assert.equal(units[0].topic, 'c')
  assert.equal(units[2].reason, undefined)
  assert.equal(decide('b', graph, counts, [], time).target, 'a')
  assert.equal(decide('b', graph, counts, [], time).action, 'check')
})
test('missed delayed checks and reviewed reasoning change the next teaching action', () => {
  const evidence = new Map([['a', { independent: { total: 2, correct: 1 }, recentMiss: true }]])
  assert.equal(decide('b', graph, evidence, [], time).action, 'example')
  assert.equal(decide('a', graph, evidence, [], time, { reviewedAt: time }).action, 'discuss')
  const success = new Map([['a', { independent: { total: 1, correct: 1 }, recentMiss: false }]])
  assert.equal(decide('a', graph, success, [{ topic: 'a', timestamp: 1 }], time).action, 'retention')
  assert.equal(decide('a', graph, success, [{ topic: 'a', timestamp: time }], time).action, 'transfer')
  const branches = [{ id: 'a' }, { id: 'b', prerequisites: ['a', 'c'] }, { id: 'c' }]
  assert.equal(decide('a', branches, success, [], time).action, 'near')
  success.set('c', { independent: { correct: 1 }, recentMiss: true })
  assert.equal(decide('a', branches, success, [], time).action, 'near')
  assert.equal(decide('a', [{ id: 'a', prerequisites: ['a'] }], counts, [], time).action, 'resolve')
})
test('progress cannot suppress a recent independent miss or fabricate success', () => {
  const evidence = new Map([['c', { recentMiss: true }]])
  const order = personalOrder([{ topic: 'b' }, { topic: 'c', completed: true }], graph, evidence)
  assert.equal(order[0].topic, 'c')
  assert.equal(order[0].completed, true)
  assert.equal(order[0].reason, 'review')
})
