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

const courseId = 'os'
async function setup(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-exam-'))
  const restart = () => createTeacher(createDesktopStore(dir))
  const run = restart()
  const client = new Client({ name: 'codex', version: 'test' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createServer(run).connect(a)
  await client.connect(b)
  t.after(async () => {
    await client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  async function call(name, args = {}) {
    const reply = await client.callTool({ name: 'teacher_' + name, arguments: args })
    assert.ok(!reply.isError, name + ' ' + reply.content[0].text)
    return JSON.parse(reply.content[0].text)
  }
  const { sessionId, revision } = await call('start', { courseId, goal: '操作系统期末复习' })
  const owner = { courseId, sessionId }
  const plan = () => call('learning_plan', { courseId })
  return { run, restart, owner, revision, call, plan }
}

test('OS exam connects extracted slides, route, graph and exercise without counting oral answers as grades', async t => {
  const { run, call, owner, plan } = await setup(t)
  assert.deepEqual((await plan()).guide.checks, ['check_course_materials', 'check_graph', 'prepare_practice'])
  const sources = []
  for (const [title, content] of [['进程', '阻塞与就绪'], ['调度', '周转时间等于完成时刻减去到达时刻']]) {
    await call('import', { courseId, title, content: '# ' + title + '\n' + content })
  }
  const list = await call('library_list', { courseId })
  assert.equal(list.items.length, 2)
  for (const item of list.items) sources.push({ id: item.id, digest: item.links[0].digest })
  assert.ok((await plan()).guide.checks.includes('plan_route'))
  const context = await call('route_context', { ...owner, sources })
  assert.match(JSON.stringify(context.materials), /周转时间/)
  const units = context.materials.map((item, index) => ({
    id: 'u' + (index + 1), title: item.title, objective: '解释' + item.title, check: '独立举例',
    prerequisites: [], sources: [{ ...sources[index], startLine: 2, endLine: 2 }],
  }))
  const route = await call('route_save', { ...owner, revision: 0, units })
  const quizId = 'fcfs'
  const { revision: quizRevision } = await call('quiz_save', { courseId, quizId, title: '调度小测', questions: [{
    type: 'single', prompt: 'PRIVATE', options: ['2', '3'], correct: [0], explanation: 'PRIVATE',
    knowledgeId: 'os.turnaround', familyId: 'fcfs.first',
  }] })
  assert.deepEqual((await plan()).guide.unmappedTopics, ['os.turnaround'])
  await call('graph_save', { revision: 0, nodes: [{ id: 'os.turnaround', label: '周转时间' }] })
  const { revision } = await call('open', { courseId })
  const base = { ...owner, revision, point: '进程状态', routeUnit: { id: 'u1', revision: route.revision } }
  await call('checkpoint', { ...base, lesson: '读取完成后进入什么状态？' })
  const before = await plan()
  assert.equal(before.guide.nextUnitId, 'u2')
  assert.equal(before.guide.routeUnits, 2)
  const updated = await call('step', { ...owner, revision, action: 'respond' })
  await call('checkpoint', { ...base, revision: updated.revision, lesson: '怎样算周转时间？',
    point: '周转时间', covered: ['进程状态'], quizId, routeUnit: { id: 'u2', revision: route.revision },
    turn: { checkpointRevision: before.guide.checkpointRevision, feedback: 'advance' } })
  const active = await plan()
  assert.equal(active.memory.current, '周转时间')
  assert.equal(active.workflow.quizId, quizId)
  assert.equal(active.guide.pace.turns, 1)
  assert.deepEqual(active.guide.checks, ['await_learner_submission'])
  assert.equal(active.evidence.independent.total, 0)
  assert.deepEqual((await run('review_queue', {})).items, [])
  assert.doesNotMatch(JSON.stringify(active), /PRIVATE/)
  // This last action belongs to the simulated learner, never an MCP tool.
  await run('quiz_submit', { quizId, revision: quizRevision, answers: [[1]], assisted: false })
  const scored = await plan()
  assert.equal(scored.guide.submittedSets, 1)
  assert.equal(scored.evidence.independent.total, 1)
  assert.equal((await run('review_queue', {})).items[0].topic, 'os.turnaround')
  assert.equal((await call('topic_memory', { topic: 'os.turnaround' })).state, 'missed')
})

test('turn pacing survives restart, rejects repeats and stale feedback, and clears with its checkpoint', async t => {
  const { run, restart, owner, revision, plan } = await setup(t)
  const step = { ...owner, revision, lesson: '一道新问题', point: '进程状态' }
  const save = (checkpointRevision, feedback, changes = {}) => restart()('learning_checkpoint',
    { ...step, turn: { checkpointRevision, feedback }, ...changes })
  await run('learning_checkpoint', step)
  await save(1, 'answered')
  await assert.rejects(save(1, 'answered'), { code: 'conflict' })
  await save(2, 'answered')
  assert.equal((await plan()).guide.direction, 'offer_next')
  await assert.rejects(save(3, 'advance'), { code: 'invalid' })
  await save(3, 'practice')
  assert.equal((await plan()).guide.direction, 'follow_learner')
  await save(4, 'needs_help')
  assert.equal((await plan()).guide.direction, 'follow_learner')
  await save(5, 'advance', { point: '调度' })
  assert.equal((await plan()).guide.pace.onPoint, 0)
  assert.equal((await plan()).guide.pace.turns, 5)
  assert.equal((await run('learning_plan', { courseId, compact: true })).guide, undefined)
  const selection = { courseId, kind: 'checkpoint' }
  const { token } = await run('records_preview', selection)
  await run('records_clear', { ...selection, token, confirmed: true })
  assert.equal((await plan()).guide.pace, undefined)
  await assert.rejects(save(6, 'answered'), { code: 'conflict' })
})
