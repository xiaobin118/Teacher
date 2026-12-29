import { independentAttempt, recent } from './evidence.js'
import { measureAttempts } from './transfer.js'

const roles = new Set(['practice', 'near', 'debug', 'retention', 'transfer'])
const metric = () => ({ correct: 0, total: 0 })

function empty(topic) {
  return {
    topic, independent: metric(), practice: metric(), near: metric(), debug: metric(),
    retention: metric(), transfer: metric(), assisted: 0, excluded: 0, recentMiss: false,
  }
}

// Pass all current readEvidence rows together so another course can provide
// a baseline. Count the answer only on the topic actually assessed.
export function dimensions(events, nodes, now) {
  const topics = new Map()
  const latest = new Map()
  for (const { event, outcome } of measureAttempts(events, nodes, now)) {
    const { topic, timestamp, correct } = event
    if (!topics.has(topic)) topics.set(topic, empty(topic))
    const row = topics.get(topic)
    // Follow measureAttempts' precedence for repeats, even if a hint was used.
    if (outcome === 'assisted' || (event.externalHelp && !event.retry && !event.familiar)) {
      row.assisted++
      continue
    }
    if (!roles.has(outcome) || !independentAttempt(event)) {
      row.excluded++
      continue
    }
    for (const counts of [row.independent, row[outcome]]) {
      counts.total++
      if (correct) counts.correct++
    }
    // Attempts arrive in chronological order. A mixed submission retains
    // its miss until a strictly later independent success or the time limit.
    if (now - timestamp <= recent) {
      row.recentMiss = !correct || (latest.get(topic) === timestamp && row.recentMiss)
      latest.set(topic, timestamp)
    }
  }
  return topics
}
