import test from 'node:test'
import assert from 'node:assert/strict'
import { indexText, retrieve } from '../src/core/retrieval.js'

const search = (source, query, options) => retrieve(source, indexText(source), query, options)

function assertQuote(source, row) {
  assert.ok(Number.isInteger(row.start) && Number.isInteger(row.end))
  assert.ok(row.start >= 0 && row.end > row.start && row.end <= source.length)
  assert.equal(row.text, source.slice(row.start, row.end))
  assert.ok(row.text.trim() && row.text.isWellFormed())
  assert.equal(row.line, source.slice(0, row.start).split(/\r\n?|\n/).length)
}

test('source ranges retain literal line endings, skip whitespace and respect headings', () => {
  const source = '\n # A\r\na😀\r\n\r\n第二章 进程\rB\r  2.1 Scheduling\nC\nChapter 3\nD  '
  const rows = indexText(source)
  assert.deepEqual(rows.map(row => row.line), [2, 5, 7, 9])
  const parts = rows.map(row => {
    assert.deepEqual(Object.keys(row), ['start', 'end', 'line'])
    const text = source.slice(row.start, row.end)
    assertQuote(source, { ...row, text })
    return text
  })
  assert.deepEqual(parts, ['# A\r\na😀', '第二章 进程\rB', '2.1 Scheduling\nC', 'Chapter 3\nD'])
})

test('paragraph breaks are preferred and forced splits preserve every code point', () => {
  const intro = 'a'.repeat(875)
  const body = 'x' + '😀'.repeat(2500)
  const source = intro + '\n\n' + body
  const index = indexText(source)
  assert.deepEqual(index[0], { start: 0, end: intro.length, line: 1 })
  const parts = index.slice(1).map(row => {
    const text = source.slice(row.start, row.end)
    assertQuote(source, { ...row, text })
    assert.ok(text.length <= 1400)
    return text
  })
  assert.equal(parts.join(''), body)
})

test('a term crossing a forced split remains searchable without overlapping quotations', () => {
  const source = '文'.repeat(999) + '梯度累积' + '末'.repeat(700)
  for (const query of ['梯度', '梯度累积']) {
    const rows = search(source, query, { maxChars: 80 })
    assert.equal(rows.length, 1)
    assert.ok(rows[0].text.includes(query))
    assertQuote(source, rows[0])
  }
})

test('rare terms, coverage and intact phrases beat repetition in either language', () => {
  const source = [
    '# Index\n' + 'cache '.repeat(160),
    '# Related\nA miss in a cache.',
    '# Example\nA cache miss loads the requested block.',
    '# Memory\nTLB 未命中之后查页表。',
    '# Storage\n缺页后从磁盘读取。',
    '# Comparison\nTLB 未命中不一定导致缺页。',
  ].join('\n')
  assert.equal(search(source, 'CACHE miss')[0].line, 5)
  assert.equal(search(source, 'how does a cache miss work?')[0].line, 5)
  assert.equal(search(source, '为什么TLB未命中不等于缺页？')[0].line, 11)
  assert.equal(search(source, '查页表')[0].line, 7)
  assert.equal(search(source, '磁')[0].line, 9)
  assert.equal(search('生物𠀀学原理', '𠀀学')[0].text, '生物𠀀学原理')
})

test('technical names and symbols retain distinctions and original spelling', () => {
  const source = '# C#\npage_failed\n# Ｃ＋＋\npage_fault\n# C\npage_faults\n# Math\n∇ and λ'
  for (const [query, line] of [['C#', 1], ['c++', 3], ['page_fault', 3], ['C', 5], ['λ', 7], ['∇', 7]]) {
    const rows = search(source, query)
    assert.deepEqual(rows.map(row => row.line), [line])
    assertQuote(source, rows[0])
  }
  assert.deepEqual(search(source, 'fault'), [])
  assert.deepEqual(search(source, 'page'), [])
})

test('stable ties follow source order and duplicate chunks consume no result slots', () => {
  const source = '# One\nTLB\n# One\n  tlb\n# Two\nTLB\n# Three\nTLB\n# Four\nTLB\n# More\nunrelated'
  const index = indexText(source)
  const before = structuredClone(index)
  const rows = retrieve(source, index, 'TLB')
  assert.deepEqual(rows.map(row => row.line), [1, 5, 7])
  assert.deepEqual(retrieve(source, index.toReversed(), 'TLB'), rows)
  assert.deepEqual(retrieve(source, index, 'TLB', { limit: 10 }).map(row => row.line), [1, 5, 7, 9])
  assert.deepEqual(index, before)
})

test('clipping centers the hit, counts all output units and recomputes line numbers', () => {
  const source = '# One\nTLB\n# Two\r\n' + '中文\r\n'.repeat(120) + '😀TLB😀' + '全文'.repeat(200)
  const rows = search(source, 'TLB', { maxChars: 14 })
  assert.deepEqual(rows.map(row => row.line), [1, 124])
  assert.equal(rows[1].text, 'TLB')
  for (const row of rows) assertQuote(source, row)
  assert.ok(rows.reduce((n, row) => n + row.text.length, 0) <= 14)
  assert.deepEqual(search(source, 'TLB', { maxChars: 2 }), [])
})

test('no text, empty questions, no matches and disabled budgets never add filler', () => {
  for (const source of ['', ' \r\n \t']) assert.deepEqual(indexText(source), [])
  for (const query of ['', '  ', '???', 'cache\ud83d', 'what is the semaphore?', '为什么没有匹配？']) {
    assert.deepEqual(search('What is the cache? 什么是缓存？', query), [])
  }
  for (const options of [{ limit: 0 }, { maxChars: 0 }, { limit: -1 }, { maxChars: NaN }]) {
    assert.deepEqual(search('TLB', 'TLB', options), [])
  }
})

test('three million characters of short headings yield a compact index and one rare match', () => {
  const source = '# Heading\n'.repeat(299990) + '最后一段包含 rare_locator 和 终章。'
  const index = indexText(source)
  assert.ok(index.length > 2000 && index.length < 10000)
  assert.ok(index.every(row => row.end - row.start <= 1400))
  const rows = retrieve(source, index, 'rare_locator', { maxChars: 60 })
  assert.equal(rows.length, 1)
  assert.match(rows[0].text, /rare_locator/)
  assertQuote(source, rows[0])
})
