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

export const sourceText = max => z.string().trim().min(1).max(max)
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/)
const source = strict({
  id, title: sourceText(100), locator: sourceText(160).optional(),
  quote: sourceText(180), line: z.int().min(1).max(250000),
})
// Provenance is kept outside planner declarations. Only a reviewed import may
// attach it, and every citation must refer to exactly one existing node.
const graph = strict({ nodes, sources: z.array(source).min(1).max(200).optional() }).refine(value => {
  if (!value.sources) return true
  const available = new Set(value.nodes.map(n => n.id))
  return value.sources.every(item => available.delete(item.id))
})
const record = strict({ revision: z.number().int().positive(), value: graph })

function fail(code) { throw Object.assign(new Error(code), { code }) }

function decode(saved) {
  const result = record.safeParse(saved)
  if (!result.success) fail('corrupt')
  return { revision: result.data.revision, ...result.data.value }
}

export function saveGraph(store, revision, nodes, sources) {
  if (!store.writeResource) fail('unsupported')
  const value = graph.safeParse(sources?.length ? { nodes, sources } : { nodes })
  if (!value.success) fail('invalid')
  return decode(store.writeResource('graph', revision, value.data))
}

function retainedSources(current, nodes) {
  if (!current.sources) return []
  const signature = node => JSON.stringify([
    node.label?.trim(), [...new Set(node.prerequisites)].sort(),
  ])
  const before = new Map(current.nodes.map(n => [n.id, signature(n)]))
  const unchanged = new Set(nodes.filter(n => before.get(n.id) === signature(n)).map(n => n.id))
  return current.sources.filter(source => unchanged.has(source.id))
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
  if (parsed.data.revision !== current.revision) fail('conflict')
  return saveGraph(store, current.revision, parsed.data.nodes, retainedSources(current, parsed.data.nodes))
}
