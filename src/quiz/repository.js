import { fail } from '../shared/contracts.js'
import { stored } from './schema.js'

export function currentSession(store, courseId) {
  return store.read(courseId)?.session.sessionId
}

function load(store) {
  if (!store.readResource || !store.read) fail('unsupported')
  const data = store.readResource('quizzes')
  if (data === null) return { revision: 0, value: [] }
  const parsed = stored.safeParse(data)
  if (!parsed.success) fail('corrupt')
  return parsed.data
}

// One validated snapshot per request. Preserve archived entries in the bank
// for revision checks, but exclude them from learner-facing projections.
export function openBank(store) {
  const { revision, value: decks } = load(store)
  const sessions = new Map()
  function session(courseId) {
    if (!sessions.has(courseId)) sessions.set(courseId, currentSession(store, courseId))
    return sessions.get(courseId)
  }
  function observed() {
    // A lazy signal may be replayed after another process archives a course.
    sessions.clear()
    return decks.filter(q => (q.attempts || q.pending) && session(q.courseId) === q.sessionId)
  }
  function save({ courseId, sessionId }, value) {
    if (!store.writeResource) fail('unsupported')
    return store.writeResource('quizzes', revision, value, { courseId, sessionId }).revision
  }
  return { revision, decks, session, observed, save }
}
