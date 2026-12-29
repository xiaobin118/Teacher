import { z } from 'zod'
import { planPath, tutorialCourseKey } from './core/index.js'
import { experimentSignals } from './experiment-service.js'
import { quizSignals } from './quiz-service.js'
import { focusedActions, recommend } from './core/policy.js'
import { HISTORY_STABLE_ID_PATTERN } from './core/validation.js'
import { diagnose } from './core/diagnosis.js'
import { runGraph } from './graph-service.js'
import { studyContext } from './curriculum-service.js'

const strict = fields => z.strictObject(fields, { error: 'invalid' })
const text = max => z.string().trim().min(1).max(max)
const courseId = z.string().refine(tutorialCourseKey)
const version = { courseId, sessionId: text(80), revision: z.int().positive() }
const request = z.enum(['hint', 'example', 'quiz', 'experiment', 'transfer'])
const card = { message: text(1000), question: text(300) }
const evidence = z.string().regex(/^\d{1,16}(\.\d{1,16}){3,4}$/)
  .describe('Copy the current evidence token from teacher_context. Reopen on conflict.')
const topic = z.string().regex(HISTORY_STABLE_ID_PATTERN)
const focus = strict({ reason: z.enum(Object.keys(focusedActions)), goalId: topic }).optional()
const entry = strict({ ...version, request: request.nullable(), baseline: z.int().nonnegative(),
  unit: z.string().max(90).optional(),
  card: strict(card).nullable(), focus, parents: z.array(topic).max(20).optional() })
  .refine(row => (!row.focus || (!row.card && row.request === focusedActions[row.focus.reason]))
    && (!row.parents || row.focus?.reason === 'branches'))
const library = z.array(entry).max(32).refine(rows => new Set(rows.map(r => r.courseId)).size === rows.length)

export const teachingCommands = {
  context: strict({ courseId, language: z.enum(['zh', 'en']).optional(),
    brief: z.boolean().optional().describe('Refresh after a save in the same lesson. Omits goal, prompt and actions. Fetch full context if session or lesson revision changed.') }),
  teach: strict({ ...version, evidence, ...card }),
  signal: strict({ ...version, evidence, request, focus }),
}

function fail(code) { throw Object.assign(new Error(code), { code }) }

export function briefContext({ goal, prompt, actions, ...state }) {
  return state
}

export function runTeaching(store, name, args, lesson, now = Date.now) {
  const { courseId, sessionId, revision } = lesson
  if (name !== 'context' && (args.revision !== revision || args.sessionId !== sessionId)) fail('conflict')
  const keys = ['graph', 'quizzes', 'experiments', 'coaching']
  const snapshot = new Map(keys.map(key => [key, store.readResource(key)]))
  const versions = Object.fromEntries(keys.map(key => [key, snapshot.get(key)?.revision ?? 0]))
  const { resource, revision: studyRevision, study } = studyContext(store, lesson)
  const unit = study && study.unitId + ':' + study.topic
  const token = Object.values(versions).join('.') + (studyRevision ? '.' + studyRevision : '')
  versions[resource] = studyRevision
  const history = library.safeParse(snapshot.get('coaching') === null ? [] : snapshot.get('coaching').value)
  if (!history.success) fail('corrupt')
  const rows = history.data
  const prior = rows.find(row => row.courseId === courseId && row.sessionId === sessionId && row.unit === unit)
  const current = prior?.revision === revision ? prior : null
  const view = { readResource: key => snapshot.get(key),
    read: id => id === courseId ? { session: { sessionId } } : store.read(id) }
  const signals = quizSignals(view, courseId, sessionId)
  const quiz = signals.summary
  const lab = experimentSignals(view, courseId)
  const experiment = lab?.summary ?? null
  const activity = Math.min(Number.MAX_SAFE_INTEGER, signals.activity + (lab?.activity ?? 0))
  const count = ({ request, focus, parents }) => request === 'quiz' ? signals.count(focus, parents)
    : request === 'experiment' ? experiment?.count ?? 0 : 0
  const request = current && count(current) <= current.baseline ? current.request : null

  // Validate focused clicks against the same snapshot as context. Crossing a
  // time boundary can invalidate advice even without a resource revision.
  function advice() {
    const { nodes } = runGraph(view, 'graph_get', {})
    const allEvents = signals.evidence()
    const events = allEvents.filter(e => e.courseId === courseId)
    const time = now()
    const diagnosis = diagnose(events, time)
    const suggestion = recommend({ lesson, quiz, experiment, nodes, pending: request,
      events, allEvents, diagnosis, now: time, unopened: lab?.unopened })
    return { nodes, diagnosis, suggestion }
  }
  if (name !== 'context') {
    if (token !== args.evidence) fail('conflict')
    if (lesson.status !== 'active') fail('illegal')
    if (name === 'teach' && current?.focus && (request === 'quiz' || request === 'experiment')) fail('conflict')
    const row = { courseId, sessionId, revision, ...(unit ? { unit } : {}), request: args.request ?? null,
      card: name === 'teach' ? { message: args.message, question: args.question } : null }
    if (args.focus) {
      const { nodes, suggestion } = advice()
      if (suggestion?.action !== args.request || suggestion.reason !== args.focus.reason ||
        suggestion.goalId !== args.focus.goalId) fail('conflict')
      row.focus = args.focus
      // Snapshot the branch IDs so a graph edit alone cannot fulfill a request.
      if (row.focus.reason === 'branches') {
        row.parents = nodes.find(n => n.id === row.focus.goalId).prerequisites
      }
    }
    // Quiz submissions and lab observations do not advance the lesson.
    // Keep the previous explanation readable without hiding later feedback.
    row.baseline = row.card ? activity : count(row)
    const data = rows.filter(item => item.courseId !== courseId)
    if (data.length >= 32) {
      // Remove only obsolete transient cards belonging to archived sessions.
      const obsolete = data.findIndex(item => store.read(item.courseId)?.session.sessionId !== item.sessionId)
      if (obsolete < 0) fail('capacity')
      data.splice(obsolete, 1)
    }
    store.writeResource('coaching', versions.coaching, [row, ...data], { courseId, sessionId, revision }, versions)
    return { courseId, revision, delivered: true }
  }

  const { nodes, diagnosis, suggestion } = advice()
  const previousQuestion = lesson.step === 'respond' && prior?.revision === revision - 1 ? prior.card?.question : null
  const topics = new Set([...lesson.topics, ...(quiz?.weakTopics ?? [])])
  if (study) topics.add(study.topic)
  if (request && current.focus) topics.add(current.focus.goalId)
  if (suggestion?.goalId) topics.add(suggestion.goalId)
  const related = nodes.filter(n => topics.has(n.id)).map(n => {
    const ids = [...new Set(n.prerequisites)].sort()
    return { id: n.id, prerequisites: ids.slice(0, 5), totalPrerequisites: ids.length, status: planPath(nodes, n.id).status }
  })
  const context = { ...lesson, ...(previousQuestion ? { previousQuestion } : {}), evidence: token, quiz, experiment, related, request, card: current?.card ?? null,
    ...(current?.card && (activity > current.baseline || suggestion?.reason === 'retention') ? { cardPrior: true } : {}),
    ...(request && current.focus ? { focus: current.focus } : {}), diagnosis, suggestion }
  if (study) context.study = study
  return args.brief ? briefContext(context) : context
}
