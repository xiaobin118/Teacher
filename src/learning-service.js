import { validPoint, maxTopics, rememberPoints, shortMemory } from './core/learning-memory.js'
import { z } from 'zod'
import { courseId, sessionId, fail, scope } from './source-service.js'
import { checkpointContext, resumeContext, resumeFields } from './learning-resume.js'
import { workflowFor } from './core/orchestrator.js'
import { readEvidence, selectPendingQuiz } from './quiz-service.js'
import { dailyPlan } from './core/daily.js'
import { dimensions } from './core/dimensions.js'

const defaults = Object.freeze({ instructions: '', method: 'guided', pace: 'normal',
  interactive: 'auto', questions: 3, hints: 2, auto: true })
const style = z.strictObject({
  instructions: z.string().max(6000).refine(value => value.isWellFormed() && !value.includes('\0')),
  method: z.enum(['guided', 'example', 'socratic']), pace: z.enum(['slow', 'normal', 'fast']),
  interactive: z.enum(['auto', 'always', 'never']), questions: z.int().min(0).max(8),
  hints: z.int().min(1).max(3), auto: z.boolean(),
})
const point = z.string().trim().max(32).refine(validPoint)
const checkpoint = z.strictObject({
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
export const learningCommands = {
  learning_checkpoint: checkpoint,
  learning_style: z.strictObject({}),
  learning_style_save: z.strictObject({ revision: z.int().nonnegative(), style }),
  learning_plan: z.strictObject({ compact: z.boolean().optional(), includeLesson: z.boolean().optional(),
    courseId: courseId.optional(), goal: z.string().trim().min(1).max(240).optional(),
    language: z.enum(['zh', 'en']).optional() }).refine(a => a.includeLesson === undefined || a.compact === true),
}

// A hint leaves a lesson resumable. A submission or a newly prepared deck
// supersedes it, even after a reboot or a pruned history tail.
const attempts = quizzes => quizzes.reduce((sum, quiz) => sum + quiz.attempts, 0)

function readCheckpoint(store, owner, key) {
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

async function saveCheckpoint(store, args, run, now) {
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

const styleKey = 'learning-style'
function preferences(store) {
  if (!store.readResource) fail('unsupported')
  const saved = store.readResource(styleKey)
  if (!saved) return { revision: 0, style: { ...defaults } }
  const parsed = style.safeParse(saved.value)
  if (!parsed.success || !Number.isSafeInteger(saved.revision) || saved.revision < 1) fail('corrupt')
  return { revision: saved.revision, style: parsed.data }
}

function resolveCourse(rows, { courseId, goal }, store) {
  if (courseId) {
    const row = rows.find(r => r.courseId === courseId)
    if (!row) fail('not_found')
    if (goal && row.goal !== goal) fail('conflict')
    return [row]
  }
  if (goal) return rows.filter(row => row.goal === goal)
  const active = rows.filter(row => row.status === 'active')
  if (active.length < 2) return active
  // A quiz submission or checkpoint does not advance the tutorial clock.
  // Compare actual activity across active courses, preserving ties for clarification.
  const activity = new Map()
  for (const row of active) {
    const { owner, key } = scope(store, row)
    const saved = readCheckpoint(store, owner, key).value
    activity.set(row.courseId, Math.max(row.updatedAt, saved?.savedAt ?? 0))
  }
  for (const { courseId, timestamp } of readEvidence(store)) {
    if (activity.has(courseId)) activity.set(courseId, Math.max(activity.get(courseId), timestamp))
  }
  const latest = Math.max(...activity.values())
  return active.filter(row => activity.get(row.courseId) === latest)
}

// Follow DSH teachingAction's single-step approach. Desktop context owns
// learner requests, active-session priorities and misconception checks.
function recommend(lesson, plan) {
  const { style, profile, daily, quizzes, experiments, interactive } = plan
  if (lesson.status !== 'active') return { action: lesson.status === 'paused' ? 'resume' : 'clarify', reason: lesson.status }
  const choice = lesson.suggestion
  if (lesson.request) return { action: lesson.request, reason: 'requested',
    ...(lesson.focus && { target: lesson.focus.goalId }) }
  if (lesson.step === 'respond') return { action: 'discuss', reason: 'response' }
  if (style.questions && choice?.reason === 'untried' && quizzes[0]?.attempts === 0) {
    return { ...choice, quizId: quizzes[0].quizId }
  }
  if (style.interactive !== 'never' && choice?.reason === 'unfinished' && experiments.length) {
    return { ...choice, experimentId: experiments[0].experimentId }
  }
  const fallback = style.method === 'example' || !style.questions ? 'example' : 'ask'
  if (choice && !['transfer', 'recall'].includes(choice.reason)) {
    const { action, reason, goalId, knowledgeId } = choice
    const target = goalId ?? knowledgeId
    const disabled = (action === 'quiz' && !style.questions) || (action === 'experiment' && style.interactive === 'never')
    return { action: disabled ? fallback : action, reason, ...(target && { target }) }
  }
  if (profile && ['resolve', 'discuss', 'example'].includes(profile.action)) return profile
  if (profile?.action === 'check') return style.questions ? profile : { ...profile, action: fallback }
  const next = daily.find(row => !lesson.study || row.topic === lesson.study.topic)
  if (next) return { action: next.kind === 'revisit' ? 'example' : style.questions ? 'quiz' : fallback,
    reason: next.kind, target: next.topic }
  if (profile) return style.questions ? profile : { ...profile, action: fallback }
  if (choice) return choice
  if (style.interactive === 'always' && interactive.length === 1) {
    return { action: 'interactive', reason: 'reuse', fileId: interactive[0].id }
  }
  return { action: fallback, reason: 'session' }
}

// Restrict counts to this course. The existing unit profile separately uses
// explicitly mapped cross-course skills and reviewed reasoning.
function summarize(events, nodes, time) {
  const evidence = { independent: { total: 0, correct: 0 }, assisted: 0, excluded: 0 }
  for (const row of dimensions(events, nodes, time).values()) {
    evidence.independent.total += row.independent.total
    evidence.independent.correct += row.independent.correct
    evidence.assisted += row.assisted
    evidence.excluded += row.excluded
  }
  return evidence
}

export async function runLearning(store, command, args, run, now) {
  if (command === 'learning_checkpoint') return saveCheckpoint(store, args, run, now)
  const current = preferences(store)
  if (command === 'learning_style') return current
  if (command === 'learning_style_save') {
    if (args.revision !== current.revision) fail('conflict')
    if (!store.writeResource) fail('unsupported')
    const saved = store.writeResource(styleKey, current.revision, args.style)
    return { revision: saved.revision, style: saved.value }
  }
  const { style } = current
  const matches = resolveCourse(await run('dashboard', {}), args, store)
  if (matches.length !== 1) {
    const fresh = !matches.length && args.goal
    const plan = { style, goal: args.goal ?? '', candidates: matches.map(({ courseId, goal }) => ({ courseId, goal })),
      recommendation: { action: fresh ? 'start' : 'clarify', reason: fresh ? 'new' : matches.length ? 'ambiguous' : 'missing' } }
    if (args.compact) return { goal: plan.goal, candidates: plan.candidates, workflow: workflowFor(plan) }
    return { ...plan, workflow: workflowFor(plan), reviewFamilies: [] }
  }
  const [{ courseId, goal, revision }] = matches
  const lesson = await run('context', { courseId, language: args.language })
  if (lesson.goal !== goal || lesson.revision !== revision) fail('conflict')
  const { status, step, study, sessionId } = lesson
  const owner = { courseId, sessionId }
  const { quizzes } = await run('quiz_list', { courseId })
  const experiments = await run('experiment_list', { courseId })
  const { files } = await run('workspace_get', owner)
  const { nodes } = await run('graph_get', {})
  const events = readEvidence(store, courseId)
  const time = now()
  const plan = {
    style, courseId, goal, status, step,
    evidence: summarize(events, nodes, time),
    daily: dailyPlan(events, nodes, time).items.map(({ topic, kind }) => ({ topic, kind })),
    interactive: files.filter(f => f.kind === 'interactive').slice(0, 8).map(({ id, title }) => ({ id, title })),
    experiments: experiments.filter(e => !e.observation?.complete).slice(0, 8)
      .map(({ experimentId, title }) => ({ experimentId, title })),
  }
  if (study) {
    plan.study = study
    plan.profile = (await run('learner_profile', { ...owner, unitId: study.unitId })).decision
  }
  const route = await run('route_open', owner)
  if (route.units.length) plan.route = route
  const latest = store.read(courseId)?.session
  if (latest?.sessionId !== sessionId || latest.revision !== revision) fail('conflict')
  const { key } = scope(store, owner)
  const { value } = readCheckpoint(store, owner, key)
  const valid = value && status === 'active' && value.revision === revision
    && value.deckCount === quizzes.length && value.attempts === attempts(quizzes)
    && value.studyRevision === (store.readResource('study-' + key)?.revision ?? 0)
    && !references(value, quizzes, files)
  // Choose across the entire course before projecting the compact activity list.
  // An explicit checkpoint, learner request or response always takes precedence.
  const pending = !valid && style.questions && lesson.suggestion?.reason === 'untried' &&
    !lesson.request && step !== 'respond' ? selectPendingQuiz(store, courseId, time) : undefined
  const preferred = valid ? value.quizId : pending?.quizId
  const order = row => row.quizId === preferred ? -1 : Number(!!row.attempts)
  plan.quizzes = quizzes.toSorted((a, b) => order(a) - order(b)).slice(0, 8)
    .map(({ quizId, title, attempts }) => ({ quizId, title, attempts }))
  plan.recommendation = recommend(lesson, plan)
  if (pending && plan.recommendation.quizId === pending.quizId) plan.recommendation.selectionReason = pending.reason
  if (!args.compact || (valid && value.routeUnit)) plan.resume = resumeContext(store, owner, value, study)
  if (valid && value.routeUnit && route.revision === value.routeUnit.revision &&
    plan.resume.sources.every(s => s.available)) route.activeUnitId = value.routeUnit.id
  plan.workflow = workflowFor(plan, valid ? value : null)
  plan.memory = shortMemory({ checkpoint: value, valid, events, nodes, study, route, now: time })
  if (args.compact) {
    const workflow = { ...plan.workflow }
    if (args.includeLesson === false) delete workflow.lesson
    return { courseId, goal, status, memory: plan.memory, workflow }
  }
  plan.reviewFamilies = plan.workflow.stage === 'review'
    ? [...new Set(events.filter(e => e.topic === plan.workflow.target && e.familyId).map(e => e.familyId))].slice(0, 16)
    : []
  return plan
}
