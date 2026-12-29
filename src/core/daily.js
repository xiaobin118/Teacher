import { reviewQueue } from './review.js'
import { retentionDelay } from './transfer.js'
import { HISTORY_STABLE_ID_PATTERN } from './validation.js'

const day = 86_400_000
const validId = id => typeof id === 'string' && HISTORY_STABLE_ID_PATTERN.test(id)

function practice(row, latest, now) {
  if (row.status === 'refresh' && now - row.timestamp < day) return 'revisit'
  if (now - latest >= retentionDelay) return 'retention'
  return row.status === 'refresh' || row.status === 'due' ? 'near' : 'independent'
}

// One editable declaration per ID. Only complete, acyclic routes can enter
// the traversal. Missing parents and cycles leave their descendants pending.
function prioritize(rows, nodes) {
  if (!Array.isArray(nodes) || !nodes.length) return
  const graph = new Map()
  for (const node of nodes) {
    if (!validId(node?.id) || graph.has(node.id)) return
    const { id, prerequisites = [] } = node
    if (!Array.isArray(prerequisites) || !prerequisites.every(validId)) return
    const parents = [...new Set(prerequisites)].sort()
    graph.set(id, { id, parents, pending: parents.length, children: [], depth: 0, blockedBy: [] })
  }

  const ready = []
  for (const node of graph.values()) {
    if (!node.pending) ready.push(node)
    for (const id of node.parents) graph.get(id)?.children.push(node)
  }
  const needed = new Map(rows.map(row => [row.topic, row]))
  for (const node of ready) {
    // Keep at most five distinct explanations even on long, shared paths.
    const blockers = new Set()
    for (const id of node.parents) {
      const parent = graph.get(id)
      node.depth = Math.max(node.depth, parent.depth + Number(needed.has(id)))
      if (needed.has(id) && blockers.size < 5) blockers.add(id)
    }
    for (const id of node.parents) {
      if (blockers.size === 5) break
      for (const ancestor of graph.get(id).blockedBy) {
        blockers.add(ancestor)
        if (blockers.size === 5) break
      }
    }
    node.blockedBy = [...blockers]
    if (blockers.size && needed.has(node.id)) needed.get(node.id).blockedBy = node.blockedBy
    for (const child of node.children) if (--child.pending === 0) ready.push(child)
  }

  // Inherit the earliest dependent's queue position, even through topics
  // with no work today. Break ties by prerequisite depth, then queue order.
  const position = new Map(rows.map((row, i) => [row.topic, i]))
  for (const node of ready.reverse()) {
    const index = position.get(node.id)
    if (index === undefined) continue
    for (const id of node.parents) position.set(id, Math.min(index, position.get(id) ?? Infinity))
  }
  const depth = row => graph.get(row.topic)?.depth ?? 0
  rows.sort((a, b) => position.get(a.topic) - position.get(b.topic) || depth(a) - depth(b))
}

// Queue eligibility and deadlines stay with reviewQueue. A submission of
// any kind resets only the retention clock, including across courses.
export function dailyPlan(events, nodes, now, limit = 3, queue = reviewQueue(events, now)) {
  const latest = new Map()
  for (const { topic, timestamp } of events) {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > now) continue
    latest.set(topic, Math.max(latest.get(topic) ?? 0, timestamp))
  }
  const rows = []
  for (const row of queue) {
    if (row.status === 'scheduled') continue
    const { topic, courseId, status: reason, dueAt } = row
    rows.push({ topic, courseId, kind: practice(row, latest.get(topic), now), reason, dueAt })
  }
  prioritize(rows, nodes)
  const items = rows.slice(0, Math.max(0, limit))
  return { items, remaining: rows.length - items.length, scheduled: queue.length - rows.length }
}
