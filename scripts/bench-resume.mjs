import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

// Count actual storage calls instead of timing filesystem or CI runner speed.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-bench-resume-'))
try {
  const store = createDesktopStore(root)
  const run = createTeacher(store)
  const courseId = 'systems'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Address translation' })
  const owner = { courseId, sessionId }
  const lesson = 'Public lesson. '.repeat(140)
  let first, baseline
  for (let i = 1; i <= 24; i++) {
    const { item } = await run('library_save', { title: 'Unit ' + i, content: 'Unit ' + i + '\n' + 'reading '.repeat(8192) })
    const ref = { id: item.id, digest: item.versions[0].digest }
    first ??= ref
    await run('library_link', { ...owner, ...ref, linked: true })
    if (i !== 1 && i !== 24) continue
    await run('learning_checkpoint', { ...owner, revision, lesson, point: 'TLB', covered: ['paging'], sources: [first] })
    const reads = []
    const client = createTeacher({ ...store, readResource(key) {
      reads.push(key)
      return store.readResource(key)
    } })
    const list = await client('library_list', { courseId, includeLegacy: false })
    assert.equal(list.items.length, i)
    assert.deepEqual(reads, ['library'])
    reads.length = 0
    const plan = await client('learning_plan', { courseId, compact: true, includeLesson: false })
    assert.deepEqual(plan.memory, { current: 'TLB', topics: ['paging'] })
    assert.ok(!Object.hasOwn(plan.workflow, 'lesson'))
    const bytes = Buffer.byteLength(JSON.stringify(plan))
    const bodyReads = reads.filter(key => key.startsWith('body-')).length
    console.log(JSON.stringify({ linked: i, reads: reads.length, bodyReads, bytes }))
    baseline ??= reads.length
    assert.ok(reads.length <= baseline && reads.length <= 16, 'recall exceeded the resource read budget')
    assert.ok(bytes <= 256, 'recall exceeded the fixed fixture payload budget')
    assert.equal(bodyReads, 0, 'recall loaded a document body')
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
