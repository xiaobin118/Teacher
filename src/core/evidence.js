// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

export const recent = 30 * 86_400_000

// Only local, immutable locators belong in the explanation. Never copy the
// event itself (session, choices, hints or answer content).
export function evidenceSource(event) {
  if (!event) return null
  const { courseId, quizId, timestamp, index } = event
  const number = Number.isSafeInteger(index) && index >= 0 ? index + 1 : null
  return { courseId, quizId, number, timestamp }
}

export function attemptExclusion(event) {
  if (event.retry) return 'retry'
  if (event.familiar) return 'familiar'
  if (event.assisted === true || event.hintLevel || event.solutionSeen || event.externalHelp) return 'assisted'
  if (event.retry !== false || event.assisted !== false || typeof event.correct !== 'boolean') return 'unknown'
  return null
}

export function independentAttempt(event) {
  return attemptExclusion(event) === null
}

// As in DSH deriveQuizEvidence, keep the first retained occurrence before
// applying the clock cutoff. Never infer an attempt ID from a timestamp.
export function retainedAttempts(events, now) {
  const seen = new Set()
  return events.filter(({ timestamp, courseId, sessionId, quizId, index, attempt }) => {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return false
    if (courseId && sessionId && quizId && Number.isSafeInteger(index) && index >= 0
      && Number.isSafeInteger(attempt) && attempt > 0) {
      const key = JSON.stringify([courseId, sessionId, quizId, index, attempt])
      if (seen.has(key)) return false
      seen.add(key)
    }
    return timestamp <= now
  })
}

const priority = ['missed', 'unknown', 'assisted', 'unverified', 'retry', 'stale', 'correct']

export function checkStatus(event) {
  const reason = attemptExclusion(event)
  if (reason === 'familiar') return 'retry'
  if (reason === 'unknown') return 'unverified'
  if (reason) return reason
  return event.correct ? 'correct' : 'missed'
}

// Rank potential follow-up checks, never mastery. A recent, self-reported
// unaided first attempt takes precedence over later retries or assisted work.
// Multiple questions in the same submission can share a topic and timestamp.
function prefer(candidate, previous) {
  const diagnostic = row => row.reason === 'missed' || row.reason === 'correct'
  if (diagnostic(candidate) !== diagnostic(previous)) return diagnostic(candidate)
  if (candidate.timestamp !== previous.timestamp) return candidate.timestamp > previous.timestamp
  return priority.indexOf(candidate.reason) < priority.indexOf(previous.reason)
}

export function rankParents(parentIds, events, now) {
  const rows = new Map([...parentIds].map(id => [id, { id, reason: 'unknown', timestamp: null }]))
  for (const event of events) {
    const { topic: id, timestamp } = event
    const previous = rows.get(id)
    if (!previous || !Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > now) continue
    const candidate = { id, reason: now - timestamp > recent ? 'stale' : checkStatus(event), timestamp }
    if (previous.timestamp === null || prefer(candidate, previous)) rows.set(id, candidate)
  }
  return [...rows.values()].sort((a, b) => priority.indexOf(a.reason) - priority.indexOf(b.reason)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
