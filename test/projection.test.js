// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import test from 'node:test'
import { projectGraph } from '../src/core/projection.js'

const node = (id, ...prerequisites) => ({ id, prerequisites })

test('shared foundations, the shortest path and additional prerequisites partition the goal order', () => {
  const nodes = [
    node('goal', 'b', 'a', 'b'), node('a', 'start'), node('b', 'start', 'side'),
    node('side', 'base'), node('start', 'base'), node('base', 'root'), node('root'),
    node('next', 'goal', 'goal'), node('later', 'goal'), node('end', 'next'),
    { id: 'goal', label: 'Goal' }, node('goal', 'a', 'b'), node('later', 'goal'),
  ]
  const before = structuredClone(nodes)
  const expected = {
    status: 'ok', path: ['start', 'a', 'goal'], blocked: [],
    order: ['root', 'base', 'start', 'a', 'side', 'b', 'goal'],
    additional: ['side', 'b'], foundation: ['root', 'base'],
    parents: ['a', 'b'], children: ['later', 'next'],
  }
  assert.deepEqual(projectGraph(nodes, 'goal', 'start'), expected)
  assert.deepEqual(projectGraph(nodes.toReversed(), 'goal', 'start'), expected)
  assert.deepEqual(nodes, before)
})

test('only a route splits out the start foundations, including when start equals goal', () => {
  const nodes = [node('goal', 'base'), node('base'), node('other', 'base')]
  const expected = {
    status: 'ok', path: [], order: ['base', 'goal'], blocked: [],
    additional: [], foundation: [], parents: ['base'], children: [],
  }
  assert.deepEqual(projectGraph(nodes, 'goal'), expected)
  assert.deepEqual(projectGraph(nodes, 'goal', 'goal'), {
    ...expected, path: ['goal'], foundation: ['base'],
  })
  assert.deepEqual(projectGraph(nodes, 'goal', 'other'), { ...expected, status: 'unreachable' })
  assert.deepEqual(projectGraph(nodes, 'goal', 'unknown'), { ...expected, status: 'unknown', order: [] })
  assert.deepEqual(projectGraph(nodes, 'unknown'), { ...expected, status: 'unknown', order: [], parents: [] })
})

test('unsafe goals still expose the union of direct links for inspection', () => {
  const nodes = [node('goal', 'start', 'missing'), node('goal', 'loop'), node('loop', 'goal'),
    node('start', 'base'), node('base'), node('after', 'goal')]
  assert.deepEqual(projectGraph(nodes, 'goal', 'start'), {
    status: 'unsafe', path: [], order: [], blocked: ['goal', 'loop', 'missing'],
    additional: [], foundation: [], parents: ['loop', 'missing', 'start'], children: ['after', 'loop'],
  })
  assert.deepEqual(projectGraph(nodes, 'missing'), {
    status: 'unsafe', path: [], order: [], blocked: ['missing'],
    additional: [], foundation: [], parents: [], children: ['goal'],
  })
  assert.deepEqual(projectGraph(nodes, 'start', 'base'), {
    status: 'ok', path: ['base', 'start'], order: ['base', 'start'], blocked: [],
    additional: [], foundation: [], parents: ['base'], children: ['goal'],
  })
})

test('a maximum-size chain preserves study order and enforces planner limits', () => {
  const ids = Array.from({ length: 200 }, (_, i) => 'n' + i)
  const nodes = ids.map((id, i) => i ? node(id, ids[i - 1]) : node(id))
  assert.deepEqual(projectGraph(nodes, ids.at(-1), ids[100]), {
    status: 'ok', path: ids.slice(100), order: ids, blocked: [],
    additional: [], foundation: ids.slice(0, 100), parents: [ids.at(-2)], children: [],
  })
  assert.throws(() => projectGraph([...nodes, node('extra')], ids[0]), { code: 'invalid' })
  assert.throws(() => projectGraph([node('goal', '../outside')], 'goal'), { code: 'invalid' })
})
