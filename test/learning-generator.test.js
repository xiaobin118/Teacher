import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { createLearningJobs } from '../src/learning-generator.js'

const source = 'function render(state,event){return {state,blocks:[{type:"text",text:"ok"}]}}'
const lesson = 'A cache holds recent translations. What happens on a miss?'
const fields = { mode: 'lesson', goal: 'Translation' }
const question = i => ({
  prompt: 'Check ' + i, knowledgeId: 'os.vm', familyId: 'vm-' + i,
  options: ['cached mapping', 'page fault', 'page size'], answer: 0,
  hints: ['Consider the address.', 'Which result can be reused?'], explanation: 'PRIVATE explanation',
})
const sample = () => ({ source, lesson, point: 'Address translation', questions: [question(1), question(2), question(3)] })

// Only generation is substituted. The real planner, QuickJS preview, disk
// revisions and job lifecycle all run against a fresh directory.
function setup(t, generate) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-generator-'))
  const store = createDesktopStore(root)
  const run = createTeacher(store)
  const jobs = createLearningJobs(run, generate)
  t.after(() => {
    jobs.close()
    rmSync(root, { recursive: true, force: true })
  })
  const start = args => jobs.handle('learning_generate', args)
  const finish = async ticket => {
    for (let i = 0; i < 1000; i++) {
      const result = jobs.handle('learning_status', ticket)
      if (result.status !== 'running') return result
      await delay(10)
    }
    assert.fail('job did not settle')
  }
  return { store, run, jobs, start, finish, generate: args => finish(start(args)) }
}

test('default lesson previews the UI, saves three ungraded questions and reuses both artifacts on resume', async t => {
  const prompts = []
  const { generate, run, store } = setup(t, async prompt => {
    prompts.push(prompt)
    return prompts.length === 1 ? sample() : { lesson, source: '', questions: [] }
  })
  const first = await generate(fields)
  assert.equal(first.status, 'completed')
  const data = JSON.parse(prompts[0].split('LEARNER DATA: ').at(-1))
  assert.deepEqual(data.style, (await run('learning_plan', { goal: fields.goal })).style)
  assert.match(prompts[0], /exactly 3 fresh/)
  assert.match(prompts[0], /exactly 2 progressive hints/)
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE|cached mapping|function render/)
  const { courseId, fileId, quizId } = first
  const cues = await run('learning_plan', { courseId, compact: true, includeLesson: false })
  assert.deepEqual(cues.memory, { topics: [], current: 'Address translation' })
  assert.equal(cues.workflow.lesson, undefined)
  const before = store.read(courseId)
  assert.equal(before.session.revision, 1)
  const owner = { courseId, sessionId: before.session.sessionId }
  assert.equal((await run('workspace_file', { ...owner, fileId })).content, source)
  const quiz = await run('quiz_open', { quizId })
  assert.equal(quiz.questions.length, 3)
  assert.ok(quiz.questions.every(q => q.hintCount === 2 && !q.hints.length && !q.correct && !q.explanation))
  const resumed = await generate({ mode: 'lesson', courseId })
  assert.deepEqual(resumed, first)
  assert.equal(prompts.length, 1, 'continuation must not trigger a second model call')
  assert.deepEqual(await generate({ mode: 'lesson' }), first)
  assert.equal(prompts.length, 1)
  assert.deepEqual(store.read(courseId), before)
  assert.equal((await run('workspace_get', owner)).files.length, 1)
  assert.deepEqual((await run('quiz_list', { courseId })).quizzes.map(q => q.attempts), [0])
  assert.deepEqual((await run('review_queue', {})).items, [])
})

test('a named course uses the normal workbench lesson and resumes it without fetching materials', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected download') })
  const prompts = []
  const { run, generate } = setup(t, async prompt => {
    prompts.push(prompt)
    return { ...sample(), source: '' }
  })
  for (const goal of ['学习 CS336', '学习光学']) {
    const first = await generate({ goal, mode: 'lesson' })
    assert.equal(first.status, 'completed', first.message)
    assert.equal(first.lesson, lesson)
    assert.ok(first.quizId && !('installation' in first))
    const plan = await run('learning_plan', { goal })
    assert.deepEqual(plan.resume.sources, [])
    assert.equal(plan.workflow.lesson, lesson)
    assert.equal(plan.courseId, first.courseId)
    assert.deepEqual(await generate({ goal, mode: 'lesson' }), first)
  }
  assert.equal(prompts.length, 2)
  for (const prompt of prompts) assert.match(prompt, /multiple ## sections/)
  assert.equal(requests.mock.callCount(), 0)
})

test('a custom request in the selected course does not create, rename or advance a course', async t => {
  let prompt
  const { run, store, generate } = setup(t, async value => {
    prompt = value
    return { ...sample(), source: '' }
  })
  const courseId = 'os'
  const { sessionId } = await run('start', { courseId, goal: 'Systems' })
  await run('workspace_add', { courseId, sessionId, revision: 0, title: 'Private book', kind: 'paper', content: 'SECRET' })
  const before = store.read(courseId)
  const result = await generate({ ...fields, courseId })
  assert.equal(result.status, 'completed')
  assert.equal(result.courseId, courseId)
  assert.match(prompt, /Systems/)
  assert.match(prompt, /Translation/)
  assert.doesNotMatch(prompt, /SECRET|Private book/)
  assert.deepEqual(store.read(courseId), before)
  assert.equal((await run('list', {})).length, 1)
  assert.equal((await run('quiz_list', { courseId })).quizzes[0].title, fields.goal)
})

test('auto off generates just the lesson while explicit quiz and interactive requests still work', async t => {
  const outputs = [{ lesson, source: '', questions: [] }, { ...sample(), source: '' }, { lesson, source, questions: [] }]
  const { run, generate } = setup(t, async () => outputs.shift())
  const { revision, style } = await run('learning_style', {})
  await run('learning_style_save', { revision, style: { ...style, auto: false, interactive: 'always' } })
  const first = await generate(fields)
  assert.equal(first.status, 'completed')
  const { courseId } = first
  assert.equal(first.quizId, undefined)
  assert.equal(first.fileId, undefined)
  assert.equal((await run('quiz_list', { courseId })).quizzes.length, 0)
  assert.ok((await generate({ mode: 'quiz', courseId })).quizId)
  assert.ok((await generate({ mode: 'interactive', courseId })).fileId)
  assert.equal((await run('open', { courseId })).revision, 1)
})

test('cancel aborts the request and discards late output before creating a course', async t => {
  const started = Promise.withResolvers()
  const late = Promise.withResolvers()
  const { start, finish, run, jobs } = setup(t, (_, signal) => {
    started.resolve(signal)
    return late.promise
  })
  const ticket = start(fields)
  assert.throws(() => start(fields), { code: 'busy' })
  const signal = await started.promise
  const stopped = jobs.handle('learning_cancel', ticket)
  assert.equal(stopped.status, 'failed')
  assert.equal(signal.aborted, true)
  late.resolve({ ...sample(), source: '' })
  await delay(0)
  assert.deepEqual(await finish(ticket), stopped)
  assert.deepEqual(await run('list', {}), [])
})

test('bad counts, choices, hints and invalid QuickJS frames are rejected before any save', async t => {
  let output
  const { run, generate, store } = setup(t, async () => output)
  for (const [name, change] of [
    ['missing lesson', o => { o.lesson = ' ' }],
    ['wrong count', o => o.questions.pop()],
    ['duplicate prompt', o => { o.questions[1].prompt = ' ' + o.questions[0].prompt }],
    ['out of range', o => { o.questions[0].answer = 3 }],
    ['too few options', o => o.questions[0].options.pop()],
    ['too few hints', o => o.questions[0].hints.pop()],
    ['answer label', o => { o.questions[0].hints[0] = '正确答案是第一项' }],
    ['answer text', o => { o.questions[0].hints[0] = ' cached mapping ' }],
    ['solution', o => { o.questions[0].hints[1] = o.questions[0].explanation }],
    ['invalid preview', o => { o.source = 'function render(){return {state:{},blocks:[]}}' }],
  ]) {
    output = { ...sample(), source: '' }
    change(output)
    const result = await generate(fields)
    assert.equal(result.status, 'failed', name)
    assert.doesNotMatch(result.message, /PRIVATE|cached mapping|render/)
    assert.deepEqual(await run('list', {}), [], name)
    assert.equal(store.readResource('quizzes'), null)
  }
})

test('a course revision change during generation prevents stale writes', async t => {
  const courseId = 'os'
  const { run, generate } = setup(t, async () => {
    const { revision, sessionId } = await run('open', { courseId })
    await run('step', { courseId, sessionId, revision, action: 'hint' })
    return { ...sample(), source: '' }
  })
  await run('start', { courseId, goal: 'OS' })
  assert.equal((await generate({ courseId, mode: 'lesson' })).status, 'failed')
  assert.equal((await run('quiz_list', { courseId })).quizzes.length, 0)
})

test('review targets a missed topic with a new family and resumes that set without regeneration', async t => {
  const prompts = []
  let output = { ...sample(), source: '' }
  const { generate, run } = setup(t, async prompt => { prompts.push(prompt); return output })
  const { courseId, quizId } = await generate(fields)
  const { revision } = await run('quiz_open', { quizId })
  await run('quiz_submit', { quizId, revision, answers: [[1], [1], [1]], assisted: false })
  const args = { mode: 'lesson', courseId }
  assert.equal((await generate(args)).status, 'failed', 'reject a recycled family')
  const { focus } = JSON.parse(prompts[1].split('LEARNER DATA: ').at(-1))
  assert.equal(focus.topic, 'os.vm')
  assert.equal(focus.role, 'near')
  assert.ok(focus.priorFamilies.includes('vm-1'))
  assert.doesNotMatch(prompts[1], /cached mapping|PRIVATE|A cache holds/)
  for (const q of output.questions) {
    q.familyId = 'new-' + q.familyId
    q.prompt = 'Compare two cases: ' + q.prompt
  }
  output.lesson = 'Contrast two address translations. What can be reused?'
  const prepared = await generate(args)
  assert.equal(prepared.status, 'completed')
  assert.notEqual(prepared.quizId, quizId)
  const review = await run('quiz_open', { quizId: prepared.quizId })
  assert.ok(review.questions.every(q => q.role === 'near' && q.knowledgeId === 'os.vm'))
  assert.deepEqual(await generate(args), prepared)
  assert.equal(prompts.length, 3)
})

test('a submission while preparing a new topic invalidates the outgoing generation', async t => {
  let before
  const { generate, run } = setup(t, async () => {
    if (before) {
      const { revision } = await run('quiz_open', { quizId: before.quizId })
      await run('quiz_submit', { quizId: before.quizId, revision, answers: [[1],[1],[1]], assisted: false })
    }
    return { ...sample(), source: '' }
  })
  before = await generate(fields)
  const { courseId } = before
  const stale = await generate({ courseId, mode: 'lesson', goal: 'Additional lesson' })
  assert.equal(stale.status, 'failed')
  assert.match(stale.message, /变化/)
  assert.equal((await run('quiz_list', { courseId })).quizzes.length, 1)
  assert.equal((await run('learning_plan', { courseId })).workflow.stage, 'review')
})

test('an unattempted deck or selected interactive activity alone resumes without model calls', async t => {
  let calls = 0
  const { run, generate } = setup(t, async () => { calls++; return sample() })
  const courseId = 'standalone'
  const { sessionId } = await run('start', { courseId, goal: 'Translation' })
  const { style } = await run('learning_style', {})
  await run('learning_style_save', { revision: 0, style: { ...style, interactive: 'always' } })
  const { fileId } = await run('workspace_ui', { courseId, sessionId, revision: 0, title: 'Demo', source })
  const resume = () => generate({ courseId, mode: 'lesson' })
  assert.equal((await resume()).fileId, fileId)
  const quizId = 'pending'
  const { answer, ...q } = question(1)
  await run('quiz_save', { courseId, quizId, title: 'Pending', questions: [{ ...q, type: 'single', correct: [answer] }] })
  assert.equal((await resume()).quizId, quizId)
  assert.equal(calls, 0)
})

test('automatic exam generation validates the open case before any writes and restores it with the lesson', async t => {
  const worksheet = ['contrast', 'trace', 'boundary', 'chain', 'perturb', 'cost', 'design']
    .map(role => ({ role, skill: role, prompt: role + ' this outcome' }))
  const args = { mode: 'lesson', goal: 'Prepare for the networks exam' }
  let valid = false
  const { generate, run } = setup(t, async prompt => {
    assert.match(prompt, /exactly 7 open tasks/)
    return { ...sample(), worksheet: valid ? worksheet : worksheet.map(row => ({ ...row, skill: 'same' })) }
  })
  assert.equal((await generate(args)).status, 'failed')
  assert.deepEqual(await run('dashboard', {}), [])
  valid = true
  const result = await generate(args)
  assert.equal(result.status, 'completed')
  const plan = await run('learning_plan', { courseId: result.courseId })
  assert.deepEqual(plan.workflow.worksheet, worksheet.map(({ role, ...task }) => task))
  assert.equal(plan.evidence.independent.total, 0)
})
