import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

test('one reviewed edition per session, exact bounded excerpts, no implicit disclosure across restart or archive', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-index-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = () => createTeacher(createDesktopStore(root))
  const courseId = 'os'
  const first = await run()('start', { courseId, goal: 'Study OS' })
  const content = '# Context\n' + 'Other pages. '.repeat(500) + '\n# Storage\nA TLB caches address translations.\n'
  const fields = { courseId, sessionId: first.sessionId, title: 'OS', content }
  const search = { courseId, query: 'TLB', maxChars: 200 }
  await assert.rejects(run()('source_save', fields), { code: 'invalid' })
  await assert.rejects(run()('source_save', { ...fields, reviewed: true, sessionId: 'stale' }), { code: 'conflict' })
  const stored = await run()('source_save', { ...fields, reviewed: true })
  assert.doesNotMatch(JSON.stringify(stored), /translations|Other pages/)
  await assert.rejects(run()('source_save', { ...fields, reviewed: true }), { code: 'conflict' })
  const result = await run()('source_search', search)
  assert.equal(result.digest, stored.digest)
  assert.match(result.hits[0].text, /TLB/)
  assert.ok(result.hits.reduce((n, row) => n + row.text.length, 0) <= 200)
  for (const row of result.hits) assert.equal(content.slice(row.start, row.end), row.text)
  assert.doesNotMatch(JSON.stringify(await run()('context', { courseId })), /translations|Other pages/)
  assert.equal(readdirSync(root).filter(name => name.includes('source-')).length, 1)
  await run()('step', { courseId, sessionId: first.sessionId, revision: 1, action: 'finish' })
  await run()('archive', { courseId, sessionId: first.sessionId, revision: 2 })
  await run()('start', { courseId, goal: 'fresh' })
  await assert.rejects(run()('source_search', search), { code: 'not_found' })
})
