import { z } from 'zod'
import { courseId, sessionId, scope, fail } from './shared/contracts.js'
import { reviewSnapshot, quizCommands } from './quiz-service.js'
import { itemQuality } from './core/item-quality.js'
import { policyReplay } from './core/policy-replay.js'

const rating = z.enum(['clear', 'unclear', 'key', 'ambiguous'])
const identity = { quizId: quizCommands.quiz_open.shape.quizId, number: z.int().min(1).max(24) }
const keyOf = row => row.quizId + ':' + row.number
const ratings = z.array(z.strictObject({ ...identity, rating })).max(128 * 24)
  .refine(rows => new Set(rows.map(keyOf)).size === rows.length)

export const insightsCommands = {
  teaching_insights: z.strictObject({ courseId }),
  item_rate: z.strictObject({ courseId, sessionId, revision: z.int().nonnegative(), ...identity, rating: rating.nullable() }),
}

// A rating is a learner's review note on an immutable item, never a grade,
// a correction to its answer key, or a change to the learner's preferences.
export function runInsights(store, command, input, now = Date.now) {
  const parsed = insightsCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const { owner, key } = scope(store, args)
  const name = 'ratings-' + key
  const saved = store.readResource(name)
  const revision = saved?.revision ?? 0
  const data = ratings.safeParse(saved ? saved.value : [])
  if (!data.success) fail('corrupt')
  const labels = new Map(data.data.map(row => [keyOf(row), row]))
  const time = now()
  const { events, titles, revision: quizzes } = reviewSnapshot(store, owner)
  scope(store, owner)
  const quality = itemQuality(events, time)
  if (command === 'item_rate') {
    if (args.revision !== revision) fail('conflict')
    const id = keyOf(args)
    if (!quality.rows.some(row => keyOf(row) === id)) fail('not_found')
    if ((labels.get(id)?.rating ?? null) === args.rating) return { revision }
    if (!store.writeResource) fail('unsupported')
    if (args.rating === null) labels.delete(id)
    else labels.set(id, { quizId: args.quizId, number: args.number, rating: args.rating })
    const result = store.writeResource(name, revision, [...labels.values()], owner, { quizzes })
    return { revision: result.revision }
  }
  const flagged = [], others = []
  for (const row of quality.rows) {
    const rating = labels.get(keyOf(row))?.rating ?? null
    const group = row.flags.length || (rating && rating !== 'clear') ? flagged : others
    group.push({ ...row, title: titles.get(row.quizId), rating })
  }
  return { ...owner, ratingRevision: revision, quality: { rows: flagged.concat(others), flaggedCount: flagged.length },
    replay: policyReplay(events, time) }
}
