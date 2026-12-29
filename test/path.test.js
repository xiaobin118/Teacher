// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT
// Adapted from the knowledge-path, knowledge-graph and knowledge-host tests.

import assert from 'node:assert/strict'
import test from 'node:test'
import { planPath } from '../src/core/index.js'

const node = (id, ...prerequisites) => ({ id, prerequisites })

test('a diamond has a stable shortest chain and lists every prerequisite exactly once', () => {
  const nodes = [node('goal', 'b', 'a', 'b'), node('b', 'start'), node('a', 'start'),
    node('start', 'base'), node('base')]
  const expected = {
    status: 'ok', path: ['start', 'a', 'goal'], order: ['base', 'start', 'a', 'b', 'goal'], blocked: [],
  }
  assert.deepEqual(planPath(nodes, 'goal', 'start'), expected)
  assert.deepEqual(planPath(nodes.toReversed(), 'goal', 'start'), expected)
})

test('distance wins before ID ties, which are broken from the start forward', () => {
  const nodes = [node('s'), node('a', 's'), node('b', 'a'), node('c', 'b', 'e'), node('d', 's'),
    node('e', 's'), node('z', 'd'), node('g', 'c', 'z')]
  const { path, order } = planPath(nodes, 'g', 's')
  assert.deepEqual(path, ['s', 'd', 'z', 'g'])
  assert.deepEqual(order.toSorted(), nodes.map(n => n.id).sort())
  for (const { id, prerequisites } of nodes) {
    for (const from of prerequisites) assert.ok(order.indexOf(from) < order.indexOf(id))
  }
})

test('declarations across courses may fill omitted fields and reorder prerequisites', () => {
  const nodes = [{ id: 'x', label: 'X' }, node('y', 'b', 'a'), node('a'),
    node('x', 'y'), node('y', 'a', 'b'), node('b')]
  const expected = { status: 'ok', path: [], order: ['a', 'b', 'y', 'x'], blocked: [] }
  assert.deepEqual(planPath(nodes, 'x'), expected)
  assert.deepEqual(planPath(nodes.toReversed(), 'x'), expected)
  assert.deepEqual(planPath([...nodes, node('x')], 'x'), {
    status: 'unsafe', path: [], order: [], blocked: ['x'],
  })
})

test('unknown endpoints and known but unreachable starts have distinct results', () => {
  const nodes = [node('base'), node('goal', 'base'), node('other')]
  const expected = { status: 'ok', path: [], order: ['base', 'goal'], blocked: [] }
  assert.deepEqual(planPath(nodes, 'goal'), expected)
  assert.deepEqual(planPath(nodes, 'goal', 'goal'), { ...expected, path: ['goal'] })
  assert.deepEqual(planPath(nodes, 'goal', 'other'), { ...expected, status: 'unreachable' })
  assert.deepEqual(planPath(nodes, 'base', 'goal'), { ...expected, status: 'unreachable', order: ['base'] })
  for (const [goal, start] of [['removed', 'base'], ['base', 'removed']]) {
    assert.deepEqual(planPath(nodes, goal, start), { status: 'unknown', path: [], order: [], blocked: [] })
  }
})

test('unsafe side branches name only missing, conflicting or cyclic ancestors', () => {
  const nodes = [node('s'), node('g', 's', 'mid'), node('mid', 'a', 'missing', 'bad', 'absent'),
    node('a', 'b'), node('b', 'a'), node('self', 'self'),
    { id: 'bad', label: 'One' }, { id: 'bad', label: 'Two' }]
  const before = structuredClone(nodes)
  const unsafe = { status: 'unsafe', path: [], order: [], blocked: ['a', 'absent', 'b', 'bad', 'missing'] }
  assert.deepEqual(planPath(nodes, 'g', 's'), unsafe)
  assert.deepEqual(planPath(nodes, 'self'), { ...unsafe, blocked: ['self'] })
  assert.deepEqual(planPath(nodes, 's'), { status: 'ok', path: [], order: ['s'], blocked: [] })
  assert.deepEqual(nodes, before)
})

test('the maximum chain, label, identifier and external reference list fit exactly', () => {
  const ids = Array.from({ length: 200 }, (_, i) => 'n' + i)
  ids[0] = 'x'.repeat(80)
  const nodes = ids.map((id, i) => i ? node(id, ids[i - 1]) : { id, label: '字'.repeat(100) })
  assert.deepEqual(planPath(nodes, ids.at(-1), ids[0]), { status: 'ok', path: ids, order: ids, blocked: [] })
  const parents = Array.from({ length: 20 }, (_, i) => 'external-' + i)
  nodes[0] = node(ids[0], ...parents)
  assert.deepEqual(planPath(nodes, ids.at(-1)).blocked, parents.toSorted())
  assert.throws(() => planPath([...nodes, node('extra')], ids[0]), { code: 'invalid' })
  assert.throws(() => planPath([node('a', ...parents, 'extra')], 'a'), { code: 'invalid' })
})

test('invalid declarations and malformed endpoint IDs throw consistently', () => {
  for (const nodes of [null, {}, [null], [{}], [{ id: 'x', extra: 1 }], [node('A')], [node('a'.repeat(81))],
    ...[null, 0, ' ', 'x'.repeat(101), 'a\nb', 'a\tb', '<b>label</b>'].map(label => [{ id: 'x', label }]),
    ...[null, 'x', [false], [''], ['A'], ['../x'], new Array(1)].map(prerequisites => [{ id: 'x', prerequisites }])]) {
    assert.throws(() => planPath(nodes, 'x'), { code: 'invalid' })
  }
  assert.throws(() => planPath([], null), { code: 'invalid' })
  assert.throws(() => planPath([], 'x', 'X'), { code: 'invalid' })
})
