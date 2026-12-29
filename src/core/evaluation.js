import { independentAttempt } from './evidence.js'
import { measureAttempts } from './transfer.js'

// Compare the first independent practice with the latest later practice or
// near variant on a new family. At either endpoint a mixed submission is a miss.
function recordPractice(pairs, event, outcome) {
  const { topic, familyId, timestamp, correct } = event
  let pair = pairs.get(topic)
  if (!pair) {
    if (outcome !== 'practice') return false
    pair = { start: timestamp, first: true, end: null, families: new Map() }
    pairs.set(topic, pair)
  }
  if (timestamp === pair.start && outcome !== 'practice') return false
  const previous = pair.families.get(familyId)
  if (previous !== undefined && previous < timestamp) return false
  pair.families.set(familyId, timestamp)
  if (timestamp === pair.start) {
    pair.first &&= correct
  } else {
    pair.last = timestamp === pair.end ? pair.last && correct : correct
    pair.end = timestamp
  }
  return true
}

export function evaluateLearning(events, nodes, now, topics) {
  const scope = new Set(topics)
  const pairs = new Map()
  const report = {
    comparable: 0, improving: 0, stableHigh: 0, stableLow: 0, regressing: 0, excluded: 0,
    retention: { correct: 0, total: 0 }, transfer: { correct: 0, total: 0 },
  }
  // Validate against full history before selecting the assessed topics.
  // Retention and transfer are separate observations, never pair endpoints.
  for (const { event, outcome } of measureAttempts(events, nodes, now)) {
    if (!scope.has(event.topic)) continue
    if (!independentAttempt(event)) {
      report.excluded++
    } else if (outcome === 'retention' || outcome === 'transfer') {
      report[outcome].total++
      if (event.correct) report[outcome].correct++
    } else if ((outcome !== 'practice' && outcome !== 'near') || !recordPractice(pairs, event, outcome)) {
      report.excluded++
    }
  }
  for (const { first, last, end } of pairs.values()) {
    if (end === null) continue
    report.comparable++
    if (first) report[last ? 'stableHigh' : 'regressing']++
    else report[last ? 'improving' : 'stableLow']++
  }
  return report
}
