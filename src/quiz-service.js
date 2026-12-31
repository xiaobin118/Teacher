import { z } from 'zod'
import { tutorialCourseKey } from './core/index.js'
import { selectAdaptiveDeck } from './core/adaptive-selection.js'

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
  familyId: id.optional().describe('Keep this template ID stable across variants.'),
  hints: z.array(text(500)).max(3).optional().describe('Gradual clues, never include the answer or solution.'),
  role: z.enum(['practice', 'near', 'transfer', 'retention', 'debug']).optional(),
  sourceTopic: id.optional(),
  optionMisconceptions: z.array(id.nullable()).min(2).max(8).optional()
    .describe('One misconception ID or null per option. Use null for correct or untagged options.'),
  verificationTargets: z.array(id).min(1).max(8).refine(unique).optional()
    .describe('Misconceptions this new family explicitly checks. An ordinary success is not a targeted check.'),
  misconceptionId: id.optional().describe('Possible misconception to probe after a miss, not a diagnosis.'),
}).refine(q => (q.type === 'single') === (q.correct.length === 1)
  && q.correct.every(i => i < q.options.length)
  && (!q.optionMisconceptions || (q.optionMisconceptions.length === q.options.length
    && q.optionMisconceptions.some(Boolean) && q.correct.every(i => q.optionMisconceptions[i] === null)))
  && (!(q.optionMisconceptions || q.verificationTargets) || (q.familyId && !q.misconceptionId)))
const deck = { courseId, quizId: id, title: text(100), questions: z.array(question).min(1).max(24) }
const open = { quizId: id, retry: z.boolean().optional() }
const revision = z.int().positive()

export const quizCommands = {
  quiz_save: shape(deck),
  quiz_list: shape({ courseId: courseId.optional() }),
  quiz_open: shape(open),
  quiz_hint: shape({ ...open, revision, index: z.int().min(0).max(23) }),
  quiz_submit: shape({ ...open, revision, answers: z.array(choices).min(1).max(24),
    assisted: z.boolean().optional(), assistance: z.array(z.boolean().nullable()).min(1).max(24).optional(),
  }).refine(q => !q.assistance || (q.assisted === undefined && q.assistance.length === q.answers.length)),
}

// Each character is a result at the immutable question index. A dash skips a
// question during mistake review. No learner choices or duplicated topic text.
const HISTORY_LIMIT = 16
const batch = shape({
  attempt: revision, timestamp: z.int().nonnegative().max(8.64e15),
  // Legacy batches have one self-report for the entire submission. New batches
  // keep external help distinct from actual hint exposure, even on a retry.
  assisted: z.union([z.boolean().nullable(), shape({
    external: z.string().regex(/^[01?-]{1,24}$/), levels: z.string().regex(/^[0-3-]{1,24}$/),
  })]),
  hits: z.string().regex(/^[0-9a-f]{2,48}$/).optional(),
  outcomes: z.string().regex(/^[01-]{1,24}$/),
})

function validLevels(levels, questions) {
  return levels.length === questions.length && [...levels].every((level, i) =>
    level === '-' || Number(level) <= (questions[i].hints?.length ?? 0))
}

// Each bit identifies a distinct author tag in the immutable question,
// not an option number. Several distractors can support the same hypothesis.
function tags(question) {
  return [...new Set(question.optionMisconceptions?.filter(Boolean))]
}

function validHits(questions, outcomes, hits) {
  if (!questions.some(q => q.optionMisconceptions)) return hits === undefined
  if (hits?.length !== questions.length * 2) return false
  return questions.every((q, index) => {
    const mask = parseInt(hits.slice(index * 2, index * 2 + 2), 16)
    if (outcomes[index] !== '0') return mask === 0
    if (mask >= 2 ** tags(q).length) return false
    if (q.type !== 'single') return true
    if (mask) return (mask & (mask - 1)) === 0
    return !q.optionMisconceptions || q.optionMisconceptions.some((tag, i) => !tag && !q.correct.includes(i))
  })
}

function validHistory(q) {
  if (q.pending && !validLevels(q.pending, q.questions)) return false
  if (q.exposed && (q.exposed.length !== q.questions.length ||
    q.exposed.some((v, i) => (v !== null) !== Boolean(q.attempts || Number(q.pending?.[i]))))) return false
  if (!q.attempts && q.pending && !q.exposed) return false
  if (!q.history) return true // Older v1 records have only the latest score.
  if (!q.latest || q.history.at(-1)?.attempt !== q.attempts || (q.latest.retry && q.attempts === 1)) return false
  for (const [i, { attempt, outcomes, assisted, hits }] of q.history.entries()) {
    if (outcomes.length !== q.questions.length || !/[01]/.test(outcomes)) return false
    if (!validHits(q.questions, outcomes, hits)) return false
    if (assisted && typeof assisted === 'object') {
      if (assisted.external.length !== outcomes.length || !validLevels(assisted.levels, q.questions)) return false
      if ([...outcomes].some((v, j) => (v === '-') !== (assisted.external[j] === '-')
        || (v === '-') !== (assisted.levels[j] === '-'))) return false
    }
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
  pending: z.string().regex(/^[0-3]{1,24}$/).optional(),
  exposed: z.array(revision.nullable()).min(1).max(24).optional(),
  history: z.array(batch).min(1).max(HISTORY_LIMIT).optional(),
  missed: z.array(z.int().nonnegative()).max(24).refine(unique),
  latest: shape({ correct: z.int().nonnegative(), total: revision, retry: z.boolean() }).nullable(),
}).refine(q => q.missed.every(i => i < q.questions.length) && (q.attempts
  ? q.latest && q.latest.total <= q.questions.length && q.latest.correct + q.missed.length === q.latest.total
    && (q.latest.retry || q.latest.total === q.questions.length)
  : !q.latest && !q.missed.length)).refine(validHistory)
const stored = shape({ revision, value: z.array(record).max(128).refine(a => unique(a.map(q => q.quizId))) })
  .refine(data => data.value.every(q => !q.exposed?.some(v => v > data.revision)))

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

function help(assisted, index, retry) {
  if (!assisted || typeof assisted === 'boolean') return { assisted }
  const hintLevel = Number(assisted.levels[index])
  const externalHelp = { '?': null, 0: false, 1: true }[assisted.external[index]]
  return { assisted: hintLevel > 0 || externalHelp, hintLevel, externalHelp, solutionSeen: retry }
}

const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')

// A hint is an exposure even if the learner never submits that deck. Use
// resource revisions for ordering across writers, including tied timestamps.
// Pre-upgrade attempts precede these, with unknown/assisted ties first.
function exposureIndex(store, bank) {
  const sessions = new Map()
  const decks = bank.filter(({ courseId, sessionId, attempts, pending }) => {
    if (!attempts && !pending) return false
    if (!sessions.has(courseId)) sessions.set(courseId, store.read(courseId)?.session.sessionId)
    return sessions.get(courseId) === sessionId
  })
  const exposures = []
  for (const { quizId, questions, attempts, exposed, history } of decks) {
    const first = history?.[0]
    for (const [index, question] of questions.entries()) {
      if (!attempts && !exposed?.[index]) continue
      exposures.push({ quizId, question, order: exposed?.[index] ?? 0,
        time: first?.attempt === 1 ? first.timestamp : -1,
        independent: first?.attempt === 1 && help(first.assisted, index, false).assisted === false })
    }
  }
  // Modern ties are one submission. Keep its immutable question order,
  // independent of the grades and self-reports in that submission.
  exposures.sort((a, b) => a.order - b.order || a.time - b.time
    || (a.order ? 0 : Number(a.independent) - Number(b.independent)) || a.quizId.localeCompare(b.quizId))
  const seen = new Map()
  const familiar = new Set()
  function matches(q, record) {
    const keys = [JSON.stringify([normalize(q.prompt), q.options.map(normalize).sort()])]
    if (q.familyId) keys.push('family:' + q.familyId)
    if (!seen.has(q.knowledgeId)) seen.set(q.knowledgeId, new Set())
    const own = seen.get(q.knowledgeId)
    // Changing the assessed topic is required for downstream transfer. Check
    // the named source too, without treating unrelated topics as duplicates.
    const source = q.role === 'transfer' && q.sourceTopic ? seen.get(q.sourceTopic) : null
    const known = keys.some(key => own.has(key) || source?.has(key))
    if (record) for (const key of keys) own.add(key)
    return known
  }
  for (const { question } of exposures) if (matches(question, true)) familiar.add(question)
  return { decks, familiar, known: question => matches(question, false) }
}

// Use all active courses for exposure, only this session for scoring. Unlike
// DSH variant metadata, Teacher's familyId alone cannot prove novelty.
export function selectPendingQuiz(store, courseId, now) {
  const sessionId = store.read(courseId)?.session.sessionId
  if (!sessionId) return
  const bank = load(store).value
  const pending = bank.filter(q => q.courseId === courseId && q.sessionId === sessionId && !q.attempts)
  if (!pending.length) return
  const index = exposureIndex(store, bank)
  const candidates = []
  for (const { quizId, questions } of pending) {
    for (const question of questions) {
      if (index.known(question)) continue
      const { knowledgeId, verificationTargets } = question
      candidates.push({ quizId, knowledgeId, verificationTargets })
    }
  }
  return selectAdaptiveDeck(candidates, collectEvidence(index, courseId), now)
}

// Detect repeats across all active courses before scoping a diagnostic to
// one course. A legacy score by itself never generates a synthetic result.
export function readEvidence(store, onlyCourse) {
  return collectEvidence(exposureIndex(store, load(store).value), onlyCourse)
}

// Keep review labels and retained attempts on one immutable bank snapshot.
export function reviewSnapshot(store, owner) {
  const { revision, value } = load(store)
  const index = exposureIndex(store, value)
  const titles = new Map(index.decks.filter(q => q.courseId === owner.courseId && q.sessionId === owner.sessionId)
    .map(q => [q.quizId, q.title]))
  return { revision, titles, events: collectEvidence(index, owner.courseId) }
}

function collectEvidence({ decks, familiar }, onlyCourse) {
  const events = []
  for (const { courseId, sessionId, quizId, questions, history } of decks) {
    if (!history || (onlyCourse && courseId !== onlyCourse)) continue
    for (const { attempt, assisted, timestamp, outcomes, hits } of history.toReversed()) {
      for (const [index, question] of questions.entries()) {
        if (outcomes[index] === '-') continue
        const correct = outcomes[index] === '1'
        const retry = attempt > 1
        const event = { courseId, sessionId, quizId, topic: question.knowledgeId, index, attempt,
          correct, retry, timestamp, ...help(assisted, index, retry) }
        for (const key of ['familyId', 'sourceTopic', 'role']) {
          if (question[key]) event[key] = question[key]
        }
        if (question.optionMisconceptions) {
          const mask = parseInt(hits.slice(index * 2, index * 2 + 2), 16)
          event.misconceptionIds = tags(question).filter((_, bit) => mask & (1 << bit))
        }
        if (question.verificationTargets) event.verificationTargets = question.verificationTargets
        if (!correct && question.misconceptionId) event.misconceptionId = question.misconceptionId
        if (familiar.has(question)) event.familiar = true
        events.push(event)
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
  return quizSignals(store, courseId, session.sessionId).summary
}

// Validate the bank once per context. The closures keep keys, prompts and
// options out of serialized teaching responses.
export function quizSignals(store, courseId, sessionId) {
  const bank = load(store).value
  const decks = bank.filter(q => q.courseId === courseId && q.sessionId === sessionId)
  return {
    summary: summarize(decks),
    activity: decks.reduce((total, deck) => total + 1 + deck.attempts, 0),
    evidence: () => collectEvidence(exposureIndex(store, bank)),
    count(focus, parents = []) {
      if (!focus) return decks.length
      const targets = new Set([focus.goalId, ...parents])
      return decks.filter(deck => deck.questions.some(q => targets.has(q.knowledgeId)
        && (focus.reason !== 'retention' || q.role === 'retention'))).length
    },
  }
}

function summarize(decks) {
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
    // reserves 4 KiB per deck for 16 batches, hints, exposure and score fields.
    const base = value.map(({ history, pending, exposed, ...q }) => ({ ...q, attempts: 0, latest: null, missed: [] }))
    const bank = { schemaVersion: 1, key: 'quizzes', revision: revision + 1, value: base }
    // Charge opt-in snapshots against the authoring budget, reserving all 16 batches.
    const reserve = base.reduce((sum, q) => sum + (q.questions.some(item => item.optionMisconceptions)
      ? HISTORY_LIMIT * (10 + 2 * q.questions.length) : 0), 0)
    if (new TextEncoder().encode(JSON.stringify(bank)).length + reserve > 1024 * 1024) fail('capacity')
    return save(deck, value)
  }
  if (!current || session(current.courseId) !== current.sessionId) fail('not_found')
  if (command !== 'quiz_open' && input.revision !== revision) fail('conflict')
  const retry = input.retry ?? false
  const indices = retry ? current.missed : current.questions.map((_, i) => i)
  if (!indices.length) fail('illegal')
  const pending = [...(current.pending ?? '0'.repeat(current.questions.length))]
  if (command === 'quiz_open') {
    return { revision, ...describe(current), questions: indices.map(index => {
      const { type, prompt, options, knowledgeId, hints = [], role = 'practice' } = current.questions[index]
      const hintLevel = Number(pending[index])
      return { index, type, prompt, options, knowledgeId, role,
        hintLevel, hintCount: hints.length, hints: hints.slice(0, hintLevel) }
    }) }
  }

  function expose(updated, indices) {
    // Already graded legacy decks retain their original chronological order.
    if (current.attempts) return
    updated.exposed = [...(current.exposed ?? current.questions.map(() => null))]
    for (const i of indices) updated.exposed[i] ??= revision + 1
  }
  if (command === 'quiz_hint') {
    const { index } = input
    if (!indices.includes(index)) fail('invalid')
    const level = Number(pending[index]) + 1
    const hint = current.questions[index].hints?.[level - 1]
    if (!hint) fail('illegal')
    pending[index] = String(level)
    const updated = { ...current, pending: pending.join('') }
    expose(updated, [index])
    const saved = save(updated, decks.map(q => q === current ? updated : q))
    return { hint, level, revision: saved.revision }
  }

  if (indices.length !== input.answers.length) fail('invalid')
  const missed = []
  const external = current.questions.map(() => '-')
  const levels = current.questions.map(() => '-')
  const hits = current.questions.map(() => '00')
  const feedback = indices.map((index, position) => {
    const q = current.questions[index]
    const answer = input.answers[position]
    if ((q.type === 'single' && answer.length !== 1) || answer.some(i => i >= q.options.length)) fail('invalid')
    const right = answer.length === q.correct.length && q.correct.every(i => answer.includes(i))
    if (!right) missed.push(index)
    if (!right && q.optionMisconceptions) {
      const selected = new Set(answer.map(i => q.optionMisconceptions[i]))
      const mask = tags(q).reduce((bits, tag, i) => selected.has(tag) ? bits | (1 << i) : bits, 0)
      hits[index] = mask.toString(16).padStart(2, '0')
    }
    const report = input.assistance?.[position] ?? input.assisted ?? null
    external[index] = report === null ? '?' : report ? '1' : '0'
    levels[index] = pending[index]
    pending[index] = '0'
    const hintLevel = Number(levels[index])
    return { index, right, correct: q.correct, explanation: q.explanation,
      assisted: hintLevel > 0 || report, hintLevel }
  })
  const latest = { correct: indices.length - missed.length, total: indices.length, retry }
  if (current.attempts === Number.MAX_SAFE_INTEGER) fail('capacity')
  const attempts = current.attempts + 1
  const outcomes = Array(current.questions.length).fill('-')
  for (const { index, right } of feedback) outcomes[index] = right ? '1' : '0'
  const history = [...(current.history ?? [])]
  if (history.length === HISTORY_LIMIT) history.splice(1, 1)
  const detailed = input.assistance || current.pending || current.questions.some(q => q.hints || q.role || q.familyId)
  const assisted = detailed ? { external: external.join(''), levels: levels.join('') } : input.assisted ?? null
  const next = { attempt: attempts, timestamp: now(), assisted, outcomes: outcomes.join('') }
  if (current.questions.some(q => q.optionMisconceptions)) next.hits = hits.join('')
  if (!batch.safeParse(next).success) fail('invalid')
  history.push(next)
  const updated = { ...current, latest, missed, attempts, history }
  if (pending.some(level => level !== '0')) updated.pending = pending.join('')
  else delete updated.pending
  expose(updated, indices)
  return { ...save(updated, [updated, ...decks.filter(q => q !== current)]), feedback }
}
