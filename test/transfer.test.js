import test from 'node:test'
import assert from 'node:assert/strict'
import { transferPlan, measureAttempts } from '../src/core/transfer.js'

const day = 86_400_000
const nodes = [
  { id: 'tlb', label: 'TLB', prerequisites: ['cache', 'table'] },
  { id: 'cache' }, { id: 'table' }, { id: 'blocked', prerequisites: ['cache', 'bad'] },
]
const event = (days, fields = {}) => ({ topic: 'cache', timestamp: days * day, familyId: 'f' + days,
  quizId: 'q' + days, index: 0, correct: true, assisted: false, retry: false, ...fields })

test('target selection includes every other prerequisite, suppresses unsafe routes, and preserves manual practice', () => {
  const plan = transferPlan(nodes, [event(1)], 'cache', 8 * day)
  assert.deepEqual(plan.targets, [{ id: 'tlb', label: 'TLB', other: ['table'] }])
  assert.equal(plan.ready, true)
  assert.equal(plan.dueAt, 8 * day)
  assert.equal(transferPlan(nodes, [event(1)], 'cache', 8 * day - 1).ready, false)
  assert.deepEqual(transferPlan(nodes, [], 'unknown', 0).targets, [])
  assert.equal(transferPlan(nodes, [], 'unknown', 0).dueAt, null)
  assert.equal(transferPlan(nodes, [event(1), event(4, { retry: true })], 'cache', 8 * day).ready, false)
})

test('retention requires an earlier submission and seven elapsed days, new family, independent first response', () => {
  const rows = [event(0), event(7, { role: 'retention' }), event(8, { role: 'retention' }),
    event(15, { role: 'retention', assisted: true }), event(22, { role: 'retention', familiar: true }),
    event(29, { role: 'retention', familyId: undefined }), event(36, { role: 'retention', retry: true }),
    event(43, { role: 'retention', assisted: null }), event(60, { role: 'retention' })]
  const records = measureAttempts(rows.toReversed(), nodes, 50 * day)
  assert.deepEqual(records.map(r => r.outcome), ['practice', 'retention', 'early', 'assisted', 'familiar', 'untagged', 'retry', 'unknown'])
  assert.equal(measureAttempts([event(0, { role: 'retention' })], nodes, day)[0].outcome, 'noBaseline')
})

test('transfer requires a safe explicit downstream relation and prior practice of the source', () => {
  const target = { topic: 'tlb', role: 'transfer', sourceTopic: 'cache' }
  const rows = [event(0, target), event(1), event(2, target), event(3, { ...target, sourceTopic: 'tlb' }),
    event(4, { ...target, topic: 'blocked' }), event(5, { ...target, sourceTopic: undefined })]
  assert.deepEqual(measureAttempts(rows, nodes, 9 * day).map(r => r.outcome),
    ['noBaseline', 'practice', 'transfer', 'unlinked', 'unlinked', 'unlinked'])
  assert.equal(measureAttempts([event(0), event(0, target)], nodes, day)[1].outcome, 'noBaseline')
})
