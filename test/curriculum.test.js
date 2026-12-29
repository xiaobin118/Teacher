import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

export async function classroom(t, courseId = 'systems') {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-campus-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args) => createTeacher(createDesktopStore(root))(...args)
  const { sessionId } = await run('start', { courseId, goal: 'Study systems' })
  return { run, owner: { courseId, sessionId }, root }
}

test('preview is read-only, accepted edition fixed, both tracks share progress and reject stale edits', async t => {
  const { run, owner } = await classroom(t)
  const content = '# First\r\n' + '💡'.repeat(2500) + '\r\n## Second\nExample'
  const fields = { ...owner, content, kind: 'textbook', title: 'Book' }
  const { token, units } = await run('curriculum_preview', fields)
  assert.deepEqual(units.map(u => u.title), ['First', 'Second'])
  await assert.rejects(run('curriculum_open', owner), { code: 'not_found' })
  const input = { ...fields, token, reviewed: true }
  await assert.rejects(run('curriculum_apply', { ...input, title: 'stale' }), { code: 'conflict' })
  const course = await run('curriculum_apply', input)
  assert.equal(course.track, 'official')
  assert.doesNotMatch(JSON.stringify(course), /💡/)
  await assert.rejects(run('curriculum_apply', input), { code: 'conflict' })
  const args = { ...owner, revision: 0, unitId: 'u2', starred: true }
  await run('curriculum_update', args)
  await assert.rejects(run('curriculum_update', args), { code: 'conflict' })
  const personal = await run('curriculum_update', { ...owner, revision: 1, track: 'personal' })
  assert.equal(personal.units[0].id, 'u2')
  await run('curriculum_update', { ...owner, revision: 2, unitId: 'u2', completed: true })
  await run('curriculum_update', { ...owner, revision: 3, track: 'official' })
  const current = await run('curriculum_open', owner)
  assert.equal(current.units[1].completed, true)
  assert.equal(current.units[1].title, 'Second')
  let offset = 0, text = ''
  do {
    const page = await run('curriculum_unit', { ...owner, unitId: 'u1', offset })
    assert.ok(page.text.isWellFormed())
    text += page.text
    offset = page.nextOffset
  } while (offset !== null)
  assert.equal(text, '# First\n' + '💡'.repeat(2500))
  await assert.rejects(run('curriculum_unit', { ...owner, unitId: 'u3' }), { code: 'not_found' })
  await assert.rejects(run('curriculum_open', { ...owner, sessionId: 'new' }), { code: 'conflict' })
})
