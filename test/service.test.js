import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-service-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const open = () => createTeacher(createDesktopStore(root))
  return { open, root }
}
const start = { courseId: 'os', goal: 'TLB', topics: ['os.tlb'] }
const at = ({ courseId, sessionId, revision }, action) => ({ courseId, sessionId, revision, action })

test('two clients resume, detect a stale step and keep learner review private', async t => {
  const { open, root } = fixture(t)
  const a = open(), b = open()
  const lesson = await a('start', start)
  assert.equal(lesson.step, 'ask')
  assert.equal(lesson.revision, 1)
  assert.deepEqual(await b('open', { courseId: 'os' }), lesson)
  await assert.rejects(a('start', start), { code: 'conflict' })
  await assert.rejects(a('step', { ...at(lesson, 'hint'), sessionId: 'old' }), { code: 'conflict' })
  const response = await b('step', at(lesson, 'respond'))
  await assert.rejects(a('step', at(lesson, 'hint')), { code: 'conflict' })
  assert.equal(response.step, 'respond')
  await assert.rejects(a('step', at(response, 'review')), { code: 'invalid' })
  const { action, ...identity } = at(response, 'review')
  const rubric = { claim: 'private claim', observed: '', missing: '', misconception: '',
    explanation: 'private assessment', knowledgeIds: ['os.tlb'], inconclusive: true }
  const reviewed = await a('review', { ...identity, decision: 'confirm', rubric })
  assert.equal(reviewed.step, 'review')
  assert.equal(reviewed.next, 'selfExplain')
  const raw = readFileSync(join(root, 'os.json'), 'utf8')
  assert.doesNotMatch(raw, /private claim|private assessment/)
  const list = await b('list', {})
  assert.deepEqual(list, [{ courseId: 'os', revision: 3, status: 'active' }])
  const paused = await a('step', at(reviewed, 'pause'))
  assert.equal(paused.prompt, null)
  assert.equal((await b('step', at(paused, 'resume'))).status, 'active')
})

test('a second client can reconstruct the local question after responding and pausing', async t => {
  const { open } = fixture(t)
  const run = open()
  for (const action of ['verify', 'hint', 'prerequisite']) {
    const courseId = action
    const lesson = await run('start', { ...start, courseId })
    const asked = await run('step', { ...at(lesson, action),
      ...(action === 'prerequisite' ? { knowledgeId: 'vm.pages' } : {}) })
    const response = await run('step', at(asked, 'respond'))
    assert.equal(response.next, null)
    const paused = await run('step', at(response, 'pause'))
    assert.ok(!paused.localPrompt)
    await run('step', at(paused, 'resume'))
    const reopened = await open()('open', { courseId })
    assert.deepEqual(reopened.localPrompt, { step: action, text: asked.prompt })
    assert.ok(!reopened.actions.includes('review'))
  }
})

test('reject extra fields, answer text, path overrides, malformed input and missing sessions', async t => {
  const run = fixture(t).open()
  for (const arg of [null, { ...start, directory: '.' }, { ...start, answer: 'test' }, { ...start, courseId: '../x' }]) {
    await assert.rejects(run('start', arg), { code: 'invalid' })
  }
  await assert.rejects(run('open', { courseId: 'missing' }), { code: 'not_found' })
  assert.deepEqual(await run('list', {}), [])
})

test('only the local operator can archive a completed session before a new start', async t => {
  const run = fixture(t).open()
  const current = await run('start', start)
  const ended = await run('step', at(current, 'finish'))
  const { courseId, sessionId, revision } = ended
  const archived = await run('archive', { courseId, sessionId, revision })
  assert.match(archived.archive, /[.]bak$/)
  const fresh = await run('start', start)
  assert.notEqual(fresh.sessionId, sessionId)
  await assert.rejects(run('step', at(current, 'hint')), { code: 'conflict' })
})
