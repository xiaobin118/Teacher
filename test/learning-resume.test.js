import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

const cli = fileURLToPath(new URL('../bin/teacher.js', import.meta.url))
const courseId = 'vm'
const title = 'Address translation'
const lesson = 'Compare page sizes.'
const questions = ['页表缓存为什么依赖局部性？', 'What changes with larger pages?']

async function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-resume-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = createTeacher(createDesktopStore(root))
  const { sessionId, revision } = await run('start', { courseId, goal: 'Virtual memory' })
  const owner = { courseId, sessionId }
  const saved = await run('library_save', { title, content: 'PRIVATE first\nline two\nline three' })
  const ref = { id: saved.item.id, digest: saved.item.versions[0].digest }
  await run('library_link', { ...owner, ...ref, linked: true })
  const update = await run('library_save', { id: ref.id, baseDigest: ref.digest,
    title: 'PRIVATE later edition', content: 'PRIVATE different text' })
  const newer = { id: ref.id, digest: update.item.versions[0].digest }
  // Each invocation starts a new Teacher process. No live objects cross the boundary.
  function invoke(command, args) {
    const child = spawnSync(process.execPath, [cli, command], {
      env: { ...process.env, TEACHER_DATA_DIR: root }, input: JSON.stringify(args), encoding: 'utf8',
    })
    assert.equal(child.status, 0, child.stderr)
    return JSON.parse(child.stdout)
  }
  const checkpoint = { ...owner, revision, lesson }
  return { run, owner, ref, newer, checkpoint, invoke, plan: () => invoke('learning_plan', { courseId }) }
}

test('a new process restores pinned line ranges and open questions independently of quiz completion', async t => {
  const { run, ref, checkpoint, invoke, plan } = await setup(t)
  const quizId = 'probe'
  const { revision } = await run('quiz_save', { courseId, quizId, title: 'Check', questions: [{
    type: 'single', knowledgeId: 'vm', familyId: 'pages', prompt: 'PRIVATE prompt',
    options: ['A', 'B'], correct: [1], explanation: 'PRIVATE answer',
  }] })
  const source = { ...ref, startLine: 2, endLine: 3 }
  const expected = { sources: [{ ...source, title, available: true }], questions }
  invoke('learning_checkpoint', { ...checkpoint, quizId, sources: [source], questions })
  const active = plan()
  assert.deepEqual(active.resume, expected)
  assert.equal(active.workflow.quizId, quizId)
  assert.equal(active.workflow.lesson, lesson)
  assert.doesNotMatch(JSON.stringify(active), /PRIVATE/)
  await run('quiz_submit', { quizId, revision, answers: [[0]], assisted: false })
  const resumed = plan()
  assert.equal(resumed.workflow.stage, 'review')
  assert.equal(resumed.workflow.lesson, undefined)
  assert.equal(resumed.workflow.quizId, undefined)
  assert.deepEqual(resumed.resume, expected)
  assert.doesNotMatch(JSON.stringify(resumed), /PRIVATE/)
  await run('learning_checkpoint', { ...checkpoint, lesson: 'Follow-up' })
  assert.deepEqual(plan().resume, expected)
  assert.equal((await run('open', { courseId })).revision, checkpoint.revision)
})

test('default references stay pinned across unlink, explicit clearing and course ID reuse', async t => {
  const { run, owner, ref, checkpoint, plan } = await setup(t)
  await run('learning_checkpoint', { ...checkpoint, questions })
  assert.deepEqual(plan().resume, { sources: [{ ...ref, title, available: true }], questions })
  await run('library_link', { ...owner, ...ref, linked: false })
  const detached = plan()
  assert.deepEqual(detached.resume, { sources: [{ ...ref, title: '', available: false }], questions })
  assert.doesNotMatch(JSON.stringify(detached), /Address translation|PRIVATE/)
  await run('library_link', { ...owner, ...ref, linked: true })
  await run('learning_checkpoint', { ...checkpoint, sources: [], questions: [] })
  assert.deepEqual(plan().resume, { sources: [], questions: [] })
  await run('learning_checkpoint', { ...checkpoint, sources: [ref], questions })
  await run('step', { ...owner, revision: 1, action: 'finish' })
  await run('archive', { ...owner, revision: 2 })
  await run('start', { courseId, goal: 'New lesson' })
  const fresh = plan()
  assert.deepEqual(fresh.resume, { sources: [], questions: [] })
  assert.equal(fresh.workflow.lesson, undefined)
})

test('unlinked editions, invalid coordinates and excessive questions cannot overwrite a good checkpoint', async t => {
  const { run, ref, newer, checkpoint, plan } = await setup(t)
  const source = { ...ref, startLine: 1, endLine: 1 }
  await run('learning_checkpoint', { ...checkpoint, sources: [source], questions })
  await assert.rejects(run('learning_checkpoint', { ...checkpoint, sources: [newer] }), { code: 'not_found' })
  for (const invalid of [
    { sources: [source, source] }, { questions: ['Why?', ' Why? '] },
    { sources: [{ ...ref, startLine: 1 }] }, { sources: [{ ...ref, endLine: 1 }] },
    { sources: [{ ...source, endLine: 4 }] },
    { sources: [{ ...source, startLine: 0 }] }, { sources: [{ ...source, startLine: 2 }] },
    { sources: [{ ...source, startLine: 1.5, endLine: 2 }] }, { sources: Array(21).fill(ref) },
    { questions: Array.from({ length: 7 }, (_, i) => 'Why ' + i + '?') },
    { questions: ['x'.repeat(241)] }, { questions: ['   '] },
  ]) await assert.rejects(run('learning_checkpoint', { ...checkpoint, lesson: 'REPLACED', ...invalid }), { code: 'invalid' })
  const saved = plan()
  assert.deepEqual(saved.resume, { sources: [{ ...source, title, available: true }], questions })
  assert.equal(saved.workflow.lesson, lesson)
})

test('an initially empty default follows a later pin while an explicitly empty selection stays empty', async t => {
  const { run, owner, ref, checkpoint, plan } = await setup(t)
  await run('library_link', { ...owner, ...ref, linked: false })
  await run('learning_checkpoint', { ...checkpoint, questions })
  await run('library_link', { ...owner, ...ref, linked: true })
  assert.deepEqual(plan().resume, { sources: [{ ...ref, title, available: true }], questions })
  await run('learning_checkpoint', { ...checkpoint, sources: [], questions })
  assert.deepEqual(plan().resume, { sources: [], questions })
})
