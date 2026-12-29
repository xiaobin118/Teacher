import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

const day = 86_400_000
const start = Date.UTC(2026, 5, 30, 23, 59)
const empty = { items: [], remaining: 0, scheduled: 0, labels: {} }

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-daily-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let clock = start, sequence = 0
  const restart = () => createTeacher(createDesktopStore(root), { now: () => clock })
  const run = restart()
  const plan = (args = {}) => restart()('daily_plan', args)
  const enroll = courseId => run('start', { courseId, goal: 'Private course goal' })
  const files = () => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => [f.parentPath, f.name, readFileSync(join(f.parentPath, f.name))])

  async function submit(courseId, rows) {
    const quizId = 'private.' + ++sequence
    const questions = rows.map(({ topic }, index) => ({
      knowledgeId: topic, type: 'single', prompt: quizId + ' question ' + index,
      options: ['Private A', 'Private B'], correct: [0], explanation: 'Private key',
      familyId: quizId + '.' + index, misconceptionId: 'private.mistake',
    }))
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'Private title', questions })
    return run('quiz_submit', { quizId, revision, answers: rows.map(({ miss }) => [miss ? 1 : 0]),
      assistance: rows.map(({ assisted = false }) => assisted) })
  }
  return { run, plan, enroll, submit, files, advance: ms => { clock += ms } }
}

test('daily_plan accepts only an optional integer limit from 1 through 10', async t => {
  const { plan } = fixture(t)
  for (const limit of [0, -1, 11, 2.5, null, '3', true, NaN, Infinity]) {
    await assert.rejects(plan({ limit }), { code: 'invalid' })
  }
  for (const args of [{ now: start }, { courseId: 'os' }, { nodes: [] }, { dailyLimit: 3 }, { limit: 3, events: [] }]) {
    await assert.rejects(plan(args), { code: 'invalid' })
  }
  assert.deepEqual(await plan(), empty)
})

test('saved prerequisites outrank misses before truncation and only visible labels leave the store', async t => {
  const { run, plan, enroll, submit, files, advance } = fixture(t)
  await enroll('os')
  await enroll('systems')
  await submit('os', [{ topic: 'vm', miss: true }, { topic: 'later' }, { topic: 'cache', assisted: null }])
  const { quizId, revision } = await submit('systems', [
    { topic: 'paging', assisted: true }, { topic: 'tlb', assisted: true, miss: true },
  ])
  advance(1)
  await run('quiz_submit', { quizId, revision, retry: true, answers: [[0]], assistance: [false] })
  assert.equal((await plan({ limit: 1 })).items[0].topic, 'vm')
  await run('graph_save', { revision: 0, nodes: [
    { id: 'paging', label: 'Paging' }, { id: 'vm', label: 'Virtual memory', prerequisites: ['paging'] },
    { id: 'cache' }, { id: 'tlb', label: 'TLB' }, { id: 'later', label: 'Private scheduled label' },
    { id: 'unrelated', label: 'Private unrelated label' },
  ] })
  const before = files()
  const paging = { topic: 'paging', courseId: 'systems', kind: 'independent', reason: 'assisted', dueAt: null }
  assert.deepEqual(await plan({ limit: 1 }), {
    items: [paging], remaining: 3, scheduled: 1, labels: { paging: 'Paging' },
  })
  const result = await plan()
  assert.deepEqual(result, {
    items: [paging,
      { topic: 'vm', courseId: 'os', kind: 'revisit', reason: 'refresh', dueAt: start, blockedBy: ['paging'] },
      { topic: 'cache', courseId: 'os', kind: 'independent', reason: 'unverified', dueAt: null }],
    remaining: 1, scheduled: 1, labels: { paging: 'Paging', vm: 'Virtual memory', cache: 'cache' },
  })
  const full = await plan({ limit: 10 })
  assert.deepEqual(full, {
    items: [...result.items, { topic: 'tlb', courseId: 'systems', kind: 'independent', reason: 'retry', dueAt: null }],
    remaining: 0, scheduled: 1, labels: { ...result.labels, tlb: 'TLB' },
  })
  assert.doesNotMatch(JSON.stringify(full), /private|sessionId|quizId|prompt|explanation|answers|options|familyId/i)
  assert.deepEqual(files(), before)
})

test('review_queue can include the same daily plan without changing the full queue or its labels', async t => {
  const { run, plan, enroll, submit } = fixture(t)
  await enroll('os')
  await submit('os', [{ topic: 'vm', miss: true }, { topic: 'paging', assisted: true }, { topic: 'later' }])
  await run('graph_save', { revision: 0, nodes: [
    { id: 'vm', prerequisites: ['paging'] }, { id: 'paging', label: 'Paging' }, { id: 'later', label: 'Cache' },
  ] })
  const queue = await run('review_queue', {})
  assert.equal(Object.hasOwn(queue, 'plan'), false)
  assert.deepEqual(queue.items.map(item => item.topic), ['vm', 'paging', 'later'])
  assert.deepEqual(queue.labels, { vm: 'vm', paging: 'Paging', later: 'Cache' })
  const { items, remaining, scheduled } = await plan({ limit: 1 })
  assert.deepEqual(await run('review_queue', { dailyLimit: 1 }), {
    ...queue, plan: { items, remaining, scheduled },
  })
  for (const args of [{ limit: 1 }, { dailyLimit: 0 }, { dailyLimit: 11 }, { dailyLimit: '1' }]) {
    await assert.rejects(run('review_queue', args), { code: 'invalid' })
  }
})

test('a fresh check clears a miss only after a full day and becomes due again a day later', async t => {
  const { plan, enroll, submit, advance } = fixture(t)
  await enroll('os')
  await submit('os', [{ topic: 'vm', miss: true }])
  advance(day - 1)
  await submit('os', [{ topic: 'vm' }])
  const missed = { topic: 'vm', courseId: 'os', reason: 'refresh', dueAt: start }
  assert.deepEqual(await plan(), { ...empty, items: [{ ...missed, kind: 'revisit' }] })
  advance(1)
  assert.deepEqual(await plan(), { ...empty, items: [{ ...missed, kind: 'near' }] })
  await submit('os', [{ topic: 'vm' }])
  assert.deepEqual(await plan(), { ...empty, scheduled: 1 })
  advance(day)
  assert.deepEqual(await plan(), { ...empty, items: [
    { topic: 'vm', courseId: 'os', reason: 'due', dueAt: start + 2 * day, kind: 'near' },
  ] })
})

test('another course resets retention without moving the deadline and archived evidence stays gone', async t => {
  const { run, plan, enroll, submit, advance } = fixture(t)
  const { courseId, sessionId, revision } = await enroll('os')
  await enroll('systems')
  await submit('os', [{ topic: 'cache' }])
  advance(day)
  await submit('systems', [{ topic: 'cache', assisted: true }])
  const due = { topic: 'cache', courseId, reason: 'due', dueAt: start + day }
  advance(7 * day - 1)
  assert.deepEqual(await plan(), { ...empty, items: [{ ...due, kind: 'near' }] })
  advance(1)
  assert.deepEqual(await plan(), { ...empty, items: [{ ...due, kind: 'retention' }] })
  const done = await run('step', { courseId, sessionId, revision, action: 'finish' })
  await run('archive', { courseId, sessionId, revision: done.revision })
  await enroll(courseId)
  assert.deepEqual(await plan(), { ...empty, items: [
    { topic: 'cache', courseId: 'systems', reason: 'assisted', kind: 'retention', dueAt: null },
  ] })
  await submit('systems', [{ topic: 'cache' }])
  assert.deepEqual(await plan(), { ...empty, scheduled: 1 })
})
