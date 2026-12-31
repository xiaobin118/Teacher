import { validPoint, maxTopics, rememberPoints } from './core/learning-memory.js'
import { z } from 'zod'
import { courseId, sessionId, fail, scope } from './shared/contracts.js'
import { checkpointContext, resumeFields } from './learning-resume.js'

const point = z.string().trim().max(32).refine(validPoint)
export const checkpoint = z.strictObject({
  point: point.optional(),
  covered: z.array(point).max(3).optional(),
  ...resumeFields,
  routeUnit: z.strictObject({ id: z.string().regex(/^u[1-9][0-9]?$/), revision: z.int().positive() }).optional(),
  courseId, sessionId, revision: z.int().positive(),
  lesson: z.string().max(2500).refine(text => !!text.trim() && text.isWellFormed() && !text.includes('\0')),
  quizId: sessionId.optional(), fileId: z.uuid().optional(),
})
const stored = checkpoint.omit({ covered: true }).extend({
  recentPoints: z.array(z.strictObject({ point, at: z.int().nonnegative() })).max(maxTopics).optional(),
  savedAt: z.int().nonnegative(),
  attempts: z.int().nonnegative(), deckCount: z.int().nonnegative(), studyRevision: z.int().nonnegative(),
})
// A hint leaves a lesson resumable. A submission or a newly prepared deck
// supersedes it, even after a reboot or a pruned history tail.
const attempts = quizzes => quizzes.reduce((sum, quiz) => sum + quiz.attempts, 0)

export function readCheckpoint(store, owner, key) {
  const saved = store.readResource('checkpoint-' + key)
  if (!saved) return { revision: 0 }
  const parsed = stored.safeParse(saved.value)
  if (!parsed.success || parsed.data.courseId !== owner.courseId || parsed.data.sessionId !== owner.sessionId) fail('corrupt')
  return { revision: saved.revision, value: parsed.data }
}

function references(row, quizzes, files) {
  if (row.fileId && !files.some(f => f.kind === 'interactive' && f.id === row.fileId)) return 'not_found'
  if (row.quizId) {
    const quiz = quizzes.find(q => q.quizId === row.quizId)
    if (!quiz) return 'not_found'
    if (quiz.attempts) return 'conflict'
  }
}

export async function saveCheckpoint(store, args, run, now) {
  const { owner, key } = scope(store, args)
  const { revision, courseId } = args
  const session = store.read(courseId)?.session
  if (session?.status !== 'active' || session.revision !== revision) fail('conflict')
  const previous = readCheckpoint(store, owner, key)
  const studyRevision = store.readResource('study-' + key)?.revision ?? 0
  const { quizzes, revision: quizRevision } = await run('quiz_list', { courseId })
  const workspace = await run('workspace_get', owner)
  const error = references(args, quizzes, workspace.files)
  if (error) fail(error)
  const library = store.readResource('library')?.revision ?? 0
  const guards = {}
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
  const context = checkpointContext(store, args, previous.value)
  const { covered = [], ...fields } = args
  const savedAt = now()
  const recentPoints = rememberPoints(previous.value?.recentPoints ?? [], covered, savedAt)
  const value = { ...fields, ...context, savedAt, recentPoints, attempts: attempts(quizzes), deckCount: quizzes.length, studyRevision }
  store.writeResource('checkpoint-' + key, previous.revision, value, { ...owner, revision }, {
    ...guards, library, quizzes: quizRevision, ['study-' + key]: studyRevision, ['workspace-' + key]: workspace.revision,
  })
  return { saved: true }
}

export function loadCheckpoint(store, owner, { status, revision, quizzes, files }) {
  const { key } = scope(store, owner)
  const { value } = readCheckpoint(store, owner, key)
  const valid = value && status === 'active' && value.revision === revision
    && value.deckCount === quizzes.length && value.attempts === attempts(quizzes)
    && value.studyRevision === (store.readResource('study-' + key)?.revision ?? 0)
    && !references(value, quizzes, files)
  return { value, valid }
}
