import { z } from 'zod'
import { planPath, tutorialCourseKey } from './core/index.js'
import { experimentSummary } from './experiment-service.js'
import { quizSummary, readEvidence } from './quiz-service.js'
import { rankParents } from './core/evidence.js'
import { diagnose } from './core/diagnosis.js'
import { runGraph } from './graph-service.js'

const strict = fields => z.strictObject(fields, { error: 'invalid' })
const text = max => z.string().trim().min(1).max(max)
const courseId = z.string().refine(tutorialCourseKey)
const version = { courseId, sessionId: text(80), revision: z.int().positive() }
const request = z.enum(['hint', 'example', 'quiz', 'experiment', 'transfer'])
const card = { message: text(1000), question: text(300) }
const evidence = z.string().regex(/^\d{1,16}(\.\d{1,16}){3}$/)
  .describe('Copy the current evidence token from teacher_context. Reopen on conflict.')
const entry = strict({ ...version, request: request.nullable(), baseline: z.int().nonnegative(), card: strict(card).nullable() })
const library = z.array(entry).max(32).refine(rows => new Set(rows.map(r => r.courseId)).size === rows.length)

export const teachingCommands = {
  context: strict({ courseId, language: z.enum(['zh', 'en']).optional(),
    brief: z.boolean().optional().describe('Refresh after a save in the same lesson. Omits goal, prompt and actions. Fetch full context if session or lesson revision changed.') }),
  teach: strict({ ...version, evidence, ...card }),
  signal: strict({ ...version, evidence, request }),
}

function fail(code) { throw Object.assign(new Error(code), { code }) }

// Suggestions are optional, never a transition, grade, or mastery estimate.
function suggest(lesson, quiz, experiment, nodes, pending, rank) {
  const available = action => lesson.actions.includes(action)
  if (lesson.status !== 'active') return null
  if (pending) return { action: pending, reason: 'requested' }
  if (quiz?.next === 'practice') return { action: 'quiz', reason: 'untried' }
  if (quiz?.weakTopics.length) {
    for (const topic of quiz.weakTopics) {
      const parents = new Set(nodes.find(n => n.id === topic)?.prerequisites)
      if (!parents.size || planPath(nodes, topic).status !== 'ok') continue
      // A composite miss cannot identify the branch that needs attention.
      if (parents.size > 1) {
        const missed = rank(parents).filter(row => row.reason === 'missed' && !lesson.topics.includes(row.id))
        if (missed.length === 1 && available('prerequisite')) {
          return { action: 'prerequisite', reason: 'evidence', knowledgeId: missed[0].id }
        }
        return { action: 'quiz', reason: 'branches', goalId: topic }
      }
      const [knowledgeId] = parents
      if (available('prerequisite') && !lesson.topics.includes(knowledgeId)) {
        return { action: 'prerequisite', knowledgeId, reason: 'missed' }
      }
    }
    return { action: lesson.step === 'example' ? 'quiz' : 'example', reason: 'missed' }
  }
  if (experiment?.latest && !experiment.latest.complete) return { action: 'experiment', reason: 'unfinished' }
  if (!['verify', 'respond', 'review', 'summarize'].includes(lesson.step) && (quiz?.next === 'transfer' || experiment?.latest?.complete)) return { action: 'verify', reason: 'transfer' }
  return null
}

export function briefContext({ goal, prompt, actions, ...state }) {
  return state
}

export function runTeaching(store, name, args, lesson, now = Date.now) {
  const { courseId, sessionId, revision } = lesson
  if (name !== 'context' && (args.revision !== revision || args.sessionId !== sessionId)) fail('conflict')
  const keys = ['graph', 'quizzes', 'experiments', 'coaching']
  const snapshot = new Map(keys.map(key => [key, store.readResource(key)]))
  const versions = Object.fromEntries(keys.map(key => [key, snapshot.get(key)?.revision ?? 0]))
  const token = Object.values(versions).join('.')
  const history = library.safeParse(snapshot.get('coaching') === null ? [] : snapshot.get('coaching').value)
  if (!history.success) fail('corrupt')
  const rows = history.data
  const prior = rows.find(row => row.courseId === courseId && row.sessionId === sessionId)
  const current = prior?.revision === revision ? prior : null
  const view = { readResource: key => snapshot.get(key),
    read: id => id === courseId ? { session: { sessionId } } : store.read(id) }
  const quiz = quizSummary(view, courseId)
  const experiment = experimentSummary(view, courseId)
  const count = kind => kind === 'quiz' ? quiz?.count ?? 0 : kind === 'experiment' ? experiment?.count ?? 0 : 0
  if (name !== 'context') {
    if (token !== args.evidence) fail('conflict')
    if (lesson.status !== 'active') fail('illegal')
    const row = { courseId, sessionId, revision, request: args.request ?? null,
      baseline: count(args.request),
      card: name === 'teach' ? { message: args.message, question: args.question } : null }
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

  const { nodes } = runGraph(view, 'graph_get', {})
  const request = current && count(current.request) <= current.baseline ? current.request : null
  const previousQuestion = lesson.step === 'respond' && prior?.revision === revision - 1 ? prior.card?.question : null
  const topics = new Set([...lesson.topics, ...(quiz?.weakTopics ?? [])])
  const related = nodes.filter(n => topics.has(n.id)).map(n => {
    const ids = [...new Set(n.prerequisites)].sort()
    return { id: n.id, prerequisites: ids.slice(0, 5), totalPrerequisites: ids.length, status: planPath(nodes, n.id).status }
  })
  const events = readEvidence(view, courseId)
  const time = now()
  const context = { ...lesson, ...(previousQuestion ? { previousQuestion } : {}), evidence: token, quiz, experiment, related, request, card: current?.card ?? null,
    diagnosis: diagnose(events, time),
    suggestion: suggest(lesson, quiz, experiment, nodes, request,
      parents => rankParents(parents, events, time)) }
  return args.brief ? briefContext(context) : context
}
