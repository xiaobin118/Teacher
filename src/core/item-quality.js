// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT
// Adapted from dsh-quiz-tutorial 3.5.0 client/src/item-quality.js.
import { independentAttempt, retainedAttempts } from './evidence.js'

// Input is readEvidence for one course. Quiz IDs are immutable, and the
// retained history can be shorter than the learner's lifetime attempt count.
// Only review attempted items. Flags describe this history, not item validity.
export function itemQuality(events, now) {
  const items = new Map()
  const families = new Map()
  for (const event of retainedAttempts(events, now)) {
    const { quizId, index, topic, familyId = null, correct } = event
    const key = quizId + '/' + index
    if (!items.has(key)) items.set(key, {
      row: { quizId, number: index + 1, topic, familyId, attemptCount: 0, independentCount: 0,
        correctCount: 0, missCount: 0, flags: [] },
      counts: new Map(), independentTags: [],
    })
    const { row, counts, independentTags } = items.get(key)
    const independent = event.attempt === 1 && independentAttempt(event)
    row.attemptCount++
    if (independent) {
      row.independentCount++
      if (correct) row.correctCount++
    }
    if (correct) continue
    row.missCount++
    // Multiple options can represent one tag. Never infer an option index
    // from a tag or treat a legacy question-level hypothesis as a selection.
    for (const id of new Set(event.misconceptionIds)) {
      const tag = topic + '/' + id
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
      if (!independent || !familyId) continue
      if (!families.has(tag)) families.set(tag, new Set())
      families.get(tag).add(familyId)
      independentTags.push(tag)
    }
  }
  const rows = []
  let flaggedCount = 0
  for (const { row, counts, independentTags } of items.values()) {
    if (row.missCount >= 2) row.flags.push('repeated-miss')
    if ([...counts.values()].some(count => count >= 2)) row.flags.push('repeated-tag')
    if (independentTags.some(tag => families.get(tag).size >= 2)) row.flags.push('cross-family')
    if (row.flags.length) flaggedCount++
    rows.push(row)
  }
  rows.sort((a, b) => Number(!!b.flags.length) - Number(!!a.flags.length)
    || (a.quizId < b.quizId ? -1 : a.quizId > b.quizId ? 1 : 0) || a.number - b.number)
  return { rows, flaggedCount }
}
