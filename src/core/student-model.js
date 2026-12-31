// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT
// Adapted from dsh-quiz-tutorial 3.5.0 client/src/student-model.js.

import { evidenceSource, independentAttempt, retainedAttempts } from './evidence.js'

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

// Both DSH projections consume the same retained Teacher observations.
// readEvidence already resolved content and family exposure across courses.
export function observationsByTopic(events, now) {
  const groups = new Map()
  const ordered = retainedAttempts(events, now).sort((a, b) => a.timestamp - b.timestamp
    || compare(a.quizId, b.quizId) || a.index - b.index || a.attempt - b.attempt)
  for (const event of ordered) {
    const { topic } = event
    if (typeof topic !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(topic)) continue
    if (!groups.has(topic)) groups.set(topic, [])
    groups.get(topic).push(event)
  }
  return groups
}

// DSH bkt-v1 defaults, binary observation weights, no learning transition.
// Never round the posterior between updates: a long streak must be reversible.
export const bktDefaults = Object.freeze({ prior: 0.5, guess: 0.25, slip: 0.10 })
const { prior: p0, guess: g, slip: s } = bktDefaults
const success = Math.log1p(-s) - Math.log(g)
const failure = Math.log(s) - Math.log1p(-g)

function bktEstimate(odds) {
  const ratio = Math.exp(-Math.abs(odds))
  return odds < 0 ? ratio / (1 + ratio) : 1 / (1 + ratio)
}

export function studentModel(events, now) {
  return estimate(events, now, false)
}

export function explainStudentModel(events, now) {
  return estimate(events, now, true)
}

function estimate(events, now, explain) {
  const rows = []
  for (const [topic, group] of observationsByTopic(events, now)) {
    const questions = new Set()
    let odds = Math.log(p0) - Math.log1p(-p0)
    let successfulEvidenceCount = 0
    let failedEvidenceCount = 0
    let latest
    let lastIndependentSuccessAt = null
    for (const event of group) {
      questions.add(JSON.stringify([event.quizId, event.index]))
      if (!independentAttempt(event)) continue
      latest = event
      odds += event.correct ? success : failure
      if (event.correct) {
        successfulEvidenceCount++
        lastIndependentSuccessAt = event.timestamp
      } else failedEvidenceCount++
    }
    const independentEvidenceCount = successfulEvidenceCount + failedEvidenceCount
    rows.push({
      ...(explain && { basis: evidenceSource(latest) }),
      topic, modelVersion: 'bkt-v1', policyVersion: 'teacher-independent-v1', calibrated: false,
      masteryEstimate: independentEvidenceCount ? bktEstimate(odds) : null,
      totalEvidenceCount: group.length, independentEvidenceCount, distinctQuestionCount: questions.size,
      successfulEvidenceCount, failedEvidenceCount, firstObservedAt: group[0].timestamp,
      lastObservedAt: group.at(-1).timestamp, lastIndependentSuccessAt,
      evidenceStatus: independentEvidenceCount === 0 ? 'unknown'
        : independentEvidenceCount === 1 ? 'insufficient_evidence' : 'estimated',
    })
  }
  return rows.sort((a, b) => compare(a.topic, b.topic))
}
