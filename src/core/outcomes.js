import { measureAttempts, retentionDelay } from './transfer.js'

const roles = ['practice', 'near', 'transfer', 'retention', 'debug']

// A response is measured against all earlier activity on the same personal
// graph, even when only one course's responses are shown.
export function summarizeAttempts(events, nodes, now, courseId) {
  const metrics = Object.fromEntries(roles.map(role => [role, { total: 0, correct: 0 }]))
  const excluded = { retry: 0, familiar: 0, assisted: 0, unknown: 0, untagged: 0,
    unlinked: 0, noBaseline: 0, early: 0 }
  const eligible = new Set()
  const checked = new Set()
  for (const { event, outcome } of measureAttempts(events, nodes, now)) {
    if (courseId != null && event.courseId !== courseId) continue
    // Coverage uses topics, not questions. Both the older submission and
    // the qualifying follow-up must be in scope. A missed follow-up has no score.
    if (now - event.timestamp >= retentionDelay) eligible.add(event.topic)
    if (Object.hasOwn(excluded, outcome)) {
      excluded[outcome]++
    } else if (Object.hasOwn(metrics, outcome) && typeof event.correct === 'boolean') {
      metrics[outcome].total++
      if (event.correct) metrics[outcome].correct++
      if (outcome === 'retention' && eligible.has(event.topic)) checked.add(event.topic)
    } else {
      excluded.unknown++
    }
  }
  return { metrics, excluded, coverage: { eligible: eligible.size, checked: checked.size } }
}
