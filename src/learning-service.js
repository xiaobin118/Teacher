import { cs336Goal } from './core/course-match.js'
import { openBank, resolvePapers, paperId } from './exam-bank.js'
import { studyGuide } from './core/study-guide.js'
import { shortMemory, validPoint } from './core/learning-memory.js'
import { z } from 'zod'
import { courseId, sessionId, fail, scope } from './shared/contracts.js'
import { resumeContext } from './learning-resume.js'
import { workflowFor } from './core/orchestrator.js'
import { readEvidence, selectPendingQuiz, studyEvidence } from './quiz-service.js'
import { dailyPlan } from './core/daily.js'
import { recommend, summarize } from './core/learning-policy.js'
import { checkpoint, readCheckpoint, loadCheckpoint, saveCheckpoint } from './learning-checkpoint.js'

const defaults = Object.freeze({ instructions: '', method: 'guided', pace: 'normal',
  interactive: 'auto', questions: 3, hints: 2, auto: true })
// Apply only when teaching. Keep editable preferences and the compact recall payload unchanged.
const lessonDefault = '新授课默认在同一回复中给出长篇、多章节、高信息密度的图文讲解。分章讲透动机、原理、推导、应用与边界。用同一案例贯穿，配有标注的图解和可复算的中间步骤，再用反例纠正常见误区。讲评时逐题区分结论和理由，深入分析关键错因。遵从本次请求和个人设置。'
const style = z.strictObject({
  instructions: z.string().max(6000).refine(value => value.isWellFormed() && !value.includes('\0')),
  method: z.enum(['guided', 'example', 'socratic']), pace: z.enum(['slow', 'normal', 'fast']),
  interactive: z.enum(['auto', 'always', 'never']), questions: z.int().min(0).max(8),
  hints: z.int().min(1).max(3), auto: z.boolean(),
})
export const learningCommands = {
  exam_practice: z.strictObject({ courseId, sessionId, revision: z.int().positive(), paperId }),
  learning_checkpoint: checkpoint,
  learning_style: z.strictObject({}),
  learning_style_save: z.strictObject({ revision: z.int().nonnegative(), style }),
  learning_plan: z.strictObject({ compact: z.boolean().optional(), includeLesson: z.boolean().optional(),
    courseId: courseId.optional(), goal: z.string().trim().min(1).max(240).optional(),
    language: z.enum(['zh', 'en']).optional() }).refine(a => a.includeLesson === undefined || a.compact === true),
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
  if (goal) return rows.filter(row => row.goal === goal || (cs336Goal(goal) && cs336Goal(row.goal)))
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

export async function runLearning(store, command, args, run, now) {
  if (command === 'exam_practice') {
    const { courseId, sessionId, revision, paperId } = args
    scope(store, args)
    const { workflow, guide, route } = await run('learning_plan', { courseId })
    if (workflow.worksheet) {
      if (workflow.worksheet.some(item => item.paperId === paperId)) return { saved: false }
      if (!workflow.worksheet.every((item, i) => item.paperId && !workflow.papers?.[i])) fail('conflict')
    }
    const paper = await run('exam_open', { paperId })
    if (!paper.prompt) fail('invalid')
    const tags = paper.topics.filter(validPoint)
    const point = guide.teaching.diagnosis?.retest.find(skill => tags.includes(skill)) ?? tags[0] ?? '自备题'
    const { quizId, fileId } = workflow
    return saveCheckpoint(store, {
      courseId, sessionId, revision, point, lesson: '请独立作答，写出依据和关键推导。',
      worksheet: [{ skill: point, prompt: '请给出你的解答。', paperId }],
      ...(quizId && { quizId }), ...(fileId && { fileId }),
      ...(route?.activeUnitId && { routeUnit: { id: route.activeUnitId, revision: route.revision } }),
    }, run, now, guide.checkpointRevision)
  }
  if (command === 'learning_checkpoint') return saveCheckpoint(store, args, run, now)
  const current = preferences(store)
  if (command === 'learning_style') return current
  if (command === 'learning_style_save') {
    if (args.revision !== current.revision) fail('conflict')
    if (!store.writeResource) fail('unsupported')
    const saved = store.writeResource(styleKey, current.revision, args.style)
    return { revision: saved.revision, style: saved.value }
  }
  const style = !args.compact && current.style.method !== 'socratic' && !current.style.instructions.trim()
    ? { ...current.style, instructions: lessonDefault } : current.style
  const matches = resolveCourse(await run('dashboard', {}), args, store)
  if (matches.length !== 1) {
    const fresh = !matches.length && args.goal
    const plan = { style, goal: args.goal ?? '', candidates: matches.map(({ courseId, goal }) => ({ courseId, goal })),
      recommendation: { action: fresh ? 'start' : 'clarify', reason: fresh ? 'new' : matches.length ? 'ambiguous' : 'missing' } }
    if (args.compact) return { goal: plan.goal, candidates: plan.candidates, workflow: workflowFor(plan) }
    if (fresh && cs336Goal(args.goal)) plan.install = { tool: 'teacher_start', courseId: 'stanford-cs336',
      goal: 'CS336', lectures: 17, assignments: 5, units: 19 }
    return { ...plan, workflow: workflowFor(plan), reviewFamilies: [] }
  }
  const [{ courseId, goal, revision }] = matches
  const lesson = await run('context', { courseId, language: args.language })
  if (lesson.goal !== goal || lesson.revision !== revision) fail('conflict')
  const { status, step, study, sessionId } = lesson
  const owner = { courseId, sessionId }
  const { quizzes, resetRevision } = await run('quiz_list', { courseId })
  const experiments = await run('experiment_list', { courseId })
  const { files } = await run('workspace_get', owner)
  const { nodes } = await run('graph_get', {})
  const { events, topics } = studyEvidence(store, owner)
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
  const { value, valid, cleared, checkpointRevision } = loadCheckpoint(store, owner, { status, revision, quizzes, files, resetRevision })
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
  if (!args.compact || (valid && value.routeUnit)) plan.resume = resumeContext(store, owner, cleared ? { sources: [] } : value, study)
  if (valid && value.routeUnit && route.revision === value.routeUnit.revision &&
    plan.resume.sources.every(s => s.available)) route.activeUnitId = value.routeUnit.id
  plan.workflow = workflowFor(plan, valid ? value : null)
  const sheet = plan.workflow.worksheet
  if ((!args.compact || args.includeLesson !== false) && sheet?.some(item => item.paperId)) {
    plan.workflow.papers = resolvePapers(openBank(store), sheet.map(item => item.paperId))
  }
  plan.memory = shortMemory({ checkpoint: value, valid, events, nodes, study, route, now: time })
  if (args.compact) {
    const workflow = { ...plan.workflow }
    if (args.includeLesson === false) {
      delete workflow.lesson
      delete workflow.worksheet
    }
    return { courseId, goal, status, memory: plan.memory, workflow }
  }
  plan.guide = studyGuide({ plan, route, quizzes, nodes, topics, checkpoint: value, checkpointRevision })
  if (value?.worksheet || value?.diagnosis) plan.guide.sheetSessionId = sessionId
  plan.reviewFamilies = plan.workflow.stage === 'review'
    ? [...new Set(events.filter(e => e.topic === plan.workflow.target && e.familyId).map(e => e.familyId))].slice(0, 16)
    : []
  return plan
}
