import { retrieve } from './retrieval.js'

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' })
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const breaks = text => text.match(/\r\n?|\n/g)?.length ?? 0
const heading = /^(?:#{1,6}\s+|第[一二三四五六七八九十百千零〇两\d]+[章节篇]|(?:chapter|section|part)\s+\w+|\d+(?:\.\d+)+\s+)/i

// Keep local offsets throughout. Blank lines split paragraphs, except within
// fenced code where the surrounding lines can be part of the same example.
function leaves(text) {
  const rows = []
  let parent, fence
  for (const { index, 0: line } of text.matchAll(/[^\r\n]+/g)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const marker = trimmed.match(/^(?:`{3,}|~{3,})/)?.[0]
    const title = !fence && heading.test(trimmed)
    const gap = parent && text.slice(parent.end, index)
    if (!parent || (!fence && (marker || title || breaks(gap) > 1))) {
      parent = { start: index, title }
    }
    parent.end = index + line.trimEnd().length
    if (title || marker || fence || /^(?:    |\t)/.test(line)) {
      rows.push({ start: index, end: parent.end, parent })
    } else {
      for (const part of sentences.segment(line)) {
        const start = index + part.index
        const end = start + part.segment.trimEnd().length
        if (end > start) rows.push({ start, end, parent })
      }
    }
    if (fence && marker?.startsWith(fence)) { fence = undefined; parent = undefined }
    else if (!fence && marker) fence = marker
    if (title) parent = undefined
  }
  return rows
}

export function focusPassage(hit, query, budget) {
  const text = hit?.text
  if (!Number.isSafeInteger(budget) || budget < 1 || typeof text !== 'string' ||
      !text.trim() || !text.isWellFormed() || hit.end - hit.start !== text.length) return
  if (text.length <= budget) return hit
  if (hit.semantic || typeof query !== 'string' || !query.trim()) return

  const rows = leaves(text)
  const [match] = retrieve(text, rows, query, { limit: 1, maxChars: budget })
  if (!match) return
  let { start, end } = match
  const i = rows.findIndex(row => start >= row.start && start < row.end)
  if (i < 0) return
  const parent = rows[i].parent
  if (parent.end - parent.start <= budget && end <= parent.end) {
    start = parent.start
    end = parent.end
    const prev = rows.findLast(row => row.end <= start)
    const next = rows.find(row => row.start >= end)
    if (prev?.parent.title && end - prev.start <= budget) start = prev.start
    if (parent.title && next && !next.parent.title) {
      for (const row of rows.slice(i + 1)) {
        if (row.parent !== next.parent || row.end - start > budget) break
        end = row.end
      }
      if (end === parent.end && next.start < start + budget) end = start + budget
    }
  } else {
    // Alternate directions to retain both the setup and the conclusion.
    for (let distance = 1; distance < rows.length; distance++) {
      const left = rows[i - distance], right = rows[i + distance]
      const size = end - start
      if (left?.parent === parent && end - left.start <= budget) start = left.start
      if (right?.parent === parent && right.end - start <= budget) end = Math.max(end, right.end)
      if (end - start === size) break
    }
  }

  // A long single line may have needed retrieve's character-level fallback.
  const units = graphemes.segment(text)
  const first = units.containing(start)
  if (first.index !== start) start = first.index + first.segment.length
  if (end < text.length) end = units.containing(end).index
  const excerpt = text.slice(start, end)
  if (!excerpt.trim()) return
  const line = hit.line + breaks(text.slice(0, start))
  if ((start > match.start || end < match.end) &&
      !retrieve(excerpt, [{ start: 0, end: excerpt.length, line }], query, { limit: 1 }).length) return
  return { ...hit, text: excerpt, start: hit.start + start, end: hit.start + end, line }
}
