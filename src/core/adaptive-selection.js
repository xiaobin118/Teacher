// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT
// Adapted from dsh-quiz-tutorial 3.5.0 client/src/adaptive-selection.js.
import { studentModel, bktDefaults } from './student-model.js'
import { dshReview } from './review.js'
import { diagnoseMisconceptions } from './diagnosis.js'

function entropy(p) {
  return p === 0 || p === 1 ? 0 : -p * Math.log2(p) - (1 - p) * Math.log2(1 - p)
}

// BKT-v1 defaults. Expected reduction in uncertainty, not a learning gain.
function informationGain(p) {
  if (p === 0 || p === 1) return 0
  const { guess: g, slip: s } = bktDefaults
  const correct = p * (1 - s) + (1 - p) * g
  return Math.min(1, Math.max(0, entropy(correct) - p * entropy(s) - (1 - p) * entropy(g)))
}

const priorities = ['failure', 'overdue', 'due', 'diagnostic', 'new', 'upcoming']
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
function rank(a, b) {
  return priorities.indexOf(a.reason) - priorities.indexOf(b.reason)
    || Number(b.targeted) - Number(a.targeted)
    || b.gain - a.gain || compare(a.topic, b.topic) || compare(a.quizId, b.quizId)
}

// Teacher presents whole immutable decks. The best eligible question picks
// its deck, without exposing the question, the target or the answer key.
export function selectAdaptiveDeck(candidates, events, now) {
  if (!candidates.length) return
  const reasons = new Map(dshReview(events, now).map(row => [row.topic,
    row.reviewReason === 'independent_failure' ? 'failure' : row.status]))
  if (!reasons.size) return { quizId: candidates[0].quizId, reason: 'untried' }
  const prior = informationGain(bktDefaults.prior)
  const gains = new Map(studentModel(events, now).map(row =>
    [row.topic, row.masteryEstimate == null ? prior : informationGain(row.masteryEstimate)]))
  const unresolved = new Set(diagnoseMisconceptions(events, now)
    .filter(row => row.state !== 'improving').map(row => row.topic + '/' + row.misconceptionId))
  let best
  for (const { quizId, knowledgeId: topic, verificationTargets } of candidates) {
    const candidate = { quizId, topic, reason: reasons.get(topic) ?? 'new', gain: gains.get(topic) ?? prior,
      targeted: !!verificationTargets?.some(id => unresolved.has(topic + '/' + id)) }
    if (!best || rank(candidate, best) < 0) best = candidate
  }
  return { quizId: best.quizId, reason: best.reason }
}
