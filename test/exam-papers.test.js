import assert from 'node:assert/strict'
import test from 'node:test'
import { examPicks } from '../src/core/exam-papers.js'
import { researchCommands } from '../src/research-service.js'

test('specific topics select distinct, page-addressable original problems across courses', () => {
  const keys = ['缺页', '文件系统', '线程迁移', '页表', '丢失唤醒', '惰性分配', 'copy-on-write',
    'least squares', '特征值', '对角化', '零空间']
  const urls = keys.map(key => {
    const picks = examPicks(key)
    assert.equal(picks.length, 1)
    const { url, title } = researchCommands.research_record.shape.candidates.element.parse(picks[0])
    assert.match(url, /^https:\/\/.+\.mit\.edu\/.+\.pdf#page=\d+$/)
    assert.match(title, /第.+题（第.+页）/)
    return url
  })
  assert.equal(new Set(urls).size, keys.length)
  assert.deepEqual(examPicks('操作系统 COW'), examPicks('写时复制'))
  assert.deepEqual(examPicks('带我准备操作系统期末考试'), examPicks('Operating systems'))
  for (const key of ['理解虚拟内存', '线性代数', '操作系统', '并发', 'xv6']) assert.equal(examPicks(key).length, 3)
  for (const key of ['操作系统 死锁', '线性代数 行列式', 'cowboy', 'cost']) assert.deepEqual(examPicks(key), [])
})
