// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

import { evidenceSource, independentAttempt, recent, retainedAttempts } from './evidence.js'
import { HISTORY_STABLE_ID_PATTERN } from './validation.js'

const id = value => typeof value === 'string' && HISTORY_STABLE_ID_PATTERN.test(value)
const ids = values => new Set(Array.isArray(values) ? values.filter(id) : [])
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const questionKey = e => e.quizId + '/' + e.index
const priority = ['needs_reassessment', 'needs_verification', 'repeated', 'suspected', 'improving']

// Apply the desktop eligibility window and first-family rule to both paths.
function replay(events, now) {
  const rows = retainedAttempts(events, now).filter(e => now - e.timestamp <= recent
    && id(e.topic) && id(e.familyId) && id(e.quizId) && typeof e.correct === 'boolean').sort((a, b) =>
    a.timestamp - b.timestamp || Number(a.correct) - Number(b.correct)
    || compare(a.quizId, b.quizId) || a.index - b.index
    || compare(a.misconceptionId ?? '', b.misconceptionId ?? ''))
  const seen = new Set()
  const independent = new Set()
  for (const e of rows) {
    const key = e.topic + '/' + e.familyId
    if (seen.has(key) || !independentAttempt(e)) continue
    seen.add(key)
    independent.add(e)
  }
  return { rows, independent }
}

// Adapted from DSH 3.5.0 client/src/diagnosis.js, classifyMisconceptionState
// with its default policy. As in the review plan, only supported IDs qualify.
function classifyMisconceptionState(row, lastCounter, lastFailure) {
  if (row.counterevidenceCount) {
    // A simultaneous miss stays visible, even in a mixed submission.
    if (row.lastSupportingAt >= lastCounter || lastFailure >= lastCounter) return 'needs_reassessment'
    return 'improving'
  }
  if (lastFailure >= 0) return 'needs_reassessment'
  if (row.distinctQuestions >= 2 || row.distinctFamilies >= 2) return 'needs_verification'
  if (row.supportingEvidenceCount >= 2) return 'repeated'
  return 'suspected'
}

// DSH deriveMisconceptionEvidence / aggregateMisconceptions, scoped by topic.
// First collect actual distractors, then check explicit targets against their
// supporting question keys. Never mine prompts or legacy question-level tags.
function targets({ rows, independent }, explain = false) {
  const groups = new Map()
  for (const e of independent) {
    if (e.correct) continue
    for (const misconceptionId of ids(e.misconceptionIds)) {
      const key = e.topic + '/' + misconceptionId
      if (!groups.has(key)) groups.set(key, {
        topic: e.topic, misconceptionId, support: [], questions: new Set(), checks: [],
      })
      const group = groups.get(key)
      group.support.push(e)
      group.questions.add(questionKey(e))
    }
  }
  for (const e of rows) {
    for (const target of ids(e.verificationTargets)) groups.get(e.topic + '/' + target)?.checks.push(e)
  }
  const result = []
  for (const { topic, misconceptionId, support, questions, checks } of groups.values()) {
    const row = {
      topic, misconceptionId, supportingEvidenceCount: support.length,
      counterevidenceCount: 0, inconclusiveCount: 0,
      distinctQuestions: questions.size, distinctFamilies: new Set(support.map(e => e.familyId)).size,
      distinctDecks: new Set(support.map(e => e.quizId)).size, lastSupportingAt: support.at(-1).timestamp,
    }
    let lastCounter = null, lastFailure = null
    const claimed = new Set()
    for (const e of checks) {
      const key = questionKey(e)
      const claim = key + '/' + e.correct
      const fresh = independent.has(e) && !questions.has(key) && !claimed.has(claim)
      if (fresh) claimed.add(claim)
      if (fresh && e.correct) {
        row.counterevidenceCount++
        lastCounter = e
      } else {
        row.inconclusiveCount++
        if (fresh) lastFailure = e
      }
    }
    row.state = classifyMisconceptionState(row, lastCounter?.timestamp ?? -1, lastFailure?.timestamp ?? -1)
    if (explain) row.basis = {
      support: evidenceSource(support.at(-1)),
      counter: evidenceSource(lastCounter),
      failure: evidenceSource(lastFailure),
    }
    result.push(row)
  }
  return result.sort((a, b) => priority.indexOf(a.state) - priority.indexOf(b.state)
    || b.distinctQuestions - a.distinctQuestions || b.supportingEvidenceCount - a.supportingEvidenceCount
    || b.lastSupportingAt - a.lastSupportingAt || compare(a.topic, b.topic)
    || compare(a.misconceptionId, b.misconceptionId))
}

export function diagnoseMisconceptions(events, now) {
  return targets(replay(events, now))
}

export function explainMisconceptions(events, now) {
  return targets(replay(events, now), true)
}

// Legacy tags remain tentative probes with their original topic-wide expiry.
export function diagnose(events, now) {
  const history = replay(events, now)
  const correctAt = new Map()
  const errors = []
  for (const e of history.independent) {
    if (e.correct) correctAt.set(e.topic, e.timestamp)
    else if (e.misconceptionIds === undefined && id(e.misconceptionId)) errors.push(e)
  }

  const groups = new Map()
  for (const { topic, misconceptionId, timestamp, quizId } of errors) {
    // An independent success retires older suggestions on the same topic.
    // Simultaneous misses remain visible even in a mixed submission.
    if (timestamp < (correctAt.get(topic) ?? 0)) continue
    const key = topic + '/' + misconceptionId
    if (!groups.has(key)) groups.set(key, { topic, misconceptionId, count: 0, quizzes: new Set() })
    const group = groups.get(key)
    group.count++
    group.lastAt = timestamp
    group.quizzes.add(quizId)
  }
  const precise = []
  for (const row of targets(history)) {
    const { topic, misconceptionId, supportingEvidenceCount: count, lastSupportingAt: lastAt } = row
    if (row.state === 'improving') continue
    groups.delete(topic + '/' + misconceptionId)
    precise.push({ topic, misconceptionId, count, lastAt, action: row.distinctDecks >= 2 ? 'explain' : 'contrast' })
  }
  const legacy = [...groups.values()].map(({ quizzes, ...row }) => ({
    ...row, action: quizzes.size >= 2 ? 'explain' : 'contrast',
  })).sort((a, b) => Number(b.action === 'explain') - Number(a.action === 'explain')
    || b.count - a.count || b.lastAt - a.lastAt
    || compare(a.topic, b.topic) || compare(a.misconceptionId, b.misconceptionId))
  return [...precise, ...legacy].slice(0, 3)
}
