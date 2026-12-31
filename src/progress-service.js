import { z } from 'zod'
import { courseId, sessionId as id, fail } from './shared/contracts.js'
import { readEvidence } from './quiz-service.js'
import { runGraph } from './graph-service.js'
import { briefContext } from './teaching.js'
import { explainStudentModel } from './core/student-model.js'
import { explainMisconceptions } from './core/diagnosis.js'
import { dshReview, reviewQueue } from './core/review.js'
import { transferPlan } from './core/transfer.js'
import { summarizeAttempts } from './core/outcomes.js'
import { explainTopicMemory, topicMemory } from './core/memory.js'
import { dailyPlan } from './core/daily.js'

const strict = shape => z.strictObject(shape, { error: 'invalid' })
const dailyLimit = z.int().min(1).max(10).optional()

export const progressCommands = {
  review_queue: strict({ dailyLimit }),
  daily_plan: strict({ limit: dailyLimit }),
  topic_history: strict({ topic: id, offset: z.int().nonnegative() }),
  topic_memory: strict({ topic: id }),
  transfer_plan: strict({ topic: id }),
  outcomes: strict({ courseId: courseId.optional() }),
}

export async function runProgress({ store, now, run }, command, args) {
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
  if (command === 'topic_memory' || command === 'topic_history' || command === 'transfer_plan') {
    const { nodes } = runGraph(store, 'graph_get', {})
    const events = readEvidence(store)
    const time = now()
    if (command === 'transfer_plan') return transferPlan(nodes, events, args.topic, time)
    if (command === 'topic_history') {
      const { history, omitted } = topicMemory(events, nodes, args.topic, time, args.offset)
      return { history, omitted }
    }
    const rows = events.filter(e => e.topic === args.topic)
    const memory = explainTopicMemory(events, nodes, args.topic, time)
    const [estimate] = explainStudentModel(rows, time)
    const { basis = null, ...model } = estimate ?? {}
    return {
      ...memory, basis: { ...memory.basis, model: basis },
      model: estimate ? model : null,
      referenceReview: dshReview(rows, time)[0] ?? null,
      misconceptions: explainMisconceptions(rows, time),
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
}
