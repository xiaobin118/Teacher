import test from 'node:test'
import assert from 'node:assert/strict'
import { courseContext, pageContext, searchQuery } from '../src/core/reader-context.js'

test('long PDF prose without blank lines keeps the surrounding sentences and exact line range', () => {
  const before = '在一台机器上运行测量。\n'.repeat(73)
  const target = '先观察输入。\n循环依赖是死锁的必要条件之一。\n再尝试构造反例。'
  const text = before + target + '下一步要收集新的数据。'.repeat(92)
  const { page } = pageContext({ pageLine: 24, text }, '循环依赖')
  assert.ok(page.text.includes(target))
  assert.ok(text.includes(page.text))
  assert.ok(page.text.length < text.length / 2)
  assert.equal(page.line, 24 + text.slice(0, text.indexOf(page.text)).split('\n').length - 1)
  assert.equal(page.endLine, page.line + page.text.trimEnd().split('\n').length - 1)
})

test('a cross-block selection and fenced code stay intact, including astral Unicode', () => {
  const chunks = ['前文'.repeat(40), '第一段。', '图表📖', '公式', '解释', '后文'.repeat(40)]
  const text = chunks.join('\n\n')
  const quote = chunks.slice(1, 5).join('\n\n')
  const focused = pageContext({ text }, '这里', quote)
  assert.ok(focused.page.text.includes(quote))
  const code = '~~~js\n' + text + '\n~~~'
  assert.equal(pageContext({ text: code }, '图表').page.text, code)
  assert.equal(searchQuery('a'.repeat(159) + '📖'), 'a'.repeat(159))
})

test('additional course evidence is bounded, centered, never overlaps or duplicates page text', () => {
  const unit = { pageStart: 200, text: '本页例子。' }
  const text = '📖'.repeat(510) + '\nFIFO 先进先出。' + '📖'.repeat(140)
  const more = { start: 800, end: 800 + text.length, line: 90, text }
  const related = courseContext(unit, [
    { start: 204, end: 212, text: '本页末尾' },
    { start: 300, end: 305, text: unit.text }, more,
  ], 'FIFO')
  assert.ok(related.text.isWellFormed())
  assert.ok(related.text.length <= 1000)
  assert.ok(related.text.includes('FIFO 先进先出。'))
  assert.equal(related.line, 90)
  assert.equal(related.endLine, 91)
})
