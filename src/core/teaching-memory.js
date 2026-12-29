import { retrieve } from './retrieval.js'

const budget = 1800
const gap = '[…省略…]'
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const length = ({ question, answer }) => question.length + answer.length

// Search each role separately. Even a long, unbroken reply fits in one
// search range, so a match cannot cross a turn or an artificial chunk break.
function match(text, query, maxChars) {
  return retrieve(text, [{ start: 0, end: text.length, line: 1 }], query, { maxChars, limit: 1 })[0]
}

// Merge overlapping ranges in source order. Round cuts inward, including
// around joined emoji and combining marks. Every missing span stays visible.
function excerpts(text, ranges) {
  const segments = graphemes.segment(text)
  let result = '', cursor = 0
  for (const range of ranges) {
    const first = segments.containing(range.start)
    const start = first.index === range.start ? range.start : first.index + first.segment.length
    const end = segments.containing(range.end)?.index ?? text.length
    if (end <= Math.max(start, cursor)) continue
    if (start > cursor) result += gap
    result += text.slice(Math.max(start, cursor), end)
    cursor = end
  }
  return result + (cursor < text.length ? gap : '')
}

function recentAnswer(text, query, limit) {
  if (text.length <= limit) return text
  const middle = match(text, query, Math.floor(limit / 2) - gap.length)
  const spare = limit - (middle ? middle.text.length + 2 * gap.length : gap.length)
  const head = Math.ceil(spare / 2)
  const ranges = [{ start: 0, end: head }]
  if (middle) ranges.push(middle)
  ranges.push({ start: text.length - (spare - head), end: text.length })
  return excerpts(text, ranges)
}

function olderTurn({ question, answer }, query, limit) {
  const questionLimit = Math.floor(limit / 3)
  const answerLimit = limit - Math.min(question.length, questionLimit)
  const q = match(question, query, questionLimit - 2 * gap.length)
  const a = match(answer, query, answerLimit - 2 * gap.length)
  if (!q && !a) return null
  const clip = (text, hit, size) => text.length <= size ? text
    : excerpts(text, [hit ?? { start: 0, end: size - gap.length }])
  return { question: clip(question, q, questionLimit), answer: clip(answer, a, answerLimit) }
}

// The reader validates up to three turns, with questions of at most 1000
// UTF-16 units. Keep the latest question intact, and at least half the
// remaining space for its reply. Unused earlier slots go back to that reply.
export function compactHistory(history, question) {
  if (history.reduce((sum, turn) => sum + length(turn), 0) <= budget) return history
  const latest = history.at(-1)
  let remaining = budget - latest.question.length
  const slot = Math.min(400, Math.floor(remaining / 4))
  const older = []
  const seen = new Set([latest.answer])
  for (const turn of history.slice(0, -1).reverse()) {
    if (seen.has(turn.answer)) continue
    const row = olderTurn(turn, question, slot)
    if (!row || seen.has(row.answer)) continue
    seen.add(turn.answer)
    seen.add(row.answer)
    older.unshift(row)
    remaining -= length(row)
  }
  return [...older, { question: latest.question, answer: recentAnswer(latest.answer, question, remaining) }]
}
