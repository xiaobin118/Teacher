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
  quiz_submit: shape({ ...open, revision, answers: z.array(choices).min(1).max(24) }),
}

const record = shape({
  ...deck, sessionId: id, attempts: z.int().nonnegative(),
  missed: z.array(z.int().nonnegative()).max(24).refine(unique),
  latest: shape({ correct: z.int().nonnegative(), total: revision, retry: z.boolean() }).nullable(),
}).refine(q => q.missed.every(i => i < q.questions.length) && (q.attempts
  ? q.latest && q.latest.total <= q.questions.length && q.latest.correct + q.missed.length === q.latest.total
    && (q.latest.retry || q.latest.total === q.questions.length)
  : !q.latest && !q.missed.length))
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
    next: weak.length ? 'retry' : decks.some(q => !q.latest) ? 'practice' : 'transfer',
  }
}

export function runQuiz(store, command, args) {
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
    return save(deck, [...decks, deck])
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
  const updated = { ...current, latest, missed, attempts: current.attempts + 1 }
  return { ...save(updated, [updated, ...decks.filter(q => q !== current)]), feedback }
}
