import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { advanceTutorial, startTutorial } from '../src/core/index.js'
import { parseJson } from '../src/parse-json.js'

function fixture(t) {
  const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'teacher-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'data', 'courses')
  return { dir, store: createDesktopStore(dir), file: join(dir, 'os.json') }
}

function start(courseId = 'os', sessionId = 'session-' + courseId) {
  return startTutorial({ courseId, sessionId, goal: '理解互斥锁', topicKnowledgeIds: ['mutex'], materialRefs: [] }, 100)
}

function advance(session, type, args = {}) {
  return advanceTutorial(session, { type, revision: session.revision, ...args }, session.updatedAt + 1)
}

test('JSON parsing rejects nested or escaped duplicate keys without disclosing input', () => {
  const valid = [{ '': 'a:b', 'k:"': 'quote " and backslash \\', other: [1, 2] }, { '': true }]
  assert.deepEqual(parseJson(JSON.stringify(valid)), valid)
  for (const text of [null, '{"private"', '{"decision":"reject","decision":"confirm"}',
    '{"nested":[{"key":1,"\\u006bey":2}]}']) {
    assert.throws(() => parseJson(text), { code: 'invalid', message: 'invalid' })
  }
})

test('a fresh store reads nothing, restarts replay the history, list exposes only metadata', t => {
  const { dir, store } = fixture(t)
  assert.equal(store.read('os'), null)
  assert.deepEqual(store.list(), [])
  assert.equal(fs.existsSync(dir), false)
  const first = start()
  const second = advance(first.session, 'pause')
  store.commit(null, first)
  const expected = { session: second.session, events: [first.event, second.event] }
  assert.deepEqual(store.commit(first.session, second), expected)
  store.commit(null, start('db'))
  const restarted = createDesktopStore(dir)
  assert.deepEqual(restarted.read('os'), expected)
  assert.deepEqual(restarted.list(), [
    { courseId: 'db', revision: 1, status: 'active' },
    { courseId: 'os', revision: 2, status: 'paused' },
  ])
  assert.deepEqual(fs.readdirSync(dir).sort(), ['db.json', 'os.json'])
})

test('answers, assessment prose and unvalidated payloads never enter the record', t => {
  const { store, file } = fixture(t)
  const first = store.commit(null, start())
  const answer = advance(first.session, 'respond')
  const injected = structuredClone(answer)
  injected.event.payload.answer = 'private answer'
  assert.throws(() => store.commit(first.session, injected), { code: 'invalid' })
  store.commit(first.session, answer)
  const rubric = { claim: 'private claim', observed: 'private answer', missing: 'private gap',
    misconception: '', explanation: 'private explanation', knowledgeIds: ['mutex'], inconclusive: false }
  const review = advance(answer.session, 'review', { decision: 'confirm', rubric })
  const record = store.commit(answer.session, review)
  assert.equal(record.session.review.hasMissing, true)
  assert.deepEqual(store.read('os'), record)
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /private/)
})

test('reject stale, duplicate and forged writes without clobbering either course', t => {
  const { store } = fixture(t)
  const { session } = store.commit(null, start())
  assert.throws(() => store.commit(null, start('db', session.sessionId)), { code: 'conflict' })
  assert.throws(() => store.commit(null, start()), { code: 'conflict' })
  const forged = { ...session, goal: 'changed' }
  assert.throws(() => store.commit(forged, advance(forged, 'ask')), { code: 'conflict' })
  assert.throws(() => store.commit(session, advance(forged, 'ask')), { code: 'invalid' })
  const saved = store.commit(session, advance(session, 'ask'))
  assert.throws(() => store.commit(session, advance(session, 'hint')), { code: 'conflict' })
  assert.deepEqual(store.read('os'), saved)
  assert.equal(store.read('db'), null)
})

test('two separate processes advancing the same revision cannot both win', async t => {
  const { store, dir } = fixture(t)
  const { session } = store.commit(null, start())
  const adapterURL = new URL('../src/adapters/desktop.js', import.meta.url)
  const script = `
    import { createDesktopStore } from '${adapterURL}'
    try {
      createDesktopStore(process.argv[1]).commit(...JSON.parse(process.argv[2]))
      console.log('ok')
    } catch (error) { console.log(error.code) }
  `
  const results = await Promise.all(['ask', 'hint'].map(async action => {
    const args = JSON.stringify([session, advance(session, action)])
    const result = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, dir, args])
    return result.stdout.trim()
  }))
  assert.equal(results.filter(result => result === 'ok').length, 1)
  assert.ok(results.includes('busy') || results.includes('conflict'))
  assert.equal(store.read('os').session.revision, 2)
})

test('existing locks are respected and a failed rename leaves the original intact', t => {
  const { dir, store, file } = fixture(t)
  const { session } = store.commit(null, start())
  const original = fs.readFileSync(file)
  const write = () => store.commit(session, advance(session, 'pause'))
  const lock = join(dir, '.teacher.lock')
  fs.mkdirSync(lock)
  assert.throws(write, { code: 'busy' })
  fs.rmdirSync(lock)
  const rename = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error(), { code: 'ENOSPC' }) })
  syncBuiltinESMExports()
  try {
    assert.throws(write, { code: 'capacity' })
  } finally {
    rename.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(fs.readFileSync(file), original)
  assert.deepEqual(fs.readdirSync(dir), ['os.json'])
  assert.equal(write().session.revision, 2)
})

test('refuse malformed, misfiled, oversized or unreplayable data without replacing it', t => {
  const { store, file } = fixture(t)
  const record = store.commit(null, start())
  const valid = { schemaVersion: 1, ...record }
  for (const [content, code] of [
    ['{"private":', 'corrupt'],
    ['{"schemaVersion":0,' + JSON.stringify(valid).slice(1), 'corrupt'],
    [JSON.stringify({ ...valid, schemaVersion: 2 }), 'corrupt'],
    [JSON.stringify({ ...valid, events: [] }), 'corrupt'],
    [JSON.stringify({ ...valid, session: { ...record.session, courseId: 'db' } }), 'corrupt'],
    [JSON.stringify({ ...valid, events: Array(513).fill(null) }), 'capacity'],
    ['教'.repeat(90000), 'capacity'],
  ]) {
    fs.writeFileSync(file, content)
    assert.throws(() => store.read('os'), { code })
    assert.throws(() => store.list(), { code })
    assert.throws(() => store.commit(null, start()), { code })
    assert.equal(fs.readFileSync(file, 'utf8'), content)
  }
})

test('course count is bounded and an existing course can still advance when full', t => {
  const { store } = fixture(t)
  const { session } = store.commit(null, start())
  for (let i = 1; i < 32; i++) store.commit(null, start('db-' + i))
  assert.throws(() => store.commit(null, start('overflow')), { code: 'capacity' })
  assert.equal(store.commit(session, advance(session, 'pause')).session.revision, 2)
  assert.equal(store.list().length, 32)
  assert.equal(store.archive('os', session.sessionId, 2).status, 'paused')
  store.commit(null, start('overflow'))
  assert.equal(store.list().length, 32)
})

test('a full event history is never truncated to make room', t => {
  const { store, file } = fixture(t)
  const record = store.commit(null, start())
  while (record.events.length < 512) {
    const { session, event } = advance(record.session, 'ask')
    record.session = session
    record.events.push(event)
  }
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, ...record }))
  assert.throws(() => store.commit(record.session, advance(record.session, 'ask')), { code: 'capacity' })
  assert.deepEqual(store.read('os'), record)
  assert.equal(store.archive('os', record.session.sessionId, 512).status, 'active')
})

test('manual archive requires the current locked version, preserves bytes and permits an offline restore', t => {
  const { store, dir, file } = fixture(t)
  const { session } = store.commit(null, start())
  const archive = s => store.archive(s.courseId, s.sessionId, s.revision)
  assert.throws(() => archive(session), { code: 'illegal' })
  const paused = store.commit(session, advance(session, 'pause')).session
  assert.throws(() => archive(paused), { code: 'illegal' })
  const cancelled = store.commit(paused, advance(paused, 'cancel'))
  const before = fs.readFileSync(file)
  assert.throws(() => archive(paused), { code: 'conflict' })
  assert.throws(() => archive({ ...cancelled.session, sessionId: 'other' }), { code: 'conflict' })
  assert.throws(() => archive({ ...cancelled.session, courseId: '../os' }), { code: 'invalid' })
  const lock = join(dir, '.teacher.lock')
  fs.mkdirSync(lock)
  assert.throws(() => archive(cancelled.session), { code: 'busy' })
  fs.rmdirSync(lock)
  const receipt = archive(cancelled.session)
  assert.deepEqual(receipt, { courseId: 'os', revision: 3, status: 'cancelled', archive: receipt.archive })
  assert.match(receipt.archive, /^\.teacher-archive-[0-9a-f-]{36}\.bak$/)
  assert.throws(() => archive(cancelled.session), { code: 'conflict' })
  assert.equal(store.read('os'), null)
  assert.deepEqual(store.list(), [])
  const backup = join(dir, receipt.archive)
  assert.deepEqual(fs.readFileSync(backup), before)
  const next = store.commit(null, start('os', 'new-session')).session
  const completed = store.commit(next, advance(next, 'finish'))
  assert.notEqual(archive(completed.session).archive, receipt.archive)
  fs.renameSync(backup, file)
  assert.deepEqual(createDesktopStore(dir).read('os'), cancelled)
})

test('manual archive is possible when a final event cannot fit under the byte limit', t => {
  const { store, file } = fixture(t)
  const first = startTutorial({ courseId: 'os', sessionId: 's'.repeat(80), goal: 'Study',
    topicKnowledgeIds: ['a', 'b', 'c'].map(c => c.repeat(80)), materialRefs: [] }, 100)
  const record = store.commit(null, first)
  const serialize = () => JSON.stringify({ schemaVersion: 1, ...record })
  let content = serialize()
  while (record.events.length < 512) {
    const { session, event } = advance(record.session, 'ask')
    record.session = session
    record.events.push(event)
    const next = serialize()
    if (Buffer.byteLength(next) > 256 * 1024) break
    content = next
  }
  fs.writeFileSync(file, content)
  const { session } = store.read('os')
  assert.ok(session.revision < 512)
  assert.throws(() => store.commit(session, advance(session, 'cancel')), { code: 'capacity' })
  assert.equal(store.archive('os', session.sessionId, session.revision).status, 'active')
})

test('a course archived between directory enumeration and open disappears from list', t => {
  const { store, file, dir } = fixture(t)
  const first = store.commit(null, start()).session
  store.commit(first, advance(first, 'finish'))
  const open = fs.openSync
  const mock = t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file) fs.renameSync(file, join(dir, 'archived.bak'))
    return open(name, ...args)
  })
  syncBuiltinESMExports()
  try {
    assert.deepEqual(store.list(), [])
    assert.equal(fs.existsSync(file), false)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
})

test('reject unsafe course IDs before opening any file', t => {
  const { store, dir } = fixture(t)
  for (const id of ['../secret', '..\\secret', 'a:b', 'con', 'lpt1', 'a'.repeat(65), null]) {
    assert.throws(() => store.read(id), { code: 'invalid' })
  }
  assert.equal(fs.existsSync(dir), false)
})

// Some Windows sandboxes prohibit creating links even inside the test directory.
function linkFixture(t, create, path, stat) {
  try {
    create()
  } catch (error) {
    if (!['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) throw error
    t.diagnostic(`Link creation denied (${error.code}), using simulated lstat metadata`)
    const original = fs.lstatSync
    const mock = t.mock.method(fs, 'lstatSync', (name, options) => name === path ? stat : original(name, options))
    syncBuiltinESMExports()
    t.after(() => {
      mock.mock.restore()
      syncBuiltinESMExports()
    })
  }
}

test('reject hard-linked course files', t => {
  const { store, file, dir } = fixture(t)
  store.commit(null, start())
  const alias = join(dir, 'db.json')
  linkFixture(t, () => fs.linkSync(file, alias), file, { isFile: () => true, nlink: 2 })
  assert.throws(() => store.read('os'), { code: 'corrupt' })
  assert.throws(() => store.commit(null, start()), { code: 'corrupt' })
})

test('never follow or replace a course file symlink', t => {
  const { store, file, dir } = fixture(t)
  const saved = store.commit(null, start())
  const original = join(dir, '..', 'original')
  fs.renameSync(file, original)
  linkFixture(t, () => fs.symlinkSync(original, file), file, { isFile: () => false })
  assert.throws(() => store.read('os'), { code: 'corrupt' })
  assert.throws(() => store.commit(saved.session, advance(saved.session, 'ask')), { code: 'corrupt' })
  assert.deepEqual(JSON.parse(fs.readFileSync(original, 'utf8')), { schemaVersion: 1, ...saved })
})

test('refuse to read or write through a linked directory or parent', t => {
  const { store, dir } = fixture(t)
  store.commit(null, start())
  const linked = join(dir, '..', 'link')
  linkFixture(t, () => fs.symlinkSync(dir, linked, process.platform === 'win32' ? 'junction' : 'dir'),
    linked, { isDirectory: () => false, isSymbolicLink: () => true })
  assert.throws(() => createDesktopStore(linked).read('os'), { code: 'unavailable' })
  assert.throws(() => createDesktopStore(join(linked, 'nested')).commit(null, start()), { code: 'unavailable' })
  assert.deepEqual(fs.readdirSync(dir), ['os.json'])
})
