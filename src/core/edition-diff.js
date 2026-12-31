// Library citations use inclusive lines. Keep offsets, not one string per
// line: a 3 MB import may consist almost entirely of line breaks.
const maxKeys = 100000
const maxPairs = 300000
const maxChanges = 40

function lines(text) {
  const offsets = new Uint32Array(text.length + 1)
  let length = 1
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c !== 13 && c !== 10) continue
    if (c === 13 && text.charCodeAt(i + 1) === 10) i++
    offsets[length++] = i + 1
  }
  function end(i) {
    if (i === length - 1) return text.length
    const last = offsets[i + 1] - 1
    return last > offsets[i] && text.charCodeAt(last) === 10 && text.charCodeAt(last - 1) === 13 ? last - 1 : last
  }
  function preview(start, count) {
    if (!count) return ''
    const from = offsets[start]
    const sample = text.slice(from, Math.min(end(start + count - 1), from + 480))
      .replace(/\r\n?/g, '\n').slice(0, 240)
    return /[\uD800-\uDBFF]$/.test(sample) ? sample.slice(0, -1) : sample
  }
  return { length, at: i => text.slice(offsets[i], end(i)), preview }
}

// Hunt–Szymanski: a longest increasing subsequence of matching new positions,
// visiting each old line's matches in reverse. Bound both the dictionary and
// the total number of pairs. Dense repetition falls back to unique anchors.
function align(a, b) {
  const keys = new Map()
  const previous = new Int32Array(b.length)
  let truncated = false
  for (let j = 0; j < b.length; j++) {
    const line = b.at(j)
    let key = keys.get(line)
    if (!key) {
      if (keys.size >= maxKeys) {
        truncated = true
        continue
      }
      key = { last: -1, count: 0, oldCount: 0 }
      keys.set(line, key)
    }
    previous[j] = key.last
    key.last = j
    key.count++
  }
  let pairs = 0
  for (let i = 0; i < a.length; i++) {
    const key = keys.get(a.at(i))
    if (!key) continue
    key.oldCount++
    pairs += key.count
  }
  const uniqueOnly = pairs > maxPairs
  const size = uniqueOnly ? keys.size : pairs
  const old = new Uint32Array(size), next = new Uint32Array(size)
  const parent = new Int32Array(size), tails = new Int32Array(size)
  let used = 0, length = 0
  const anchors = []
  for (let i = 0; i < a.length; i++) {
    const key = keys.get(a.at(i))
    const anchor = key?.count === 1 && key.oldCount === 1
    if (anchor) anchors.push(i + 1)
    if (!key || (uniqueOnly && !anchor)) continue
    for (let j = key.last; j >= 0; j = previous[j]) {
      let lo = 0, hi = length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (next[tails[mid]] < j) lo = mid + 1
        else hi = mid
      }
      old[used] = i
      next[used] = j
      parent[used] = lo ? tails[lo - 1] : -1
      tails[lo] = used++
      if (lo === length) length++
    }
  }
  const matches = new Uint32Array(length * 2)
  let p = tails[length - 1]
  for (let k = matches.length; k > 0; p = parent[p]) {
    matches[--k] = next[p]
    matches[--k] = old[p]
  }
  return { matches, anchors, truncated: truncated || uniqueOnly }
}

const changed = () => ({ status: 'changed', startLine: null, endLine: null })

function sameLines(a, b) {
  if (a.length !== b.length) return false
  for (let k = 0; k < a.length; k++) if (a.at(k) !== b.at(k)) return false
  return true
}

// Do not keep either book or the alignment workspace alive through locate.
function locator(beforeLines, runs, anchors) {
  return function locate(startLine, endLine) {
    if (!Number.isInteger(startLine) || !Number.isInteger(endLine) ||
        startLine < 1 || endLine < startLine || endLine > beforeLines) return changed()
    if (!anchors) return { status: 'same', startLine, endLine }
    // A matching run alone is ambiguous for duplicated passages. Require a
    // unique line inside the citation unless the editions are identical.
    let lo = 0, hi = anchors.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (anchors[mid] < startLine) lo = mid + 1
      else hi = mid
    }
    if (lo === anchors.length || anchors[lo] > endLine) return changed()
    lo = 0
    hi = runs.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (runs[mid].end < endLine) lo = mid + 1
      else hi = mid
    }
    const run = runs[lo]
    if (!run || run.from >= startLine) return changed()
    return { status: run.shift ? 'shifted' : 'same', startLine: startLine + run.shift, endLine: endLine + run.shift }
  }
}

export function editionDiff(before, after) {
  const a = lines(before), b = before === after ? a : lines(after)
  if (a === b || sameLines(a, b)) {
    return { beforeLines: a.length, afterLines: b.length, added: 0, removed: 0,
      truncated: false, changes: [], locate: locator(a.length, [], null) }
  }
  let { matches, anchors, truncated } = align(a, b)
  const changes = [], runs = []
  let added = 0, removed = 0
  let i = 0, j = 0
  function keep(count) {
    if (!count) return
    const last = runs.at(-1)
    if (last && last.end === i && last.shift === j - i) last.end += count
    else runs.push({ from: i, end: i + count, shift: j - i })
    i += count
    j += count
  }
  function gap(x, y) {
    // In fallback mode preserve matching edges between consecutive anchors.
    let prefix = 0, suffix = 0
    while (i + prefix < x && j + prefix < y && a.at(i + prefix) === b.at(j + prefix)) prefix++
    keep(prefix)
    while (x - suffix > i && y - suffix > j && a.at(x - suffix - 1) === b.at(y - suffix - 1)) suffix++
    const oldCount = x - i - suffix, newCount = y - j - suffix
    if (oldCount || newCount) {
      removed += oldCount
      added += newCount
      if (changes.length === maxChanges) truncated = true
      else changes.push({ oldStart: i + 1, oldCount, newStart: j + 1, newCount,
        before: a.preview(i, oldCount), after: b.preview(j, newCount) })
      i += oldCount
      j += newCount
    }
    keep(suffix)
  }
  for (let k = 0; k < matches.length; k += 2) {
    gap(matches[k], matches[k + 1])
    keep(1)
  }
  gap(a.length, b.length)

  const locate = locator(a.length, runs, anchors)
  return { beforeLines: a.length, afterLines: b.length, added, removed, truncated, changes, locate }
}
