import { collectEvidence } from './evidence.js'
import { effectiveDeck } from './topics.js'

// Decode only this deck. Cross-course familiarity, author text and answer
// semantics are deliberately absent from a personal record export.
export function exportRecord(deck) {
  const { quizId, attempts, latest, missed, pending, topicOverrides, questions } = deck
  const hints = [], corrections = []
  for (const [index, question] of questions.entries()) {
    const number = index + 1
    const level = Number(pending?.[index])
    if (level) hints.push({ number, level })
    const topic = topicOverrides?.[index]
    if (topic) corrections.push({ number, originalTopic: question.knowledgeId, topic })
  }
  const evidence = collectEvidence({ decks: [effectiveDeck(deck)], familiar: new Set() })
  const events = evidence.map(({ index, attempt, timestamp, topic, correct, retry, assisted, hintLevel, familyId, role }) =>
    ({ number: index + 1, attempt, timestamp, topic, correct, retry, assisted,
      ...(hintLevel !== undefined && { hintLevel }), ...(familyId && { familyId }), ...(role && { role }) }))
  return { quizId, attempts, latest: latest && { ...latest }, missedNumbers: missed.map(i => i + 1),
    hints, corrections, events }
}

// A reset can return deck and attempt counts to a previous checkpoint's
// values. Keep one monotonic marker per session in the same atomic bank write.
export function resetRecords(decks, owner, resetRevision) {
  let marked = false
  return decks.map(deck => {
    if (deck.courseId !== owner.courseId || deck.sessionId !== owner.sessionId) return deck
    const { courseId, sessionId, quizId, title, questions } = deck
    const fresh = { courseId, sessionId, quizId, title, questions, attempts: 0, latest: null, missed: [] }
    if (!marked) {
      fresh.resetRevision = resetRevision
      marked = true
    }
    return fresh
  })
}
