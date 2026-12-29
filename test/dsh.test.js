import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { advanceTutorial, startTutorial } from '../src/core/index.js'
import { createDshAdapter, createDshStore, DSH_BASELINE } from '../src/adapters/dsh.js'

const input = courseId => ({
  courseId, sessionId: 'session-' + courseId, goal: 'Explain mutexes',
  topicKnowledgeIds: ['mutex'], materialRefs: [],
})
const os = startTutorial(input('os'), 100)
const db = startTutorial(input('db'), 100)
const explain = advanceTutorial(os.session, { type: 'explain', revision: 1 }, 101)
const opaque = [
  { ...os.event, id: 'unknown', type: 'tutorial.future' },
  { ...os.event, id: 'foreign', source: 'other' },
  { ...os.event, id: 'future', schemaVersion: 2, extra: { value: 1 } },
]

test('host forwards context, options, receiver and lifetime to the external plugin', () => {
  const ctx = {}
  const options = { dataRoot: 'example' }
  const dispose = () => {}
  const plugin = {
    apply(actual, config) {
      assert.equal(this, plugin)
      assert.equal(actual, ctx)
      assert.equal(config, options)
      return dispose
    },
  }
  assert.equal(createDshAdapter(plugin).apply(ctx, options), dispose)
  assert.throws(() => createDshAdapter({}), { code: 'invalid' })
  assert.throws(() => createDshStore({}), { code: 'invalid' })
})

test('shared DSH history yields course-scoped replays and a minimal listing', async () => {
  const state = { ok: true, sessions: [], events: [...opaque] }
  const store = createDshStore({
    readTutorialStore: async () => structuredClone(state),
    commitTutorialSession(previous, { session, event }) {
      if (!previous) state.sessions.push(session)
      else state.sessions[state.sessions.findIndex(s => s.courseId === previous.courseId)] = session
      state.events.push(event)
      return { ok: true, degraded: true }
    },
  })
  assert.equal(await store.read('os'), null)
  await assert.rejects(store.read('../os'), { code: 'invalid' })
  const initial = structuredClone(os)
  const pending = store.commit(null, initial)
  initial.session.goal = 'changed while waiting'
  assert.deepEqual(await pending, { degraded: true, session: os.session, events: [os.event] })
  await store.commit(null, db)
  await assert.rejects(store.commit(null, os), { code: 'conflict' })
  await assert.rejects(store.commit(db.session, explain), { code: 'invalid' })
  const fork = { ...os.session, goal: 'changed' }
  const divergent = advanceTutorial(fork, { type: 'explain', revision: 1 }, 101)
  await assert.rejects(store.commit(fork, divergent), { code: 'conflict' })
  const saved = await store.commit(os.session, explain)
  assert.deepEqual(saved, { degraded: true, session: explain.session, events: [os.event, explain.event] })
  assert.deepEqual(await store.read('db'), { session: db.session, events: [db.event] })
  assert.deepEqual(await store.list(), [
    { courseId: 'db', revision: 1, status: 'active' },
    { courseId: 'os', revision: 2, status: 'active' },
  ])
  await assert.rejects(store.commit(os.session, explain), { code: 'conflict' })
  assert.deepEqual(state.events, [...opaque, os.event, db.event, explain.event])
})

test('invalid envelopes, broken replays and crossed courses fail before invoking the writer', async () => {
  const base = { ok: true, sessions: [os.session], events: [os.event] }
  let writes = 0
  for (const patch of [
    { sessions: [os.session, os.session] }, { sessions: [] }, { events: [] },
    { events: [os.event, { ...opaque[0], id: ' ' + os.event.id }] },
    { events: [os.event, null] }, { events: [{ ...os.event, timestamp: 102 }] },
    { events: [{ ...os.event, payload: { ...os.event.payload, courseId: 'db' } }] },
    { events: [os.event, { ...os.event, id: 'orphan', payload: {} }] },
  ]) {
    const store = createDshStore({
      readTutorialStore: () => ({ ...base, ...patch }),
      commitTutorialSession() { writes++ },
    })
    await assert.rejects(store.list(), { code: 'corrupt' })
    await assert.rejects(store.commit(os.session, explain), { code: 'corrupt' })
  }
  assert.equal(writes, 0)
})

test('propagates storage errors and checks the persisted state after a successful receipt', async () => {
  const state = { ok: true, sessions: [], events: [] }
  const store = createDshStore({
    readTutorialStore: () => state,
    commitTutorialSession: () => ({ ok: true }),
  })
  await assert.rejects(store.commit(null, os), { code: 'conflict' })
  for (const error of ['quota', 'capacity', 'conflict', 'unsupported']) {
    const failed = createDshStore({
      readTutorialStore: () => state,
      commitTutorialSession: async () => ({ ok: false, error }),
    })
    await assert.rejects(failed.commit(null, os), { code: error })
  }
  const blocked = createDshStore({
    readTutorialStore() { throw new Error('private text') },
    commitTutorialSession() { assert.fail() },
  })
  await assert.rejects(blocked.read('os'), { code: 'unavailable', message: 'DSH Teacher: unavailable' })
})

// Default to the lockfile-pinned release. Override only with a trusted checkout.
const upstream = process.env.DSH_UPSTREAM ?? fileURLToPath(new URL('../node_modules/dsh-quiz-tutorial/', import.meta.url))
function upstreamModule(path) {
  const manifest = JSON.parse(readFileSync(resolve(upstream, 'package.json'), 'utf8'))
  assert.equal(manifest.name, DSH_BASELINE.name)
  assert.equal(manifest.version, DSH_BASELINE.version)
  return import(pathToFileURL(resolve(upstream, path)).href)
}

test('external DSH plugin registers and disposes all routes, tools and skills', async t => {
  const plugin = await upstreamModule('index.js')
  const dataRoot = mkdtempSync(resolve(tmpdir(), 'teacher-dsh-'))
  t.after(() => rmdirSync(dataRoot))
  const disposers = []
  const registrations = { tools: new Map(), skills: new Map(), webServer: new Map() }
  const services = { connection: {}, effect: register => disposers.push(register()) }
  for (const [name, entries] of Object.entries(registrations)) {
    services[name] = {
      register(definition) {
        const key = definition.path ?? definition.name
        assert.ok(!entries.has(key))
        entries.set(key, definition)
        return () => entries.delete(key)
      },
    }
  }
  const ctx = { inject: (names, register) => register(services) }
  createDshAdapter(plugin).apply(ctx, { dataRoot })
  const { tools, skills, webServer } = registrations
  assert.deepEqual([...tools.keys()].sort(), ['quiz_delete_deck', 'quiz_list_decks', 'quiz_save_deck'])
  assert.deepEqual([...skills.keys()].sort(), ['dsh-quiz', 'dsh-teacher'])
  assert.deepEqual([...webServer.keys()].sort(), [
    '/dsh-quiz/decks', '/dsh-quiz/decks/delete', '/dsh-quiz/mermaid.min.js',
    '/dsh-teacher/courses', '/dsh-teacher/courses/create', '/dsh-teacher/notes/citation',
  ])
  for (const [path, route] of webServer) {
    assert.equal(route.auth, path === '/dsh-quiz/mermaid.min.js' ? undefined : 'required')
  }
  for (const dispose of disposers.reverse()) dispose()
  assert.equal(tools.size + skills.size + webServer.size, 0)
})

test('external DSH client and Teacher can resume each other’s v1 sessions', async () => {
  const { loadClient } = await upstreamModule('test/learning-helpers.mjs')
  const client = loadClient()
  const key = client.run('TUTORIAL_STORAGE_KEY')
  const readTutorialStore = () => client.callJson('readTutorialStore')
  const commitTutorialSession = (previous, transition) =>
    client.call('commitTutorialSession', previous, transition, { locks: null })
  const store = createDshStore({ readTutorialStore, commitTutorialSession })
  client.memory.seed(key, JSON.stringify({ schemaVersion: 1, sessions: [], events: opaque }))
  client.memory.seed('dsh-quiz:history:v1', 'untouched')
  const first = client.callJson('startTutorial', input('os'), 100)
  assert.deepEqual(first, os)
  assert.equal((await commitTutorialSession(null, first)).ok, true)
  const saved = await store.commit((await store.read('os')).session, explain)
  const paused = client.callJson('advanceTutorial', saved.session, { type: 'pause', revision: 2 }, 102)
  assert.equal((await commitTutorialSession(saved.session, paused)).ok, true)
  assert.deepEqual((await store.read('os')).session, paused.session)
  assert.deepEqual(readTutorialStore().events, [...opaque, os.event, explain.event, paused.event])
  assert.equal(client.memory.peek('dsh-quiz:history:v1'), 'untouched')
  client.memory.seed(key, '{')
  await assert.rejects(store.commit(null, db), { code: 'corrupt' })
  assert.equal(client.memory.peek(key), '{')
})
