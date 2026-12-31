import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

function setup(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-editions-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return createTeacher(createDesktopStore(dir))
}
const ref = item => ({ id: item.id, digest: item.versions[0].digest })

test('explicit source selection preserves version, position, title and total excerpt budget', async t => {
  const run = setup(t)
  const title = 'Same title'
  const first = ref((await run('library_save', { title, content: '# 教材\r\n\r\n初版神经网络 🧭' })).item)
  const second = ref((await run('library_save', { title, content: '第二版神经网络',
    id: first.id, baseDigest: first.digest })).item)
  const other = ref((await run('library_save', { title, content: 'PRIVATE 神经网络' })).item)
  const search = sources => run('library_search', { query: '神经网络', sources, maxChars: 80, hybrid: true })
  const { hits } = await search([first, second])
  assert.equal(hits.length, 2)
  assert.doesNotMatch(JSON.stringify(hits), /PRIVATE/)
  for (const hit of hits) {
    const { content } = await run('library_open', { id: hit.id, digest: hit.digest })
    assert.equal(content.slice(hit.start, hit.end), hit.text)
    assert.equal(content.slice(0, hit.start).split(/\r\n?|\n/).length, hit.line)
    assert.equal(hit.title, title)
  }
  assert.match((await search([second])).hits[0].text, /第二版/)
  assert.doesNotMatch(JSON.stringify(await search([first])), /第二版/)
  assert.equal((await search([other])).hits.length, 1)
  for (const refs of [[], [first, first], [{ id: first.id }], Array(21).fill(first)]) {
    await assert.rejects(search(refs), { code: 'invalid' })
  }
  await assert.rejects(search([first, { id: other.id, digest: second.digest }]), { code: 'not_found' })
  const long = ref((await run('library_save', { title, content: ('测试内容\n').repeat(380) + '神经网络'.repeat(500) })).item)
  const result = await search([long, first])
  assert.ok(result.hits.length)
  assert.ok(result.hits.reduce((n, row) => n + row.text.length, 0) <= 80)
})

test('browser note search is opt-in, version scoped, read only and unavailable to host tools', async t => {
  const run = setup(t)
  const courseId = 'study'
  const { sessionId } = await run('start', { courseId, goal: 'Learning' })
  const owner = { courseId, sessionId }
  const { files, revision } = await run('workspace_add', { ...owner, revision: 0,
    title: 'Paper', kind: 'paper', content: 'Translation overview' })
  const saved = await run('workspace_note', { ...owner, revision, fileId: files[0].id,
    quote: 'Translation', offset: 0, question: 'Private question', answer: 'Personal answer' })
  const server = await startWorkspace(run, { env: {} })
  t.after(() => server.close())
  const { origin, hash } = new URL(server.url)
  const post = (method, data, token = hash.slice(1)) => fetch(origin + '/api/library_' + method, {
    method: 'POST', headers: { origin, 'x-teacher': token, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  assert.equal((await post('list', { includeNotes: true }, 'wrong')).status, 403)
  const plain = await (await post('list', {})).json()
  assert.equal(plain.items.length, 1)
  const { items } = await (await post('list', { includeNotes: true, courseId })).json()
  const note = ref(items.find(item => item.kind === 'note'))
  const file = ref(plain.items[0])
  const args = { query: 'Translation', sources: [note, file] }
  const mixed = await (await post('search', args)).json()
  assert.equal(mixed.hits.length, 2)
  assert.doesNotMatch(await (await post('search', { ...args, sources: [file] })).text(), /Personal answer/)
  assert.match((await (await post('open', note)).json()).content, /Personal answer/)
  await assert.rejects(run('library_list', { includeNotes: true }), { code: 'invalid' })
  await assert.rejects(run('library_search', args), { code: 'invalid' })
  await assert.rejects(run('library_open', note), { code: 'invalid' })
  await run('workspace_remove', { ...owner, revision: saved.revision, id: saved.notes[0].id, type: 'note' })
  assert.equal((await post('open', note)).status, 404)
  assert.equal((await run('open', { courseId })).revision, 1)
})
