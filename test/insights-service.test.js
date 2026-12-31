import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createServer } from '../src/mcp.js'

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-ratings-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let time = 1000
  const restart = () => createTeacher(createDesktopStore(root), { now: () => time })
  const run = restart()
  const courseId = 'os'
  const { sessionId } = await run('start', { courseId, goal: 'OS' })
  const owner = { courseId, sessionId }
  async function add(quizId, { target = false, submit = true, course = courseId, assisted = false } = {}) {
    const { revision } = await run('quiz_save', { courseId: course, quizId, title: quizId, questions: [{
      type: 'single', prompt: 'PRIVATE prompt ' + quizId, options: ['PRIVATE A', 'PRIVATE B'], correct: [0],
      explanation: 'SECRET', knowledgeId: 'mapping', familyId: quizId,
      ...(target ? { verificationTargets: ['confusion'] } : { optionMisconceptions: [null, 'confusion'] }),
    }] })
    time++
    if (submit) await run('quiz_submit', { quizId, revision, answers: [[target ? 0 : 1]], assisted })
  }
  const inspect = () => run('teaching_insights', { courseId })
  const rate = (revision, rating, quizId = 'z') => run('item_rate', { ...owner, quizId, number: 1, revision, rating })
  return { run, restart, add, inspect, owner, courseId, rate }
}

test('rating only submitted items survives restart and clearing, with conflicts and course isolation', async t => {
  const { run, restart, add, inspect, owner, courseId, rate } = await setup(t)
  await add('z', { target: true })
  await add('a', { target: true })
  await add('blank', { submit: false })
  await run('start', { courseId: 'other', goal: 'Other' })
  await add('elsewhere', { course: 'other' })
  for (const quizId of ['blank','elsewhere']) await assert.rejects(rate(0, 'key', quizId), { code: 'not_found' })
  await assert.rejects(rate(0, 'easy'), { code: 'invalid' })
  const before = await run('learning_plan', { courseId })
  const replay = (await inspect()).replay
  assert.deepEqual(await rate(0, 'ambiguous'), { revision: 1 })
  assert.deepEqual(await rate(1, 'ambiguous'), { revision: 1 })
  await assert.rejects(rate(0, 'key'), { code: 'conflict' })
  const saved = await restart()('teaching_insights', { courseId })
  assert.equal(saved.quality.flaggedCount, 1)
  assert.equal(saved.quality.rows[0].rating, 'ambiguous')
  assert.equal(saved.quality.rows[0].title, 'z')
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE|SECRET|elsewhere|blank/)
  assert.deepEqual(saved.replay, replay)
  assert.deepEqual(await run('learning_plan', { courseId }), before)
  await rate(1, 'clear')
  assert.equal((await inspect()).quality.flaggedCount, 0)
  await rate(2, null)
  assert.ok((await inspect()).quality.rows.every(row => row.rating === null))
  await rate(3, 'key')
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  await run('start', { courseId, goal: 'Reused' })
  assert.equal((await inspect()).ratingRevision, 0)
  assert.deepEqual((await inspect()).quality.rows, [])
  await assert.rejects(rate(4, null), { code: 'conflict' })
})

test('temporary feedback changes the live request only, keeping historical comparison and style intact', async t => {
  const { run, add, inspect, owner, courseId, rate } = await setup(t)
  await add('first')
  await add('second')
  await add('aided', { target: true, assisted: true })
  await add('independent', { target: true })
  await rate(0, 'clear', 'first')
  const first = await inspect()
  assert.equal(first.quality.flaggedCount, 2)
  assert.equal(first.replay.rows.at(-1).diagnosis[0].state, 'improving')
  assert.equal(first.replay.rows[2].assisted, 1)
  const style = await run('learning_style', {})
  const session = await run('open', { courseId })
  const { evidence, revision } = await run('context', { courseId })
  await run('signal', { ...owner, revision, evidence, request: 'example' })
  assert.equal((await run('learning_plan', { courseId })).recommendation.reason, 'requested')
  assert.deepEqual(await inspect(), first)
  assert.deepEqual(await run('learning_style', {}), style)
  assert.deepEqual(await run('open', { courseId }), session)
})

test('MCP exposes the review as read-only without item content or rating controls', async t => {
  const { run, add, courseId } = await setup(t)
  await add('first')
  const server = createServer(run)
  const client = new Client({ name: 'insights', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  assert.ok(!(await client.listTools()).tools.some(row => row.name === 'teacher_item_rate'))
  const result = await client.callTool({ name: 'teacher_teaching_insights', arguments: { courseId } })
  const text = result.content[0].text
  assert.doesNotMatch(text, /PRIVATE|SECRET|sessionId|ratingRevision/)
  assert.equal(JSON.parse(text).quality.total, 1)
  assert.equal(JSON.parse(text).replay.mode, 'simulated')
})
