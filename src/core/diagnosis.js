// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

const windowMs = 30 * 86_400_000
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(value)
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

function independent(event, now) {
  return Number.isSafeInteger(event.timestamp) && event.timestamp >= 0
    && event.timestamp <= now && now - event.timestamp <= windowMs
    && event.retry === false && !event.familiar && event.assisted === false
    && !event.hintLevel && !event.solutionSeen && !event.externalHelp
    && typeof event.correct === 'boolean' && id(event.topic) && id(event.familyId) && id(event.quizId)
}

// Author-supplied tags suggest questions to ask. They cannot establish why
// an answer was wrong. Only a new independent family can change the evidence.
export function diagnose(events, now) {
  const rows = events.filter(e => independent(e, now)).sort((a, b) =>
    a.timestamp - b.timestamp || Number(a.correct) - Number(b.correct)
    || compare(a.quizId, b.quizId) || compare(a.misconceptionId ?? '', b.misconceptionId ?? ''))
  const seen = new Set()
  const correctAt = new Map()
  const errors = []
  for (const e of rows) {
    const key = e.topic + '/' + e.familyId
    if (seen.has(key)) continue
    seen.add(key)
    if (e.correct) correctAt.set(e.topic, e.timestamp)
    else if (id(e.misconceptionId)) errors.push(e)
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
  return [...groups.values()].map(({ quizzes, ...row }) => ({
    ...row, action: quizzes.size >= 2 ? 'explain' : 'contrast',
  })).sort((a, b) => Number(b.action === 'explain') - Number(a.action === 'explain')
    || b.count - a.count || b.lastAt - a.lastAt
    || compare(a.topic, b.topic) || compare(a.misconceptionId, b.misconceptionId)).slice(0, 3)
}
