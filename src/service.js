import { insightsCommands, runInsights } from './insights-service.js'
import { routeCommands, runRoute } from './route-service.js'
import { routeContextCommands, runRouteContext } from './route-context.js'
import { researchCommands, runResearch } from './research-service.js'
import { libraryCommands, runLibrary } from './library-service.js'
import { librarySearchCommands, runLibrarySearch } from './library-search.js'
import { z } from 'zod'
import { graphCommands, runGraph } from './graph-service.js'
import { materialCommands, runMaterial } from './material-service.js'
import { sourceCommands, runSource } from './source-service.js'
import { curriculumCommands, runCurriculum } from './curriculum-service.js'
import { reasoningCommands, runReasoning } from './reasoning-service.js'
import { workspaceCommands, runWorkspace } from './workspace-service.js'
import { learningCommands, runLearning } from './learning-service.js'
import { quizCommands, runQuiz, readEvidence } from './quiz-service.js'
import { studentModel } from './core/student-model.js'
import { diagnoseMisconceptions } from './core/diagnosis.js'
import { dshReview, reviewQueue } from './core/review.js'
import { transferPlan } from './core/transfer.js'
import { summarizeAttempts } from './core/outcomes.js'
import { topicMemory } from './core/memory.js'
import { dailyPlan } from './core/daily.js'
import { experimentCommands, runExperiment } from './experiment-service.js'
import { teachingCommands, runTeaching, briefContext } from './teaching.js'
import * as core from './core/index.js'

const strict = shape => z.strictObject(shape, { error: 'invalid' })
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
const courseId = z.string().refine(core.tutorialCourseKey)
const language = z.enum(['zh', 'en']).optional()
const dailyLimit = z.int().min(1).max(10).optional()
const version = { courseId, sessionId: id, revision: z.number().int().positive(), language }
const actions = ['ask', 'explain', 'example', 'counterexample', 'selfExplain', 'hint',
  'verify', 'skip', 'summarize', 'pause', 'resume', 'prerequisite', 'respond', 'finish', 'cancel']

const resources = [
  [insightsCommands, runInsights],
  [routeCommands, runRoute],
  [routeContextCommands, runRouteContext],
  [researchCommands, runResearch],
  [libraryCommands, runLibrary],
  [librarySearchCommands, runLibrarySearch],
  [workspaceCommands, runWorkspace],
  [reasoningCommands, runReasoning],
  [curriculumCommands, runCurriculum],
  [sourceCommands, runSource],
  [materialCommands, runMaterial],
  [graphCommands, runGraph],
  [quizCommands, runQuiz],
  [experimentCommands, runExperiment],
]

export const commands = {
  ...insightsCommands,
  ...routeCommands, ...routeContextCommands,
  ...researchCommands,
  ...learningCommands,
  ...libraryCommands, ...librarySearchCommands,
  ...workspaceCommands,
  ...reasoningCommands,
  ...curriculumCommands,
  ...sourceCommands,
  ...materialCommands,
  ...graphCommands, ...experimentCommands, ...quizCommands, ...teachingCommands,
  list: strict({}),
  dashboard: strict({}),
  review_queue: strict({ dailyLimit }),
  daily_plan: strict({ limit: dailyLimit }),
  topic_memory: strict({ topic: id }),
  transfer_plan: strict({ topic: id }),
  outcomes: strict({ courseId: courseId.optional() }),
  open: strict({ courseId, language }),
  start: strict({ courseId, goal: z.string().trim().min(1).max(240),
    topics: z.array(id).max(3).optional(), language }),
  step: strict({ ...version, action: z.enum(actions), knowledgeId: id.optional() }),
  path: strict({ nodes: z.array(strict({ id, label: z.string().max(100).optional(),
    prerequisites: z.array(id).max(20).optional() })).max(200), goalId: id, startId: id.optional() }),
  // This command is available to the learner in the local CLI only.
  archive: strict({ courseId, sessionId: id, revision: version.revision }),
  review: strict({ ...version, decision: z.enum(['confirm', 'correct', 'reject']),
    rubric: z.unknown().optional() }),
}

function fail(code) { throw Object.assign(new Error(code), { code }) }

export function publicError(error) {
  const allowed = ['invalid', 'conflict', 'corrupt', 'capacity', 'busy', 'unavailable',
    'quota', 'stale', 'illegal', 'not_found', 'unsupported']
  return { error: allowed.includes(error?.code) ? error.code : 'unavailable' }
}

function present(session, language) {
  const { courseId, sessionId, revision, status, goal, currentStep, prerequisiteId, topicKnowledgeIds } = session
  const next = core.tutorialNext(session)
  return { courseId, sessionId, revision, status, goal, step: currentStep,
    next: next === 'review' ? null : next,
    topics: prerequisiteId ? [prerequisiteId] : topicKnowledgeIds,
    prompt: status === 'active' ? core.tutorialLesson(session, language === 'en') : null,
    actions: core.tutorialActions(session).filter(type => type !== 'review'),
    ...(currentStep === 'respond' && status === 'active' ? {
      review: 'learner-only CLI', localPrompt: core.tutorialResponsePrompt(session, language === 'en'),
    } : {}) }
}

// No storage or clock is selected by a model. Both synchronous and asynchronous
// stores validate the transition again against the current persisted record.
export function createTeacher(store, { now = Date.now, newId = () => crypto.randomUUID() } = {}) {
  return async function run(command, input) {
    if (!Object.hasOwn(commands, command)) fail('invalid')
    for (const [schemas, handle] of resources) {
      if (Object.hasOwn(schemas, command)) {
        if (!store.readResource) fail('unsupported')
        return handle(store, command, input, now)
      }
    }
    const parsed = commands[command].safeParse(input)
    if (!parsed.success) fail('invalid')
    const args = parsed.data
    if (Object.hasOwn(learningCommands, command)) return runLearning(store, command, args, run, now)
    if (command === 'archive') {
      if (!store.archive) fail('unsupported')
      return store.archive(args.courseId, args.sessionId, args.revision)
    }
    if (command === 'list') return store.list()
    if (command === 'outcomes') {
      if (!store.readResource) fail('unsupported')
      const courses = (await store.list()).map(row => row.courseId)
      if (args.courseId && !courses.includes(args.courseId)) fail('not_found')
      const events = readEvidence(store)
      const time = now()
      const { nodes } = runGraph(store, 'graph_get', {})
      const stats = summarizeAttempts(events, nodes, time, args.courseId)
      // Measure a single snapshot instead of rereading the bank for every course.
      const sample = args.courseId ?? events.find(e => e.timestamp <= time)?.courseId ?? courses[0]
      const context = { measuredCourses: 0, fullBytes: 0, briefBytes: 0 }
      if (sample) {
        const full = await run('context', { courseId: sample })
        const bytes = state => new TextEncoder().encode(JSON.stringify(state)).length
        Object.assign(context, { measuredCourses: 1, courseId: sample,
          fullBytes: bytes(full), briefBytes: bytes(briefContext(full)) })
      }
      return { courses, ...stats, context }
    }
    if (command === 'topic_memory' || command === 'transfer_plan') {
      const { nodes } = runGraph(store, 'graph_get', {})
      const events = readEvidence(store)
      const time = now()
      if (command === 'transfer_plan') return transferPlan(nodes, events, args.topic, time)
      const rows = events.filter(e => e.topic === args.topic)
      return {
        ...topicMemory(events, nodes, args.topic, time),
        model: studentModel(rows, time)[0] ?? null,
        referenceReview: dshReview(rows, time)[0] ?? null,
        misconceptions: diagnoseMisconceptions(rows, time),
      }
    }
    if (command === 'review_queue' || command === 'daily_plan') {
      const events = readEvidence(store), time = now()
      const queue = reviewQueue(events, time)
      const { nodes } = runGraph(store, 'graph_get', {})
      const standalone = command === 'daily_plan'
      const plan = standalone || args.dailyLimit
        ? dailyPlan(events, nodes, time, args.limit ?? args.dailyLimit, queue) : null
      const items = standalone ? plan.items : queue
      const topics = new Set(items.flatMap(item => [item.topic, ...(item.blockedBy ?? [])]))
      const labels = Object.fromEntries(nodes.filter(n => topics.has(n.id)).map(n => [n.id, n.label || n.id]))
      if (standalone) return { ...plan, labels }
      // The review list and its leading recommendations share one snapshot.
      return { items, labels, ...(plan ? { plan } : {}) }
    }
    if (command === 'dashboard') {
      if (!store.dashboard) fail('unsupported')
      return store.dashboard()
    }
    if (command === 'path') return core.planPath(args.nodes, args.goalId, args.startId)
    const previous = (await store.read(args.courseId))?.session ?? null
    if (Object.hasOwn(teachingCommands, command)) {
      if (!store.readResource) fail('unsupported')
      if (!previous) fail('not_found')
      return runTeaching(store, command, args, present(previous, args.language), now)
    }
    let transition
    if (command === 'start') {
      if (previous) fail('conflict')
      transition = core.startTutorial({ courseId: args.courseId, sessionId: newId(), goal: args.goal,
        topicKnowledgeIds: args.topics ?? [], materialRefs: [] }, now())
    } else {
      if (!previous) fail('not_found')
      if (command === 'open') return present(previous, args.language)
      if (previous.sessionId !== args.sessionId || previous.revision !== args.revision) fail('conflict')
      const { courseId, sessionId, language, action, ...fields } = args
      transition = core.advanceTutorial(previous, { ...fields, type: command === 'review' ? 'review' : action }, now())
    }
    if (!transition.ok) fail(transition.error)
    const saved = await store.commit(previous, transition)
    const output = present(saved.session, args.language)
    if (saved.degraded) output.degraded = true
    return output
  }
}
