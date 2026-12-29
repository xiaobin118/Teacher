const target = 1000
const maximum = 1400
const heading = /^(?:#{1,6}\s+|第[一二三四五六七八九十百千零〇两\d]+[章节篇]|(?:chapter|section|part)\s+\w+|\d+(?:\.\d+)+\s+)/i
const countLines = text => text.match(/\r\n?|\n/g)?.length ?? 0
const lowSurrogate = (text, i) => /[\uDC00-\uDFFF]/.test(text.charAt(i))

function boundary(text, last, minSection) {
  let best = 0, cost = Infinity
  for (const match of text.matchAll(/(?:\r\n?|\n)[^\S\r\n]*/g)) {
    const next = match.index + match[0].length
    if (next >= minSection && heading.test(text.slice(next))) return next
    if (next < 600) continue
    const paragraph = /[\r\n]/.test(text[next] ?? '')
    const distance = Math.abs(target - next) + (paragraph ? 0 : 400)
    if (distance < cost) {
      best = next
      cost = distance
    }
  }
  if (last) return text.length
  if (best) return best
  // A paragraph can span many pages in extracted PDF text.
  for (const match of text.matchAll(/[\s。！？；.!?]/g)) {
    const distance = Math.abs(target - match.index - 1)
    if (distance < 400 && distance < cost) {
      best = match.index + 1
      cost = distance
    }
  }
  return best || (lowSurrogate(text, target) ? target - 1 : target)
}

// Store only non-overlapping source ranges. Avoid a record per heading in
// long outlines while allowing short books to keep distinct sections.
export function indexText(content) {
  const index = []
  const nonspace = /\S/g
  const minSection = Math.ceil(content.length / 6000)
  let cursor = 0, line = 1
  while (cursor < content.length) {
    nonspace.lastIndex = cursor
    const start = nonspace.exec(content)?.index
    if (start == null) break
    line += countLines(content.slice(cursor, start))
    const window = content.slice(start, start + maximum)
    const size = boundary(window, start + maximum >= content.length, minSection)
    const body = window.slice(0, size).trimEnd()
    cursor = start + body.length
    index.push({ start, end: cursor, line })
    line += countLines(body)
  }
  return index
}

// Width folding preserves UTF-16 positions, including for code samples.
export const fold = text => text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/İ/g, 'i').toLowerCase()
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu
const word = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}_]+(?:\+\+|#)?/gu
const ignored = new Set([
  ...'a an the and or of in to for is are what why how do does explain please'.split(' '),
  ...'什么 为什 如何 怎么 请问 解释 一个 这个 哪些 以及 的 与 和 是'.split(' '),
])

function queryTerms(query, patterns = true) {
  const terms = new Map()
  for (const part of query.match(cjk) ?? []) {
    const chars = [...part]
    if (chars.length === 1) terms.set(part, null)
    for (let i = 1; i < chars.length; i++) terms.set(chars[i - 1] + chars[i], null)
  }
  for (const symbol of query.match(/\p{Sm}/gu) ?? []) {
    if (symbol.charCodeAt(0) > 127) terms.set(symbol, null)
  }
  for (const token of query.match(word) ?? []) {
    // Preserve technical names such as C++, C# and page_fault as units.
    const literal = token.replaceAll('+', '\\+')
    terms.set(token, patterns && new RegExp('(?<![\\p{Script=Latin}\\p{N}_])' + literal
      + '(?![\\p{Script=Latin}\\p{N}_]|\\+\\+|#)', 'u'))
  }
  for (const token of ignored) terms.delete(token)
  return terms
}

export const vocabulary = text => new Set(queryTerms(fold(text), false).keys())

// An unbroken paragraph can force a cut inside a Chinese phrase. Extend
// only the search range that contains its beginning, never the saved index.
function includeSplitPhrase(content, row, phrase) {
  if (phrase.length < 2 || row.end === content.length) return row
  const start = Math.max(row.start, row.end - phrase.length + 1)
  const at = fold(content.slice(start, row.end + phrase.length - 1)).indexOf(phrase)
  return at < 0 ? row : { ...row, end: start + at + phrase.length }
}

function excerpt(content, row, anchor, budget) {
  if (budget < anchor.length) return null
  let { start, end, line } = row
  if (end - start > budget) {
    const centered = start + anchor.at - Math.floor((budget - anchor.length) / 2)
    start = Math.max(start, Math.min(centered, end - budget))
    end = start + budget
    if (lowSurrogate(content, start)) start++
    if (lowSurrogate(content, end)) end--
    const raw = content.slice(start, end)
    start += raw.length - raw.trimStart().length
    end = start + raw.trim().length
    line += countLines(content.slice(row.start, start))
  }
  return { start, end, line, text: content.slice(start, end) }
}

export function retrieve(content, index, query, { limit = 3, maxChars = 2400 } = {}, rerank) {
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(maxChars) || limit < 1 || maxChars < 1) return []
  if (!query.isWellFormed()) return []
  const phrase = fold(query.trim())
  const terms = queryTerms(phrase)
  if (!terms.size) return []
  const frequency = new Map(), candidates = []
  for (const range of index) {
    const row = includeSplitPhrase(content, range, phrase)
    const text = fold(content.slice(row.start, row.end))
    const hits = []
    for (const [term, pattern] of terms) {
      if (!text.includes(term)) continue
      const at = pattern ? text.search(pattern) : text.indexOf(term)
      if (at < 0) continue
      hits.push({ term, at, length: term.length })
      frequency.set(term, (frequency.get(term) ?? 0) + 1)
    }
    if (!hits.length) continue
    const exact = terms.has(phrase) ? hits[0].at : text.indexOf(phrase)
    candidates.push({ row, hits, exact })
  }

  // Each term votes once per chunk. Rare terms and intact phrases outrank
  // repeated mentions of a single common word.
  for (const item of candidates) {
    let score = 0, best = 0
    for (const hit of item.hits) {
      const weight = 1 + Math.log((index.length + 1) / (frequency.get(hit.term) + 1))
      score += weight
      if (weight > best) {
        best = weight
        item.anchor = hit
      }
    }
    const adjacent = item.hits.some((hit, i, hits) => i > 0
      && hit.at === hits[i - 1].at + hits[i - 1].length + 1)
    item.score = score * (item.exact >= 0 ? 1.5 : adjacent ? 1.1 : 1)
  }
  candidates.sort((a, b) => b.score - a.score || a.row.start - b.row.start)

  const results = [], seen = new Set()
  const ranked = rerank && candidates.length ? rerank(candidates) : candidates
  for (const { row, anchor, exact, semantic } of ranked) {
    if (results.some(hit => hit.end > row.start && hit.start < row.end)) continue
    const key = fold(content.slice(row.start, row.end)).replace(/\s+/g, ' ')
    if (seen.has(key)) continue
    const focus = exact >= 0 && phrase.length <= maxChars ? { at: exact, length: phrase.length } : anchor
    const result = excerpt(content, row, focus, Math.min(semantic ? 1000 : maximum, maxChars))
    if (!result) continue
    if (semantic) result.semantic = true
    const snippet = fold(result.text).replace(/\s+/g, ' ')
    if (seen.has(snippet)) continue
    seen.add(key)
    seen.add(snippet)
    results.push(result)
    maxChars -= result.text.length
    if (results.length === limit || !maxChars) break
  }
  return results
}
