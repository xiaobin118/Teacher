import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { runLibrary, libraryEntries } from '../src/library-service.js'
import { hash } from '../src/source-service.js'

const source = { title: 'VM', content: 'PRIVATE\r\n  first', kind: 'book', author: 'Ada', origin: 'Lecture 1' }
function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-library-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const teacher = createTeacher(store)
  let time = 50
  const run = (name, args = {}) => runLibrary(createDesktopStore(root), 'library_' + name, args, () => time--)
  const start = async courseId => {
    const { sessionId } = await teacher('start', { courseId, goal: courseId })
    return { courseId, sessionId }
  }
  return { root, store, teacher, run, start }
}

test('exact imports share content across titles and append immutable versions in save order', t => {
  const { run, root, store } = setup(t)
  const { item, added } = run('save', source)
  const { id } = item
  const baseDigest = hash(source.content)
  assert.equal(added, true)
  assert.deepEqual(item.versions, [{ digest: baseDigest, savedAt: 50 }])
  assert.deepEqual(run('save', source), { item, added: false })
  assert.notEqual(run('save', { ...source, title: 'Another' }).item.id, id)
  assert.equal(readdirSync(root).filter(name => name.includes('body-')).length, 1)
  const edit = { ...source, id, baseDigest, content: 'PRIVATE second' }
  const saved = run('save', edit)
  assert.equal(saved.item.id, id)
  const digest = hash(edit.content)
  assert.deepEqual(saved.item.versions.map(v => v.digest), [digest, baseDigest])
  assert.equal(run('save', edit).added, false)
  assert.deepEqual(run('save', { ...source, content: edit.content }), { item: saved.item, added: false })
  assert.throws(() => run('save', { ...edit, content: 'racer' }), { code: 'conflict' })
  assert.equal(run('open', { id }).content, edit.content)
  assert.equal(run('open', { id, digest: baseDigest }).content, source.content)
  const entries = [...libraryEntries(store, [{ id, digest: baseDigest }, { id, digest }])]
  assert.deepEqual(entries.map(row => row.content), [source.content, edit.content])
  assert.throws(() => [...libraryEntries(store, [{ id, digest: hash('missing') }])], { code: 'not_found' })
  assert.doesNotMatch(JSON.stringify(run('list')), /PRIVATE/)
})

test('course pins are independent, survive edits, and never attach to a later session', async t => {
  const { run, start, teacher } = setup(t)
  const a = await start('a'), b = await start('b')
  const { item: { id } } = run('save', source)
  const digest = hash(source.content)
  const pin = (owner, version, linked = true) => run('link', { id, digest: version, linked, ...owner }).item
  assert.equal(pin(a, digest).links.length, 1)
  assert.equal(pin(a, digest).links.length, 1)
  assert.deepEqual(run('list', { courseId: 'b' }).items, [])
  run('save', { ...source, content: 'second', id, baseDigest: digest })
  assert.deepEqual(pin(b, hash('second')).links, [{ ...a, digest }, { ...b, digest: hash('second') }])
  assert.equal(pin(b, hash('second'), false).links.length, 1)
  assert.deepEqual(pin(a, hash('second')).links, [{ ...a, digest: hash('second') }])
  assert.throws(() => pin(a, digest, false), { code: 'conflict' })
  await teacher('step', { ...a, revision: 1, action: 'finish' })
  await teacher('archive', { ...a, revision: 2 })
  await start('a')
  assert.throws(() => pin(a, digest), { code: 'conflict' })
  assert.deepEqual(run('list', { courseId: 'a' }).items, [])
  assert.deepEqual(run('list').items[0].links, [])
})

test('listing library metadata can skip all legacy bodies and scoped reads exclude other courses', async t => {
  const { store, run, start, teacher } = setup(t)
  const first = await start('one')
  const second = await start('two')
  await teacher('source_save', { ...first, title: 'First', content: 'first', reviewed: true })
  await teacher('source_save', { ...second, title: 'Second', content: 'second', reviewed: true })
  const plain = { title: 'Standalone', content: 'Body' }
  const { item } = run('save', plain)
  assert.deepEqual(run('save', plain), { item, added: false })
  const accessed = []
  const observe = { ...store, readResource(key) { accessed.push(key); return store.readResource(key) } }
  assert.deepEqual(runLibrary(observe, 'library_list', { includeLegacy: false }), { items: [item] })
  assert.deepEqual(accessed, ['library'])
  const [legacy] = run('list', { courseId: 'one' }).items
  const request = [{ id: legacy.id, digest: legacy.versions[0].digest }]
  assert.equal([...libraryEntries(observe, request)][0].content, 'first')
  assert.equal(accessed.filter(key => key.startsWith('source-')).length, 1)
  assert.throws(() => libraryEntries(observe, Array(21).fill(request[0])), { code: 'invalid' })
  const entries = libraryEntries(observe, [{ id: item.id, digest: item.versions[0].digest }])
  assert.equal(accessed.some(key => key.startsWith('body-')), false)
  assert.equal(entries.next().value.content, plain.content)
})

test('legacy materials are readable without migration, private notes and interactive code stay out', async t => {
  const { run, root, start, teacher, store } = setup(t)
  const owner = await start('os')
  await teacher('source_save', { ...owner, title: 'Main', content: 'PRIVATE book', reviewed: true })
  const { files } = await teacher('workspace_add', { ...owner, revision: 0, kind: 'lecture',
    title: 'Notes', content: 'PRIVATE notes' })
  await teacher('workspace_note', { ...owner, revision: 1, fileId: files[0].id, offset: 0,
    quote: '', question: 'PRIVATE question', answer: 'PRIVATE answer' })
  await teacher('workspace_ui', { ...owner, revision: 2, title: 'PRIVATE lab', source: 'PRIVATE code' })
  const before = readdirSync(root)
  const { items } = run('list')
  assert.equal(items.length, 2)
  assert.doesNotMatch(JSON.stringify(items), /PRIVATE/)
  const refs = items.map(row => ({ id: row.id, digest: row.versions[0].digest }))
  for (const ref of refs) {
    const { item, content } = run('open', ref)
    assert.equal(item.legacy, true)
    assert.equal(item.versions[0].savedAt, null)
    assert.equal(hash(content), ref.digest)
    assert.throws(() => run('link', { ...owner, ...ref, linked: false }), { code: 'illegal' })
    assert.throws(() => run('save', { ...source, id: ref.id, baseDigest: ref.digest }), { code: 'illegal' })
  }
  assert.deepEqual([...libraryEntries(store, refs)].map(row => row.content).sort(), ['PRIVATE book', 'PRIVATE notes'])
  assert.deepEqual(readdirSync(root), before)
})

test('strict inputs and content verification reject malformed or damaged records', t => {
  const { run, store } = setup(t)
  for (const extra of [{ title: ' ' }, { origin: 'x'.repeat(2049) }, { author: '\0' },
    { content: ' ' }, { content: '\ud800' }, { kind: 'interactive' }, { id: hash('x') }, { baseDigest: hash('x') },
    { path: 'elsewhere' }]) assert.throws(() => run('save', { ...source, ...extra }), { code: 'invalid' })
  const { item: { id } } = run('save', source)
  assert.throws(() => run('open', { id: '../x' }), { code: 'invalid' })
  store.writeResource('body-' + hash(source.content), 1, 'tampered')
  assert.throws(() => run('open', { id }), { code: 'corrupt' })
  assert.throws(() => run('save', source), { code: 'corrupt' })
})

test('citations keep original attribution when a later version changes title and publisher', async t => {
  const { run, start } = setup(t)
  const owner = await start('physics')
  const { item: { id } } = run('save', { title: 'Draft', content: 'Old text' })
  const digest = hash('Old text')
  run('link', { id, digest, ...owner, linked: true })
  run('save', { id, baseDigest: digest, title: 'Final', author: 'Research group', origin: 'Journal', content: 'Latest text' })
  const pinned = run('list', { courseId: owner.courseId }).items[0]
  assert.equal(pinned.title, 'Draft')
  assert.equal(pinned.origin, undefined)
  assert.equal(run('open', { id, digest }).item.author, undefined)
  assert.equal(run('open', { id }).item.title, 'Final')
  assert.equal(run('open', { id }).item.origin, 'Journal')
  assert.equal(run('list').items.length, 1)
})

test('a stale or oversized catalog cannot leave a new document behind', t => {
  const { run, store } = setup(t)
  run('save', source)
  const text = 'uncommitted'
  const digest = hash(text)
  assert.throws(() => store.writeLibrary(0, [], digest, text), { code: 'conflict' })
  assert.throws(() => store.writeLibrary(1, ['x'.repeat(1024 * 1024)], digest, text), { code: 'capacity' })
  assert.equal(store.readResource('body-' + digest), null)
  assert.equal(run('list').items.length, 1)
})
