import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { HISTORY_STABLE_ID_PATTERN } from './core/validation.js'
import { courseId, sessionId, scope, fail } from './shared/contracts.js'

// Keep whitespace and line endings intact so a quote can be checked literally.
const text = max => z.string().max(max).refine(value =>
  value.trim().length > 0 && value.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
const topic = z.string().regex(HISTORY_STABLE_ID_PATTERN)
const id = z.uuid()
const timestamp = z.int().nonnegative()
const target = { courseId, sessionId, topic }
const version = { ...target, revision: z.int().nonnegative() }
const answerFields = { question: text(1000), answer: text(5000) }
const diagnosis = { hypothesis: text(500), evidence: text(500), suggestion: text(500) }
const decisions = { accept: 'accepted', reject: 'rejected', correct: 'corrected', delete: 'deleted' }

export const reasoningCommands = {
  reasoning_topics: z.strictObject({ courseId, sessionId }),
  reasoning_list: z.strictObject(target),
  reasoning_submit: z.strictObject({ ...version, ...answerFields, share: z.boolean() }),
  reasoning_review: z.strictObject({ ...version, id, action: z.enum(Object.keys(decisions)),
    correction: text(500).optional() }).refine(row => (row.action === 'correct') === (row.correction !== undefined)),
  reasoning_pending: z.strictObject(target),
  reasoning_propose: z.strictObject({ ...version, id, ...diagnosis }),
}

const base = { id, topic, ...answerFields, createdAt: timestamp }
const shared = { ...base, share: z.literal(true) }
const proposed = { ...shared, proposal: z.strictObject(diagnosis) }
const reviewed = { ...proposed, reviewedAt: timestamp }
const entry = z.discriminatedUnion('status', [
  z.strictObject({ ...base, share: z.literal(false), status: z.literal('private') }),
  z.strictObject({ ...shared, status: z.literal('pending') }),
  z.strictObject({ ...proposed, status: z.literal('proposed') }),
  z.strictObject({ ...reviewed, status: z.enum(['accepted', 'rejected']) }),
  z.strictObject({ ...reviewed, status: z.literal('corrected'), correction: text(500) }),
]).refine(row => !row.proposal || row.answer.includes(row.proposal.evidence))
  .refine(row => row.reviewedAt === undefined || row.reviewedAt >= row.createdAt)
const limit = 128
const notebook = z.strictObject({ courseId, sessionId, items: z.array(entry).max(limit) })
  .refine(({ items }) => new Set(items.map(item => item.id)).size === items.length)

function snapshot(store, args) {
  const { owner, key } = scope(store, args)
  const name = 'reasoning-' + key
  const saved = store.readResource(name)
  if (saved === null) return { owner, name, revision: 0, items: [] }
  const parsed = notebook.safeParse(saved.value)
  if (!parsed.success || parsed.data.courseId !== owner.courseId || parsed.data.sessionId !== owner.sessionId ||
      !Number.isSafeInteger(saved.revision) || saved.revision < 1) fail('corrupt')
  return { owner, name, revision: saved.revision, items: parsed.data.items }
}

// This is a learner-selected discussion focus. Never add it to quiz evidence.
export function reasoningFocus(store, input) {
  const parsed = reasoningCommands.reasoning_list.safeParse(input)
  if (!parsed.success) fail('invalid')
  const { items } = snapshot(store, parsed.data)
  let latest = null
  for (const { topic, reviewedAt, status } of items) {
    if (topic !== parsed.data.topic || !['accepted', 'corrected'].includes(status)) continue
    if (!latest || reviewedAt > latest.reviewedAt) latest = { topic, status, reviewedAt }
  }
  return latest
}

export function runReasoning(store, command, input, now = Date.now) {
  if (!Object.hasOwn(reasoningCommands, command)) fail('invalid')
  const parsed = reasoningCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const { owner, name, revision, items } = snapshot(store, args)
  if (command === 'reasoning_topics') return { topics: [...new Set(items.map(row => row.topic))] }
  const { topic } = args
  if (command === 'reasoning_list') return { revision, items: items.filter(row => row.topic === topic) }

  // The host sees one explicitly shared answer at a time. Never project the
  // entire learner record or disclose counts of private entries.
  const pending = items.findLast(row => row.topic === topic && row.share && row.status === 'pending')
  if (command === 'reasoning_pending') {
    if (!pending) return { item: null }
    const { id, question, answer } = pending
    return { revision, item: { id, topic, question, answer } }
  }
  if (args.revision !== revision) fail('conflict')
  let row
  if (command === 'reasoning_submit') {
    if (items.length >= limit) fail('capacity')
    const { question, answer, share } = args
    row = { id: randomUUID(), topic, question, answer, share, createdAt: now(), status: share ? 'pending' : 'private' }
    items.unshift(row)
  } else if (command === 'reasoning_propose') {
    if (pending?.id !== args.id) fail('not_found')
    const { hypothesis, evidence, suggestion } = args
    if (!pending.answer.includes(evidence)) fail('invalid')
    row = pending
    row.proposal = { hypothesis, evidence, suggestion }
    row.status = 'proposed'
  } else {
    const index = items.findIndex(item => item.topic === topic && item.id === args.id)
    if (index < 0) fail('not_found')
    row = items[index]
    if (args.action === 'delete') items.splice(index, 1)
    else {
      if (row.status !== 'proposed') fail('illegal')
      row.reviewedAt = Math.max(now(), row.createdAt)
      if (args.action === 'correct') row.correction = args.correction
    }
    row.status = decisions[args.action]
  }
  const value = { ...owner, items }
  if (!notebook.safeParse(value).success) fail('invalid')
  store.writeResource(name, revision, value, owner)
  return { id: row.id, status: row.status, revision: revision + 1 }
}
