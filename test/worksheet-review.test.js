import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { createWorksheetJobs } from '../src/worksheet-review.js'
import { examOutline } from '../src/core/diagnostic.js'

const courseId = 'os'
const worksheet = ['文件寿命', '块号', '缓存'].map(skill => ({ skill, prompt: '请推导' + skill }))
const items = ['unseen', 'gap', 'carried'].map((result, i) => ({ number: i + 1, result, comment: 'MODEL_PRIVATE' }))
async function setup(t, generate) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-sheet-'))
  const run = createTeacher(createDesktopStore(root))
  const jobs = createWorksheetJobs(run, generate)
  t.after(() => {
    jobs.close()
    rmSync(root, { recursive: true, force: true })
  })
  const { sessionId, revision } = await run('start', { courseId, goal: '文件系统期末考试' })
  const base = { courseId, sessionId, revision, point: '索引', lesson: '公开题面', worksheet }
  await run('learning_checkpoint', base)
  const args = { courseId, sessionId, revision: 1, answers: ['还没学过', 'LEARNER_PRIVATE', '推导'] }
  const plan = () => run('learning_plan', { courseId })
  const submit = async changes => {
    const ticket = jobs.handle('worksheet_review', { ...args, ...changes })
    for (let i = 0; i < 300; i++) {
      const result = jobs.handle('worksheet_status', ticket)
      if (result.status !== 'running') return result
      await delay(10)
    }
    assert.fail('review did not settle')
  }
  return { run, args, jobs, plan, submit, base, root }
}

test('exam depth is independent of the choice deck and retains distinct reasoning operations', () => {
  const style = { questions: 3, auto: true }
  const outline = examOutline(style)
  assert.deepEqual(outline.map(slot => slot.role), ['contrast', 'trace', 'boundary', 'chain', 'perturb', 'cost', 'design'])
  assert.equal(examOutline({ ...style, pace: 'slow' }).length, 5)
  const retest = ['a', 'b', 'c', 'd']
  const extended = examOutline(style, { retest })
  assert.equal(extended.length, 9)
  assert.deepEqual(extended.slice(0, 3).map(slot => slot.skill), retest.slice(0, 3))
  assert.equal(extended.at(-1).role, 'design')
  assert.deepEqual(examOutline({ ...style, auto: false }), [])
  assert.deepEqual(examOutline({ ...style, questions: 0 }), [])
})

test('explicit review sends only the active sheet and saves concept labels, never comments, text or grades', async t => {
  let calls = 0
  const { submit, plan, root, run } = await setup(t, async (prompt, signal, schema) => {
    calls++
    assert.match(prompt, /LEARNER_PRIVATE/)
    assert.doesNotMatch(prompt, /期末考试|sessionId/)
    assert.ok(schema.properties.items)
    return { items }
  })
  const result = await submit()
  assert.equal(result.status, 'completed')
  const next = await plan()
  assert.equal(next.guide.checkpointRevision, result.revision)
  assert.deepEqual(next.guide.teaching.diagnosis.retest, ['块号'])
  assert.equal(next.guide.teaching.outline[0].skill, '块号')
  assert.equal(next.guide.teaching.suggestedItems, 8)
  assert.equal(next.workflow.worksheet, undefined)
  assert.equal(next.evidence.independent.total, 0)
  assert.deepEqual((await run('review_queue', {})).items, [])
  assert.equal((await submit()).status, 'failed')
  assert.equal(calls, 1)
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.doesNotMatch(readFileSync(join(file.parentPath, file.name), 'utf8'), /MODEL_PRIVATE|LEARNER_PRIVATE/)
  }
})

test('partial review preserves dependent prompts and forces blanks to skipped even if the model invents results', async t => {
  const { submit, plan } = await setup(t, async () => ({ items }))
  assert.equal((await submit({ answers: ['还没学过', '', ''] })).status, 'completed')
  const next = await plan()
  assert.deepEqual(next.workflow.worksheet, worksheet)
  assert.deepEqual(next.guide.teaching.diagnosis.items.map(row => row.result), ['unseen', 'skipped', 'skipped'])
  assert.deepEqual(next.guide.teaching.diagnosis.retest, [])
})

test('mismatched responses and changes during inference cannot update another worksheet', async t => {
  let calls = 0
  const { args, base, jobs, plan, run, submit } = await setup(t, async () => {
    calls++
    if (calls === 1) return { items: items.toReversed() }
    await run('learning_checkpoint', { ...base, lesson: '新题面' })
    return { items }
  })
  assert.throws(() => jobs.handle('worksheet_review', { ...args, answers: ['  '] }), { code: 'invalid' })
  assert.equal((await submit({ sessionId: 'another-session' })).status, 'failed')
  assert.equal((await submit({ answers: ['only one'] })).status, 'failed')
  assert.equal(calls, 0)
  assert.equal((await submit()).status, 'failed')
  assert.equal((await submit()).status, 'failed')
  assert.equal((await plan()).workflow.lesson, '新题面')
  assert.equal((await plan()).guide.teaching.diagnosis, undefined)
})

test('review uses the full supplied problem, and refuses to judge a linked paper from metadata', async t => {
  const prompts = []
  const { run, base, submit, plan } = await setup(t, async prompt => {
    prompts.push(prompt)
    return { items: [{ number: 1, result: 'gap', comment: '检查约束。' }] }
  })
  const { ids } = await run('exam_save', { items: [{ prompt: 'FULL_PROBLEM' }, { prompt: 'UNRELATED' }] })
  const assign = paperId => run('learning_checkpoint', { ...base,
    worksheet: [{ skill: '页表', prompt: '写出推导。', paperId }] })
  await assign(ids[0])
  assert.equal((await submit({ revision: 2, answers: ['attempt'] })).status, 'completed')
  assert.match(prompts[0], /FULL_PROBLEM/)
  assert.doesNotMatch(prompts[0], /UNRELATED/)
  assert.deepEqual((await plan()).guide.teaching.diagnosis.retest, ['页表'])
  const { rows } = await run('research_plan', { sources: [], purpose: 'exam', topics: ['页表'], allowWeb: true })
  await assign(rows[0].picks[0].paperId)
  assert.equal((await submit({ revision: 4, answers: ['attempt'] })).status, 'failed')
  assert.equal(prompts.length, 1)
})
