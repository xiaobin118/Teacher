// @ts-check
import { fail } from '../shared/errors.js'

/**
 * @typedef {{knowledgeId: string, role?: string, sourceTopic?: string, prompt: string}} Question
 * @typedef {{questions: Question[], topicOverrides?: (string | null)[],
 *   history?: {outcomes: string}[], courseId: string, sessionId: string, quizId: string}} Deck
 */

/** @param {Deck} deck */
export function validOverrides({ topicOverrides, questions, history }) {
  if (!topicOverrides) return true
  return !!history?.length && topicOverrides.length === questions.length && topicOverrides.some(Boolean) &&
    topicOverrides.every((target, index) => {
      const question = questions[index]
      return target === null || (!!question && target !== question.knowledgeId &&
        !(question.role === 'transfer' && question.sourceTopic === target))
    })
}

// Apply before exposure matching so duplicate detection, recommendations and
// scoring all see the same question identity. Never persist this projection.
/** @template {Deck} T @param {T} deck */
export function effectiveDeck(deck) {
  if (!deck.topicOverrides) return deck
  const questions = deck.questions.map((question, index) => {
    const knowledgeId = deck.topicOverrides?.[index]
    return knowledgeId ? { ...question, knowledgeId } : question
  })
  return { ...deck, questions }
}

/**
 * @param {Deck} deck
 * @param {{courseId: string, index: number, topic: string}} input
 * @param {number} revision
 */
export function topicDetails(deck, { courseId, index, topic }, revision) {
  const question = deck.questions[index]
  if (courseId !== deck.courseId || !question) return fail('not_found')
  const attempts = deck.history?.filter(row => row.outcomes[index] !== '-').length
  if (!attempts) return fail('illegal')
  const originalTopic = question.knowledgeId
  if (topic !== (deck.topicOverrides?.[index] ?? originalTopic)) return fail('conflict')
  return { courseId, sessionId: deck.sessionId, quizId: deck.quizId, index, revision, topic,
    originalTopic, prompt: question.prompt, attempts }
}

/**
 * A null target restores the authored topic. Remove an empty overlay so a
 * restored deck has exactly the same format as a never-corrected one.
 * @template {Deck} T
 * @param {T} deck
 * @param {number} index
 * @param {string | null} target
 */
export function changeTopic(deck, index, target) {
  const question = deck.questions[index]
  if (!question) return fail('not_found')
  const topic = target === question.knowledgeId ? null : target
  if (topic && question.role === 'transfer' && question.sourceTopic === topic) return fail('invalid')
  const topicOverrides = deck.questions.map((_, i) => i === index ? topic : deck.topicOverrides?.[i] ?? null)
  const updated = { ...deck }
  if (topicOverrides.some(Boolean)) updated.topicOverrides = topicOverrides
  else delete updated.topicOverrides
  return updated
}
