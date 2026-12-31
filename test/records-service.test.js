import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../src/mcp.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { scope } from '../src/shared/contracts.js'

const courseId = 'os'
const quizId = 'basics'
const checkpoint = { courseId, kind: 'checkpoint' }
async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-records-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const restart = () => createTeacher(createDesktopStore(root), { now: () => 500 })
  const run = restart()
  const { revision } = await run('start', { courseId, goal: 'PRIVATE goal' })
  const { key, owner } = scope(store, { courseId })
  const lesson = { ...owner, revision, point: 'paging', covered: ['address'],
    lesson: 'PRIVATE lesson', questions: ['PRIVATE question'] }
  async function select(args = checkpoint) {
    const { token } = await run('records_preview', args)
    return { ...args, token }
  }
  return { run, restart, owner, lesson, select, store, resource: 'checkpoint-' + key }
}

test('checkpoint summary is minimal and clearing preserves the revision and unrelated study data', async t => {
  const { run, restart, owner, lesson, select, store, resource } = await setup(t)
  await run('source_save', { ...owner, title: 'PRIVATE title', content: '# one\nPRIVATE source', reviewed: true })
  await run('curriculum_update', { ...owner, revision: 0, unitId: 'u1', starred: true })
  await run('learning_checkpoint', lesson)
  const before = store.readResource(resource)
  const request = await select()
  const exported = await run('records_export', request)
  assert.deepEqual(exported, { schemaVersion: 1, ...checkpoint, exportedAt: 500, count: 1, records: [{
    point: 'paging', savedAt: 500, recentPoints: [{ point: 'address', at: 500 }], sourceCount: 1, questionCount: 1,
  }] })
  assert.deepEqual(store.readResource(resource), before)
  assert.deepEqual(await run('records_clear', { ...request, confirmed: true }), { cleared: 1 })
  const after = store.readResource(resource)
  assert.deepEqual(after, { revision: before.revision + 1, value: { ...owner, cleared: true } })
  const fresh = restart()
  const plan = await fresh('learning_plan', { courseId })
  assert.equal(plan.workflow.lesson, undefined)
  assert.deepEqual(plan.resume, { sources: [], questions: [] })
  assert.deepEqual(plan.memory.topics, [])
  assert.equal((await fresh('curriculum_open', owner)).units[0].starred, true)
  assert.equal((await fresh('library_list', { courseId })).items.length, 1)
  await assert.rejects(fresh('records_export', request), { code: 'conflict' })
  const empty = await select()
  assert.deepEqual((await fresh('records_export', empty)).records, [])
  assert.deepEqual(await fresh('records_clear', { ...empty, confirmed: true }), { cleared: 0 })
  assert.deepEqual(store.readResource(resource), after)
  await fresh('learning_checkpoint', { ...owner, revision: 1, lesson: 'new' })
  const resumed = await fresh('learning_plan', { courseId })
  assert.equal(resumed.workflow.lesson, 'new')
  assert.deepEqual(resumed.resume, { sources: [], questions: [] })
  assert.doesNotMatch(JSON.stringify(resumed), /PRIVATE lesson|PRIVATE question|address/)
})

test('selection is bound to one course, kind and snapshot and clear requires a separate confirmation', async t => {
  const { run, select, lesson } = await setup(t)
  await run('start', { courseId: 'other', goal: 'Other' })
  const stale = await select()
  await run('learning_checkpoint', lesson)
  const request = await select()
  for (const change of [{ kind: 'all' }, { courseId: undefined }, { token: '' }, { scope: '*' }]) {
    await assert.rejects(run('records_export', { ...request, ...change }), { code: 'invalid' })
  }
  for (const invalid of [request, { ...request, confirmed: false }]) {
    await assert.rejects(run('records_clear', invalid), { code: 'invalid' })
  }
  for (const invalid of [stale, { ...request, kind: 'ratings' }, { ...request, courseId: 'other' }]) {
    await assert.rejects(run('records_clear', { ...invalid, confirmed: true }), { code: 'conflict' })
  }
  assert.equal((await run('records_preview', checkpoint)).count, 1)
  for (const kind of ['ratings', 'experiments', 'quiz']) {
    const args = await select({ courseId, kind })
    assert.deepEqual((await run('records_export', args)).records, [])
    assert.deepEqual(await run('records_clear', { ...args, confirmed: true }), { cleared: 0 })
  }
})

test('erasing attempts cannot revive a superseded lesson when the submission count returns to zero', async t => {
  const { run, lesson, select, restart } = await setup(t)
  const { revision } = await run('quiz_save', { courseId, quizId, title: 'PRIVATE', questions: [{
    type: 'single', prompt: 'PRIVATE prompt', options: ['PRIVATE A', 'PRIVATE B'], correct: [0],
    explanation: 'PRIVATE explanation', knowledgeId: 'tlb',
  }] })
  await run('learning_checkpoint', { ...lesson, quizId })
  assert.equal((await run('learning_plan', { courseId })).workflow.lesson, lesson.lesson)
  await run('quiz_submit', { quizId, revision, answers: [[1]], assisted: false })
  const request = await select({ courseId, kind: 'quiz' })
  const data = await run('records_export', request)
  assert.equal(data.count, 1)
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|sessionId|answers/)
  assert.deepEqual(await run('records_clear', { ...request, confirmed: true }), { cleared: 1 })
  const next = restart()
  const plan = await next('learning_plan', { courseId })
  assert.equal(plan.workflow.lesson, undefined)
  assert.deepEqual(plan.memory.topics, ['address'])
  assert.equal((await next('quiz_open', { quizId })).attempts, 0)
  assert.equal((await next('records_preview', checkpoint)).count, 1)
  await next('learning_checkpoint', { ...lesson, lesson: 'fresh', quizId })
  assert.equal((await next('learning_plan', { courseId })).workflow.lesson, 'fresh')
})

test('record management stays outside the MCP tool list', async t => {
  const { run } = await setup(t)
  const server = createServer(run)
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const { tools } = await client.listTools()
  assert.ok(!tools.some(row => row.name.startsWith('teacher_records_')))
})
