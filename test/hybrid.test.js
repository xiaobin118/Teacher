import test from 'node:test'
import assert from 'node:assert/strict'
import { indexText, retrieve } from '../src/core/retrieval.js'
import { hybridRetrieve } from '../src/core/hybrid.js'
import { courseContext } from '../src/core/reader-context.js'

const content = [
  '# Address translation\nTLB virtual address mapping translation cache.',
  '# Lookup\nCache lookup virtual address translation mapping.',
  '# Data\nFiltering documents for a clean data set.',
  '# Optimization\nStep size for model training.',
  '# Tradeoffs\nMemory management virtual address mapping cache.',
  '# Bias\nSample filtering documents and noise.',
].join('\n\n')
const index = indexText(content)

test('local semantic ranking finds a related passage without the literal term', () => {
  const exact = retrieve(content, index, 'TLB')
  assert.equal(exact.length, 1)
  const hits = hybridRetrieve(content, index, 'TLB')
  assert.deepEqual(hits[0], exact[0])
  assert.ok(hits[1].semantic)
  assert.match(hits[1].text, /mapping/)
  assert.doesNotMatch(hits[1].text, /TLB/)
  const related = courseContext({ pageStart: 0, text: exact[0].text }, hits, 'TLB')
  assert.equal(related.semantic, true)
  assert.equal(related.text, hits[1].text)
  for (const hit of hits) {
    assert.equal(content.slice(hit.start, hit.end), hit.text)
    assert.equal(content.slice(0, hit.start).split('\n').length, hit.line)
    assert.doesNotMatch(hit.text, /filtering|training/i)
  }
})

test('hybrid lookup preserves abstention, limits, Unicode and exact matches', () => {
  assert.deepEqual(hybridRetrieve(content, index, 'unseenterm'), [])
  const short = hybridRetrieve(content, index, 'TLB', { limit: 2, maxChars: 84 })
  assert.ok(short.length <= 2)
  assert.ok(short.reduce((sum, hit) => sum + hit.text.length, 0) <= 84)
  const small = '# 课程\n📚 分词器与 BPE'
  assert.deepEqual(hybridRetrieve(small, indexText(small), 'BPE'), retrieve(small, indexText(small), 'BPE'))
})

test('the budget for an indirect excerpt keeps the actual bridge terms near the end', () => {
  const book = content.replace('# Lookup\n', '# Lookup\n' + 'banana '.repeat(150))
  const hits = hybridRetrieve(book, indexText(book), 'TLB')
  const related = courseContext({ pageStart: 0, text: hits[0].text }, hits, 'TLB')
  assert.ok(related.semantic)
  assert.ok(related.text.length <= 1000)
  assert.match(related.text, /mapping/)
  assert.ok(book.includes(related.text))
})

test('Chinese indirect evidence survives a late chapter in a long course', () => {
  const chapters = Array.from({ length: 140 }, (_, i) => '# Lesson ' + i + '\n独立习题和复习计划')
  chapters.push('# 虚拟内存\n快表 缓存 虚拟地址 映射 页面 访问', '# 请求处理\n查找 缓存 虚拟地址 页面 访问 映射')
  const book = chapters.join('\n\n')
  const ranges = indexText(book)
  assert.ok(ranges.length > 96)
  const hits = hybridRetrieve(book, ranges, '快表')
  assert.equal(hits.length, 2)
  assert.match(hits[0].text, /快表/)
  assert.match(hits[1].text, /请求处理/)
  assert.equal(hits[1].semantic, true)
  assert.doesNotMatch(hits[1].text, /快表/)
})
