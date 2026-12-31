import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import * as dsh from '@xiaobin118/teacher/dsh'

const { loadClient } = await upstreamModule('test/learning-helpers.mjs')
const client = loadClient()
const samples = client.runJson('ROADMAP_CATALOG')
const catalogue = {
  courses: samples.map(({ id }) => ({ id, deckIds: [id] })),
  decks: samples.map(({ id, sections }) => ({
    id, courseId: id, questions: [],
    knowledgeGraph: sections.flatMap(s => s.nodes.map(n => ({ ...n, label: n.label[0] }))),
  })),
}
const scope = catalogue.courses.map(course => course.id)
const query = { goalId: 'os.tlb', startId: 'csapp.cache' }
const focus = (args, ids = scope, data = catalogue) => dsh.dshGraphQuery(data, ids, args)

test('DSH graph queries agree with all 439 reachable pairs in the shipped roadmaps', () => {
  const { index } = client.call('buildGlobalIndex', catalogue.courses, catalogue.decks)
  let pairs = 0, branches = 0, cross = 0
  for (const { id } of index.nodes) {
    const route = client.callJson('knowledgePath', index, null, id)
    for (const startId of route.order.slice(0, -1)) {
      const actual = focus({ goalId: id, startId })
      const { path, order, status, blocked, additional, foundation } = actual
      assert.deepEqual({ path, order, status, blocked }, client.callJson('knowledgePath', index, startId, id))
      assert.deepEqual(foundation, client.callJson('knowledgePath', index, null, startId).order.slice(0, -1))
      assert.deepEqual(additional, order.filter(key => !foundation.includes(key) && !path.includes(key)))
      pairs++
      if (additional.length) {
        branches++
        if (id.split('.')[0] !== startId.split('.')[0]) cross++
      }
    }
  }
  assert.deepEqual([pairs, branches, cross], [439, 325, 199])
  assert.deepEqual(focus(query).parents, ['csapp.cache', 'os.translate'])
  assert.deepEqual(focus(query).children, ['os.shootdown', 'os.tlb-fault'])
  assert.deepEqual(focus(query).additional, ['csapp.bits', 'csapp.address', 'os.pages', 'os.page-table', 'os.translate'])
  const unreachable = focus({ goalId: 'rl.value-iteration', startId: 'dl.train' })
  assert.equal(unreachable.status, 'unreachable')
  assert.equal(unreachable.order.length, 5)
})

test('course assignments and quiz tags supply definitions without leaking deck contents', () => {
  const data = {
    courses: [{ id: 'cs', deckIds: ['one'] }, { id: 'os', deckIds: ['two'] }],
    decks: [
      { id: 'one', questions: [{ knowledgeIds: ['cache'], prompt: 'SECRET' }] },
      { id: 'two', courseId: 'os', knowledgeGraph: [{ id: 'tlb', label: 'TLB', prerequisites: ['cache'] }] },
      { id: 'private', knowledgeGraph: [{ id: 'cache', label: 'SECRET', prerequisites: ['secret'] }] },
    ],
  }
  const original = structuredClone(data)
  const result = focus({ goalId: 'tlb' }, ['cs', 'os'], data)
  assert.deepEqual(result.order, ['cache', 'tlb'])
  assert.deepEqual(result.owners, { cache: ['cs'], tlb: ['os'] })
  assert.doesNotMatch(JSON.stringify(result), /SECRET|private|secret/)
  assert.deepEqual(focus({ goalId: 'tlb' }, ['os'], data).blocked, ['cache'])
  assert.deepEqual(focus({ query: 'tl' }, ['os'], data).matches, [{ id: 'tlb', label: 'TLB', courses: ['os'] }])
  assert.equal(focus({ goalId: 'tlb' }, ['cs'], data).status, 'unknown')
  assert.deepEqual(focus({ goalId: 'cache' }, ['cs'], data).order, ['cache'])
  assert.deepEqual(data, original)
})

test('opt-in host tool uses fresh authorized snapshots and unregisters with the host', async () => {
  let calls = 0, tool, release
  const graph = { courseIds: ['csapp', 'os'], async readCatalogue() {
    if (++calls === 2) throw new Error('SECRET')
    return catalogue
  } }
  const host = { tools: { register(def) { tool = def; return () => { tool = null } } },
    effect(fn) { release = fn() } }
  const plugin = { apply: () => 7 }
  const adapter = dsh.createDshAdapter(plugin, graph)
  graph.courseIds.push('rl')
  assert.equal(adapter.apply({ inject: (_, run) => run(host) }), 7)
  assert.equal(tool.name, 'teacher_graph')
  assert.equal((await tool.execute({ ...query, courseIds: ['rl'] })).ok, false)
  assert.equal(calls, 0)
  const result = await tool.execute(query)
  assert.equal(result.ok, true)
  assert.deepEqual(JSON.parse(tool.output.render(query, result)[0].text).additional, focus(query).additional)
  const failed = await tool.execute(query)
  assert.equal(failed.ok, false)
  assert.doesNotMatch(JSON.stringify(failed), /SECRET/)
  assert.equal((await tool.execute({ goalId: 'rl.mdp' })).status, 'unknown')
  assert.equal(calls, 3)
  release()
  assert.equal(tool, null)
})

test('the released plugin supplies an owner-scoped catalogue and rejects a revoked session', async t => {
  const { makeReq, makeRes, tempDirs, stubContext } = await upstreamModule('test/helpers.mjs')
  const { sampleDeck } = await upstreamModule('test/learning-helpers.mjs')
  const dirs = tempDirs()
  t.after(() => dirs.cleanup())
  const stub = stubContext({ connection: { admit() { assert.fail() } } })
  const session = new AbortController()
  const peer = { principal: { kind: 'owner' }, signal: session.signal }
  async function send(path, body) {
    const route = stub.routes.find(item => item.path === path)
    const res = makeRes()
    await route.handler(makeReq({
      method: body ? 'POST' : 'GET', headers: { host: 'localhost', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), res, peer)
    return res.json()
  }
  dsh.createDshAdapter(await upstreamModule('index.js'), {
    courseIds: ['os'], readCatalogue: () => send('/dsh-teacher/courses'),
  }).apply(stub.ctx, { dataRoot: dirs.root })
  const tool = name => stub.tools.find(item => item.name === name)
  const course = { id: 'os', title: 'Operating systems', subjectAliases: ['OS'] }
  assert.equal((await send('/dsh-teacher/courses/create', course)).ok, true)
  const deck = sampleDeck({ subject: 'OS', knowledgeGraph: [
    { id: 'pg' }, { id: 'tlb', prerequisites: ['pg'] },
  ] })
  assert.equal((await tool('quiz_save_deck').execute({ deck: JSON.stringify(deck) })).ok, true)
  const read = () => tool('teacher_graph').execute({ goalId: 'tlb' })
  const actual = await read()
  assert.deepEqual(actual.order, ['pg', 'tlb'])
  assert.deepEqual(actual.owners.tlb, ['os'])
  session.abort()
  assert.deepEqual(await read(), { ok: false, error: 'unavailable' })
})

test('scope, unexpected keys, stale references and ambiguous assignments fail closed', () => {
  assert.throws(() => dsh.createDshGraphTool({ courseIds: scope }), { code: 'invalid' })
  assert.throws(() => dsh.createDshGraphTool({ courseIds: [], readCatalogue() {} }), { code: 'invalid' })
  const data = { courses: [{ id: 'os', deckIds: ['a'] }], decks: [{ id: 'a' }] }
  const check = (patch, code, ids = ['os']) =>
    assert.throws(() => focus(query, ids, { ...data, ...patch }), { code })
  for (const ids of [null, [], ['os', 'os'], ['../os'], ['con'],
    Array.from({ length: 129 }, (_, i) => 'c' + i)]) check({}, 'invalid', ids)
  check({}, 'not_found', ['other'])
  check({ decks: [] }, 'not_found')
  check({ ok: false }, 'unavailable')
  check({ decks: [data.decks[0], data.decks[0]] }, 'conflict')
  check({ courses: [...data.courses, { id: 'cs', deckIds: ['a'] }] }, 'conflict', ['cs', 'os'])
  check({ courses: null }, 'corrupt')
  check({ courses: [{ id: 'os' }] }, 'corrupt')
  check({ courses: [{ id: 'os', deckIds: ['../a'] }] }, 'corrupt')
  check({ decks: [{ id: 'a', courseId: 'other' }] }, 'conflict')
  for (const patch of [{ questions: {} }, { questions: [null] }, { knowledgeGraph: [{}] }, { knowledgeGraph: null },
    { questions: [{ knowledgeIds: ['invalid id'] }] }, { questions: [{ knowledgeIds: 'bad' }] }]) {
    check({ decks: [{ id: 'a', ...patch }] }, 'corrupt')
  }
  for (const args of [null, {}, { query: ' ' }, { ...query, query: 'os' }, { ...query, startId: '..' },
    { goalId: '../' }, { ...query, directory: 'private' }]) {
    assert.throws(() => focus(args), { code: 'invalid' })
  }
})

test('unrelated conflicts, missing endpoints and cycles never invent prerequisite edges', () => {
  const data = {
    courses: [{ id: 'os', deckIds: ['a', 'b'] }],
    decks: [
      { id: 'a', knowledgeGraph: [{ id: 'aa', prerequisites: ['bb'] },
        { id: 'same', label: 'One' }, { id: 'other', prerequisites: [] }, { id: 'safe' }] },
      { id: 'b', knowledgeGraph: [{ id: 'bb', prerequisites: ['aa'] },
        { id: 'same', label: 'Two' }, { id: 'other', prerequisites: ['safe'] },
        { id: 'top', prerequisites: ['same', 'other', 'missing', 'aa'] }] },
    ],
  }
  const result = focus({ goalId: 'top' }, ['os'], data)
  assert.equal(result.status, 'unsafe')
  assert.deepEqual(result.blocked, ['aa', 'bb', 'missing', 'other', 'same'])
  assert.deepEqual(result.issues.map(issue => issue.reason), ['cycle', 'cycle', 'missing', 'conflict', 'conflict'])
  assert.ok(!Object.hasOwn(result.owners, 'missing'))
  assert.deepEqual(focus({ goalId: 'safe' }, ['os'], data).order, ['safe'])
  assert.equal(focus({ query: 'same' }, ['os'], data).matches[0].label, '')
})

test('identical declarations coalesce, the search result is bounded and planning never silently truncates', () => {
  const nodes = Array.from({ length: 200 }, (_, i) => ({ id: 'k' + i }))
  const data = {
    courses: [{ id: 'os', deckIds: ['a', 'b'] }],
    decks: [{ id: 'a', knowledgeGraph: nodes }, { id: 'b', knowledgeGraph: structuredClone(nodes) }],
  }
  const result = focus({ query: 'K' }, ['os'], data)
  assert.equal(result.matches.length, 20)
  assert.equal(result.total, 200)
  assert.deepEqual(focus({ goalId: 'k199' }, ['os'], data).order, ['k199'])
  data.decks[0].knowledgeGraph[0].label = 'A'
  data.decks[1].knowledgeGraph[0].label = 'B'
  assert.throws(() => focus(query, ['os'], data), { code: 'capacity' })
  data.decks[1].knowledgeGraph[0].id = 'extra'
  assert.throws(() => focus(query, ['os'], data), { code: 'capacity' })
})

test('CLI can query exported course JSON without a running host or personal store', () => {
  const cli = fileURLToPath(new URL('../bin/teacher.js', import.meta.url))
  const invoke = input => spawnSync(process.execPath, [cli, 'dsh_graph'], {
    input, encoding: 'utf8', env: { ...process.env, TEACHER_DATA_DIR: 'invalid-relative' },
  })
  const r = invoke(JSON.stringify({ catalogue, courseIds: scope, args: query }))
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), focus(query))
  const bad = invoke('{"args":{},"args":{},"secret":"not public"}')
  assert.equal(bad.status, 1)
  assert.deepEqual(JSON.parse(bad.stderr), { error: 'invalid' })
})
