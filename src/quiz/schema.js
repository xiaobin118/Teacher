import { z } from 'zod'
import { validOverrides } from './topics.js'
import { courseId, sessionId as id, fail } from '../shared/contracts.js'

const shape = fields => z.strictObject(fields, { error: 'invalid' })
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

const topicRef = { courseId, quizId: id, index: z.int().min(0).max(23), topic: id }
export const quizCommands = {
  quiz_topic: shape(topicRef),
  quiz_topic_save: shape({ ...topicRef, sessionId: id, revision, target: id.nullable() }),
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
export const HISTORY_LIMIT = 16
export const batch = shape({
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
export function tags(question) {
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
  resetRevision: revision.optional(),
  topicOverrides: z.array(id.nullable()).min(1).max(24).optional(),
  ...deck, sessionId: id, attempts: z.int().nonnegative(),
  pending: z.string().regex(/^[0-3]{1,24}$/).optional(),
  exposed: z.array(revision.nullable()).min(1).max(24).optional(),
  history: z.array(batch).min(1).max(HISTORY_LIMIT).optional(),
  missed: z.array(z.int().nonnegative()).max(24).refine(unique),
  latest: shape({ correct: z.int().nonnegative(), total: revision, retry: z.boolean() }).nullable(),
}).refine(q => q.missed.every(i => i < q.questions.length) && (q.attempts
  ? q.latest && q.latest.total <= q.questions.length && q.latest.correct + q.missed.length === q.latest.total
    && (q.latest.retry || q.latest.total === q.questions.length)
  : !q.latest && !q.missed.length)).refine(validHistory).refine(validOverrides)
export const stored = shape({ revision, value: z.array(record).max(128).refine(a => unique(a.map(q => q.quizId))) })
  .refine(data => data.value.every(q => (q.resetRevision ?? 0) <= data.revision &&
    !q.exposed?.some(v => v > data.revision)))

// The authoring budget is independent of the number of prior submissions.
export function checkCapacity(value, revision) {
  if (value.length > 128) fail('capacity')
  // Keep the original 1 MiB bank limit independent of grading. The adapter
  // reserves 4 KiB per deck for 16 batches, hints, exposure and score fields.
  const base = value.map(({ history, pending, exposed, resetRevision, ...q }) =>
    ({ ...q, attempts: 0, latest: null, missed: [] }))
  const bank = { schemaVersion: 1, key: 'quizzes', revision: revision + 1, value: base }
  // Charge opt-in snapshots against the authoring budget, reserving all 16 batches.
  const reserve = base.reduce((sum, q) => sum + (q.questions.some(item => item.optionMisconceptions)
    ? HISTORY_LIMIT * (10 + 2 * q.questions.length) : 0), 0)
  if (new TextEncoder().encode(JSON.stringify(bank)).length + reserve > 1024 * 1024) fail('capacity')
}
