import test from 'node:test'
import assert from 'node:assert/strict'
import { editionDiff } from '../src/core/edition-diff.js'

const unchanged = (startLine, endLine) => ({ status: 'same', startLine, endLine })
const shifted = (startLine, endLine) => ({ status: 'shifted', startLine, endLine })
const changed = { status: 'changed', startLine: null, endLine: null }

test('line coordinates follow CR, LF and CRLF including the final empty line', () => {
  const { locate, ...summary } = editionDiff('标题\r\n\r正文\n', '标题\n\n正文\r\n')
  assert.deepEqual(summary, { beforeLines: 4, afterLines: 4, added: 0, removed: 0, truncated: false, changes: [] })
  assert.deepEqual(locate(1, 4), unchanged(1, 4))
  assert.deepEqual(locate(4, 4), unchanged(4, 4))
  assert.deepEqual(editionDiff('', '').locate(1, 1), unchanged(1, 1))
  for (const range of [[0, 1], [3, 2], [1, 5], [1, 1.5]]) assert.deepEqual(locate(...range), changed)
})

test('insertions, replacements and deletions leave intact middle ranges addressable', () => {
  const old = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
  const next = ['One', 'Extra', 'Two', 'Three', 'Replacement', 'Five', 'Seven']
  const diff = editionDiff(old.join('\n'), next.join('\r\n'))
  assert.equal(diff.truncated, false)
  assert.equal(diff.added, 2)
  assert.equal(diff.removed, 2)
  assert.deepEqual(diff.changes, [
    { oldStart: 2, oldCount: 0, newStart: 2, newCount: 1, before: '', after: 'Extra' },
    { oldStart: 4, oldCount: 1, newStart: 5, newCount: 1, before: 'Four', after: 'Replacement' },
    { oldStart: 6, oldCount: 1, newStart: 7, newCount: 0, before: 'Six', after: '' },
  ])
  assert.deepEqual(diff.locate(1, 1), unchanged(1, 1))
  assert.deepEqual(diff.locate(1, 2), changed)
  assert.deepEqual(diff.locate(2, 3), shifted(3, 4))
  assert.deepEqual(diff.locate(4, 4), changed)
  assert.deepEqual(diff.locate(5, 5), shifted(6, 6))
  assert.deepEqual(diff.locate(5, 7), changed)
  assert.deepEqual(diff.locate(7, 7), unchanged(7, 7))
})

test('ambiguous repeated lines cannot silently redirect a citation', () => {
  const diff = editionDiff('x\nx\nanchor\ny', 'x\nanchor\ny\ny')
  for (const i of [1, 2, 4]) assert.deepEqual(diff.locate(i, i), changed)
  assert.deepEqual(diff.locate(3, 3), shifted(2, 2))
  assert.deepEqual(editionDiff('a\nb', 'a\nb\nc').changes,
    [{ oldStart: 3, oldCount: 0, newStart: 3, newCount: 1, before: '', after: 'c' }])
})

test('omitted fragments still contribute to totals and subsequent locations', () => {
  const make = prefix => Array.from({ length: 55 }, (_, i) => prefix + i + '\nanchor' + i).join('\n')
  const diff = editionDiff(make('old'), make('new'))
  assert.equal(diff.changes.length, 40)
  assert.equal(diff.truncated, true)
  assert.equal(diff.added, 55)
  assert.equal(diff.removed, 55)
  assert.deepEqual(diff.locate(109, 109), changed)
  assert.deepEqual(diff.locate(110, 110), unchanged(110, 110))
})

test('bounded previews do not cut a surrogate pair or collapse whitespace changes', () => {
  const line = 'a'.repeat(239) + '📖'
  const diff = editionDiff(line + 'x'.repeat(2999759), ' ' + line)
  const [change] = diff.changes
  assert.equal(change.before, 'a'.repeat(239))
  assert.equal(change.after, ' ' + change.before)
  assert.deepEqual(diff.locate(1, 1), changed)
  assert.equal(editionDiff('A\nB', 'A \nB').removed, 1)
})

test('millions of breaks and dense repeated runs use the bounded fallback and preserve unique anchors', () => {
  const blank = '\n'.repeat(1499994)
  const diff = editionDiff('A' + blank + 'anchor' + blank + 'B', 'C' + blank + 'anchor' + blank + 'D')
  assert.equal(diff.beforeLines, blank.length * 2 + 1)
  assert.equal(diff.truncated, true)
  assert.equal(diff.changes.length, 2)
  assert.equal(diff.added, 2)
  assert.equal(diff.removed, 2)
  const middle = blank.length + 1
  assert.deepEqual(diff.locate(middle - 1, middle + 1), unchanged(middle - 1, middle + 1))
  assert.deepEqual(diff.locate(2, 3), changed)
  assert.deepEqual(diff.locate(1, middle), changed)
})
