import { z } from 'zod'
import { tutorialCourseKey } from './core/index.js'

const shape = fields => z.strictObject(fields, { error: 'invalid' })
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
const courseId = z.string().refine(tutorialCourseKey)
const text = max => z.string().trim().min(1).max(max)
const unique = values => new Set(values).size === values.length
const choices = z.array(z.int().min(0).max(7)).min(1).max(8).refine(unique)
const question = shape({
  type: z.enum(['single', 'multiple']), prompt: text(800),
  options: z.array(text(300)).min(2).max(8).refine(unique),
  correct: choices.describe('Zero-based option indices, exactly one for single, at least two for multiple.'),
  explanation: text(1200), knowledgeId: id,
}).refine(q => (q.type === 'single') === (q.correct.length === 1)
  && q.correct.every(i => i < q.options.length))
const deck = { courseId, quizId: id, title: text(100), questions: z.array(question).min(1).max(24) }
const open = { quizId: id, retry: z.boolean().optional() }
const revision = z.int().positive()

export const quizCommands = {
  quiz_save: shape(deck),
  quiz_list: shape({ courseId: courseId.optional() }),
  quiz_open: shape(open),
  quiz_submit: shape({ ...open, revision, answers: z.array(choices).min(1).max(24), assisted: z.boolean().optional() }),
}

// Each character is a result at the immutable question index. A dash skips a
// question during mistake review. No learner choices or duplicated topic text.
const HISTORY_LIMIT = 16
const batch = shape({
  attempt: revision, timestamp: z.int().nonnegative().max(8.64e15),
  assisted: z.boolean().nullable(), outcomes: z.string().regex(/^[01-]{1,24}$/),
})

function validHistory(q) {
  if (!q.history) return true // Older v1 records have only the latest score.
  if (!q.latest || q.history.at(-1)?.attempt !== q.attempts || (q.latest.retry && q.attempts === 1)) return false
  for (const [i, { attempt, outcomes }] of q.history.entries()) {
    if (outcomes.length !== q.questions.length || !/[01]/.test(outcomes)) return false
    if (attempt === 1 && outcomes.includes('-')) return false
    if (i === 0) continue
    const prev = q.history[i - 1]
    // On overflow the first recorded batch stays pinned before the recent tail.
    if (attempt <= prev.attempt) return false
    if (attempt !== prev.attempt + 1) {
      if (i !== 1 || q.history.length !== HISTORY_LIMIT) return false
    } else if ((outcomes.includes('-') || (attempt === q.attempts && q.latest.retry)) &&
      [...outcomes].some((v, j) => (v !== '-') !== (prev.outcomes[j] === '0'))) {
      return false
    }
  }
  const { outcomes } = q.history.at(-1)
  return (q.latest.retry || !outcomes.includes('-'))
    && [...outcomes].filter(v => v === '1').length === q.latest.correct
    && [...outcomes].every((v, i) => (v === '0') === q.missed.includes(i))
}

const record = shape({
  ...deck, sessionId: id, attempts: z.int().nonnegative(),
  history: z.array(batch).min(1).max(HISTORY_LIMIT).optional(),
  missed: z.array(z.int().nonnegative()).max(24).refine(unique),
  latest: shape({ correct: z.int().nonnegative(), total: revision, retry: z.boolean() }).nullable(),
}).refine(q => q.missed.every(i => i < q.questions.length) && (q.attempts
  ? q.latest && q.latest.total <= q.questions.length && q.latest.correct + q.missed.length === q.latest.total
    && (q.latest.retry || q.latest.total === q.questions.length)
  : !q.latest && !q.missed.length)).refine(validHistory)
const stored = shape({ revision, value: z.array(record).max(128).refine(a => unique(a.map(q => q.quizId))) })

function fail(code) { throw Object.assign(new Error(code), { code }) }

function load(store) {
  if (!store.readResource || !store.read) fail('unsupported')
  const data = store.readResource('quizzes')
  if (data === null) return { revision: 0, value: [] }
  const parsed = stored.safeParse(data)
  if (!parsed.success) fail('corrupt')
  return parsed.data
}

function describe(q) {
  const { courseId, quizId, title, attempts, latest } = q
  return { courseId, quizId, title, attempts, latest, count: q.questions.length, mistakes: q.missed.length }
}

// The first submission graded by this version may itself be a retake.
// Exclude both archived sessions and decks without recorded outcomes.
export function readEvidence(store, onlyCourse) {
  const sessions = new Map()
  const events = []
  for (const { courseId, sessionId, quizId, questions, history } of load(store).value) {
    if (!history || (onlyCourse && courseId !== onlyCourse)) continue
    if (!sessions.has(courseId)) sessions.set(courseId, store.read(courseId)?.session.sessionId)
    if (sessions.get(courseId) !== sessionId) continue
    for (const { attempt, assisted, timestamp, outcomes } of history.toReversed()) {
      for (const [index, question] of questions.entries()) {
        if (outcomes[index] === '-') continue
        events.push({ courseId, sessionId, quizId, topic: question.knowledgeId, index,
          correct: outcomes[index] === '1', retry: attempt > 1, assisted, timestamp })
      }
    }
  }
  return events.sort((a, b) => b.timestamp - a.timestamp)
}

// A submit moves its deck to the front. Saves append so an unattempted deck
// never obscures the most recent scored attempt. Reopened courses start fresh.
export function quizSummary(store, courseId) {
  if (!store.readResource) return null
  const session = store.read(courseId)?.session
  if (!session) return null
  const decks = load(store).value.filter(q => q.courseId === courseId && q.sessionId === session.sessionId)
  if (!decks.length) return null
  const weak = decks.flatMap(q => q.missed.map(i => q.questions[i].knowledgeId))
  return {
    count: decks.length, latest: decks[0].latest,
    weakTopics: [...new Set(weak)].slice(0, 5),
    next: decks.some(q => !q.latest) ? 'practice' : weak.length ? 'retry' : 'transfer',
  }
}

export function runQuiz(store, command, args, now = Date.now) {
  if (!Object.hasOwn(quizCommands, command)) fail('invalid')
  const parsed = quizCommands[command].safeParse(args)
  if (!parsed.success) fail('invalid')
  const input = parsed.data
  const { revision, value: decks } = load(store)
  const sessions = new Map()
  function session(course) {
    if (!sessions.has(course)) sessions.set(course, store.read(course)?.session.sessionId)
    return sessions.get(course)
  }
  function save(deck, value) {
    if (!store.writeResource) fail('unsupported')
    const saved = store.writeResource('quizzes', revision, value, {
      courseId: deck.courseId, sessionId: deck.sessionId,
    })
    return { revision: saved.revision, ...describe(deck) }
  }
  if (command === 'quiz_list') {
    return { revision, quizzes: decks.filter(q => (!input.courseId || q.courseId === input.courseId)
      && session(q.courseId) === q.sessionId).map(describe) }
  }
  const current = decks.find(q => q.quizId === input.quizId)
  if (command === 'quiz_save') {
    if (current) fail('conflict')
    const sessionId = session(input.courseId)
    if (!sessionId) fail('not_found')
    if (decks.length >= 128) fail('capacity')
    const deck = { ...input, sessionId, attempts: 0, latest: null, missed: [] }
    const value = [...decks, deck]
    // Keep the original 1 MiB bank limit independent of grading. The adapter
    // reserves 2 KiB per deck for 16 batches, score fields and revision growth.
    const base = value.map(({ history, ...q }) => ({ ...q, attempts: 0, latest: null, missed: [] }))
    const bank = { schemaVersion: 1, key: 'quizzes', revision: revision + 1, value: base }
    if (new TextEncoder().encode(JSON.stringify(bank)).length > 1024 * 1024) fail('capacity')
    return save(deck, value)
  }
  if (!current || session(current.courseId) !== current.sessionId) fail('not_found')
  if (command === 'quiz_submit' && input.revision !== revision) fail('conflict')
  const retry = input.retry ?? false
  const indices = retry ? current.missed : current.questions.map((_, i) => i)
  if (!indices.length) fail('illegal')
  if (command === 'quiz_open') {
    return { revision, ...describe(current), questions: indices.map(index => {
      const { type, prompt, options, knowledgeId } = current.questions[index]
      return { index, type, prompt, options, knowledgeId }
    }) }
  }

  if (indices.length !== input.answers.length) fail('invalid')
  const missed = []
  const feedback = indices.map((index, position) => {
    const q = current.questions[index]
    const answer = input.answers[position]
    if ((q.type === 'single' && answer.length !== 1) || answer.some(i => i >= q.options.length)) fail('invalid')
    const right = answer.length === q.correct.length && q.correct.every(i => answer.includes(i))
    if (!right) missed.push(index)
    return { index, right, correct: q.correct, explanation: q.explanation }
  })
  const latest = { correct: indices.length - missed.length, total: indices.length, retry }
  if (current.attempts === Number.MAX_SAFE_INTEGER) fail('capacity')
  const attempts = current.attempts + 1
  const outcomes = Array(current.questions.length).fill('-')
  for (const { index, right } of feedback) outcomes[index] = right ? '1' : '0'
  const history = [...(current.history ?? [])]
  if (history.length === HISTORY_LIMIT) history.splice(1, 1)
  const next = { attempt: attempts, timestamp: now(), assisted: input.assisted ?? null, outcomes: outcomes.join('') }
  if (!batch.safeParse(next).success) fail('invalid')
  history.push(next)
  const updated = { ...current, latest, missed, attempts, history }
  return { ...save(updated, [updated, ...decks.filter(q => q !== current)]), feedback }
}
