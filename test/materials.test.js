import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyMaterial, suggestUnits } from '../src/core/materials.js'

const repo = 'https://github.com/stanford-cs336/'
const trace = 'https://stanford-cs336.github.io/lectures/?trace=lecture_'
const units = [
  { id: 'first', title: 'Overview, tokenization [Percy]', links: [
    { label: 'lecture_01.py', url: trace + '01' },
    { label: 'code', url: repo + 'assignment1-basics/tree/main' },
  ] },
  { id: 'sixth', title: 'Kernels, Triton [Percy]', links: [
    { label: 'recording version', url: trace + '06_recording' },
    { label: 'preview', url: repo + 'assignment2-systems/blob/main/cs336_assignment2_systems.pdf' },
  ] },
  { id: 'tenth', title: 'Inference [Percy]', links: [{ label: 'lecture_10.py', url: trace + '10' }] },
]

test('CS336 resource roles take precedence over file type and repository host', () => {
  for (const unit of units) {
    for (const { label, url } of unit.links) {
      assert.equal(classifyMaterial(label, url), url.includes('assignment') ? 'assignment' : 'lecture')
    }
  }
  assert.equal(classifyMaterial('lecture 3.pdf', repo + 'lectures/blob/main/lecture_03.pdf'), 'lecture')
  assert.equal(classifyMaterial('Optional Part 2', repo + 'assignment5-alignment/blob/main/safety.pdf'), 'assignment')
})

test('classifies bilingual labels and public hosts without guessing from PDF or arbitrary query text', () => {
  for (const [kind, label, url] of [
    ['paper', 'Required reading', 'https://arxiv.org/abs/1706.03762'],
    ['paper', '论文'], ['lecture', '第七讲'], ['lecture', 'slides'],
    ['code', '参考代码'], ['code', 'repo', repo + 'examples'], ['code', 'demo.ipynb'],
    ['assignment', '作业二'], ['assignment', 'HW03'], ['reading', '拓展阅读'], ['reading', 'Textbook'],
    ['other', 'PDF', 'https://arxiv.org.example/doc.pdf?next=assignment2'],
    ['other', 'link', 'javascript:lecture_04'], ['other', 'link', 'https://user:pass@github.com/a'],
    ['other', undefined, 'bad url'],
  ]) assert.equal(classifyMaterial(label, url), kind, label)
})

const ids = (label, course = units) => suggestUnits(label, course).map(row => row.unitId)

test('matches explicit numbers across languages and filename separators, never by position', () => {
  assert.deepEqual(ids('cs336_assignment2_systems.pdf'), ['sixth'])
  assert.deepEqual(ids('作业一 解析'), ['first'])
  assert.deepEqual(ids('第６讲补充'), ['sixth'])
  assert.deepEqual(ids('Lecture 1 notes'), ['first'])
  assert.deepEqual(ids('LEC-10.pdf'), ['tenth'])
  assert.deepEqual(ids('Lecture 11 tokenization'), [])
  assert.deepEqual(ids('Lecture 2'), [])
  assert.deepEqual(ids('Lecture 1.2'), [])
  assert.deepEqual(ids('CS336 2026 1.pdf'), [])
  assert.deepEqual(ids('Chapter 12', [{ id: 'ch', title: '第十二章 哈希表' }]), ['ch'])
})

test('does not construct a reference from unrelated fields or private query text', () => {
  const course = [{ id: 'lecture_02', title: 'Lecture', links: [
    { label: '2', url: 'https://course.example/doc?next=lecture_02' },
    { label: 'notes', url: 'https://private@course.example/lecture_02' },
  ] }]
  assert.deepEqual(ids('第二讲', course), [])
})

test('uses topical evidence in titles and link labels, with short, reproducible explanations', () => {
  const course = [{ id: 'zh', title: '第一章 二分查找', links: [{ label: '边界条件', url: 'https://a.example/' }] }]
  assert.deepEqual(ids('二分查找讲义', course), ['zh'])
  assert.deepEqual(ids('边界条件分析', course), ['zh'])
  assert.match(suggestUnits('边界条件分析', course)[0].reason, /链接标题.*“边界条件”/)
  const [row] = suggestUnits('Tokenization.pdf', units)
  assert.deepEqual(Object.keys(row).sort(), ['reason', 'unitId'])
  assert.equal(row.unitId, 'first')
  assert.match(row.reason, /tokenization/i)
  for (const label of ['token', 'notes', 'lecture', 'code', 'overview', '补充资料', '']) {
    assert.deepEqual(ids(label), [])
  }
})

test('ranks stronger topic matches first and keeps course order for ties without mutating inputs', () => {
  const course = ['Data', 'Data', 'Data', 'Data', 'Data filtering'].map((title, i) => ({ title, id: 'u' + i }))
  const before = structuredClone(course)
  const result = suggestUnits('Data filtering', course)
  assert.deepEqual(result.map(row => row.unitId), ['u4', 'u0', 'u1'])
  assert.deepEqual(suggestUnits('Data filtering', course), result)
  assert.deepEqual(course, before)
})
