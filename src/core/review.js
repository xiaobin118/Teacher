// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

import { checkStatus, evidenceSource, independentAttempt, retainedAttempts } from './evidence.js'
import { observationsByTopic } from './student-model.js'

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
  let basis = null
  let delayedChecks = 0
  let dueAt = null
  let intervalDays = null
  events.sort(chronological)
  for (const event of events) {
    const { timestamp, quizId } = event
    // A quiz ID identifies one immutable deck. Repeating a deck or answering
    // multiple questions about this topic in it cannot count as a fresh check.
    if (!independentAttempt(event) || seen.has(quizId)) continue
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
    } else {
      // An early success changes the queue's context, not its deadline.
      latest = event
      continue
    }
    // A miss exactly at the deadline replaces the basis even when dueAt
    // happens to have the same numeric value as before.
    basis = event
    latest = event
  }
  const source = latest ?? events.at(-1)
  const { topic, courseId, quizId, timestamp } = source
  let status
  if (!latest) status = checkStatus(source)
  else status = !latest.correct ? 'refresh' : dueAt <= now ? 'due' : 'scheduled'
  const row = { topic, courseId, quizId, timestamp, correct: latest?.correct ?? null,
    status, dueAt, intervalDays, delayedChecks }
  return { row, basis: basis ?? source }
}

// Call with a single topic's evidence. Without an independent observation,
// identify the same attempt the queue used to explain the missing deadline.
export function reviewWithBasis(events, now) {
  const group = retainedAttempts(events, now)
  if (!group.length) return { review: null, basis: null }
  const { row, basis } = reviewTopic(group, now)
  return { review: row, basis: evidenceSource(basis) }
}

// Input is readEvidence(store), already scoped to current course sessions.
// The queue is a practice schedule, with no mastery or progression decisions.
export function reviewQueue(events, now) {
  const groups = new Map()
  for (const event of retainedAttempts(events, now)) {
    if (!groups.has(event.topic)) groups.set(event.topic, [])
    groups.get(event.topic).push(event)
  }
  return [...groups.values()].map(group => reviewTopic(group, now).row).sort((a, b) =>
    priority[a.status] - priority[b.status] || a.dueAt - b.dueAt || compare(a.topic, b.topic))
}

// Reference schedule adapted from dsh-quiz-tutorial 3.5.0
// client/src/review-scheduler.js. Keep the desktop queue above authoritative.
export function dshReview(events, now) {
  const queue = []
  for (const [topic, group] of observationsByTopic(events, now)) {
    let stage = 0
    let nextReviewAt = null
    let reviewReason = 'insufficient_evidence'
    let targeted = false
    for (const event of group) {
      if (!independentAttempt(event)) continue
      targeted = Array.isArray(event.verificationTargets) && event.verificationTargets.length > 0
      if (!event.correct) {
        stage = 0
        nextReviewAt = null
        reviewReason = 'independent_failure'
      } else if (nextReviewAt === null || event.timestamp >= nextReviewAt) {
        stage = Math.min(stage + 1, intervals.length)
        nextReviewAt = event.timestamp + intervals[stage - 1] * day
        reviewReason = 'scheduled'
      }
    }
    let status = 'diagnostic'
    let priority = reviewReason === 'independent_failure' ? 400 : 100
    if (nextReviewAt !== null) {
      if (now < nextReviewAt) {
        status = 'upcoming'
        priority = 0
      } else if (now - nextReviewAt < day) {
        status = 'due'
        priority = 200
      } else {
        status = 'overdue'
        priority = 300
      }
    }
    if (targeted) priority++
    queue.push({ topic, status, nextReviewAt, stage, priority, reviewReason, policyVersion: 'elapsed-v1' })
  }
  return queue.sort((a, b) => b.priority - a.priority
    || a.nextReviewAt - b.nextReviewAt || compare(a.topic, b.topic))
}
