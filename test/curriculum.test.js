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

test('learner focus survives restart, is bounded, and invalidates a previous teaching turn', async t => {
  const { run, owner } = await classroom(t)
  const fields = { ...owner, kind: 'textbook', title: 'Private title', content: '# Unit\nPrivate words' }
  const { token } = await run('curriculum_preview', fields)
  await run('curriculum_apply', { ...fields, token, reviewed: true })
  const { courseId } = owner
  const before = await run('context', { courseId })
  const update = { ...owner, revision: 0, focus: 'u1' }
  const selected = await run('curriculum_update', update)
  assert.equal(selected.focus, 'u1')
  const turn = { ...owner, revision: before.revision, message: 'Explain', question: 'Compare?' }
  await assert.rejects(run('teach', { ...turn, evidence: before.evidence }), { code: 'conflict' })
  const context = await run('context', { courseId, brief: true })
  assert.deepEqual(context.study, { unitId: 'u1', track: 'official', topic: selected.units[0].topic })
  assert.doesNotMatch(JSON.stringify(context), /Private/)
  await run('teach', { ...turn, evidence: context.evidence })
  assert.equal((await run('context', { courseId })).card.message, 'Explain')
  await run('curriculum_update', { ...update, revision: 1, focus: null })
  const cleared = await run('context', { courseId })
  assert.equal(cleared.study, undefined)
  assert.equal(cleared.card, null)
})

test('cross-course map uses declared prerequisites and live mappings only, never chapter order', async t => {
  const { run, owner } = await classroom(t)
  const other = await run('start', { courseId: 'csapp', goal: 'Intro' })
  for (const [session, topic] of [[owner, 'paging'], [other, 'address']]) {
    const fields = { courseId: session.courseId, sessionId: session.sessionId }
    const book = { ...fields, kind: 'textbook', content: '# A\nFirst\n# B\nNext', title: 'Book' }
    const { token } = await run('curriculum_preview', book)
    await run('curriculum_apply', { ...book, token, reviewed: true })
    await run('curriculum_update', { ...fields, revision: 0, unitId: 'u2', topic })
  }
  const args = { ...owner, unitId: 'u2' }
  assert.equal((await run('curriculum_map', args)).status, 'unknown')
  await run('graph_save', { revision: 0, nodes: [
    { id: 'address', prerequisites: [] }, { id: 'memory', prerequisites: [] },
    { id: 'paging', prerequisites: ['address', 'memory'] },
  ] })
  const map = await run('curriculum_map', args)
  assert.deepEqual(map.order, ['address', 'memory', 'paging'])
  assert.deepEqual(map.matches, [{ courseId: 'csapp', unitId: 'u2', topic: 'address' }])
  const guard = { courseId: other.courseId, sessionId: other.sessionId }
  await run('step', { ...guard, revision: 1, action: 'finish' })
  await run('archive', { ...guard, revision: 2 })
  assert.deepEqual((await run('curriculum_map', args)).matches, [])
})

test('supplements stay separate from official links and require an explicit unit', async t => {
  const { run, owner } = await classroom(t)
  const fields = { ...owner, kind: 'textbook', title: 'Book', content: '# Lecture 1\nA\n# Lecture 2\nB' }
  const { token } = await run('curriculum_preview', fields)
  await run('curriculum_apply', { ...fields, token, reviewed: true })
  const label = 'Lecture 2 paper'
  const result = await run('curriculum_suggest', { ...owner, label })
  assert.equal(result.suggestions[0].unitId, 'u2')
  const args = { ...owner, revision: 0, unitId: 'u2', label, url: 'https://arxiv.org/abs/1234', action: 'add' }
  await assert.rejects(run('curriculum_link', { ...args, url: 'javascript:bad()' }), { code: 'invalid' })
  const updated = await run('curriculum_link', args)
  assert.equal(updated.units[1].links[0].kind, 'paper')
  assert.equal(updated.units[0].links.length, 0)
  await assert.rejects(run('curriculum_link', args), { code: 'conflict' })
  const empty = await run('curriculum_link', { ...args, action: 'remove', revision: 1 })
  assert.equal(empty.units[1].links.length, 0)
})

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
  let offset = 0, text = '', previous = null, number = 1
  do {
    const page = await run('curriculum_unit', { ...owner, unitId: 'u1', offset })
    assert.ok(page.text.isWellFormed())
    assert.equal(page.pageLine, offset ? 2 : 1)
    assert.equal(page.pageStart, offset)
    assert.equal(page.previousOffset, previous)
    assert.equal(page.pageNumber, number++)
    previous = offset
    text += page.text
    offset = page.nextOffset
  } while (offset !== null)
  assert.equal(text, '# First\n' + '💡'.repeat(2500))
  const next = await run('curriculum_unit', { ...owner, unitId: 'u2' })
  assert.equal(next.pageStart, text.length + 1)
  assert.equal(next.pageLine, 3)
  await assert.rejects(run('source_search', { ...owner, sessionId: 'new', query: 'First' }), { code: 'conflict' })
  await assert.rejects(run('curriculum_unit', { ...owner, unitId: 'u3' }), { code: 'not_found' })
  await assert.rejects(run('curriculum_open', { ...owner, sessionId: 'new' }), { code: 'conflict' })
})
