import { planPath } from './path.js'
import { transferPlan } from './transfer.js'

// A bookmark changes navigation only. Recommendations still require evidence.
export function personalOrder(units, nodes, counts) {
  const priorities = ['starred', 'review', 'next', 'completed']
  const ranked = units.map(unit => ({ ...unit, reason: unit.starred && !unit.completed ? 'starred'
    : counts.get(unit.topic)?.recentMiss ? 'review' : unit.completed ? 'completed' : 'next' }))
  ranked.sort((a, b) => priorities.indexOf(a.reason) - priorities.indexOf(b.reason))
  const emitted = new Set(), ordered = []
  function add(unit, prerequisite = false) {
    if (emitted.has(unit)) return
    emitted.add(unit)
    ordered.push(prerequisite && unit.reason === 'next' ? { ...unit, reason: 'prerequisite' } : unit)
  }
  for (const unit of ranked) {
    if (emitted.has(unit)) continue
    const plan = planPath(nodes, unit.topic)
    if (plan.status === 'ok' && unit.reason !== 'completed') {
      for (const parent of plan.order.slice(0, -1)) {
        for (const match of ranked) if (match.topic === parent && match.reason !== 'completed') add(match, true)
      }
    }
    add(unit)
  }
  return ordered
}

export function decide(topic, nodes, counts, events, now, focus) {
  const plan = planPath(nodes, topic)
  const choose = (action, reason, target = topic) => ({ action, reason, target })
  if (plan.status === 'unsafe') return choose('resolve', 'graph')
  const previous = events.filter(e => e.topic === topic && e.timestamp <= now)
  if (focus && !previous.some(e => e.timestamp > focus.reviewedAt)) return choose('discuss', 'reflection')
  for (const parent of plan.order.slice(0, -1)) {
    const row = counts.get(parent)
    if (row?.recentMiss) return choose('example', 'prerequisite', parent)
    if (!row?.independent.correct) return choose('check', 'prerequisite', parent)
  }
  const evidence = counts.get(topic)
  if (evidence?.recentMiss) return choose('example', 'miss')
  if (!evidence?.independent.correct) return choose('check', evidence?.assisted ? 'assisted' : 'unverified')
  const route = transferPlan(nodes, events, topic, now)
  if (route.ready) return choose('retention', 'due')
  const eligible = route.targets.find(target => target.other.every(id => {
    const row = counts.get(id)
    return row?.independent.correct && !row.recentMiss
  }))
  if (eligible) return choose('transfer', 'application', eligible.id)
  return choose('near', 'variation')
}
