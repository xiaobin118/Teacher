// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

const day = 86_400_000
const intervals = [1, 3, 7, 14, 30]
const priority = { refresh: 0, due: 1, assisted: 2, unverified: 2, retry: 2, scheduled: 3 }
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

// A mixed submission calls for another check on this specific topic. Process
// misses first so simultaneous successes cannot hide one or add another step.
function chronological(a, b) {
  return a.timestamp - b.timestamp || Number(a.correct) - Number(b.correct)
    || compare(a.courseId, b.courseId) || compare(a.quizId, b.quizId)
    || Number(a.retry) - Number(b.retry) || a.index - b.index
}

function reviewTopic(events, now) {
  const seen = new Set()
  let latest = null
  let delayedChecks = 0
  let dueAt = null
  let intervalDays = null
  events.sort(chronological)
  for (const event of events) {
    const { timestamp, quizId } = event
    // A quiz ID identifies one immutable deck. Repeating a deck or answering
    // multiple questions about this topic in it cannot count as a fresh check.
    if (event.retry !== false || event.familiar || seen.has(quizId)) continue
    if (event.assisted !== false || typeof event.correct !== 'boolean') continue
    seen.add(quizId)
    if (latest?.timestamp === timestamp) continue
    if (!event.correct) {
      delayedChecks = 0
      intervalDays = 0
      dueAt = timestamp
    } else if (!latest || !latest.correct) {
      // After a miss, allow a full elapsed day before starting a new sequence.
      if (latest && timestamp - latest.timestamp < day) continue
      intervalDays = intervals[0]
      dueAt = timestamp + day
    } else if (timestamp >= dueAt) {
      delayedChecks++
      intervalDays = intervals[Math.min(delayedChecks, intervals.length - 1)]
      dueAt = timestamp + intervalDays * day
    }
    // An early success updates context but never moves an existing deadline.
    latest = event
  }
  const source = latest ?? events.at(-1)
  const { topic, courseId, quizId, timestamp } = source
  let status
  if (!latest) status = source.retry || source.familiar ? 'retry' : source.assisted === true ? 'assisted' : 'unverified'
  else status = !latest.correct ? 'refresh' : dueAt <= now ? 'due' : 'scheduled'
  return { topic, courseId, quizId, timestamp, correct: latest?.correct ?? null,
    status, dueAt, intervalDays, delayedChecks }
}

// Input is readEvidence(store), already scoped to current course sessions.
// The queue is a practice schedule, with no mastery or progression decisions.
export function reviewQueue(events, now) {
  const groups = new Map()
  for (const event of events) {
    if (!Number.isSafeInteger(event.timestamp) || event.timestamp < 0 || event.timestamp > now) continue
    if (!groups.has(event.topic)) groups.set(event.topic, [])
    groups.get(event.topic).push(event)
  }
  return [...groups.values()].map(group => reviewTopic(group, now)).sort((a, b) =>
    priority[a.status] - priority[b.status] || a.dueAt - b.dueAt || compare(a.topic, b.topic))
}
