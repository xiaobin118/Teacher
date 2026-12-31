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

test('open responses use the previous sheet, carry gaps across topics and retire them on a new independent attempt', async t => {
  const { owner, revision, run, restart, call, plan } = await setup(t)
  const base = { ...owner, revision, point: '文件寻址', lesson: '分析缓存配置变化。' }
  const worksheet = [
    { skill: '地址项数', prompt: '求每块容纳的地址数并说明单位。' },
    { skill: '区域边界', prompt: '列出两种寻址区域的首尾块。' },
    { skill: '相对位置', prompt: '求给定块在区域中的位置。' },
    { skill: '访问次数', prompt: '改变缓存条件后还需读几次？' },
    { skill: '开销', prompt: '文件增长后如何估算额外空间？' },
  ]
  assert.equal((await plan()).guide.teaching.mode, 'diagnose')
  await call('checkpoint', { ...base, worksheet })
  const current = await plan()
  assert.equal(current.guide.teaching.mode, 'await_response')
  assert.deepEqual(current.workflow.worksheet, worksheet)
  const recall = await call('learning_plan', { courseId, compact: true, includeLesson: false })
  assert.equal(recall.workflow.worksheet, undefined)
  const next = { ...base, point: '目录', lesson: '换一种目录结构。' }
  const turn = { checkpointRevision: 1, feedback: 'advance',
    review: ['independent', 'gap', 'carried', 'assisted', 'unclear'] }
  for (const review of [['gap'], [...turn.review, 'gap'], ['PRIVATE', ...turn.review.slice(1)]]) {
    await assert.rejects(run('learning_checkpoint', { ...next, turn: { ...turn, review } }), { code: 'invalid' })
  }
  await call('checkpoint', { ...next, turn })
  await assert.rejects(run('learning_checkpoint', { ...next, turn }), { code: 'conflict' })
  const { guide, workflow } = await restart()('learning_plan', { courseId })
  assert.equal(workflow.worksheet, undefined)
  assert.equal(guide.teaching.mode, 'next_topic')
  assert.deepEqual(guide.teaching.diagnosis.retest, ['区域边界', '访问次数'])
  assert.equal(guide.teaching.diagnosis.items[2].result, 'carried')
  assert.equal(guide.teaching.tasks[0], 'retest_in_new_context')
  await call('checkpoint', { ...next, worksheet: [
    { skill: '区域边界', prompt: '新增一个直接项，重求范围。' },
    { skill: '访问次数', prompt: '若只缓存目录块，重新推导访问次数。' },
  ] })
  await call('checkpoint', { ...next, turn: { checkpointRevision: 3,
    feedback: 'answered', review: ['independent', 'partial'] } })
  const final = await plan()
  assert.deepEqual(final.guide.teaching.diagnosis.retest, ['访问次数'])
  assert.equal(final.guide.teaching.mode, 'repair')
  assert.equal(final.evidence.independent.total, 0)
  assert.deepEqual((await run('review_queue', {})).items, [])
  await assert.rejects(run('learning_checkpoint', { ...next,
    turn: { checkpointRevision: 4, feedback: 'answered', review: ['gap'] } }), { code: 'invalid' })
  const selection = { courseId, kind: 'checkpoint' }
  const { token } = await run('records_preview', selection)
  await run('records_clear', { ...selection, token, confirmed: true })
  assert.equal((await plan()).guide.teaching.diagnosis, undefined)
})

test('MCP saves only supplied problems and resolves the selected bank ID without returning the entire bank', async t => {
  const { call, plan, revision, owner } = await setup(t)
  const prompt = '解释共享页的回收。' + '条件'.repeat(110) + 'PRIVATE_END'
  const skill = '写时复制'
  const items = [{ prompt, topics: [skill] }]
  const first = await call('exam_save', { items })
  assert.equal(first.added, 1)
  assert.equal((await call('exam_save', { items })).added, 0)
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_END/)
  const { rows: [row] } = await call('research_plan', {
    sources: [], topics: [skill], courseId, purpose: 'exam', personal: true,
  })
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_END/)
  const paperId = row.picks[0].paperId
  assert.equal((await call('exam_open', { paperId })).prompt, prompt)
  await call('checkpoint', { ...owner, revision, lesson: '先独立推导', point: skill,
    worksheet: [{ paperId, skill, prompt: '分析安全性。' }] })
  const active = await plan()
  assert.equal(active.workflow.papers[0].prompt, prompt)
  await call('checkpoint', { ...owner, revision, lesson: '找新的情境', point: skill,
    turn: { feedback: 'needs_help', checkpointRevision: active.guide.checkpointRevision, review: ['gap'] } })
  assert.deepEqual((await plan()).guide.teaching.diagnosis.retest, [skill])
  const next = await call('research_plan', { sources: [], topics: [skill], courseId,
    purpose: 'exam', personal: true, allowWeb: true })
  assert.ok(next.rows[0].picks.every(p => p.url && !p.seen))
})
