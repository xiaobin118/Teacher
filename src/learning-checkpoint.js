import { openBank, paperId, resolvePapers } from './exam-bank.js'
import { reviewSheet } from './core/diagnostic.js'
import { validPoint, maxTopics, rememberPoints } from './core/learning-memory.js'
import { z } from 'zod'
import { courseId, sessionId, fail, scope } from './shared/contracts.js'
import { openRepository } from './shared/repository.js'
import { studyContext } from './curriculum-service.js'
import { checkpointContext, resumeFields } from './learning-resume.js'

const point = z.string().trim().max(32).refine(validPoint)
// Feedback is a navigation signal only. Never persist a learner reply or
// translate chat activity into an independent quiz observation.
const feedback = z.enum(['answered', 'needs_help', 'advance', 'practice'])
export const sheetResult = z.enum(['independent', 'partial', 'gap', 'assisted', 'carried', 'unclear', 'skipped', 'unseen'])
const turn = z.strictObject({
  checkpointRevision: z.int().positive(), feedback, review: z.array(sheetResult).min(1).max(10).optional(),
})
const item = z.strictObject({
  paperId: paperId.optional(), skill: point, prompt: z.string().trim().min(1).max(600).refine(s => s.isWellFormed() && !s.includes('\0')),
})
const worksheet = z.array(item).min(1).max(10)
  .refine(rows => new Set(rows.map(row => row.paperId ? 'paper:' + row.paperId : 'text:' + row.prompt)).size === rows.length)
const diagnosis = z.strictObject({
  items: z.array(z.strictObject({ skill: point, result: sheetResult })).min(1).max(10),
  retest: z.array(point).max(8),
})
const pace = z.strictObject({
  feedback, turns: z.int().nonnegative(), onPoint: z.int().nonnegative(),
})
export const checkpoint = z.strictObject({
  point: point.optional(), turn: turn.optional(), worksheet: worksheet.optional(),
  covered: z.array(point).max(3).optional(),
  ...resumeFields,
  routeUnit: z.strictObject({ id: z.string().regex(/^u[1-9][0-9]?$/), revision: z.int().positive() }).optional(),
  courseId, sessionId, revision: z.int().positive(),
  lesson: z.string().max(2500).refine(text => !!text.trim() && text.isWellFormed() && !text.includes('\0')),
  quizId: sessionId.optional(), fileId: z.uuid().optional(),
})
const cleared = z.strictObject({ courseId, sessionId, cleared: z.literal(true) })
const stored = checkpoint.omit({ covered: true, turn: true }).extend({
  recentPapers: z.array(paperId).max(40).optional(),
  pace: pace.optional(), diagnosis: diagnosis.optional(),
  recentPoints: z.array(z.strictObject({ point, at: z.int().nonnegative() })).max(maxTopics).optional(),
  resetRevision: z.int().positive().optional(),
  savedAt: z.int().nonnegative(),
  attempts: z.int().nonnegative(), deckCount: z.int().nonnegative(), studyRevision: z.int().nonnegative(),
})
// A hint leaves a lesson resumable. A submission or a newly prepared deck
// supersedes it, even after a reboot or a pruned history tail.
const attempts = quizzes => quizzes.reduce((sum, quiz) => sum + quiz.attempts, 0)

function openCheckpoint(store, owner, key) {
  // The outer revision protects the checkpoint. The one inside the stored
  // lesson is the course revision, checked separately by the adapter.
  const schema = z.object({ revision: z.int().positive(), value: z.union([stored, cleared]) }).refine(({ value }) =>
    value.courseId === owner.courseId && value.sessionId === owner.sessionId)
  const snapshot = openRepository(store, 'checkpoint-' + key, schema)
  if (!snapshot.value?.cleared) return snapshot
  // Preserve the resource revision to reject delayed writes. Clearing the
  // selection must not expose every linked source through default pinning.
  return { ...snapshot, value: undefined, cleared: true }
}

export function readCheckpoint(store, owner, key) {
  const { revision, value } = openCheckpoint(store, owner, key)
  return value ? { revision, value } : { revision }
}

export function checkpointRecords(store, owner, key) {
  const { revision, value, save } = openCheckpoint(store, owner, key)
  return {
    revision,
    count: value ? 1 : 0,
    exportData() {
      if (!value) return []
      const { point, recentPoints = [], savedAt, sources = [], questions = [] } = value
      return [{ savedAt, ...(point && { point }), recentPoints, sourceCount: sources.length, questionCount: questions.length }]
    },
    clear: () => save({ ...owner, cleared: true }, owner),
  }
}

function references(row, quizzes, files) {
  if (row.fileId && !files.some(f => f.kind === 'interactive' && f.id === row.fileId)) return 'not_found'
  if (row.quizId) {
    const quiz = quizzes.find(q => q.quizId === row.quizId)
    if (!quiz) return 'not_found'
    if (quiz.attempts) return 'conflict'
  }
}

function nextPace(previous, point, turn) {
  const last = previous.value
  if (turn && (!last || previous.revision !== turn.checkpointRevision)) fail('conflict')
  if (turn && (!point || !last.point)) fail('invalid')
  if (!turn && !last?.pace) return
  const same = point && last?.point && point.normalize('NFKC').toLowerCase() === last.point.normalize('NFKC').toLowerCase()
  if (same && turn?.feedback === 'advance') fail('invalid')
  const turns = last?.pace?.turns ?? 0
  const onPoint = last?.pace?.onPoint ?? 0
  if (!turn) return { ...last.pace, onPoint: same ? onPoint : 0 }
  return { feedback: turn.feedback, turns: turns + 1, onPoint: same ? onPoint + 1 : 0 }
}

export async function saveCheckpoint(store, args, run, now, expectedRevision) {
  const { owner, key } = scope(store, args)
  const { revision, courseId } = args
  const session = store.read(courseId)?.session
  if (session?.status !== 'active' || session.revision !== revision) fail('conflict')
  const previous = openCheckpoint(store, owner, key)
  if (expectedRevision !== undefined && previous.revision !== expectedRevision) fail('conflict')
  const pace = nextPace(previous, args.point, args.turn)
  if (args.worksheet && !args.point) fail('invalid')
  if (args.turn?.review && args.turn.review.length !== previous.value?.worksheet?.length) fail('invalid')
  const reviewed = reviewSheet(previous.value, args.turn?.review)
  const { revision: studyRevision, resource } = studyContext(store, owner)
  const { quizzes, revision: quizRevision, resetRevision } = await run('quiz_list', { courseId })
  const workspace = await run('workspace_get', owner)
  const error = references(args, quizzes, workspace.files)
  if (error) fail(error)
  const library = store.readResource('library')?.revision ?? 0
  const guards = {}
  const assigned = args.worksheet?.flatMap(item => item.paperId ? [item.paperId] : []) ?? []
  if (assigned.length) {
    const bank = openBank(store)
    if (resolvePapers(bank, assigned).some(item => !item)) fail('not_found')
    guards['exam-bank'] = bank.revision
  }
  const recentPapers = [...new Set([...(previous.value?.recentPapers ?? [])
    .filter(id => !assigned.includes(id)), ...assigned])].slice(-40)
  if (args.routeUnit) {
    if (args.sources) fail('invalid')
    const route = await run('route_open', owner)
    const unit = route.units.find(row => row.id === args.routeUnit.id)
    if (!unit || route.revision !== args.routeUnit.revision || unit.sources.some(s => !s.available)) fail('conflict')
    guards['route-' + key] = route.revision
    const sources = unit.sources.filter((s, i, rows) => rows.findIndex(r => r.id === s.id) === i)
      .map(({ id, digest, startLine, endLine }) => ({ id, digest, startLine, endLine }))
    args = { ...args, sources }
  }
  const context = checkpointContext(store, args, previous.cleared ? { sources: [] } : previous.value)
  const { covered = [], turn, ...fields } = args
  const savedAt = now()
  const recentPoints = rememberPoints(previous.value?.recentPoints ?? [], covered, savedAt)
  const value = { ...fields, ...context, ...(recentPapers.length && { recentPapers }), ...(reviewed && { diagnosis: reviewed }), ...(pace && { pace }), ...(resetRevision && { resetRevision }), savedAt, recentPoints, attempts: attempts(quizzes), deckCount: quizzes.length, studyRevision }
  previous.save(value, { ...owner, revision }, {
    ...guards, library, quizzes: quizRevision, [resource]: studyRevision, ['workspace-' + key]: workspace.revision,
  })
  return turn ? { saved: true, pace } : { saved: true }
}

export function loadCheckpoint(store, owner, { status, revision, quizzes, files, resetRevision }) {
  const { key } = scope(store, owner)
  const { value, cleared, revision: checkpointRevision } = openCheckpoint(store, owner, key)
  const valid = value && status === 'active' && value.revision === revision
    && value.resetRevision === resetRevision
    && value.deckCount === quizzes.length && value.attempts === attempts(quizzes)
    && value.studyRevision === studyContext(store, owner).revision
    && !references(value, quizzes, files)
  return { value, valid, cleared, checkpointRevision }
}
