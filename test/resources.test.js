import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'

function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-resources-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, store: createDesktopStore(root) }
}

test('resources survive restart separately from courses, retain CAS and refuse arbitrary paths', t => {
  const { root, store } = setup(t)
  for (const key of ['test', '../escape', 'constructor', 'graph/..', null]) {
    assert.throws(() => store.readResource(key), { code: 'invalid' })
    assert.throws(() => store.writeResource(key, 0, []), { code: 'invalid' })
  }
  const saved = store.writeResource('graph', 0, [{ id: 'os' }])
  assert.deepEqual(saved, { revision: 1, value: [{ id: 'os' }] })
  const other = createDesktopStore(root)
  assert.deepEqual(other.readResource('graph'), saved)
  assert.equal(other.readResource('quizzes'), null)
  assert.throws(() => other.writeResource('graph', 0, []), { code: 'conflict' })
  assert.throws(() => store.writeResource('graph', 1, ['数'.repeat(400000)]), { code: 'capacity' })
  assert.deepEqual(other.readResource('graph'), saved)
  assert.deepEqual(other.list(), [])
  assert.equal(other.writeResource('graph', 1, []).revision, 2)
})

test('invalid resource envelopes cannot be silently replaced', t => {
  const { root, store } = setup(t)
  const path = join(root, '.teacher-graph.v1')
  for (const raw of ['{', '{"revision":0}', '{"key":"graph","schemaVersion":1,"revision":1,"value":[],"value":[]}']) {
    writeFileSync(path, raw)
    assert.throws(() => store.writeResource('graph', 0, []), { code: 'corrupt' })
    assert.equal(readFileSync(path, 'utf8'), raw)
  }
})
