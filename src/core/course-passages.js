import { focusPassage } from './passage.js'
import { retrieve, vocabulary } from './retrieval.js'

const breaks = text => text.match(/\n/g)?.length ?? 0

// Short websites can put several units in one chunk. Recheck both sides
// independently so a match on the current page cannot promote its neighbor.
function* outsidePage(unit, hit, query) {
  const end = unit.pageStart + unit.text.length
  const overlap = hit.start < end && hit.end > unit.pageStart
  if (overlap && hit.semantic) return
  const ranges = overlap ? [[0, unit.pageStart - hit.start], [end - hit.start, hit.text.length]]
    : [[0, hit.text.length]]
  for (const [start, stop] of ranges) {
    if (stop <= start) continue
    const part = hit.text.slice(start, stop)
    const text = part.trim()
    if (!text || unit.text.includes(text)) continue
    const offset = start + part.length - part.trimStart().length
    const line = hit.line + breaks(hit.text.slice(0, offset))
    if (!hit.semantic && !retrieve(text, [{ start: 0, end: text.length, line }], query, { limit: 1 }).length) continue
    yield { ...hit, text, line, start: hit.start + offset, end: hit.start + offset + text.length }
  }
}

function similarity(a, b) {
  let common = 0
  for (const word of a) if (b.has(word)) common++
  return common / (Math.sqrt(a.size * b.size) || 1)
}

// One slot per concept. MMR trades rank relevance against the maximum
// similarity with a passage already chosen for another part of the question.
function pick(group, selected, budget) {
  const { query, hits } = group
  let best
  for (const { hit, rank } of hits) {
    const excerpt = focusPassage(hit, query, budget)
    if (!excerpt) continue
    const terms = vocabulary(excerpt.text)
    let redundancy = 0
    for (const previous of selected) {
      const overlaps = previous.start < excerpt.end && previous.end > excerpt.start
      redundancy = Math.max(redundancy, overlaps ? 1 : similarity(previous.terms, terms))
    }
    if (redundancy >= 0.95) continue
    const relevance = (excerpt.semantic ? 0.5 : 1) / (1 + rank * 0.25)
    const score = 0.7 * relevance - 0.3 * redundancy
    if (score > 0 && (!best || score > best.score)) best = { ...excerpt, terms, score }
  }
  return best
}

export function selectPassages(unit, searches) {
  const groups = searches.map(({ query, hits }) => ({
    query, hits: hits.flatMap((hit, rank) =>
      [...outsidePage(unit, hit, query)].map(piece => ({ hit: piece, rank }))),
  })).filter(group => group.hits.length)
  const selected = []
  let remaining = 1000
  for (const [i, group] of groups.entries()) {
    const passage = pick(group, selected, Math.floor(remaining / (groups.length - i)))
    if (!passage) continue
    selected.push(passage)
    remaining -= passage.text.length
  }
  return selected.map(({ text, line, semantic }) => ({
    scope: 'course', text, line, endLine: line + breaks(text), ...(semantic ? { semantic: true } : {}),
  }))
}
