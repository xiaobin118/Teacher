import { z } from 'zod'
import { courseId, sessionId, scope } from './shared/contracts.js'
import { fail } from './shared/errors.js'
import { openRepository } from './shared/repository.js'
import { tutorialCourseKey } from './core/tutorial-engine.js'
import { buildExperiment, matchesExperiment } from './core/model.js'
import { consistentTrace, framesFor } from './core/experiment-trace.js'

const strict = shape => z.strictObject(shape, { error: 'invalid' })
const line = (n, empty = false) => z.string().max(n).regex(/^[^\u0000-\u001f\u007f]*$/)
  .refine(value => empty || !!value.trim())
const experimentId = z.uuid()
const revision = z.number().int().positive()
const frame = value => z.array(strict({ label: line(64), value, note: line(300) })).min(2).max(64)
const common = { title: line(64), question: line(300), transfer: line(300) }
const traceFrames = z.array(strict({
  label: line(64), value: line(64), note: line(300), line: z.int().min(1).max(64),
  variables: z.array(strict({ name: line(32), value: line(120) })).max(12),
})).min(2).max(64)
const spec = z.union([
  strict({ ...common, unit: line(16, true), frames: frame(z.number().min(-1e12).max(1e12)) }),
  strict({ ...common, kind: z.literal('state'), unit: z.literal(''), frames: frame(line(64)) }),
  strict({ ...common, kind: z.literal('trace'), unit: z.literal(''), language: line(24),
    code: z.array(line(200, true)).min(1).max(64), frames: traceFrames, input: line(120).optional(),
    variants: z.array(strict({ input: line(120), frames: traceFrames })).min(1).max(4).optional(),
  }).refine(consistentTrace),
])
const counts = { observed: z.number().int().min(2).max(64), predicted: z.number().int().min(0).max(63),
  variant: z.int().min(1).max(4).optional() }
const validCounts = row => row.predicted < row.observed
const model = strict({ ...common, unit: line(16, true), initial: z.number(), steps: z.int().min(1).max(63),
  expression: line(120), parameters: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,15}$/), z.number()) })

function consistent(row) {
  if (!row.model) return true
  try { return matchesExperiment(row.model, row.spec) } catch { return false }
}

export const experimentCommands = {
  experiment_save: strict({ courseId: courseId.optional(), spec: spec.optional(), model: model.optional() }),
  experiment_list: strict({ courseId: courseId.optional() }),
  experiment_open: strict({ experimentId }),
  experiment_observe: strict({ experimentId, revision, ...counts }).refine(validCounts),
}

const entry = strict({
  experimentId, revision, spec, model: model.optional(), courseId: courseId.nullable(),
  sessionId: sessionId.nullable(),
  observation: strict(counts).refine(validCounts).nullable(),
}).refine(consistent).refine(row => (row.courseId === null) === (row.sessionId === null) &&
  // A cleared observation has at least one observe and one clear after creation.
  (row.observation === null ? row.revision !== 2 : row.revision > 1 &&
    row.observation.observed <= framesFor(row.spec, row.observation.variant)?.length))
const library = strict({ schemaVersion: z.literal(1), items: z.array(entry).max(128) })
  .refine(({ items }) => new Set(items.map(item => item.experimentId)).size === items.length)

const stored = z.object({ revision, value: library })

function snapshot(store) {
  return openRepository(store, 'experiments', stored, { schemaVersion: 1, items: [] })
}

function summary(row) {
  const { experimentId, courseId, revision, observation, spec } = row
  const steps = framesFor(spec, observation?.variant).length
  return { experimentId, courseId, revision, steps, title: spec.title,
    observation: observation && { ...observation, complete: observation.observed === steps } }
}

export function experimentRecords(store, input) {
  const { owner } = scope(store, input)
  const { revision, value, save } = snapshot(store)
  const records = value.items.filter(row =>
    row.courseId === owner.courseId && row.sessionId === owner.sessionId && row.observation !== null)
  return {
    revision, count: records.length,
    exportData: () => records.map(row => {
      const { experimentId, steps, observation } = summary(row)
      return { experimentId, steps, observation }
    }),
    clear() {
      if (!records.length) return
      // Advance both the library revision and the individual open experiment's token.
      const items = value.items.map(row => records.includes(row)
        ? { ...row, revision: row.revision + 1, observation: null } : row)
      save({ ...value, items }, owner)
    },
  }
}

// The library is ordered by most recent write. Never send text or individual predictions
// through the lesson context, and never carry an old course's observations into a new session.
export function experimentSummary(store, courseId) {
  return experimentSignals(store, courseId)?.summary ?? null
}

export function experimentSignals(store, courseId) {
  if (!store.readResource || !tutorialCourseKey(courseId)) return null
  const { items } = snapshot(store).value
  if (!items.length) return null
  const sessionId = store.read(courseId)?.session.sessionId
  const related = items.filter(row => row.courseId === courseId && row.sessionId === sessionId)
  if (!related.length) return null
  const row = related.find(item => item.observation)
  const result = row && summary(row)
  const latest = result ? { experimentId: result.experimentId, steps: result.steps,
    observed: result.observation.observed, predicted: result.observation.predicted, complete: result.observation.complete } : null
  return { summary: { count: related.length, latest },
    activity: related.reduce((total, item) => total + item.revision, 0),
    unopened: !related[0].observation }
}

export function runExperiment(store, command, args) {
  if (!Object.hasOwn(experimentCommands, command)) fail('invalid')
  const parsed = experimentCommands[command].safeParse(args)
  if (!parsed.success) fail('invalid')
  const input = parsed.data
  const { value: { items }, save } = snapshot(store)
  const sessions = new Map()
  function session(id) {
    if (!id) return null
    if (!sessions.has(id)) sessions.set(id, store.read(id)?.session.sessionId)
    return sessions.get(id)
  }
  if (command === 'experiment_list') {
    return items.filter(row => (!input.courseId || input.courseId === row.courseId) &&
      session(row.courseId) === row.sessionId).map(summary)
  }

  let row
  if (command === 'experiment_save') {
    if (input.model && !input.spec) {
      try { input.spec = buildExperiment(input.model) } catch { fail('invalid') }
    }
    if (!input.spec || !consistent(input)) fail('invalid')
    const sessionId = session(input.courseId)
    if (sessionId === undefined) fail('not_found')
    if (items.length >= 128) fail('capacity')
    row = { experimentId: crypto.randomUUID(), courseId: input.courseId ?? null,
      sessionId, spec: input.spec, ...(input.model ? { model: input.model } : {}), revision: 1, observation: null }
  } else {
    const index = items.findIndex(item => item.experimentId === input.experimentId)
    row = items[index]
    if (!row || row.sessionId !== session(row.courseId)) fail('not_found')
    if (command === 'experiment_open') return { ...summary(row), spec: row.spec, ...(row.model ? { model: row.model } : {}) }
    if (input.revision !== row.revision) fail('conflict')
    const { observed, predicted, variant } = input
    const frames = framesFor(row.spec, variant)
    if (!frames || observed > frames.length) fail('invalid')
    items.splice(index, 1)
    row = { ...row, revision: row.revision + 1, observation: { observed, predicted, ...(variant ? { variant } : {}) } }
  }
  const value = { schemaVersion: 1, items: [row, ...items] }
  if (new TextEncoder().encode(JSON.stringify(value)).length > 1024 * 1024) fail('capacity')
  save(value, row.courseId
    ? { courseId: row.courseId, sessionId: row.sessionId } : undefined)
  return summary(row)
}
