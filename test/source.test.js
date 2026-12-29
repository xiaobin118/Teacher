import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { readSource, saveSource } from '../src/source-service.js'

test('saved unit ranges must be ordered, non-overlapping and inside the normalized text', () => {
  const context = { owner: { courseId: 'os', sessionId: 'one' }, key: 'example' }
  let record
  const store = {
    writeResource(key, revision, value) { record = value },
    readResource() { return { value: record } },
  }
  const unit = (line, endLine) => ({ title: 'Lesson', level: 1, line, endLine, objective: 'Read', links: [] })
  const content = 'Intro\r\nFirst\r\nMore\r\nOther\r\nLast'
  const outline = { kind: 'textbook', warnings: [], units: [unit(2, 3), unit(5, 5)] }
  saveSource(store, context, 'OS', content, outline)
  assert.deepEqual(readSource(store, context).outline, outline)
  for (const units of [[unit(2, 1)], [unit(2, 3), unit(3, 4)], [unit(4, 4), unit(2, 2)], [unit(5, 6)]]) {
    record.outline.units = units
    assert.throws(() => readSource(store, context), { code: 'corrupt' })
    assert.throws(() => saveSource(store, context, 'OS', content, { ...outline, units }), { code: 'invalid' })
  }
})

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
