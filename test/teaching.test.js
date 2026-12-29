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
