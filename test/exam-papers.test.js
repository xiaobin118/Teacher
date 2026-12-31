import assert from 'node:assert/strict'
import test from 'node:test'
import { examMatches, examPicks } from '../src/core/exam-papers.js'
import { researchCommands } from '../src/research-service.js'

test('specific topics select distinct, page-addressable original problems across courses', () => {
  const keys = ['缺页', '文件系统', '线程迁移', '页表', '丢失唤醒', '惰性分配', 'copy-on-write',
    'least squares', '特征值', '对角化', '零空间']
  const urls = keys.map(key => {
    const picks = examPicks(key)
    assert.ok(picks.length >= 1 && picks.length <= 3)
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

test('the full catalogue exposes unique references and keeps the compact result bounded', () => {
  const all = examMatches('')
  assert.ok(all.length >= 24)
  assert.equal(new Set(all.map(item => item.url)).size, all.length)
  assert.deepEqual(examMatches('  '), all)
  assert.deepEqual(examPicks(''), [])
  for (const item of all) {
    const { title, url } = researchCommands.research_record.shape.candidates.element.parse(item)
    const [, start] = title.match(/第(\d+)(?:–\d+)?页/)
    assert.equal(new URL(url).hash, '#page=' + start)
  }
  for (const topic of ['页表', '操作系统', '线代', '并发', 'Virtual memory', 'xv6']) {
    const full = examMatches(topic)
    assert.ok(full.length > 3)
    assert.deepEqual(examPicks(topic), full.slice(0, 3))
  }
  assert.deepEqual(examMatches('操作系统 死锁'), [])
  assert.deepEqual(examMatches('陷入困境'), [])
  assert.deepEqual(examMatches('COW-fork'), examMatches('写时复制'))
  assert.deepEqual(examMatches('期末真题'), [])
  assert.ok(examMatches('xv6').every(item => !item.reason.includes('EXT3')))
})

test('same-skill variants open different papers at their shared scenario or diagram', () => {
  for (const [topic, alias, pages] of [
    ['写时复制', 'COW', ['q19_1.pdf#page=12', 'q24-1.pdf#page=12', 'q25-1.pdf#page=8']],
    ['页表', 'page tables', ['q19_1.pdf#page=3', 'q25-1.pdf#page=4', 'q24-1.pdf#page=5', 'q24-1.pdf#page=4']],
    ['管道', 'pipes', ['q24-1.pdf#page=2', 'q25-1.pdf#page=2']],
    ['文件系统', 'file systems', ['q19_2.pdf#page=2', 'q25-2.pdf#page=8', 'q25-2.pdf#page=9']],
    ['自旋锁', 'spinlocks', ['q19_2.pdf#page=4', 'q24-1.pdf#page=11']],
    ['中断', 'interrupts', ['q24-1.pdf#page=7', 'q25-1.pdf#page=6']],
  ]) {
    const variants = examMatches(topic)
    assert.deepEqual(variants, examMatches(alias))
    assert.deepEqual(variants.map(item => item.url.split('/').at(-1)), pages)
  }
  assert.match(examMatches('上下文切换')[0].url, /q24-1\.pdf#page=9$/)
})
