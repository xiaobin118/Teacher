import assert from 'node:assert/strict'
import test from 'node:test'
import { focusPassage } from '../src/core/passage.js'

function focus(text, query, budget) {
  const source = { text, line: 17, start: 211, end: 211 + text.length }
  const result = focusPassage(Object.freeze(source), query, budget)
  assert.ok(result.text.trim() && result.text.length <= budget)
  assert.ok(result.text.isWellFormed())
  assert.equal(result.text, text.slice(result.start - source.start, result.end - source.start))
  assert.equal(result.line, 16 + text.slice(0, result.start - source.start).split(/\r\n?|\n/).length)
  return result.text
}

test('restore a short parent with its heading but exclude a different section', () => {
  const section = '## 页表\r\n\r\n先查快表。TLB 未命中时查询页表。页面仍可能驻留。'
  const text = '前文。'.repeat(120) + '\r' + section + '\r\n# 后记\n附录'
  assert.equal(focus(text, 'tlb', 60), section)
})

test('a heading above a long paragraph keeps the definition and respects the next section', () => {
  const definition = '# FIFO\nFIFO 淘汰最早进入的页面。'
  const text = definition + '加入队列的顺序不会改变。'.repeat(80) + '\n# LRU\n后记'
  const excerpt = focus(text, 'FIFO', 500)
  assert.ok(excerpt.startsWith(definition))
  assert.ok(!excerpt.includes('后记'))
  assert.ok(excerpt.endsWith('。'))
})

test('a long Chinese paragraph retains neighboring sentences around the strongest evidence', () => {
  const center = '先做预测。梯度累积需要多轮反向传播。再观察。'
  const text = '梯度下降。'.repeat(120) + center + '累积误差。'.repeat(110)
  assert.equal(focus(text, '梯度累积', center.length), center)
})

test('a code line keeps punctuation and indentation with literal source offsets', () => {
  const line = '    if (page_fault) { retry(); }'
  const text = ['~~~c', '    /* a source comment. another sentence. */', line,
    '    // illustration of unrelated details', '~~~'].join('\r\n')
  assert.equal(focus(text, 'page_fault', line.length), line)
})

test('one CRLF keeps the lines in the same parent, and a blank line separates them', () => {
  const paragraph = '给定一组参数，\r\n执行梯度更新。\r\n记录结果。'
  assert.equal(focus('前文'.repeat(60) + '\r\n  \r\n' + paragraph + '\n\n后文', '梯度', 35), paragraph)
})

test('a grapheme cut cannot leave context without the matched term', () => {
  const text = '开头。 证据́́́́́ 后文'
  const hit = { text, start: 0, end: text.length, line: 1 }
  assert.equal(focusPassage(hit, '证据', 3), undefined)
})

test('forced cuts preserve grapheme boundaries and original full-width spelling', () => {
  const text = '序言\n\n' + '👩🏿‍💻'.repeat(20) + 'Ｃ＋＋' + '字́'.repeat(70)
  for (const n of [3, 6, 12, 15, 57]) {
    const excerpt = focus(text, 'c++', n)
    assert.match(excerpt, /^(?:👩🏿‍💻)*Ｃ＋＋(?:字́)*$/u)
  }
  assert.ok(focus('文'.repeat(400) + '𠀀学' + '证'.repeat(100), '𠀀学', 5).includes('𠀀学'))
})

test('unanchored or impossible cuts return no passage and short semantic evidence survives', () => {
  const hit = { text: 'Hello cache', line: 1, start: 0, end: 11 }
  const semantic = { ...hit, semantic: true }
  assert.deepEqual(focusPassage(semantic, 'other', 11), semantic)
  assert.equal(focusPassage(semantic, 'cache', 10), undefined)
  for (const budget of [0, 2, NaN]) assert.equal(focusPassage(hit, 'cache', budget), undefined)
  assert.equal(focusPassage(hit, 'unrelated', 7), undefined)
  assert.equal(focusPassage({ ...hit, text: ' ' }, '', 5), undefined)
})
