import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { runLibrary } from '../src/library-service.js'
import { runResearch } from '../src/research-service.js'

const candidate = { title: 'Paging', url: 'https://example.org/paging', reason: 'Worked example', summary: 'A short summary.' }
const topic = 'page fault'
const request = { sources: [], topic, allowWeb: true, status: 'candidates', candidates: [candidate] }
function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-research-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const library = (name, input) => runLibrary(createDesktopStore(root), 'library_' + name, input, () => 10)
  const run = (name, input) => runResearch(createDesktopStore(root), 'research_' + name, input, () => 20)
  const save = (content, extra) => {
    const { item } = library('save', { title: 'OS', content, ...extra })
    return { id: item.id, digest: item.versions[0].digest }
  }
  return { root, library, run, save }
}

test('coverage is restricted to selected editions, and web lookup requires an explicit gap and opt-in', async t => {
  const { run, root, save } = setup(t)
  const ref = save('An address translation uses the page table.')
  save('PRIVATE page fault')
  const before = readdirSync(root)
  const topics = ['address translation', topic, 'mutex']
  const { rows } = await run('plan', { sources: [ref], topics, allowWeb: true })
  assert.deepEqual(rows.map(r => [r.status, r.canSearch]), [['matched', false], ['partial', true], ['missing', true]])
  assert.equal(rows[0].hits[0].digest, ref.digest)
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/)
  const blank = await run('plan', { sources: [], topics })
  assert.ok(blank.rows.every(r => r.status === 'missing' && !r.canSearch && !r.hits.length))
  assert.deepEqual(readdirSync(root), before)
  await assert.rejects(run('record', { ...request, sources: [ref], topic: topics[0] }), { code: 'illegal' })
  await assert.rejects(run('plan', { topics, sources: [{ ...ref, digest: 'a'.repeat(64) }] }), { code: 'not_found' })
})

test('recorded conflicts allow focused research and candidates survive restarts for exactly those versions', async t => {
  const { run, save, root } = setup(t)
  const first = save('page fault'), second = save('also page fault')
  const sources = [first, second]
  const marker = { ...request, sources, status: 'conflict', candidates: [] }
  const conflict = await run('record', marker)
  assert.equal(conflict.row.canSearch, true)
  assert.deepEqual(await run('record', marker), conflict)
  const key = readdirSync(root).find(f => f.startsWith('.teacher-research-')).slice(9, -3)
  assert.equal(createDesktopStore(root).readResource(key).revision, 1)
  await assert.rejects(run('record', { ...marker, status: 'unavailable' }), { code: 'conflict' })
  const { row } = await run('record', { ...marker, candidates: [candidate, candidate] })
  assert.equal(row.status, 'conflict')
  assert.deepEqual(row.candidates, [candidate])
  assert.equal(row.canSearch, false)
  const local = await run('plan', { topics: [topic], sources, allowWeb: false })
  assert.equal(local.rows[0].status, 'matched')
  assert.deepEqual(local.rows[0].candidates, [])
  assert.equal(local.rows[0].canSearch, false)
  await assert.rejects(run('record', { ...request, sources }), { code: 'conflict' })
  const check = async refs => (await run('plan', { topics: [topic], sources: refs, allowWeb: true })).rows[0]
  assert.deepEqual((await check([second, first])).candidates, [candidate])
  assert.deepEqual((await check([first])).candidates, [])
  const newer = save('page fault revised', { id: first.id, baseDigest: first.digest })
  assert.deepEqual((await check([newer, second])).candidates, [])
  assert.deepEqual((await check(sources)).candidates, [candidate])
})

test('unavailability permits a retry and collection saves only a clearly labeled public summary', async t => {
  const { run, library, root } = setup(t)
  const unavailable = await run('record', { ...request, status: 'unavailable', candidates: [] })
  assert.equal(unavailable.row.canSearch, true)
  assert.equal((await run('plan', { sources: [], topics: [topic] })).rows[0].canSearch, false)
  await run('record', request)
  assert.deepEqual(library('list', {}).items, [])
  const collect = { sources: [], topic, url: candidate.url }
  await assert.rejects(run('collect', { ...collect, topic: 'unrelated' }), { code: 'not_found' })
  const { item, added } = await run('collect', collect)
  assert.ok(added)
  assert.equal(item.origin, candidate.url)
  assert.equal((await run('collect', collect)).added, false)
  const { content } = library('open', { id: item.id })
  assert.ok(content.includes(candidate.summary) && content.includes(candidate.url))
  assert.match(content, /摘要/)
  assert.deepEqual(createDesktopStore(root).list(), [])
})

test('invalid permissions, malformed candidates and private URLs never create a record', async t => {
  const { root, run } = setup(t)
  for (const url of ['http://example.org', 'https://127.0.0.1', 'https://localhost', 'https://local.',
    'https://example.org/#/cb?token=PRIVATE', ' https://example.org', 'https://example.org/a b',
    'https://example.org/?token=PRIVATE', 'https://user@site.org', 'file:///private', 'https://x.internal']) {
    await assert.rejects(run('record', { ...request, candidates: [{ ...candidate, url }] }), { code: 'invalid' })
  }
  for (const extra of [{ allowWeb: false }, { allowWeb: undefined }, { candidates: [] }, { candidates: Array(5).fill(candidate) },
    { topic: 'x'.repeat(101) }, { candidates: [{ ...candidate, summary: 'x'.repeat(1201) }] },
    { candidates: [{ ...candidate, body: 'PRIVATE' }] }, { status: 'unavailable' }]) {
    await assert.rejects(run('record', { ...request, ...extra }), { code: 'invalid' })
  }
  await assert.rejects(run('record', { ...request, status: 'conflict', candidates: [] }), { code: 'illegal' })
  assert.deepEqual(readdirSync(root), [])
})

test('exam references are scoped separately from readings and require opt-in', async t => {
  const { run, save } = setup(t)
  const sources = [save('写时复制是共享页面的一种策略。')]
  const topic = '写时复制'
  const plan = { sources, topics: [topic], purpose: 'exam', allowWeb: true }
  const { rows: [row] } = await run('plan', plan)
  assert.equal(row.status, 'matched')
  assert.equal(row.canSearch, true)
  assert.match(row.picks[0].url, /q19_1\.pdf#page=12$/)
  assert.equal((await run('plan', { ...plan, allowWeb: false })).rows[0].picks, undefined)
  const record = { ...request, sources, topic, purpose: 'exam' }
  await run('record', record)
  const cached = (await run('plan', plan)).rows[0]
  assert.deepEqual(cached.candidates, [candidate])
  assert.equal(cached.canSearch, false)
  const reading = (await run('plan', { sources, topics: [topic], allowWeb: true })).rows[0]
  assert.deepEqual(reading.candidates, [])
  assert.equal(reading.canSearch, false)
  const collect = { sources, topic, url: candidate.url }
  await assert.rejects(run('collect', collect), { code: 'not_found' })
  assert.ok((await run('collect', { ...collect, purpose: 'exam' })).added)
  await assert.rejects(run('plan', { ...plan, purpose: 'anything' }), { code: 'invalid' })
})
