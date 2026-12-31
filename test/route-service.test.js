import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { runRoute } from '../src/route-service.js'

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const run = createTeacher(store)
  const courseId = 'algebra'
  const { sessionId } = await run('start', { courseId, goal: '矩阵运算' })
  const owner = { courseId, sessionId }
  const { item } = await run('library_save', { title: '第一版', content: 'PRIVATE\r\nsecond\rlast' })
  const pin = { id: item.id, digest: item.versions[0].digest }
  await run('library_link', { ...owner, ...pin, linked: true })
  const ref = { ...pin, startLine: 2, endLine: 3 }
  const unit = { id: 'u1', title: '矩阵', objective: '理解运算', check: '给出例子',
    prerequisites: [], sources: [ref] }
  const save = (units, revision = 0) => run('route_save', { ...owner, revision, units })
  const open = () => createTeacher(createDesktopStore(root))('route_open', { courseId })
  return { store, run, owner, pin, ref, unit, save, open }
}

test('course routes survive restart independently of graph, progress and reused course IDs', async t => {
  const { run, owner, unit, save, open } = await setup(t)
  assert.deepEqual(await open(), { ...owner, revision: 0, units: [] })
  await run('source_save', { ...owner, title: '课本', content: 'PRIVATE', reviewed: true })
  const { items } = await run('library_list', { courseId: owner.courseId })
  const book = items.find(item => item.legacy)
  const source = { id: book.id, digest: book.versions[0].digest, startLine: 1, endLine: 1 }
  const second = { ...unit, id: 'u99', prerequisites: ['u1'], sources: [source] }
  const result = await save([unit, second])
  assert.deepEqual(await open(), result)
  assert.equal(result.revision, 1)
  assert.deepEqual(result.units.map(row => row.affected), [false, false])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  assert.deepEqual((await run('graph_get', {})).nodes, [])
  await assert.rejects(save([]), { code: 'conflict' })
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  await run('start', { courseId: owner.courseId, goal: '新课程' })
  assert.deepEqual((await open()).units, [])
  await assert.rejects(run('route_open', owner), { code: 'conflict' })
  await assert.rejects(save([unit]), { code: 'conflict' })
})

test('edition changes flag affected units without rewriting references or exposing detached titles', async t => {
  const { run, owner, pin, ref, unit, save, open } = await setup(t)
  await save([unit])
  const { item } = await run('library_save', { id: pin.id, baseDigest: pin.digest,
    title: '第二版', content: 'PRIVATE' })
  const latest = { id: pin.id, digest: item.versions[0].digest }
  const [old] = (await open()).units
  assert.deepEqual(old.sources, [{ ...ref, available: true, newer: true, title: '第一版' }])
  assert.equal(old.affected, true)
  await assert.rejects(save([{ ...unit, sources: [{ ...ref, ...latest }] }], 1), { code: 'not_found' })
  await run('library_link', { ...owner, ...latest, linked: true })
  const [stale] = (await open()).units
  assert.equal(stale.affected, true)
  assert.deepEqual(stale.sources, [{ ...ref, available: false, newer: false, title: '' }])
  await save([{ ...unit, title: '改名' }], 1)
  await assert.rejects(save([{ ...unit, id: 'u2' }], 2), { code: 'not_found' })
  await assert.rejects(save([{ ...unit, sources: [{ ...ref, startLine: 1 }] }], 2), { code: 'not_found' })
  const updated = { ...unit, sources: [{ ...latest, startLine: 1, endLine: 1 }] }
  assert.equal((await save([updated], 2)).units[0].affected, false)
  await run('library_link', { ...owner, ...latest, linked: false })
  assert.equal((await open()).units[0].sources[0].available, false)
  assert.deepEqual((await save([], 3)).units, [])
})

test('routes reject invalid order, out-of-range citations and hidden fields before publication', async t => {
  const { run, unit, ref, save, open } = await setup(t)
  const refs = Array.from({ length: 21 }, (_, i) => ({ ...ref, id: i.toString(16).padStart(64, '0') }))
  for (const rows of [
    [unit, unit], [{ ...unit, prerequisites: ['u1'] }],
    [{ ...unit, prerequisites: ['u2'] }, { ...unit, id: 'u2' }],
    [unit, { ...unit, id: 'u2', prerequisites: ['u1', 'u1'] }],
    [{ ...unit, id: 'u01' }], [{ ...unit, title: '  ' }], [{ ...unit, answer: 'PRIVATE' }],
    [{ ...unit, sources: [] }], [{ ...unit, sources: [ref, ref] }],
    [{ ...unit, sources: refs.slice(0, 7) }],
    ...[{ startLine: 0 }, { startLine: 4 }, { startLine: undefined }, { endLine: 4 }]
      .map(change => [{ ...unit, sources: [{ ...ref, ...change }] }]),
    Array.from({ length: 25 }, (_, i) => ({ ...unit, id: 'u' + (i + 1) })),
    refs.map((source, i) => ({ ...unit, id: 'u' + (i + 1), sources: [source] })),
  ]) await assert.rejects(save(rows), { code: 'invalid' })
  const other = await run('start', { courseId: 'other', goal: '另一门课' })
  await assert.rejects(run('route_save', { courseId: 'other', sessionId: other.sessionId,
    revision: 0, units: [unit] }), { code: 'not_found' })
  assert.equal((await open()).revision, 0)
  await save([{ ...unit, sources: [{ ...ref, startLine: 1, endLine: 1 }, ref] }])
})

test('a concurrent unpin between validation and publication aborts the route write', async t => {
  const { store, unit, owner, open } = await setup(t)
  const racing = { ...store, writeResource(...args) {
    const library = store.readResource('library')
    library.value[0].links = []
    store.writeResource('library', library.revision, library.value)
    return store.writeResource(...args)
  } }
  assert.throws(() => runRoute(racing, 'route_save', { ...owner, revision: 0, units: [unit] }),
    { code: 'conflict' })
  assert.equal((await open()).revision, 0)
})
