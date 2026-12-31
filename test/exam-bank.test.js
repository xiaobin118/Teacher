import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'

function setup(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-bank-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const restart = () => createTeacher(createDesktopStore(dir))
  return { run: restart(), restart }
}

const topic = '写时复制'
const find = { sources: [], topics: [topic], purpose: 'exam', personal: true }
const paper = { url: 'https://example.org/final.pdf#page=4', title: 'OS 2025',
  question: 'Q4', topics: [topic], summary: '判断并发下的内存回收是否安全' }

test('atomic and revision-checked import preserves distinct questions on one page and rejects stale deletion', async t => {
  const { run, restart } = setup(t)
  const save = (revision, ...items) => run('exam_save', { revision, items })
  assert.deepEqual(await run('exam_list', {}), { revision: 0, items: [] })
  const items = [paper, { ...paper, question: 'Q5' }]
  const saved = await save(0, ...items, paper)
  assert.equal(saved.added, 2)
  assert.deepEqual(saved.items, items)
  assert.equal((await save(1, paper)).revision, 1)
  await assert.rejects(save(1, { prompt: 'other' }, { ...paper, url: 'https://example.org/final.pdf#page=6' }), { code: 'conflict' })
  await assert.rejects(save(0, paper), { code: 'conflict' })
  for (const url of ['https://localhost/1', 'http://example.org', 'https://example.org/?token=abc']) {
    await assert.rejects(save(1, { ...paper, url }), { code: 'invalid' })
  }
  assert.deepEqual((await restart()('exam_list', {})).items, items)
  const remove = { revision: 1, url: paper.url, question: 'Q4' }
  assert.equal((await run('exam_remove', remove)).items.length, 1)
  await assert.rejects(run('exam_remove', remove), { code: 'conflict' })
  await assert.rejects(run('exam_remove', { ...remove, revision: 2 }), { code: 'not_found' })
})

test('learner prompts keep indentation, merge tags, and never appear in ordinary reading or public-only plans', async t => {
  const { run, restart } = setup(t)
  const prompt = 'PRIVATE\n  return X'
  const first = await run('exam_save', { items: [{ prompt: prompt.replace('\n', '\r\n') }] })
  const duplicate = await run('exam_save', { items: [{ prompt, topics: [topic] }] })
  assert.deepEqual(duplicate.ids, first.ids)
  assert.equal(duplicate.added, 0)
  assert.equal(duplicate.revision, 2)
  assert.equal((await run('exam_save', { items: [{ prompt }] })).revision, 2)
  await assert.rejects(run('exam_save', { items: [{ prompt, answer: 'do not save' }] }), { code: 'invalid' })
  await assert.rejects(run('exam_save', { items: [{ prompt: ' ' }] }), { code: 'invalid' })
  const paperId = first.ids[0]
  assert.equal((await restart()('exam_open', { paperId })).prompt, prompt)
  const search = async args => (await run('research_plan', args)).rows[0]
  assert.equal((await search(find)).picks[0].prompt, prompt)
  assert.equal((await search({ ...find, topics: ['return'] })).total, 1)
  assert.equal((await search({ ...find, allowWeb: true, offset: 3 })).picks.length, 1)
  assert.doesNotMatch(JSON.stringify(await search({ ...find, personal: false, allowWeb: true })), /PRIVATE/)
  assert.equal((await search({ sources: [], topics: [topic] })).picks, undefined)
  await run('exam_remove', { revision: 2, prompt })
  await assert.rejects(run('exam_open', { paperId }), { code: 'not_found' })
  assert.deepEqual(await run('list', {}), [])
})

test('course practice reuses the exact prompt, protects outstanding work and ranks new contexts first', async t => {
  const { run, restart } = setup(t)
  const courseId = 'systems'
  const { sessionId, revision } = await run('start', { courseId, goal: '操作系统期末' })
  const items = ['A', 'B'].map(prompt => ({ prompt, topics: [topic] }))
  const { ids } = await run('exam_save', { items })
  const practice = paperId => run('exam_practice', { courseId, sessionId, revision, paperId })
  assert.ok((await practice(ids[0])).saved)
  assert.equal((await practice(ids[0])).saved, false)
  await assert.rejects(practice(ids[1]), { code: 'conflict' })
  const plan = await restart()('learning_plan', { courseId })
  assert.equal(plan.workflow.papers[0].prompt, 'A')
  assert.equal(plan.workflow.worksheet[0].skill, topic)
  const recall = await run('learning_plan', { courseId, compact: true, includeLesson: false })
  assert.equal(recall.workflow.papers, undefined)
  const { rows: [row] } = await run('research_plan', { ...find, courseId })
  assert.deepEqual(row.picks.map(p => p.paperId), ids.toReversed())
  assert.ok(row.picks[1].seen)
  assert.equal((await run('research_plan', find)).rows[0].picks[0].seen, undefined)
  await run('exam_remove', { revision: 1, prompt: 'A' })
  assert.equal((await run('learning_plan', { courseId })).workflow.papers[0], null)
  assert.ok((await practice(ids[1])).saved)
  assert.deepEqual((await run('quiz_list', { courseId })).quizzes, [])
})
