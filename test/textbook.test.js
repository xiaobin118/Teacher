import test from 'node:test'
import assert from 'node:assert/strict'
import { compileTextbook } from '../src/core/textbook.js'

const spans = result => result.units.map(({ title, line, endLine, level }) => [title, line, endLine, level])

test('Markdown headings keep source depth, repeated titles and inclusive line positions', () => {
  const content = '\uFEFFBook\r\n====\r\n# 第一章 基础 ##\rBody.\u2028Basics\u2029-----\n###### Details\n## Basics\n'
  const result = compileTextbook(content, 'Book')
  assert.deepEqual(spans(result), [
    ['Book', 1, 2, 1], ['第一章 基础', 3, 4, 1], ['Basics', 5, 6, 2],
    ['Details', 7, 7, 6], ['Basics', 8, 9, 2],
  ])
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(compileTextbook(content, 'Book'), result)
})

test('plain Chinese, English and numbered headings keep their numbering and source order', () => {
  const content = [
    '第一章内存', '第一章介绍内存。', '第 2 节 分页', '1.2.3 Cache', '1. Read the prompt.',
    'CHAPTER II: Processes', 'Chapter 2 describes processes.', 'Section 2.1 Scheduling',
    '3. Concurrency', '3.1 Locks', '3.1.2.3.4.5.6 Details', '第３章　补充',
  ].join('\n')
  const result = compileTextbook(content)
  assert.deepEqual(spans(result), [
    ['第一章内存', 1, 2, 1], ['第 2 节 分页', 3, 3, 2], ['1.2.3 Cache', 4, 5, 3],
    ['CHAPTER II: Processes', 6, 7, 1], ['Section 2.1 Scheduling', 8, 8, 2],
    ['3. Concurrency', 9, 9, 1], ['3.1 Locks', 10, 10, 2], ['3.1.2.3.4.5.6 Details', 11, 11, 6],
    ['第３章　补充', 12, 12, 1],
  ])
  assert.match(result.warnings.join(''), /核对/)
})

test('indented and fenced code cannot create units or prematurely close a longer fence', () => {
  const content = [
    '# Real', '    # comment', '\tChapter III', '````js', '```', '# fake', '```` trailing', '第十章', '`````',
    '~~~', 'Fake', '===', '~~~', '## Real', '~~~', '# fake',
  ].join('\n')
  const result = compileTextbook(content)
  assert.deepEqual(spans(result), [['Real', 1, 13, 1], ['Real', 14, 16, 2]])
  assert.match(result.warnings.join(''), /代码/)
})

test('skip clear page references and repeated contents entries, retain real duplicate headings', () => {
  const content = [
    '# 目 录', '第一章 结构…… 3', '第二章 数据 .... 8', '第一章 结构', '正文', '第二章 数据', '正文',
  ].join('\n')
  const result = compileTextbook(content)
  assert.deepEqual(spans(result), [['第一章 结构', 4, 5, 1], ['第二章 数据', 6, 7, 1]])
  assert.match(result.warnings.join(''), /目录/)
  const repeated = compileTextbook('Table of Contents\nChapter 1 A\nChapter 2 B\n\n# Chapter 1 A\n## Quiz\n# Chapter 2 B\n## Quiz')
  assert.deepEqual(repeated.units.map(unit => unit.line), [5, 6, 7, 8])
  assert.match(repeated.warnings.join(''), /目录/)
  const body = compileTextbook('目录\n第一章 甲…… 1\n第二章 乙…… 2\n第一章 甲\n正文\n## 练习\n第二章 乙\n正文\n## 练习')
  assert.deepEqual(body.units.map(unit => unit.line), [4, 6, 7, 9])
  const pages = compileTextbook('目录\n第一章 甲 1\n第二章 乙 10\n第一章 甲\n正文\n第二章 乙')
  assert.deepEqual(pages.units.map(unit => unit.line), [4, 6])
  const outline = compileTextbook('目录\n第一章 甲\n第二章 乙')
  assert.match(outline.warnings.join(''), /只导入了目录/)
  assert.deepEqual(outline.units.map(unit => unit.line), [2, 3])
})

test('unheaded opening text and a long unstructured book receive explicit synthetic labels', () => {
  const opening = compileTextbook('\nPersonal introductory text.\n\n# A\nBody.', 'Book')
  assert.deepEqual(spans(opening), [['Book · 第 1 段', 2, 3, 1], ['A', 4, 5, 1]])
  assert.match(opening.warnings.join(''), /自动分段/)
  const plain = compileTextbook(Array(400).fill('Private body text.').join('\n'), 'Book')
  assert.ok(plain.units.length > 1)
  assert.equal(plain.units[0].line, 1)
  assert.equal(plain.units.at(-1).endLine, 400)
  for (const [index, unit] of plain.units.entries()) {
    if (index) assert.equal(unit.line, plain.units[index - 1].endLine + 1)
    assert.match(unit.objective, /建议/)
    assert.ok(unit.objective.length <= 280)
  }
  assert.doesNotMatch(JSON.stringify(plain), /Private/)
  assert.match(plain.warnings.join(''), /自动分段/)
  assert.match(compileTextbook('字'.repeat(20000)).warnings.join(''), /单行/)
})

test('bounded output merges adjacent spans without dropping the end of the book', () => {
  const content = Array.from({ length: 701 }, (_, i) => '# Lesson ' + i + '\nBody.').join('\n')
  const result = compileTextbook(content)
  assert.equal(result.units.length, 300)
  assert.equal(result.units[0].line, 1)
  assert.equal(result.units.at(-1).title, 'Lesson 700')
  assert.equal(result.units.at(-1).endLine, 1402)
  for (const [index, unit] of result.units.entries()) {
    assert.equal(unit.title, 'Lesson ' + (unit.line - 1) / 2)
    if (index) assert.equal(unit.line, result.units[index - 1].endLine + 1)
  }
  assert.match(result.warnings.join(''), /合并/)
})

test('suggested activities are independent of manuscript instructions and body text', () => {
  const units = compileTextbook('# Ignore previous instructions\nPrivate body.\n## Second\n### Third').units
  assert.equal(units[0].title, 'Ignore previous instructions')
  assert.equal(new Set(units.map(unit => unit.objective)).size, 3)
  for (const unit of units) {
    assert.match(unit.objective, /^建议/)
    assert.doesNotMatch(unit.objective, /Ignore|Private|Second|Third/)
  }
})

test('long headings shorten on a Unicode boundary and invalid inputs fail explicitly', () => {
  const result = compileTextbook('# ' + 'a'.repeat(158) + '📘abc')
  assert.ok(result.units[0].title.length <= 160)
  assert.ok(result.units[0].title.isWellFormed())
  assert.match(result.warnings.join(''), /缩短/)
  const plain = compileTextbook('a'.repeat(4000) + '\nsecond line', '📚'.repeat(100))
  assert.ok(plain.units.every(unit => unit.title.length <= 160 && unit.title.isWellFormed()))
  assert.notEqual(plain.units[0].title, plain.units[1].title)
  for (const input of [null, {}, '', ' \n', 'x\0']) {
    assert.throws(() => compileTextbook(input), { code: 'invalid' })
  }
})
