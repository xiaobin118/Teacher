import { attemptExclusion, independentAttempt, retainedAttempts } from './evidence.js'
import { diagnose, diagnoseMisconceptions } from './diagnosis.js'
import { recommend } from './policy.js'

// As in DSH policy-comparison, hold the evidence and decision time fixed.
// Historical requests, curriculum state and available activities are unknown.
// Simulate an active lesson with no preferred topic, pending deck or graph.
const lesson = { status: 'active', topics: [], actions: ['verify'] }

function compare(events, now) {
  const input = { lesson, nodes: [], events, allEvents: events, now }
  // Non-independent probes only contribute to the inconclusive count,
  // which is not displayed. Keep them in both policies for spacing.
  const eligible = events.filter(independentAttempt)
  const hypotheses = diagnose(eligible, now)
  const baseline = recommend({ ...input, diagnosis: [] })
  const suggestion = hypotheses.length ? recommend({ ...input, diagnosis: hypotheses }) : baseline
  const changed = baseline?.action !== suggestion?.action || baseline?.reason !== suggestion?.reason
    || baseline?.goalId !== suggestion?.goalId
  // Include improving hypotheses even when they no longer prompt an action.
  const diagnosis = diagnoseMisconceptions(eligible, now).slice(0, 3)
    .map(({ topic, misconceptionId, state, supportingEvidenceCount, counterevidenceCount }) =>
      ({ topic, misconceptionId, state, supportingEvidenceCount, counterevidenceCount }))
  return { diagnosis, baseline, suggestion, changed }
}

// Input is the scoped readEvidence projection. Familiarity is inherited from
// that projection, never inferred from answers or from a later replay row.
export function policyReplay(events, now) {
  // Retain the first chronological copy so a later duplicate can never
  // suppress an earlier observation in a historical prefix.
  const chronological = events.filter(e => Number.isSafeInteger(e.timestamp) && e.timestamp >= 0 && e.timestamp <= now)
    .sort((a, b) => a.timestamp - b.timestamp)
  const history = retainedAttempts(chronological, now)
  const groups = []
  for (const event of history) {
    if (event.courseId !== history[0].courseId || event.sessionId !== history[0].sessionId) {
      throw new TypeError('Expected one course session')
    }
    const { timestamp } = event
    if (groups.at(-1)?.timestamp !== timestamp) {
      groups.push({ timestamp, independent: 0, correct: 0, misses: 0, assisted: 0, excluded: 0 })
    }
    const row = groups.at(-1)
    const reason = attemptExclusion(event)
    if (reason === 'assisted') row.assisted++
    else if (reason || !event.familyId) row.excluded++
    else {
      row.independent++
      if (event.correct) row.correct++
      else row.misses++
    }
  }

  // Decide once after the entire timestamp. Limit output, not the evidence
  // available to the earliest displayed group.
  const rows = groups.slice(-20)
  let end = 0
  for (const row of rows) {
    while (end < history.length && history[end].timestamp <= row.timestamp) end++
    Object.assign(row, compare(history.slice(0, end), row.timestamp))
  }
  return { mode: 'simulated', total: groups.length, rows }
}
