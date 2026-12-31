import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { createLearningJobs } from '../src/learning-generator.js'
import { createRouteJobs } from '../src/route-jobs.js'

const cite = (source, line) => ({ source, startLine: line, endLine: line })
const unit = { id: 'u1', title: 'Memory', objective: 'Compare the mappings', check: 'Explain one change',
  prerequisites: [], sources: [cite(1, 2), cite(2, 1)] }
const example = { units: [unit, { ...unit, id: 'u2', title: 'Implement', prerequisites: ['u1'], sources: [cite(3, 1)] }] }

async function setup(t, generator) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-route-job-'))
  const run = createTeacher(createDesktopStore(root))
  const courseId = 'system'
  const { sessionId } = await run('start', { courseId, goal: 'Memory' })
  const owner = { courseId, sessionId }
  const refs = []
  for (const [kind, content] of [['slides', 'intro only\r\ncache line\r\noutside'], ['paper', 'timing study'],
    ['code', 'function translate() {}'], ['text', 'PRIVATE']]) {
    const { item } = await run('library_save', { title: kind, kind, content, origin: 'PRIVATE URL' })
    const ref = { id: item.id, digest: item.versions[0].digest }
    await run('library_link', { ...owner, ...ref, linked: true })
    refs.push(ref)
  }
  const args = { ...owner, sources: refs.slice(0, 3) }
  const jobs = createRouteJobs(run, generator)
  t.after(() => { jobs.close(); rmSync(root, { recursive: true, force: true }) })
  const start = () => jobs.handle('route_start', { ...args, consent: true })
  return { run, args, owner, jobs, start, generate: () => finish(jobs, 'route', start()) }
}

async function finish(jobs, name, ticket) {
  for (let i = 0; i < 500; i++) {
    const result = jobs.handle(name + '_status', ticket)
    if (result.status !== 'running') return result
    await delay(10)
  }
  assert.fail('generation timeout')
}

test('scoped analysis considers course evidence, persists real editions and reuses manual changes', async t => {
  const prompts = []
  const { run, generate, owner, args, jobs } = await setup(t, async prompt => { prompts.push(prompt); return example })
  assert.throws(() => jobs.handle('route_start', args), { code: 'invalid' })
  const quizId = 'pretest'
  const { revision } = await run('quiz_save', { courseId: owner.courseId, quizId, title: 'PRIVATE', questions: [{
    type: 'single', prompt: 'PRIVATE', knowledgeId: 'cache', familyId: 'pre',
    options: ['one', 'two'], correct: [0], explanation: 'PRIVATE' }] })
  await run('quiz_submit', { quizId, revision, answers: [[1]], assisted: false })
  const { route } = await generate()
  const prompt = prompts[0]
  assert.match(prompt, /"recentMiss":true/)
  for (const text of ['cache line', 'timing study', 'function translate']) assert.ok(prompt.includes(text))
  assert.ok(!prompt.includes(owner.sessionId))
  assert.doesNotMatch(prompt, /PRIVATE|digest/)
  assert.equal(route.units[0].sources[0].digest, args.sources[0].digest)
  const units = example.units.map(u => ({ ...u, title: u.title + ' edited',
    sources: u.sources.map(({ source, ...range }) => ({ ...args.sources[source - 1], ...range })) }))
  const edited = await run('route_save', { ...owner, revision: 1, units })
  assert.deepEqual((await generate()).route, edited)
  assert.equal(prompts.length, 1)
})

test('invalid model ranges and sources cannot publish, cancellation discards late completion', async t => {
  const delayed = Promise.withResolvers(), started = Promise.withResolvers()
  const queue = [cite(4, 1), cite(2, 9), cite(1, 0)]
  const { run, owner, generate, jobs, start } = await setup(t, async () => {
    if (queue.length) return { units: [{ ...unit, sources: [queue.shift()] }] }
    started.resolve()
    return delayed.promise
  })
  for (let i = 0; i < 3; i++) assert.equal((await generate()).status, 'failed')
  const ticket = start()
  await started.promise
  jobs.handle('route_cancel', ticket)
  delayed.resolve(example)
  await delay(10)
  assert.equal((await run('route_open', owner)).revision, 0)
})

test('a manual edit while analysis is running wins', async t => {
  const delayed = Promise.withResolvers(), started = Promise.withResolvers()
  const { run, owner, args, generate } = await setup(t, async () => { started.resolve(); return delayed.promise })
  const pending = generate()
  await started.promise
  const manual = await run('route_save', { ...owner, revision: 0, units: [
    { ...unit, title: 'Manual', sources: [{ ...args.sources[0], startLine: 1, endLine: 2 }] }] })
  delayed.resolve(example)
  assert.equal((await pending).status, 'failed')
  assert.deepEqual(await run('route_open', owner), manual)
})

test('learning a unit transmits only its cited excerpts and resumes without re-generation', async t => {
  const { run, owner, generate } = await setup(t, async () => example)
  const { route } = await generate()
  const prompts = []
  const jobs = createLearningJobs(run, async prompt => {
    prompts.push(prompt)
    return { source: '', questions: [], lesson: 'lesson ' + prompts.length }
  })
  t.after(() => jobs.close())
  const preferences = await run('learning_style', {})
  await run('learning_style_save', { revision: 0, style: { ...preferences.style, auto: false } })
  const learn = (id, revision = route.revision) => finish(jobs, 'learning', jobs.handle('learning_generate',
    { courseId: owner.courseId, mode: 'lesson', routeUnit: { id, revision, sessionId: owner.sessionId } }))
  assert.equal((await learn('u1', 2)).status, 'failed')
  assert.equal((await learn('u1')).lesson, 'lesson 1')
  assert.equal((await learn('u1')).lesson, 'lesson 1')
  assert.match(prompts[0], /cache line/)
  assert.match(prompts[0], /timing study/)
  assert.doesNotMatch(prompts[0], /outside|intro only|function translate|PRIVATE/)
  assert.equal((await learn('u2')).lesson, 'lesson 2')
  assert.match(prompts[1], /function translate/)
  assert.doesNotMatch(prompts[1], /cache line|timing study/)
  assert.equal(prompts.length, 2)
  const plan = await run('learning_plan', {})
  assert.equal(plan.route.activeUnitId, 'u2')
  assert.equal(plan.resume.sources[0].title, 'code')
})
