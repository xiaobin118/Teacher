import {
  TUTORIAL_EVENT_TYPES, historyJsonEqual, tutorialCourseKey, validateLearningEnvelope,
  validateTutorialReplay, validateTutorialSession, validateTutorialTransition,
} from '../core/index.js'
import { createDshGraphTool } from './dsh-graph.js'

export { createDshGraphTool, dshGraphQuery } from './dsh-graph.js'

export const DSH_BASELINE = Object.freeze({
  name: 'dsh-quiz-tutorial',
  version: '3.5.0',
  commit: '8ffaa7d9ccfbbad7fe423325a42da79d68695408',
})

function fail(code) {
  throw Object.assign(new Error('DSH Teacher: ' + code), { code })
}

// The upstream plugin owns the original registrations. The optional graph
// tool uses the host lifecycle and never receives plugin storage options.
export function createDshAdapter(plugin, graph) {
  if (!plugin || typeof plugin !== 'object' || typeof plugin.apply !== 'function') fail('invalid')
  const tool = graph === undefined ? null : createDshGraphTool(graph)
  return {
    apply(ctx, options) {
      const result = plugin.apply(ctx, options)
      if (tool) ctx.inject(['tools'], host => {
        host.effect(() => host.tools.register(tool), 'teacher: teacher_graph')
      })
      return result
    },
  }
}

// Never propagate an exception containing browser data or the learner's text.
const storeErrors = new Set(['capacity', 'conflict', 'corrupt', 'invalid', 'quota', 'unavailable', 'unsupported'])
async function invoke(operation, ...args) {
  let result
  try {
    result = await operation(...args)
  } catch {
    fail('unavailable')
  }
  if (result?.ok !== true) fail(storeErrors.has(result?.error) ? result.error : 'unavailable')
  return result
}

// Mirror tutorial-store.js: only known v1 Tutorial events take part in replay.
// Unknown envelopes still reserve their ids, even across course boundaries.
function indexStore({ sessions, events }) {
  if (!Array.isArray(sessions) || !Array.isArray(events)) fail('corrupt')
  const courses = new Map()
  const timelines = new Map()
  const ids = new Set()
  for (const session of sessions) {
    if (session?.schemaVersion > 1) fail('unsupported')
    if (!validateTutorialSession(session) || courses.has(session.courseId)
      || timelines.has(session.sessionId)) fail('corrupt')
    const record = { session, events: [] }
    courses.set(session.courseId, record)
    timelines.set(session.sessionId, record)
  }
  for (const event of events) {
    const envelope = validateLearningEnvelope(event)
    if (!envelope || ids.has(envelope.id)) fail('corrupt')
    ids.add(envelope.id)
    if (envelope.schemaVersion !== 1 || envelope.source !== 'tutorial'
      || !TUTORIAL_EVENT_TYPES.includes(envelope.type)) continue
    const record = timelines.get(event.payload?.sessionId)
    if (!record || record.session.courseId !== event.payload.courseId) fail('corrupt')
    record.events.push(event)
  }
  for (const { session, events } of courses.values()) {
    if (!validateTutorialReplay(session, events)) fail('corrupt')
  }
  return { courses, timelines, ids }
}

// Client entry. Only the existing DSH writer may lock and replace its shared key.
export function createDshStore({ readTutorialStore, commitTutorialSession } = {}) {
  if (typeof readTutorialStore !== 'function' || typeof commitTutorialSession !== 'function') fail('invalid')
  const snapshot = async () => indexStore(await invoke(readTutorialStore))

  async function read(courseId) {
    if (!tutorialCourseKey(courseId)) fail('invalid')
    return (await snapshot()).courses.get(courseId) ?? null
  }

  async function list() {
    const { courses } = await snapshot()
    return [...courses.keys()].sort().map(courseId => {
      const { revision, status } = courses.get(courseId).session
      return { courseId, revision, status }
    })
  }

  async function commit(before, next) {
    // The caller may change its selection while an asynchronous read is pending.
    let previous, transition
    try {
      [previous, transition] = structuredClone([before, next])
    } catch {
      fail('invalid')
    }
    if ((previous !== null && !validateTutorialSession(previous))
      || !validateTutorialTransition(previous, transition)) fail('invalid')
    const { session, event } = transition
    const { courses, timelines, ids } = await snapshot()
    const current = courses.get(session.courseId)
    if (!historyJsonEqual(current?.session ?? null, previous) || ids.has(event.id)
      || (previous === null && timelines.has(session.sessionId))) fail('conflict')

    // DSH repeats the comparison under its own lock and returns only a receipt.
    const receipt = await invoke(commitTutorialSession, previous, transition)
    const saved = await read(session.courseId)
    if (!saved || !historyJsonEqual(saved.session, session)
      || !historyJsonEqual(saved.events.at(-1), event)) fail('conflict')
    return receipt.degraded ? { ...saved, degraded: true } : saved
  }

  return { read, list, commit }
}
