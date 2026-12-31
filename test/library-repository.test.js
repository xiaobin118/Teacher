import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { runLibrary } from '../src/library-service.js'
import { hash } from '../src/shared/contracts.js'

const original = { title: 'Draft', content: 'Original text' }
const digest = hash(original.content)
const id = hash('existing work')
const item = { id, title: original.title, kind: 'text', versions: [{ digest, savedAt: 10 }], links: [] }

test('a concurrent catalog write cannot leave an unreferenced body or displace the winning edition', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-library-race-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const { item: first } = runLibrary(store, 'library_save', original)
  const draft = { ...original, id: first.id, baseDigest: digest }
  const winner = { ...draft, content: 'Second edition' }
  const loser = { ...draft, content: 'Conflicting edit' }
  const competing = {
    ...store,
    writeResource: assert.fail,
    writeLibrary(revision, items, key, text) {
      assert.equal(revision, 1)
      assert.equal(text, loser.content)
      assert.equal(key, hash(text))
      runLibrary(createDesktopStore(root), 'library_save', winner)
      return store.writeLibrary(revision, items, key, text)
    },
  }
  assert.throws(() => runLibrary(competing, 'library_save', loser), { code: 'conflict' })
  assert.equal(store.readResource('body-' + hash(loser.content)), null)
  assert.equal(store.readResource('library').revision, 2)
  assert.equal(runLibrary(store, 'library_open', { id: first.id }).content, winner.content)
  assert.equal(runLibrary(store, 'library_open', { id: first.id, digest }).content, original.content)
})

test('a catalog write validates the new record and requires atomic publication, even on a generic store', () => {
  const store = { readResource: () => null, writeResource: assert.fail }
  assert.throws(() => runLibrary(store, 'library_save', original), { code: 'unsupported' })
  const atomic = { ...store, writeLibrary: assert.fail }
  assert.throws(() => runLibrary(atomic, 'library_save', original, () => -1), { code: 'invalid' })
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = { ...atomic, readResource: () => ({ revision, value: [] }) }
    assert.throws(() => runLibrary(invalid, 'library_save', original), { code: 'corrupt' })
  }
})

test('existing catalog and body envelopes support guarded linking without republishing the text', () => {
  const owner = { courseId: 'waves', sessionId: 'current' }
  const originalRecord = { revision: 4, value: [item] }
  const store = {
    read: () => ({ session: owner }),
    readResource(key) {
      if (key === 'library') return originalRecord
      assert.equal(key, 'body-' + digest)
      return { revision: 1, value: original.content }
    },
    writeLibrary: assert.fail,
    writeResource(key, revision, items, guard) {
      assert.equal(key, 'library')
      assert.equal(revision, 4)
      assert.deepEqual(guard, owner)
      assert.deepEqual(items, [{ ...item, links: [{ ...owner, digest }] }])
      throw Object.assign(new Error('stale session'), { code: 'conflict' })
    },
  }
  assert.equal(runLibrary(store, 'library_save', original).added, false)
  assert.throws(() => runLibrary(store, 'library_link', { ...owner, id, digest, linked: true }), { code: 'conflict' })
  assert.deepEqual(item.links, [])
  for (const body of [null, { revision: 0, value: original.content }, { revision: 1, value: 'Other text' }]) {
    const damaged = { ...store, readResource: key => key === 'library' ? originalRecord : body }
    assert.throws(() => runLibrary(damaged, 'library_open', { id }), { code: 'corrupt' })
  }
})
