// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

export const recent = 30 * 86_400_000

export function independentAttempt(event) {
  return event.retry === false && !event.familiar && event.assisted === false
    && !event.hintLevel && !event.solutionSeen && !event.externalHelp
    && typeof event.correct === 'boolean'
}
const priority = ['missed', 'unknown', 'assisted', 'unverified', 'retry', 'stale', 'correct']

function classify(event, now) {
  if (now - event.timestamp > recent) return 'stale'
  if (event.retry || event.familiar) return 'retry'
  if (event.assisted === true) return 'assisted'
  if (!independentAttempt(event)) return 'unverified'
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
    const candidate = { id, reason: classify(event, now), timestamp }
    if (previous.timestamp === null || prefer(candidate, previous)) rows.set(id, candidate)
  }
  return [...rows.values()].sort((a, b) => priority.indexOf(a.reason) - priority.indexOf(b.reason)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
