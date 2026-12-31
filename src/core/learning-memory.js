// @ts-check
/**
 * @typedef {{ point: string, at: number }} RememberedPoint
 * @typedef {{ point?: string, recentPoints?: readonly RememberedPoint[] }} Checkpoint
 * @typedef {{
 *   checkpoint?: Checkpoint | undefined, valid: boolean | undefined,
 *   events: readonly { topic: string, timestamp: number }[],
 *   nodes: readonly { id: string, label?: string }[],
 *   study?: { topic: string } | undefined,
 *   route: { units: readonly { id: string, title: string }[], activeUnitId?: string },
 *   now: number
 * }} MemoryContext
 */

// Short course-local recall cues, not a transcript or a mastery estimate.
export const maxTopics = 8

/** @param {string | undefined} text */
export function validPoint(text) {
  return !!text && text.length <= 32 && text.isWellFormed() &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>@]|:\/\/|[\\/]{2}/u.test(text)
}

/** @param {readonly RememberedPoint[]} rows */
function unique(rows) {
  /** @type {Set<string>} */
  const seen = new Set()
  const result = []
  for (const row of rows) {
    const key = row.point.normalize('NFKC').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(row)
    if (result.length === maxTopics) break
  }
  return result
}

/** @param {readonly RememberedPoint[]} previous @param {readonly string[]} covered @param {number} at */
export function rememberPoints(previous, covered, at) {
  return unique([...covered.map(point => ({ point, at })), ...previous])
}

/** @param {MemoryContext} context @returns {{ topics: string[], current?: string }} */
export function shortMemory({ checkpoint, valid, events, nodes, study, route, now }) {
  const labels = new Map(nodes.map(node => [node.id, node.label?.trim()]))
  /** @param {string} key */
  function name(key) {
    const label = labels.get(key)
    if (validPoint(label)) return label
    const unit = /^unit\.[a-f0-9]{20}\.u(\d+)$/.exec(key)
    if (unit) return '第 ' + unit[1] + ' 单元'
    return validPoint(key) ? key : undefined
  }
  const rows = [...(checkpoint?.recentPoints ?? [])]
  for (const event of events) {
    if (event.timestamp > now) continue
    const point = name(event.topic)
    if (point) rows.push({ point, at: event.timestamp })
  }
  const topics = unique(rows.sort((a, b) => b.at - a.at)).map(row => row.point)
  const unit = route.units.find(row => row.id === route.activeUnitId)
  const current = (valid && checkpoint?.point) || (unit && validPoint(unit.title) && unit.title) ||
    (study && name(study.topic)) || topics[0]
  return { topics, ...(current && { current }) }
}
