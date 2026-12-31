import { reviewQueue } from './review.js'
import { measureAttempts } from './transfer.js'

const roles = new Set(['practice', 'near', 'debug', 'transfer', 'retention'])
const historyLimit = 12
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

// A mixed submission is a miss. Among simultaneous misses, keep a delayed
// miss visible even when an ordinary question was also missed.
function newestFirst(a, b) {
  return b.timestamp - a.timestamp || Number(a.correct) - Number(b.correct)
    || Number(b.kind === 'retention') - Number(a.kind === 'retention')
    || compare(a.courseId, b.courseId) || compare(a.kind, b.kind)
    || compare(a.quizId ?? '', b.quizId ?? '') || (a.number ?? 0) - (b.number ?? 0)
    || compare(a.familyId ?? '', b.familyId ?? '')
}

// Keep the desktop queue authoritative. An early successful check can
// change the latest source without moving the already scheduled deadline.
function reviewSource(row) {
  if (!row) return null
  const { status, intervalDays, dueAt, courseId, quizId, timestamp } = row
  return { status, intervalDays, dueAt, courseId, quizId, timestamp }
}

function memoryState(checks) {
  const latest = checks[0]
  if (!latest) return 'unverified'
  if (!latest.correct) {
    const lapsed = latest.kind === 'retention'
      && checks.some(row => row.correct && row.timestamp < latest.timestamp)
    return lapsed ? 'lapsed' : 'missed'
  }
  for (const row of checks) {
    if (!row.correct) break
    if (row.kind === 'retention') return 'retained'
  }
  return 'initial'
}

function count(metric, correct) {
  metric.total++
  if (correct) metric.correct++
}

export function topicMemory(events, nodes, topic, now, offset = 0) {
  const independent = { total: 0, correct: 0 }
  const retention = { total: 0, correct: 0 }
  const transfer = { total: 0, correct: 0 }
  const courses = new Map()
  const rows = []
  // Cross-topic transfer baselines must be checked before selecting the target.
  for (const { event, outcome } of measureAttempts(events, nodes, now)) {
    if (event.topic !== topic || typeof event.correct !== 'boolean') continue
    const { timestamp, courseId, correct, quizId, index, familyId } = event
    const row = { timestamp, courseId, kind: outcome, correct }
    if (event.corrected) row.corrected = true
    if (quizId) row.quizId = quizId
    if (Number.isSafeInteger(index) && index >= 0) row.number = index + 1
    if (familyId) row.familyId = familyId
    rows.push(row)
    if (!courses.has(courseId)) courses.set(courseId, { courseId, total: 0, correct: 0 })
    if (!roles.has(outcome)) continue
    count(independent, correct)
    count(courses.get(courseId), correct)
    if (outcome === 'retention') count(retention, correct)
    if (outcome === 'transfer') count(transfer, correct)
  }
  rows.sort(newestFirst)
  const checks = rows.filter(row => roles.has(row.kind))
  const history = rows.slice(offset, offset + historyLimit)
  // Scheduling has its own eligibility rules, independent of measured outcomes.
  const [review] = reviewQueue(events.filter(e => e.topic === topic), now)
  return {
    topic, state: rows.length ? memoryState(checks) : 'empty', independent, retention, transfer,
    courses: [...courses.values()].sort((a, b) => compare(a.courseId, b.courseId)),
    lastAt: rows[0]?.timestamp ?? null, lastIndependentAt: checks[0]?.timestamp ?? null,
    dueAt: review?.dueAt ?? null, review: reviewSource(review), history, omitted: Math.max(0, rows.length - offset - history.length),
  }
}
