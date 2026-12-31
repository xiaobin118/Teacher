import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createServer } from '../src/mcp.js'
import { createTeacher } from '../src/service.js'

const courseId = 'systems'
const quizId = 'vm.test'
const topic = 'vm.page'
const target = 'vm.frame'
const query = { courseId, quizId, index: 0, topic }
const first = { knowledgeId: topic, familyId: 'physical', type: 'single', prompt: 'Which address is physical?',
  options: ['PRIVATE A', 'PRIVATE B'], correct: [0], explanation: 'PRIVATE key',
  optionMisconceptions: [null, 'mixed.address'] }
const second = { ...first, knowledgeId: 'vm.offset', familyId: 'offset', prompt: 'What is the offset?' }

async function setup(t, questions = [first, second]) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-topic-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let clock = 1000
  const restart = () => createTeacher(createDesktopStore(root), { now: () => ++clock })
  const run = restart()
  const { sessionId } = await run('start', { courseId, goal: 'Memory' })
  const { revision } = await run('quiz_save', { courseId, quizId, title: 'Addresses', questions })
  const submit = () => run('quiz_submit', { quizId, revision, answers: questions.map((_, i) => [i ? 0 : 1]), assisted: false })
  const bank = () => createDesktopStore(root).readResource('quizzes')
  return { root, restart, run, sessionId, revision, submit, bank }
}

test('a corrected item moves prior and new evidence, weak topics, recall and review across restarts, then restores', async t => {
  const { run, restart, sessionId, submit, bank } = await setup(t)
  const submitted = await submit()
  const view = await run('quiz_topic', query)
  assert.deepEqual(view, { ...query, sessionId, revision: submitted.revision, originalTopic: topic,
    prompt: first.prompt, attempts: 1 })
  const edit = { ...query, sessionId, revision: view.revision, target }
  const before = bank().value[0]
  const changed = await run('quiz_topic_save', edit)
  assert.deepEqual(changed, { revision: view.revision + 1, topic: target, originalTopic: topic })
  const after = bank().value[0]
  for (const key of ['questions', 'history', 'attempts', 'latest', 'missed', 'exposed']) {
    assert.deepEqual(after[key], before[key], key)
  }
  const next = restart()
  const current = await next('quiz_topic', { ...query, topic: target })
  assert.deepEqual(current, { ...view, topic: target, revision: changed.revision })
  assert.deepEqual(await next('quiz_topic_save', { ...edit, topic: target, revision: current.revision }), changed)
  const context = await next('context', { courseId })
  assert.deepEqual(context.quiz.weakTopics, [target])
  assert.equal(context.diagnosis[0].topic, target)
  const compact = await next('learning_plan', { courseId, compact: true, includeLesson: false })
  assert.deepEqual(new Set(compact.memory.topics), new Set([target, second.knowledgeId]))
  assert.doesNotMatch(JSON.stringify(compact), /PRIVATE|physical/)
  const queue = await next('review_queue', {})
  assert.equal(queue.items.find(row => row.topic === target).status, 'refresh')
  assert.ok(!queue.items.some(row => row.topic === topic))
  assert.equal((await next('topic_memory', { topic })).state, 'empty')
  const retry = await next('quiz_open', { quizId, retry: true })
  assert.deepEqual(retry.questions.map(q => [q.index, q.knowledgeId]), [[0, target]])
  const graded = await next('quiz_submit', { quizId, revision: retry.revision, retry: true, answers: [[0]], assisted: false })
  assert.equal(graded.feedback[0].right, true)
  const trace = await next('topic_memory', { topic: target })
  assert.deepEqual(trace.history.map(row => [row.number, row.kind, row.correct]),
    [[1, 'retry', true], [1, 'practice', false]])
  assert.deepEqual(trace.independent, { total: 1, correct: 0 })
  assert.equal((await next('quiz_topic', { ...query, topic: target })).attempts, 2)
  assert.equal((await next('quiz_topic', { ...query, index: 1, topic: second.knowledgeId })).attempts, 1)
  const restore = { ...edit, topic: target, target: null }
  await assert.rejects(next('quiz_topic_save', { ...restore, revision: current.revision }), { code: 'conflict' })
  const prior = bank().value[0]
  assert.deepEqual(await next('quiz_topic_save', { ...restore, revision: graded.revision }),
    { revision: graded.revision + 1, topic, originalTopic: topic })
  const restored = restart()
  assert.ok(trace.history.every(row => row.corrected))
  assert.deepEqual((await restored('topic_memory', { topic })).history, trace.history.map(({ corrected, ...row }) => row))
  assert.equal((await restored('topic_memory', { topic: target })).state, 'empty')
  assert.deepEqual(bank().value[0].questions, before.questions)
  assert.deepEqual(bank().value[0].history, prior.history)
  assert.equal(Object.hasOwn(bank().value[0], 'topicOverrides'), false)
  assert.deepEqual((await restored('context', { courseId })).quiz.weakTopics, [])
  assert.ok((await restored('learning_plan', { courseId, compact: true })).memory.topics.includes(topic))
})

test('a correction requires a submitted item, its current owner, revision and exact old topic', async t => {
  const { run, submit, sessionId, revision, bank } = await setup(t)
  const edit = { ...query, sessionId, revision, target }
  await assert.rejects(run('quiz_topic', query), { code: 'illegal' })
  await assert.rejects(run('quiz_topic_save', edit), { code: 'illegal' })
  const submitted = await submit()
  const latest = { ...edit, revision: submitted.revision }
  const before = bank()
  for (const change of [{ revision }, { topic: target }, { sessionId: 'elsewhere' }]) {
    await assert.rejects(run('quiz_topic_save', { ...latest, ...change }), { code: 'conflict' })
  }
  await assert.rejects(run('quiz_topic', { ...query, topic: target }), { code: 'conflict' })
  await assert.rejects(run('quiz_topic_save', { ...latest, courseId: 'other', sessionId: 'elsewhere' }), { code: 'not_found' })
  for (const change of [{ courseId: 'other' }, { quizId: 'missing' }, { index: 7 }]) {
    await assert.rejects(run('quiz_topic', { ...query, ...change }), { code: 'not_found' })
    await assert.rejects(run('quiz_topic_save', { ...latest, ...change }), { code: 'not_found' })
  }
  for (const change of [{ index: -1 }, { target: '../unsafe' }, { target: '' }, { answers: [[1]] }]) {
    await assert.rejects(run('quiz_topic_save', { ...latest, ...change }), { code: 'invalid' })
  }
  assert.deepEqual(bank(), before)
})

test('an older score without question-level history cannot be remapped', async t => {
  const { run, submit, sessionId, root, bank } = await setup(t)
  await submit()
  const { revision, value } = bank()
  delete value[0].history
  const saved = createDesktopStore(root).writeResource('quizzes', revision, value)
  await assert.rejects(run('quiz_topic', query), { code: 'illegal' })
  await assert.rejects(run('quiz_topic_save', { ...query, revision: saved.revision, sessionId, target }), { code: 'illegal' })
  const retry = await run('quiz_submit', { quizId, revision: saved.revision, retry: true, answers: [[0]], assisted: false })
  assert.equal((await run('quiz_topic', query)).attempts, 1)
  const skipped = { ...query, index: 1, topic: second.knowledgeId }
  await assert.rejects(run('quiz_topic', skipped), { code: 'illegal' })
  await assert.rejects(run('quiz_topic_save', { ...skipped, revision: retry.revision, sessionId, target }), { code: 'illegal' })
})

test('a corrected topic recalculates same-family exposure without changing the recorded score', async t => {
  const { run, submit, sessionId, restart } = await setup(t, [first])
  await submit()
  const other = { courseId, quizId: 'variant' }
  const saved = await run('quiz_save', { ...other, title: 'Variant', questions: [
    { ...first, knowledgeId: target, prompt: 'Choose the physical address.' },
  ] })
  const grade = await run('quiz_submit', { quizId: other.quizId, revision: saved.revision, answers: [[0]], assisted: false })
  assert.deepEqual((await run('topic_memory', { topic: target })).independent, { total: 1, correct: 1 })
  const update = { ...query, sessionId, target, revision: grade.revision }
  const changed = await run('quiz_topic_save', update)
  const reader = restart()
  const report = await reader('topic_memory', { topic: target })
  assert.deepEqual(report.independent, { total: 1, correct: 0 })
  assert.deepEqual(report.history.map(row => [row.quizId, row.kind]), [['variant', 'familiar'], [quizId, 'practice']])
  assert.deepEqual((await reader('quiz_open', { quizId: other.quizId })).latest, grade.latest)
  await reader('quiz_topic_save', { ...update, topic: target, target: null, revision: changed.revision })
  assert.deepEqual((await reader('topic_memory', { topic: target })).independent, { total: 1, correct: 1 })
})

test('a transfer correction cannot collapse the assessed topic into its source', async t => {
  const { run, submit, sessionId } = await setup(t, [{ ...first, role: 'transfer', sourceTopic: target }])
  const { revision } = await submit()
  await assert.rejects(run('quiz_topic_save', { ...query, revision, sessionId, target }), { code: 'invalid' })
  assert.equal((await run('quiz_topic', query)).topic, topic)
})

test('only the selected course changes and a reused course ID cannot reclaim the old mapping', async t => {
  const { run, submit, sessionId, restart } = await setup(t, [first])
  await submit()
  const other = { courseId: 'architecture', quizId: 'arch.test' }
  await run('start', { courseId: other.courseId, goal: 'Addresses' })
  const saved = await run('quiz_save', { ...other, title: 'Page tables', questions: [
    { ...first, familyId: 'tables', prompt: 'Where is a page table?' },
  ] })
  const { revision } = await run('quiz_submit', { quizId: other.quizId, revision: saved.revision, answers: [[0]], assisted: false })
  const edit = { ...query, target, sessionId, revision }
  await assert.rejects(run('quiz_topic_save', { ...edit, courseId: other.courseId }), { code: 'not_found' })
  await run('quiz_topic_save', edit)
  const reader = restart()
  assert.deepEqual((await reader('topic_memory', { topic })).courses, [{ courseId: other.courseId, total: 1, correct: 1 }])
  assert.deepEqual((await reader('topic_memory', { topic: target })).courses, [{ courseId, total: 1, correct: 0 }])
  assert.deepEqual((await reader('learning_plan', { courseId: other.courseId, compact: true })).memory.topics, [topic])
  await reader('step', { courseId, sessionId, revision: 1, action: 'finish' })
  await reader('archive', { courseId, sessionId, revision: 2 })
  await reader('start', { courseId, goal: 'New course' })
  await assert.rejects(reader('quiz_topic', { ...query, topic: target }), { code: 'not_found' })
  assert.equal((await reader('topic_memory', { topic: target })).state, 'empty')
})

test('MCP exposes neither correction operation nor its question text', async t => {
  const { run, submit, sessionId } = await setup(t)
  const { revision } = await submit()
  const server = createServer(run)
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const { tools } = await client.listTools()
  for (const [name, args] of [['teacher_topic_history', { topic, offset: 0 }], ['teacher_quiz_topic', query], ['teacher_quiz_topic_save', { ...query, revision, sessionId, target }]]) {
    assert.ok(!tools.some(tool => tool.name === name))
    const result = await client.callTool({ name, arguments: args })
    assert.ok(result.isError)
    assert.ok(!JSON.stringify(result).includes(first.prompt))
  }
  assert.equal((await run('quiz_topic', query)).topic, topic)
})

test('older corrected attempts remain reachable without returning prompts or answer keys', async t => {
  const { run, submit, sessionId } = await setup(t)
  const { revision } = await submit()
  await run('quiz_topic_save', { ...query, sessionId, revision, target })
  const questions = Array.from({ length: 12 }, (_, i) => ({ ...second, knowledgeId: target, prompt: 'PRIVATE ' + i }))
  const saved = await run('quiz_save', { courseId, quizId: 'extra', title: 'More', questions })
  await run('quiz_submit', { quizId: 'extra', revision: saved.revision, answers: questions.map(() => [0]), assisted: false })
  const recent = await run('topic_memory', { topic: target })
  assert.equal(recent.omitted, 1)
  const page = await run('topic_history', { topic: target, offset: recent.history.length })
  assert.equal(page.omitted, 0)
  assert.equal(page.history.length, 1)
  assert.equal(page.history[0].corrected, true)
  assert.equal(page.history[0].quizId, quizId)
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE|Which address/)
  assert.deepEqual(await run('topic_history', { topic: target, offset: 13 }), { history: [], omitted: 0 })
  await assert.rejects(run('topic_history', { topic: target, offset: -1 }), { code: 'invalid' })
})

test('invalid stored mapping shape cannot silently reclassify evidence', async t => {
  const { run, root, submit, bank } = await setup(t)
  await submit()
  const { revision, value } = bank()
  value[0].topicOverrides = [target]
  createDesktopStore(root).writeResource('quizzes', revision, value)
  await assert.rejects(run('topic_memory', { topic }), { code: 'corrupt' })
})
