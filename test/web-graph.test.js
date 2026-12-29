import test from 'node:test'
import assert from 'node:assert/strict'
import { graphLayout } from '../web/graph.js'

test('prerequisites point forward across courses and declarations merge without mutating input', () => {
  const nodes = [
    { id: 'os.vm', prerequisites: ['cs.address', 'os.pages', 'os.pages'] },
    { id: 'os.pages', prerequisites: ['cs.address'] },
    { id: 'os.vm', label: '虚拟内存' },
    { id: 'cs.address' }, { id: 'other' },
  ]
  const copy = structuredClone(nodes)
  const { points, edges, goal } = graphLayout(nodes)
  assert.deepEqual(nodes, copy)
  assert.equal(points.size, 4)
  assert.equal(points.get(goal).label, '虚拟内存')
  assert.equal(edges.length, 3)
  for (const [a, b] of edges) assert.ok(points.get(a).x < points.get(b).x)
  assert.equal(new Set([...points.values()].map(p => p.x + ',' + p.y)).size, 4)
})

test('unsafe dependencies never become the default route over a valid branch', () => {
  const nodes = [
    { id: 'a', prerequisites: ['b'] }, { id: 'b', prerequisites: ['a'] },
    { id: 'c', prerequisites: ['missing'] }, { id: 'ok' },
  ]
  const { points, goal } = graphLayout(nodes)
  assert.equal(goal, 'ok')
  assert.equal(points.get('a').blocked, true)
  assert.equal(points.get('c').blocked, true)
  assert.equal(points.has('missing'), false)
})

test('empty, invalid, and maximum length courses are bounded', () => {
  assert.equal(graphLayout([]).points.size, 0)
  assert.throws(() => graphLayout([{ id: 'a', label: '<img>' }]), { code: 'invalid' })
  const nodes = Array.from({ length: 200 }, (_, i) =>
    ({ id: String(i), prerequisites: i ? [String(i - 1)] : [] }))
  assert.equal(graphLayout(nodes).goal, '199')
  assert.throws(() => graphLayout([...nodes, { id: 'extra' }]), { code: 'invalid' })
})
