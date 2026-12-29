import { z } from 'zod'
import { planPath } from './core/path.js'
import { projectGraph } from './core/projection.js'

const strict = fields => z.strictObject(fields, { error: 'invalid' })
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
const nodes = z.array(strict({
  id,
  label: z.string().max(100).optional(),
  prerequisites: z.array(id).max(20).optional(),
})).max(200).refine(entries => {
  // The library has one editable declaration per ID. A draft may reference
  // future prerequisites. The planner blocks those routes until resolved.
  if (new Set(entries.map(node => node.id)).size !== entries.length) return false
  try {
    planPath(entries, 'check')
    return true
  } catch {
    return false
  }
}, { error: 'invalid' })

export const graphCommands = {
  graph_get: strict({}),
  graph_focus: strict({ goalId: id, startId: id.optional() }),
  graph_save: strict({ revision: z.number().int().nonnegative(), nodes }),
}

const record = strict({ revision: z.number().int().positive(), value: strict({ nodes }) })

function fail(code) { throw Object.assign(new Error(code), { code }) }

function decode(saved) {
  const result = record.safeParse(saved)
  if (!result.success) fail('corrupt')
  return { revision: result.data.revision, nodes: result.data.value.nodes }
}

export function runGraph(store, command, args) {
  if (!Object.hasOwn(graphCommands, command)) fail('invalid')
  const parsed = graphCommands[command].safeParse(args)
  if (!parsed.success) fail('invalid')
  if (!store.readResource) fail('unsupported')
  const saved = store.readResource('graph')
  const current = saved === null ? { revision: 0, nodes: [] } : decode(saved)
  if (command === 'graph_get') return current
  if (command === 'graph_focus') {
    const { goalId, startId } = parsed.data
    return { revision: current.revision, goalId, ...projectGraph(current.nodes, goalId, startId) }
  }
  if (!store.writeResource) fail('unsupported')
  if (parsed.data.revision !== current.revision) fail('conflict')
  return decode(store.writeResource('graph', parsed.data.revision, { nodes: parsed.data.nodes }))
}
