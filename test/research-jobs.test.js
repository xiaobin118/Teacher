import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'
import { codexResearch, createResearchJobs } from '../src/research-jobs.js'

const page = { title: 'Translation', url: 'https://example.org/paper', reason: 'Original paper', summary: 'Study' }
const args = { topic: 'PRIVATE local label', sources: [], allowWeb: true, query: 'Page translation' }

function setup(t, research) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-public-gap-'))
  const run = createTeacher(createDesktopStore(dir))
  const jobs = createResearchJobs(run, research)
  t.after(() => { jobs.close(); rmSync(dir, { recursive: true, force: true }) })
  const start = data => jobs.handle('research_start', data)
  async function finish(id) {
    for (let i = 0; i < 250; i++) {
      const result = jobs.handle('research_status', id)
      if (result.status !== 'running') return result
      await wait(10)
    }
    assert.fail('timeout')
  }
  return { run, start, jobs, finish }
}

test('only public words reach the provider, no model call for matches, local-only or cached rows', async t => {
  const queries = []
  const { start, finish, run } = setup(t, async (query, signal) => {
    assert.ok(signal instanceof AbortSignal)
    queries.push(query)
    return [page, { ...page, url: 'https://localhost/internal' }]
  })
  const { item } = await run('library_save', { title: 'PRIVATE title', content: 'PRIVATE text. TLB' })
  const sources = [{ id: item.id, digest: item.versions[0].digest }]
  for (const query of [' ', 'a@b.c', 'https://example.org', 'a.example.org', 'sk-private', 'a\nb']) {
    assert.throws(() => start({ ...args, query }), { code: 'invalid' })
  }
  assert.throws(() => start({ ...args, allowWeb: false }), { code: 'invalid' })
  assert.throws(() => start({ ...args, allowWeb: undefined }), { code: 'invalid' })
  assert.equal((await finish(start({ ...args, sources, topic: 'TLB' }))).row.status, 'matched')
  assert.equal(queries.length, 0)
  const result = await finish(start({ ...args, sources }))
  assert.deepEqual(result.row.candidates, [page])
  assert.equal((await finish(start({ ...args, sources }))).row.status, 'candidates')
  assert.deepEqual(queries, [args.query])
  assert.equal((await run('library_list', {})).items.length, 1)
  assert.deepEqual(await run('list', {}), [])
})

test('failed search retains excerpts, cancellation discards late results and retry resolves only the gap', async t => {
  const started = Promise.withResolvers(), late = Promise.withResolvers()
  let count = 0
  const { run, start, jobs, finish } = setup(t, async (_, signal) => {
    count++
    if (count === 1) throw Error('PRIVATE provider error')
    if (count === 2) { started.resolve(signal); return late.promise }
    return [page]
  })
  const { item } = await run('library_save', { title: 'Book', content: 'Translation and indexing' })
  const scoped = { ...args, topic: 'Translation memory', sources: [{ id: item.id, digest: item.versions[0].digest }] }
  const first = await finish(start(scoped))
  assert.equal(first.row.status, 'unavailable')
  assert.equal(first.row.canSearch, true)
  assert.equal(first.row.hits.length, 1)
  assert.doesNotMatch(JSON.stringify(first), /provider error/)
  const id = start(scoped)
  const signal = await started.promise
  assert.throws(() => start(scoped), { code: 'busy' })
  assert.equal(jobs.handle('research_cancel', id).status, 'failed')
  assert.equal(signal.aborted, true)
  late.resolve([page])
  await wait(5)
  assert.equal((await finish(start(scoped))).row.status, 'candidates')
  assert.equal(count, 3)
})

test('a URL in generated text or search terms alone cannot become an opened reference', async () => {
  const result = await codexResearch(args.query, new AbortController().signal, async (prompt, signal, schema, onSearch) => {
    assert.ok(prompt.includes(args.query))
    assert.doesNotMatch(prompt, /PRIVATE/)
    assert.deepEqual(schema.required, ['candidates'])
    onSearch({ action: { type: 'search' }, query: 'https://example.org/ignored' })
    onSearch({ action: { type: 'open_page', url: page.url } })
    onSearch({ action: { type: 'other' }, query: 'https://example.org/legacy' })
    return { candidates: [page, ...['ignored','legacy','invented'].map(path => ({ ...page, url: 'https://example.org/' + path }))] }
  })
  assert.deepEqual(result.map(row => row.url), [page.url, 'https://example.org/legacy'])
})

test('the browser cannot forge candidates or silently trigger web jobs via demo or missing auth', async t => {
  let calls = 0
  const { run } = setup(t, () => [])
  for (const demo of [false, true]) {
    const server = await startWorkspace(run, { demo, research: async () => { calls++; return [page] } })
    try {
      const { origin, hash } = new URL(server.url)
      const post = (name, token, data = args) => fetch(origin + '/api/research_' + name, { method: 'POST',
        headers: { origin, 'x-teacher': token, 'content-type': 'application/json' }, body: JSON.stringify(data) })
      assert.equal((await post('start', 'invalid')).status, 403)
      assert.equal((await post('record', hash.slice(1))).status, 404)
      assert.equal((await post('start', hash.slice(1), { ...args, allowWeb: false })).status, demo ? 403 : 400)
      if (demo) assert.equal((await post('start', hash.slice(1))).status, 403)
    } finally { server.close() }
  }
  assert.equal(calls, 0)
})

test('exam jobs reuse results without disclosing the local topic or mixing reading candidates', async t => {
  const prompts = []
  const { start, finish } = setup(t, (query, signal, purpose) =>
    codexResearch(query, signal, async (prompt, signal, schema, visit) => {
      prompts.push(prompt)
      visit({ action: { type: 'open_page', url: page.url } })
      return { candidates: [{ ...page, url: page.url + '#page=2' }] }
    }, purpose))
  for (const input of [args, { ...args, purpose: 'exam' }, { ...args, purpose: 'exam' }]) {
    const result = await finish(start(input))
    assert.equal(result.row.candidates[0].url, page.url + '#page=2')
  }
  assert.equal(prompts.length, 2)
  assert.doesNotMatch(prompts[0], /past exam/)
  assert.match(prompts[1], /past exam/)
  assert.doesNotMatch(prompts.join(' '), /PRIVATE/)
})
