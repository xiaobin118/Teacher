import { planPath } from './path.js'

export const retentionDelay = 7 * 86_400_000
const valid = (e, now) => Number.isSafeInteger(e.timestamp) && e.timestamp >= 0 && e.timestamp <= now

// Current personal declarations only. Section order and built-in illustrations
// are never evidence of a transfer relationship.
export function transferPlan(nodes, events, topic, now) {
  const source = nodes.find(node => node.id === topic)
  const targets = []
  let known
  for (const node of nodes) {
    if (!node.prerequisites?.includes(topic)) continue
    const route = planPath(nodes, node.id, topic)
    if (route.status !== 'ok') continue
    known ??= new Set(planPath(nodes, topic).order)
    const other = route.order.filter(id => id !== node.id && !known.has(id))
    targets.push({ id: node.id, label: node.label || node.id, other })
  }
  targets.sort((a, b) => a.other.length - b.other.length || a.id.localeCompare(b.id, 'en'))
  let dueAt = null
  for (const event of events) {
    if (event.topic === topic && valid(event, now)) dueAt = Math.max(dueAt ?? 0, event.timestamp + retentionDelay)
  }
  return { topic, label: source?.label ?? topic, targets, dueAt, ready: dueAt !== null && dueAt <= now }
}

// Only evidence already visible at submission time may serve as baseline.
// A prior practice can be assisted. The measured response must be unaided.
// Use the current graph to recheck links; do not grandfather deleted edges.
export function measureAttempts(events, nodes, now) {
  const prior = new Map(), safe = new Map()
  const graph = new Map(nodes.map(n => [n.id, n]))
  function linked(topic, from) {
    if (!from || from === topic || !graph.get(topic)?.prerequisites?.includes(from)) return false
    if (!safe.has(topic)) safe.set(topic, planPath(nodes, topic).status === 'ok')
    return safe.get(topic)
  }
  function classify(e) {
    if (e.retry) return 'retry'
    if (e.familiar) return 'familiar'
    if (e.assisted === true || e.hintLevel > 0 || e.solutionSeen) return 'assisted'
    if (e.assisted !== false || e.retry !== false) return 'unknown'
    if (!e.familyId) return 'untagged'
    if (e.role === 'transfer' && !linked(e.topic, e.sourceTopic)) return 'unlinked'
    if (['transfer', 'retention', 'near'].includes(e.role)) {
      const time = prior.get(e.role === 'transfer' ? e.sourceTopic : e.topic)
      if (time == null) return 'noBaseline'
      if (e.role === 'retention' && e.timestamp - time < retentionDelay) return 'early'
    }
    return e.role ?? 'practice'
  }
  const rows = events.filter(e => valid(e, now)).sort((a, b) => a.timestamp - b.timestamp)
  const result = []
  for (let i = 0; i < rows.length;) {
    let j = i
    while (j < rows.length && rows[j].timestamp === rows[i].timestamp) {
      const event = rows[j++]
      result.push({ event, outcome: classify(event) })
    }
    for (; i < j; i++) prior.set(rows[i].topic, rows[i].timestamp)
  }
  return result
}
