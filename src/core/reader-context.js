import { retrieve } from './retrieval.js'
import { selectPassages } from './course-passages.js'

const breaks = text => text.match(/\n/g)?.length ?? 0
const broad = /总结|概括|概览|核心概念|梳理|整页|全文|对比|比较|区别|\b(?:summari[sz]e|summary|overview|compare|contrast)\b/i
export const wantsQuiz = question => /考考我|应用题|测验|quiz me/i.test(question)
const here = /本[页节章]|本单元|这一[页节章]|上面|上文|这里|这[个道段]|\b(?:this (?:page|unit|section|example)|above)\b/i
export const pageReference = question => here.test(question) && !/对比|比较|区别|联系|其他|跨章|compare|contrast/i.test(question)
export const needsPage = question => wantsQuiz(question) || broad.test(question) || here.test(question)
export const searchQuery = value => value.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '')

function source(scope, text, line) {
  return { scope, text, line, endLine: line + breaks(text.replace(/\n$/, '')) }
}

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' })

function pageBlocks(text, pageLine) {
  const blocks = []
  let cursor = 0, line = pageLine
  function add(start, end) {
    if (start >= end) return
    line += breaks(text.slice(cursor, start))
    cursor = start
    blocks.push({ start, end, line })
  }
  for (const match of text.matchAll(/[^\n]+(?:\n(?!\n)[^\n]+)*/g)) {
    const paragraph = match[0]
    if (!paragraph.trim()) continue
    let start = match.index
    // PDF and web imports often join all prose with single newlines. Group
    // complete sentences without normalizing whitespace or changing offsets.
    if (paragraph.length > 700 && !/^(?:    |\t)/m.test(paragraph)) {
      for (const { index } of sentences.segment(paragraph)) {
        const boundary = match.index + index
        if (boundary - start < 220) continue
        add(start, boundary)
        start = boundary
      }
    }
    add(start, match.index + paragraph.length)
  }
  return blocks
}

// Rank small blocks, then expand to intact neighbors. All returned text is a
// contiguous slice so the reader can verify it against the imported edition.
export function pageContext(unit, question, quote, move, keepPage = false) {
  const { text, pageLine = unit.line ?? 1 } = unit
  const page = source('page', text, pageLine)
  const blocks = pageBlocks(text, pageLine)
  const query = searchQuery(quote || question)
  const [hit] = retrieve(text, blocks, query, { limit: 1, maxChars: 500 })
  const full = { page, hit }
  if (keepPage || !hit || needsPage(question) || /^[ \t]*(?:```|~~~)/m.test(text)) return full
  const i = blocks.findIndex(block => block.start <= hit.start && hit.start < block.end)
  if (i < 0 || (i === 0 && /^#{1,6} /.test(text))) return full
  const first = blocks[Math.max(0, i - 1)]
  let last = blocks[Math.min(blocks.length - 1, i + 1)]
  // Keep an indented worked example paired with its explanation.
  const extra = blocks[i + 2]
  if (extra) {
    const next = text.slice(extra.start, extra.end)
    const example = move === 'example' && /例如|举例|例题|反例|示例|\bexample\b/i.test(next)
    const transfer = move === 'transfer' && /换个情境|迁移|应用题|\bapply\b/i.test(next)
    if (/^(?:    |\t)/.test(text.slice(last.start)) ||
      (next.length <= 450 && !/^#/.test(next) && (example || transfer))) last = extra
  }
  const window = text.slice(first.start, last.end).trimEnd()
  // A rendered selection can differ from the raw Markdown. Never lose the
  // surrounding page if we cannot place that selection with confidence.
  if (window.length + 12 >= text.length || (quote && !window.includes(quote))) return full
  return { page: source('page', window, first.line), hit }
}

// Compatibility for callers requesting one course excerpt.
export function courseContext(unit, hits, query) {
  return selectPassages(unit, [{ query, hits }])[0]
}
