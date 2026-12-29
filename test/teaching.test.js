import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-link-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return () => createTeacher(createDesktopStore(root))
}

const courseId = 'os'
const input = { courseId, goal: 'TLB', topics: ['tlb'] }
const identity = ({ sessionId, revision, evidence }) => ({ courseId, sessionId, revision, evidence })
const note = { message: 'Think about the page table.', question: 'Where is the mapping?' }

test('a tagged miss guides a contrast without revealing a solution or overriding the learner', async t => {
  const run = fixture(t)()
  await run('start', input)
  const quizId = 'contrast'
  const { revision } = await run('quiz_save', { courseId, quizId, title: 'Cache', questions: [
    { type: 'single', prompt: 'Private prompt', options: ['A', 'B'], correct: [1], explanation: 'SECRET',
      knowledgeId: 'tlb', familyId: 'lookup', misconceptionId: 'miss.is.fault' },
  ] })
  await run('quiz_submit', { quizId, revision, answers: [[0]], assistance: [false] })
  const view = await run('context', { courseId })
  assert.equal(view.diagnosis[0].action, 'contrast')
  assert.equal(view.diagnosis[0].misconceptionId, 'miss.is.fault')
  assert.doesNotMatch(JSON.stringify(view), /SECRET|Private prompt/)
  await run('signal', { ...identity(view), request: 'experiment' })
  assert.deepEqual((await run('context', { courseId })).suggestion, { action: 'experiment', reason: 'requested' })
})

test('a missed composite topic suggests a comparison, independent of prerequisite order', async t => {
  const run = fixture(t)()
  await run('start', input)
  await run('quiz_save', { courseId, quizId: 'branches', title: 'Mapping', questions: [
    { type: 'single', prompt: 'Which?', options: ['A', 'B'], correct: [1], explanation: 'why', knowledgeId: 'tlb' },
  ] })
  const { revision } = await run('quiz_open', { quizId: 'branches' })
  await run('quiz_submit', { quizId: 'branches', revision, answers: [[0]] })
  const parents = ['paging', 'cache', 'address', 'bits', 'lookup', 'table']
  for (const version of [0, 1]) {
    const prerequisites = version ? parents.toSorted() : parents
    await run('graph_save', { revision: version, nodes: [
      { id: 'tlb', prerequisites }, ...parents.map(id => ({ id })),
    ] })
    const { suggestion, related } = await run('context', { courseId })
    assert.deepEqual(suggestion, { action: 'quiz', reason: 'branches', goalId: 'tlb' })
    assert.deepEqual(related[0].prerequisites, parents.toSorted().slice(0, 5))
    assert.equal(related[0].totalPrerequisites, 6)
  }
  await run('signal', { ...identity(await run('context', { courseId })), request: 'hint' })
  assert.deepEqual((await run('context', { courseId })).suggestion, { action: 'hint', reason: 'requested' })
})

test('branch diagnostics use only qualifying question evidence and prioritize a fresh quiz', async t => {
  const run = fixture(t)()
  await run('start', input)
  await run('graph_save', { revision: 0, nodes: [
    { id: 'tlb', prerequisites: ['cache', 'paging'] }, { id: 'paging' }, { id: 'cache' },
  ] })
  async function deck(quizId, knowledgeId) {
    return run('quiz_save', { courseId, quizId, title: 'Practice', questions: [{
      type: 'single', prompt: 'Which ' + quizId + '?', options: ['A', 'B'], correct: [1], explanation: 'SECRET', knowledgeId,
    }] })
  }
  const context = () => run('context', { courseId })
  const miss = (q, assisted) => run('quiz_submit', { quizId: q.quizId, revision: q.revision, answers: [[0]], assisted })
  await miss(await deck('composite', 'tlb'), false)
  await run('signal', { ...identity(await context()), request: 'quiz' })
  const fresh = await deck('check', 'paging')
  assert.equal((await context()).suggestion.reason, 'untried')
  await miss(fresh, true)
  assert.equal((await context()).suggestion.reason, 'branches')
  await miss(await deck('new', 'paging'), false)
  const result = await context()
  assert.deepEqual(result.suggestion, { action: 'prerequisite', reason: 'evidence', knowledgeId: 'paging' })
  assert.doesNotMatch(JSON.stringify(result), /SECRET|outcomes|assisted|answers/)
})

test('learner requests and teaching cards alternate across clients and never advance the tutorial', async t => {
  const start = fixture(t), a = start(), b = start()
  const lesson = await a('start', input)
  const first = await b('context', { courseId })
  await a('signal', { ...identity(first), request: 'hint' })
  const next = await b('context', { courseId })
  assert.equal(next.request, 'hint')
  await assert.rejects(b('teach', { ...identity(first), ...note }), { code: 'conflict' })
  await b('teach', { ...identity(next), ...note })
  const result = await start()('context', { courseId })
  assert.deepEqual(result.card, note)
  assert.equal(result.request, null)
  assert.deepEqual(await a('open', { courseId }), lesson)
  await assert.rejects(a('signal', { ...identity(result), request: 'grade' }), { code: 'invalid' })
  await a('step', { courseId, sessionId: lesson.sessionId, revision: 1, action: 'hint' })
  await assert.rejects(a('teach', { ...identity(result), ...note }), { code: 'conflict' })
  assert.equal((await b('context', { courseId })).card, null)
})

test('evidence selects prerequisite support, then independent transfer, without revealing a solution', async t => {
  const start = fixture(t), run = start()
  const lesson = await run('start', input)
  const nodes = [{ id: 'tlb', prerequisites: ['paging'] }, { id: 'paging' }]
  await run('graph_save', { revision: 0, nodes })
  await run('signal', { ...identity(await run('context', { courseId })), request: 'quiz' })
  await run('quiz_save', { courseId, quizId: 'q1', title: 'Quiz', questions: [
    { type:'multiple', prompt:'Choose', options:['A','B','C'], correct:[0,2], explanation:'SECRET', knowledgeId:'tlb' },
  ] })
  const pending = await run('context', { courseId })
  assert.equal(pending.request, null)
  assert.equal(pending.suggestion.action, 'quiz')
  const { revision } = await run('quiz_open', { quizId: 'q1' })
  const graded = await run('quiz_submit', { quizId: 'q1', revision, answers: [[0]] })
  await assert.rejects(run('teach', { ...identity(pending), ...note }), { code: 'conflict' })
  const next = await start()('context', { courseId })
  assert.equal(next.suggestion.action, 'prerequisite')
  assert.equal(next.suggestion.knowledgeId, 'paging')
  assert.doesNotMatch(JSON.stringify(next), /SECRET|options|answers/)
  await run('quiz_submit', { quizId: 'q1', revision: graded.revision, answers: [[2,0]], retry: true })
  assert.equal((await run('context', { courseId })).suggestion.action, 'verify')
  const { sessionId } = lesson
  await run('step', { courseId, sessionId, revision: 1, action:'finish' })
  await run('archive', { courseId, sessionId, revision: 2 })
  await run('start', input)
  const fresh = await run('context', { courseId })
  assert.equal(fresh.quiz, null)
  assert.equal(fresh.card, null)
  assert.deepEqual((await run('graph_get', {})).nodes, nodes)
})
