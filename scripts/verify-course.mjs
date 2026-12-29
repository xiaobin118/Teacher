import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

const file = process.argv[2]
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-acceptance-'))
try {
  const run = (...args) => createTeacher(createDesktopStore(root))(...args)
  const courseId = 'stanford-cs336'
  const { sessionId } = await run('start', { courseId, goal: 'Language modeling from scratch' })
  const owner = { courseId, sessionId }
  const url = 'https://cs336.stanford.edu/'
  const content = file ? readFileSync(file, 'utf8') : (await run('site_fetch', { url })).content
  const fields = { ...owner, title: 'Stanford CS336', url, content, kind: 'website' }
  const preview = await run('curriculum_preview', fields)
  assert.ok(preview.units.length >= 10)
  const official = await run('curriculum_apply', { ...fields, token: preview.token, reviewed: true })
  assert.equal(official.track, 'official')
  const units = official.units
  const links = units.flatMap(u => u.links)
  assert.ok(links.length > 5)
  assert.ok(links.every(l => /^https?:/.test(l.url)))
  for (const u of units) {
    const page = await run('curriculum_unit', { ...owner, unitId: u.id })
    assert.ok(page.text && page.line === u.line && page.digest === official.digest)
  }
  const unitId = units.at(-1).id
  await run('curriculum_update', { ...owner, unitId, starred: true, revision: 0 })
  const personal = await run('curriculum_update', { ...owner, track: 'personal', revision: 1 })
  assert.equal(personal.units[0].id, unitId)
  await run('curriculum_update', { ...owner, unitId, completed: true, revision: 2 })
  await run('curriculum_update', { ...owner, track: 'official', revision: 3 })
  const reopened = await run('curriculum_open', owner)
  assert.deepEqual(reopened.units.map(u => u.title), preview.units.map(u => u.title))
  assert.equal(reopened.units.at(-1).completed, true)
  console.log({ courseId, units: units.length, links: links.length, warnings: preview.warnings })
} finally {
  rmSync(root, { recursive: true, force: true })
}
