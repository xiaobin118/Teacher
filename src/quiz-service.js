import { changeTopic, effectiveDeck, topicDetails } from './quiz/topics.js'
import { fail } from './shared/contracts.js'
import { quizCommands, checkCapacity } from './quiz/schema.js'
import { openBank, currentSession } from './quiz/repository.js'
import { describe, applyAttempt } from './quiz/attempt.js'
import { exposureIndex, collectEvidence, selectPending, deckSignals } from './quiz/evidence.js'

export { quizCommands }

export function selectPendingQuiz(store, courseId, now) {
  const sessionId = currentSession(store, courseId)
  if (!sessionId) return
  const bank = openBank(store)
  const pending = bank.decks.filter(q => q.courseId === courseId && q.sessionId === sessionId && !q.attempts)
  if (pending.length) return selectPending(pending, bank.observed(), courseId, now)
}

export function readEvidence(store, onlyCourse) {
  return collectEvidence(exposureIndex(openBank(store).observed()), onlyCourse)
}

// Keep review labels and retained attempts on one immutable bank snapshot.
export function reviewSnapshot(store, owner) {
  const bank = openBank(store)
  const index = exposureIndex(bank.observed())
  const titles = new Map(index.decks.filter(q => q.courseId === owner.courseId && q.sessionId === owner.sessionId)
    .map(q => [q.quizId, q.title]))
  return { revision: bank.revision, titles, events: collectEvidence(index, owner.courseId) }
}

export function quizSummary(store, courseId) {
  if (!store.readResource) return null
  const sessionId = currentSession(store, courseId)
  if (!sessionId) return null
  return quizSignals(store, courseId, sessionId).summary
}

// Keep the snapshot private. None of the serialized signals include question
// text or answer keys, and exposure replay remains lazy.
export function quizSignals(store, courseId, sessionId) {
  const bank = openBank(store)
  const decks = bank.decks.filter(q => q.courseId === courseId && q.sessionId === sessionId)
  return { ...deckSignals(decks.map(effectiveDeck)), evidence: () => collectEvidence(exposureIndex(bank.observed())) }
}

export function runQuiz(store, command, args, now = Date.now) {
  if (!Object.hasOwn(quizCommands, command)) fail('invalid')
  const parsed = quizCommands[command].safeParse(args)
  if (!parsed.success) fail('invalid')
  const input = parsed.data
  const { revision, decks, session, save } = openBank(store)
  if (command === 'quiz_list') {
    return { revision, quizzes: decks.filter(q => (!input.courseId || q.courseId === input.courseId)
      && session(q.courseId) === q.sessionId).map(describe) }
  }
  const current = decks.find(q => q.quizId === input.quizId)
  if (command === 'quiz_save') {
    if (current) fail('conflict')
    const sessionId = session(input.courseId)
    if (!sessionId) fail('not_found')
    const deck = { ...input, sessionId, attempts: 0, latest: null, missed: [] }
    const value = [...decks, deck]
    checkCapacity(value, revision)
    return { revision: save(deck, value), ...describe(deck) }
  }
  if (!current || session(current.courseId) !== current.sessionId) fail('not_found')
  if (input.courseId && input.courseId !== current.courseId) fail('not_found')
  if (command === 'quiz_topic') return topicDetails(current, input, revision)
  if (command !== 'quiz_open' && input.revision !== revision) fail('conflict')
  if (command === 'quiz_topic_save') {
    if (input.sessionId !== current.sessionId) fail('conflict')
    const { originalTopic } = topicDetails(current, input, revision)
    const topic = input.target ?? originalTopic
    if (topic === input.topic) return { revision, topic, originalTopic }
    const updated = changeTopic(current, input.index, input.target)
    const value = decks.map(deck => deck === current ? updated : deck)
    checkCapacity(value, revision)
    return { revision: save(current, value), topic, originalTopic }
  }
  const timestamp = command === 'quiz_submit' ? now() : undefined
  const { updated, result } = applyAttempt(command === 'quiz_open' ? effectiveDeck(current) : current, command, input, revision, timestamp)
  if (!updated) return result
  // Keep the most recent scored attempt first. Hints never reorder the bank.
  const value = command === 'quiz_submit' ? [updated, ...decks.filter(q => q !== current)]
    : decks.map(q => q === current ? updated : q)
  return { revision: save(updated, value), ...result }
}
