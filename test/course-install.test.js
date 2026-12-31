import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createServer } from '../src/mcp.js'
import { installCourse } from '../src/course-install.js'
import { cs336Materials, readMaterial } from '../src/cs336-materials.js'
import { cs336Goal } from '../src/core/course-match.js'
import { createLearningJobs } from '../src/learning-generator.js'

const courseId = 'stanford-cs336'
const args = { courseId, goal: 'CS336 Language Modeling from Scratch' }
const read = async item => item.title + '\nSample train_bpe content.'
function setup(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-pack-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return createTeacher(createDesktopStore(dir))
}

test('the observed MCP start installs real local units and searchable fixture attachments before returning', async t => {
  const run = setup(t)
  const requests = []
  const server = createServer(run, { readMaterial: async item => {
    requests.push(item)
    if (requests.length === 1) throw Error('transient first lecture failure')
    return read(item)
  } })
  const client = new Client({ name: 'codex', version: 'test' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const updates = []
  async function call(name, data) {
    const result = await client.callTool({ name: 'teacher_' + name, arguments: data }, undefined,
      { onprogress: event => updates.push(event.progress) })
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  assert.equal((await call('learning_plan', { goal: 'CS336' })).install.tool, 'teacher_start')
  assert.equal((await run('list', {})).length, 0)
  const first = await call('start', { ...args, language: 'en', topics: ['cs336.bpe'] })
  assert.equal(first.installation.installed, 22)
  assert.equal(first.installation.completed, 0)
  assert.ok(updates.includes(1) && updates.includes(22))
  const plan = await call('learning_plan', { goal: 'help me learn cs336' })
  assert.equal(plan.courseId, courseId)
  assert.equal(plan.route.units.length, 19)
  const { id, digest } = plan.route.units[0].sources[1]
  const result = await call('library_search', { sources: [{ id, digest }], query: 'train_bpe' })
  assert.match(result.hits[0].text, /train_bpe/)
  const second = await call('start', { courseId: 'other', goal: 'CS 336' })
  assert.equal(second.sessionId, first.sessionId)
  assert.deepEqual(requests, [...cs336Materials, cs336Materials[0]])
  assert.equal((await run('list', {})).length, 1)
})

test('repair an empty course, retry only missing texts, and retain the learner bookmark and manually cleared route', async t => {
  const run = setup(t)
  const { sessionId } = await run('start', args)
  const owner = { courseId, sessionId }
  const partial = await installCourse(run, args, { read: async item => {
    if (item === cs336Materials[0]) throw Error('unavailable')
    return read(item)
  } })
  assert.equal(partial.installation.phase, 'partial')
  assert.equal(partial.installation.installed, 21)
  assert.equal(partial.installation.firstLecture, null)
  await run('curriculum_update', { ...owner, revision: 0, unitId: 'u1', completed: true })
  const requests = []
  const repaired = await installCourse(run, args, { read: async item => { requests.push(item); return read(item) } })
  assert.deepEqual(requests, [cs336Materials[0]])
  assert.equal(repaired.installation.completed, 1)
  const route = await run('route_open', owner)
  assert.equal(route.units[0].sources.length, 2)
  await run('route_save', { ...owner, revision: route.revision, units: [] })
  assert.equal((await installCourse(run, args, { read: assert.fail })).installation.routeUnits, 0)
})

test('offline and restricted material modes, unrelated names and cancellation cannot initiate downloads', async t => {
  const run = setup(t)
  for (const goal of ['CS3360', 'compare CS336 with CS224', 'CS336 spring 2025', '不学习 CS336']) assert.equal(cs336Goal(goal), false)
  for (const goal of ['学习 CS336', 'Stanford CS336', 'help me learn cs336']) assert.ok(cs336Goal(goal))
  const offline = await installCourse(run, { ...args, materials: 'offline' }, { read: assert.fail })
  assert.equal(offline.installation.phase, 'offline')
  assert.equal(offline.installation.routeUnits, 19)
  assert.equal((await installCourse(run, { ...args, courseId: 'custom', materials: 'none' })).installation, undefined)
  await assert.rejects(run('curriculum_open', { courseId: 'custom' }), { code: 'not_found' })
  await assert.rejects(readMaterial({ url: 'https://example.org/file.pdf' }), { code: 'invalid' })
  await assert.rejects(readMaterial(cs336Materials[0], AbortSignal.abort()), { name: 'AbortError' })
})

for (const method of ['guided', 'socratic']) {
  test('workbench installation respects ' + method + ' teaching and skips generation', async t => {
    const run = setup(t)
    if (method === 'socratic') {
      const { revision, style } = await run('learning_style', {})
      await run('learning_style_save', { revision, style: { ...style, method } })
    }
    const jobs = createLearningJobs(run, assert.fail, read)
    t.after(() => jobs.close())
    const ticket = jobs.handle('learning_generate', { mode: 'lesson', goal: '学习 CS336' })
    for (let i = 0; i < 300; i++) {
      const state = jobs.handle('learning_status', ticket)
      if (state.status === 'running') { await wait(10); continue }
      assert.equal(state.status, 'completed', state.message)
      assert.equal(state.installation.installed, 22)
      const plan = await run('learning_plan', { courseId })
      assert.equal(plan.route.activeUnitId, 'u1')
      const { lesson } = plan.workflow
      assert.ok(lesson.length <= 2500)
      if (method === 'guided') {
        assert.match(lesson, /\[lo\]\[w\]/)
        assert.match(lesson, /11 → 8 → 5/)
      } else {
        assert.doesNotMatch(lesson, /→|##/)
        assert.match(lesson, /？$/)
      }
      assert.match(lesson, /lowly/)
      const resumed = await run('learning_plan', { courseId, compact: true })
      assert.equal(resumed.workflow.lesson, lesson)
      assert.equal((await run('learning_plan', { courseId, compact: true, includeLesson: false })).workflow.lesson, undefined)
      assert.equal(plan.resume.sources.length, 2)
      return
    }
    assert.fail('install timeout')
  })
}
