import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-compare-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const restart = () => createTeacher(createDesktopStore(root), { now: () => 1000 })
  const run = restart()
  const snapshot = () => readdirSync(root, { withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => [entry.name, readFileSync(join(root, entry.name))])
  async function save(content, fields = {}) {
    const { item } = await run('library_save', { title: '教材', content, ...fields })
    return { id: item.id, digest: item.versions[0].digest }
  }
  const original = await save('概述\r\n旧定义\r\n例题\r\n总结')
  const revised = await save('概述\n新定义\n补充\n例题\n总结', { id: original.id, baseDigest: original.digest })
  const other = await save('PRIVATE unrelated content')
  const comparison = { id: original.id, fromDigest: original.digest, toDigest: revised.digest }
  async function start(courseId) {
    const { sessionId } = await run('start', { courseId, goal: 'PRIVATE study goal' })
    return { courseId, sessionId }
  }
  const link = (owner, ref, linked = true) => run('library_link', { ...owner, ...ref, linked })
  const compare = courseId => restart()('library_compare', { ...comparison, courseId })
  return { run, start, link, restart, snapshot, original, revised, other, comparison, compare }
}

test('standalone edition comparison verifies membership of both digests and respects direction', async t => {
  const { run, other, comparison, start, link } = await setup(t)
  const compare = fields => run('library_compare', { ...comparison, ...fields })
  const { fromDigest, toDigest } = comparison
  const result = await compare()
  assert.equal(result.beforeLines, 4)
  assert.equal(result.afterLines, 5)
  assert.equal(result.added, 2)
  assert.equal(result.removed, 1)
  assert.equal(result.truncated, false)
  assert.deepEqual(result.changes, [{
    oldStart: 2, oldCount: 1, newStart: 2, newCount: 2, before: '旧定义', after: '新定义\n补充',
  }])
  assert.deepEqual(result.references, [])
  const reverse = await compare({ fromDigest: toDigest, toDigest: fromDigest })
  assert.equal(reverse.added, 1)
  assert.equal(reverse.removed, 2)
  const owner = await start('unrelated')
  await link(owner, other)
  for (const fields of [{ fromDigest: other.digest }, { toDigest: other.digest }, { id: other.id },
    { courseId: owner.courseId }, { courseId: 'missing' }]) {
    await assert.rejects(compare(fields), { code: 'not_found' })
  }
  for (const fields of [{ toDigest: fromDigest }, { id: '../file' }, { fromDigest: 'wrong' }, { linked: true }]) {
    await assert.rejects(compare(fields), { code: 'invalid' })
  }
})

const range = (ref, startLine, endLine = startLine) => ({ ...ref, startLine, endLine })
const unit = (id, title, sources) => ({ id, title, sources, prerequisites: [],
  objective: 'PRIVATE objective', check: 'PRIVATE question' })

test('comparison scopes citations to the original edition and current course even after a manual switch', async t => {
  const { run, start, link, restart, original, revised, other, snapshot, compare, comparison } = await setup(t)
  const first = await start('alpha')
  const second = await start('beta')
  for (const owner of [first, second]) {
    await link(owner, original)
    await link(owner, other)
    await run('learning_checkpoint', { ...owner, revision: 1, lesson: 'PRIVATE lesson',
      questions: ['PRIVATE unresolved question'], sources: [owner === first ? range(original, 3, 4) : original, other] })
  }
  await run('route_save', { ...first, revision: 0, units: [
    unit('u1', '导论', [range(original, 1)]),
    unit('u2', '定义', [range(original, 2)]),
    unit('u3', '例题', [range(original, 3, 4), range(other, 1)]),
    unit('u4', 'PRIVATE unrelated unit', [range(other, 1)]),
  ] })
  await run('route_save', { ...second, revision: 0, units: [
    unit('u1', 'PRIVATE foreign unit', [range(original, 1)]),
  ] })
  const { courseId } = first
  const state = async () => {
    const read = restart()
    return {
      library: await read('library_list', { courseId }),
      route: await read('route_open', first),
      plan: await read('learning_plan', { courseId }),
      files: snapshot(),
    }
  }
  const before = await state()
  const result = await compare(courseId)
  assert.deepEqual(await state(), before)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  const refs = result.references
  assert.equal(refs.length, 4)
  const expected = [
    ['u1', '导论', 1, 1, 'same', 1, 1],
    ['u2', '定义', 2, 2, 'changed', null, null],
    ['u3', '例题', 3, 4, 'shifted', 4, 5],
  ]
  for (const [unitId, title, oldStart, oldEnd, status, startLine, endLine] of expected) {
    assert.deepEqual(refs.find(row => row.unitId === unitId),
      { kind: 'route', unitId, title, oldStart, oldEnd, status, startLine, endLine })
  }
  assert.deepEqual(refs.find(row => row.kind === 'checkpoint'), {
    kind: 'checkpoint', oldStart: 3, oldEnd: 4, status: 'shifted', startLine: 4, endLine: 5,
  })
  const foreign = await compare(second.courseId)
  assert.equal(foreign.references.length, 2)
  assert.deepEqual(foreign.references.find(row => row.kind === 'checkpoint'), {
    kind: 'checkpoint', oldStart: null, oldEnd: null, status: 'whole', startLine: null, endLine: null,
  })
  assert.deepEqual((await run('library_compare', comparison)).references, [])
  await link(first, revised)
  const switched = await state()
  assert.equal(switched.route.units[0].sources[0].available, false)
  assert.equal(switched.plan.resume.sources.find(row => row.id === original.id).available, false)
  assert.deepEqual(await compare(courseId), result)
  const reverse = await run('library_compare', { id: original.id, courseId,
    fromDigest: revised.digest, toDigest: original.digest })
  assert.deepEqual(reverse.references, [])
  assert.deepEqual(await state(), switched)
  await link(first, revised, false)
  await assert.rejects(compare(courseId), { code: 'not_found' })
  assert.deepEqual(await compare(second.courseId), foreign)
})

test('a new session with a reused course ID inherits neither the link nor old references', async t => {
  const { run, start, link, original, revised, compare } = await setup(t)
  const courseId = 'algebra'
  const owner = await start(courseId)
  await link(owner, original)
  await run('learning_checkpoint', { ...owner, revision: 1, lesson: 'PRIVATE', sources: [original] })
  await run('route_save', { ...owner, revision: 0, units: [unit('u1', '旧课程', [range(original, 2)])] })
  assert.equal((await compare(courseId)).references.length, 2)
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  const replacement = await start(courseId)
  await assert.rejects(compare(courseId), { code: 'not_found' })
  await link(replacement, revised)
  assert.deepEqual((await compare(courseId)).references, [])
})
