import { fail } from '../shared/errors.js'
import { openRepository } from '../shared/repository.js'
import { effectiveDeck } from './topics.js'
import { stored } from './schema.js'

export function currentSession(store, courseId) {
  return store.read(courseId)?.session.sessionId
}

// One validated snapshot per request. Preserve archived entries in the bank
// for revision checks, but exclude them from learner-facing projections.
export function openBank(store) {
  if (!store.read) fail('unsupported')
  const { revision, value: decks, save: commit } = openRepository(store, 'quizzes', stored, [])
  const sessions = new Map()
  function session(courseId) {
    if (!sessions.has(courseId)) sessions.set(courseId, currentSession(store, courseId))
    return sessions.get(courseId)
  }
  function observed() {
    // A lazy signal may be replayed after another process archives a course.
    sessions.clear()
    return decks.filter(q => (q.attempts || q.pending) && session(q.courseId) === q.sessionId).map(effectiveDeck)
  }
  function save({ courseId, sessionId }, value) {
    return commit(value, { courseId, sessionId })
  }
  return { revision, decks, session, observed, save }
}
