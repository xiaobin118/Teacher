import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { graphCommands, runGraph } from '../src/graph-service.js'

const nodes = [{ id: 'math.grad', label: '梯度' }, { id: 'ml.gd', prerequisites: ['math.grad'] }]

function fixture() {
  let record = null
  const store = {
    readResource(key) {
      assert.equal(key, 'graph')
      return record
    },
    writeResource(key, revision, value) {
      assert.equal(key, 'graph')
      if ((record?.revision ?? 0) !== revision) throw Object.assign(new Error(), { code: 'conflict' })
      record = { revision: revision + 1, value }
      return record
    },
  }
  return {
    read: () => runGraph(store, 'graph_get', {}),
    save: (revision, nodes) => runGraph(store, 'graph_save', { revision, nodes }),
  }
}

test('graph revision distinguishes absent data, a custom graph, and an explicitly empty graph', () => {
  const { read, save } = fixture()
  assert.deepEqual(read(), { revision: 0, nodes: [] })
  const saved = save(0, nodes)
  assert.deepEqual(saved, { revision: 1, nodes })
  saved.nodes.pop()
  assert.deepEqual(read(), { revision: 1, nodes })
  assert.throws(() => save(0, []), { code: 'conflict' })
  assert.deepEqual(read(), { revision: 1, nodes })
  assert.deepEqual(save(1, []), { revision: 2, nodes: [] })
  assert.deepEqual(read(), { revision: 2, nodes: [] })
})

test('graph focus reads only the saved graph and returns related IDs without labels', () => {
  const args = { goalId: 'ml.gd', startId: 'math.grad' }
  const focus = record => runGraph({ readResource(key) {
    assert.equal(key, 'graph')
    return record
  } }, 'graph_focus', args)
  const empty = {
    revision: 0, goalId: args.goalId, status: 'unknown', path: [], order: [], blocked: [],
    foundation: [], additional: [], parents: [], children: [],
  }
  assert.deepEqual(focus(null), empty)
  assert.deepEqual(focus({ revision: 2, value: { nodes: [] } }), { ...empty, revision: 2 })
  const saved = [
    { ...nodes[0], prerequisites: ['slope'] }, { id: 'slope' },
    { id: 'ml.gd', prerequisites: ['math.grad', 'rate'] }, { id: 'rate' },
    { id: 'train', prerequisites: ['ml.gd'] }, { id: 'unrelated', label: 'private' },
  ]
  assert.deepEqual(focus({ revision: 3, value: { nodes: saved } }), {
    revision: 3, goalId: args.goalId, status: 'ok', path: ['math.grad', 'ml.gd'], blocked: [],
    order: ['slope', 'math.grad', 'rate', 'ml.gd'], foundation: ['slope'], additional: ['rate'],
    parents: ['math.grad', 'rate'], children: ['train'],
  })
  assert.deepEqual(focus({ revision: 4, value: { nodes: saved.slice(0, 3) } }), {
    ...empty, revision: 4, status: 'unsafe', blocked: ['rate'], parents: ['math.grad', 'rate'],
  })
})

test('graph focus rejects malformed IDs and caller-supplied graph data before reading storage', () => {
  const store = { readResource() { assert.fail('unexpected read') } }
  for (const args of [{}, { goalId: '../x' }, { goalId: 'x', startId: '' }, { goalId: 'x', nodes },
    { goalId: 'x', revision: 2 }, { goalId: 'x', startId: null }]) {
    assert.throws(() => runGraph(store, 'graph_focus', args), { code: 'invalid' })
  }
})

test('malformed graph input never mutates a saved graph', () => {
  const { read, save } = fixture()
  save(0, nodes)
  assert.equal(graphCommands.graph_get.safeParse({ path: '/tmp' }).success, false)
  assert.equal(graphCommands.graph_save.safeParse({ revision: 1, nodes, path: '/tmp' }).success, false)
  for (const invalid of [
    [{ id: '../course' }], [{ id: 'x', answer: 'private' }], [nodes[0], nodes[0]],
    [{ id: 'x', label: '<script>' }], [{ id: 'x', label: '   ' }],
    [{ id: 'x', prerequisites: Array(21).fill('y') }],
    Array.from({ length: 201 }, (_, i) => ({ id: String(i) })),
  ]) assert.throws(() => save(1, invalid), { code: 'invalid' })
  assert.throws(() => save(-1, []), { code: 'invalid' })
  assert.deepEqual(read(), { revision: 1, nodes })
})

test('reject invalid or unavailable graph storage without overwriting it', () => {
  assert.throws(() => runGraph({}, 'graph_get', {}), { code: 'unsupported' })
  for (const record of [{ revision: 0, value: { nodes } }, { revision: 2, value: { nodes: [{ id: '!' }] } }]) {
    const store = { readResource: () => record, writeResource: () => assert.fail('invalid data overwritten') }
    assert.throws(() => runGraph(store, 'graph_get', {}), { code: 'corrupt' })
    assert.throws(() => runGraph(store, 'graph_focus', { goalId: 'x' }), { code: 'corrupt' })
    assert.throws(() => runGraph(store, 'graph_save', { revision: 2, nodes }), { code: 'corrupt' })
  }
})

test('shared graph survives restart without creating courses or losing another writer’s edit', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-graph-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = createDesktopStore(root), b = createDesktopStore(root)
  runGraph(a, 'graph_save', { revision: 0, nodes })
  assert.deepEqual(runGraph(b, 'graph_get', {}), { revision: 1, nodes })
  const updated = [...nodes, { id: 'dl', prerequisites: ['ml.gd'] }]
  runGraph(b, 'graph_save', { revision: 1, nodes: updated })
  assert.throws(() => runGraph(a, 'graph_save', { revision: 1, nodes }), { code: 'conflict' })
  assert.deepEqual(runGraph(createDesktopStore(root), 'graph_get', {}), { revision: 2, nodes: updated })
  assert.deepEqual(a.list(), [])
})

test('graph edits preserve citations only for unchanged nodes, independent of ordering', () => {
  const base = [...nodes, { id: 'end', prerequisites: ['math.grad', 'ml.gd'] }]
  const sources = base.map(({ id }) => ({ id, title: 'Book', quote: id, line: 1 }))
  let current = { revision: 1, value: { nodes: base, sources } }
  const store = {
    readResource: () => current,
    writeResource: (key, revision, value) => {
      assert.equal(key, 'graph')
      assert.equal(revision, current.revision)
      return current = { revision: revision + 1, value }
    },
  }
  const update = [{ id: 'end', prerequisites: ['ml.gd', 'math.grad'] },
    { ...nodes[0], label: 'New' }, nodes[1], { id: 'extra' }]
  assert.throws(() => runGraph(store, 'graph_save', { revision: 1, nodes: update, sources }), { code: 'invalid' })
  const saved = runGraph(store, 'graph_save', { revision: 1, nodes: update })
  assert.deepEqual(saved, { revision: 2, nodes: update, sources: sources.slice(1) })
  assert.deepEqual(runGraph(store, 'graph_save', { revision: 2, nodes: [] }), { revision: 3, nodes: [] })
})

test('malformed, duplicate and detached source records cannot silently enter the graph', () => {
  const item = { id: 'ml.gd', title: 'Book', quote: 'Gradient', line: 1 }
  for (const sources of [[], [item, item], [{ ...item, id: 'other' }], [{ ...item, quote: '' }],
    [{ ...item, line: 0 }], [{ ...item, content: 'private' }]]) {
    const store = { readResource: () => ({ revision: 1, value: { nodes, sources } }) }
    assert.throws(() => runGraph(store, 'graph_get', {}), { code: 'corrupt' })
  }
})
