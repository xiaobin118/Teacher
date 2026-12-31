import { z } from 'zod'
import { courseId, fail } from './source-service.js'
import { readEvidence } from './quiz-service.js'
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
export const learningCommands = {
  learning_style: z.strictObject({}),
  learning_style_save: z.strictObject({ revision: z.int().nonnegative(), style }),
  learning_plan: z.strictObject({ courseId: courseId.optional(), goal: z.string().trim().min(1).max(240).optional(),
    language: z.enum(['zh', 'en']).optional() }),
}

const key = 'learning-style'
function preferences(store) {
  if (!store.readResource) fail('unsupported')
  const saved = store.readResource(key)
  if (!saved) return { revision: 0, style: { ...defaults } }
  const parsed = style.safeParse(saved.value)
  if (!parsed.success || !Number.isSafeInteger(saved.revision) || saved.revision < 1) fail('corrupt')
  return { revision: saved.revision, style: parsed.data }
}

function resolveCourse(rows, { courseId, goal }) {
  if (courseId) {
    const row = rows.find(r => r.courseId === courseId)
    if (!row) fail('not_found')
    if (goal && row.goal !== goal) fail('conflict')
    return [row]
  }
  if (goal) return rows.filter(row => row.goal === goal)
  const active = rows.filter(row => row.status === 'active')
  const latest = Math.max(...active.map(row => row.updatedAt))
  return active.filter(row => row.updatedAt === latest)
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
  const current = preferences(store)
  if (command === 'learning_style') return current
  if (command === 'learning_style_save') {
    if (args.revision !== current.revision) fail('conflict')
    if (!store.writeResource) fail('unsupported')
    const saved = store.writeResource(key, current.revision, args.style)
    return { revision: saved.revision, style: saved.value }
  }
  const { style } = current
  const matches = resolveCourse(await run('dashboard', {}), args)
  if (matches.length !== 1) {
    const fresh = !matches.length && args.goal
    return { style, goal: args.goal ?? '', candidates: matches.map(({ courseId, goal }) => ({ courseId, goal })),
      recommendation: { action: fresh ? 'start' : 'clarify', reason: fresh ? 'new' : matches.length ? 'ambiguous' : 'missing' } }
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
    quizzes: quizzes.toSorted((a, b) => Number(!!a.attempts) - Number(!!b.attempts)).slice(0, 8)
      .map(({ quizId, title, attempts }) => ({ quizId, title, attempts })),
    interactive: files.filter(f => f.kind === 'interactive').slice(0, 8).map(({ id, title }) => ({ id, title })),
    experiments: experiments.filter(e => !e.observation?.complete).slice(0, 8)
      .map(({ experimentId, title }) => ({ experimentId, title })),
  }
  if (study) {
    plan.study = study
    plan.profile = (await run('learner_profile', { ...owner, unitId: study.unitId })).decision
  }
  const latest = store.read(courseId)?.session
  if (latest?.sessionId !== sessionId || latest.revision !== revision) fail('conflict')
  plan.recommendation = recommend(lesson, plan)
  return plan
}
