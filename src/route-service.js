import { z } from 'zod'
import { courseId, sessionId, scope, fail } from './shared/contracts.js'
import { graphCommands, sourceText } from './graph-service.js'
import { checkpointContext, resumeFields } from './learning-resume.js'
import { runLibrary } from './library-service.js'

const strict = fields => z.strictObject(fields)
const unitId = z.string().regex(/^u[1-9][0-9]?$/)
const text = max => sourceText(max).refine(value => value.isWellFormed())
const citation = resumeFields.sources.unwrap().element.required()
const signature = ref => JSON.stringify([ref.id, ref.digest, ref.startLine, ref.endLine])
const unique = array => new Set(array).size === array.length
const units = z.array(strict({
  id: unitId, title: text(100), objective: text(300), check: text(300),
  prerequisites: z.array(unitId).max(20).refine(unique),
  sources: z.array(citation).min(1).max(6).refine(rows => unique(rows.map(signature))),
})).max(24).refine(rows => {
  // Reuse the DSH graph contract without inserting course-local IDs into the
  // shared graph. Published units must already be in a valid teaching order.
  const nodes = rows.map(({ id, title, prerequisites }) => ({ id, label: title, prerequisites }))
  if (!graphCommands.graph_save.shape.nodes.safeParse(nodes).success) return false
  const seen = new Set()
  for (const node of nodes) {
    if (node.prerequisites.some(id => !seen.has(id))) return false
    seen.add(node.id)
  }
  return new Set(rows.flatMap(row => row.sources.map(ref => ref.id))).size <= 20
})

export const routeCommands = {
  route_open: strict({ courseId, sessionId: sessionId.optional() }),
  route_save: strict({ courseId, sessionId, revision: z.int().nonnegative(), units }),
}
const record = strict({ courseId, sessionId, units })

function validateChanges(store, args, previous) {
  // An unlinked edition can survive an unrelated edit, but a new range or a
  // copy into another unit needs a current course pin. Validate the furthest
  // line per work once via the checkpoint validator and libraryEntries.
  const retained = new Map(previous.map(unit => [unit.id, new Set(unit.sources.map(signature))]))
  const ranges = new Map()
  for (const unit of args.units) for (const ref of unit.sources) {
    if (retained.get(unit.id)?.has(signature(ref))) continue
    const prior = ranges.get(ref.id)
    if (prior && prior.digest !== ref.digest) fail('not_found')
    if (!prior || ref.endLine > prior.endLine) ranges.set(ref.id, ref)
  }
  if (ranges.size) checkpointContext(store, { courseId: args.courseId, sources: [...ranges.values()] })
}

function project(store, owner, revision, rows) {
  if (!rows.length) return { ...owner, revision, units: [] }
  const { items } = runLibrary(store, 'library_list', { courseId: owner.courseId })
  const pins = new Map(items.map(item => [item.id, item]))
  const units = rows.map(unit => {
    const sources = unit.sources.map(ref => {
      const item = pins.get(ref.id)
      const available = !!item?.links.some(link => link.courseId === owner.courseId &&
        link.sessionId === owner.sessionId && link.digest === ref.digest)
      return { ...ref, available, title: available ? item.title : '',
        newer: available && item.versions[0].digest !== ref.digest }
    })
    return { ...unit, sources, affected: sources.some(ref => !ref.available || ref.newer) }
  })
  return { ...owner, revision, units }
}

// Comparison only needs stored citations, without projecting the catalog
// or loading unrelated course files and notes.
export function readRoute(store, owner, key) {
  const name = 'route-' + key
  const saved = store.readResource(name)
  const revision = saved?.revision ?? 0
  const current = record.safeParse(saved ? saved.value : { ...owner, units: [] })
  if (!current.success || current.data.courseId !== owner.courseId ||
      current.data.sessionId !== owner.sessionId) fail('corrupt')
  return { name, revision, units: current.data.units }
}

export function runRoute(store, command, input) {
  if (!Object.hasOwn(routeCommands, command)) fail('invalid')
  const parsed = routeCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  if (!store.readResource) fail('unsupported')
  const args = parsed.data
  const { owner, key } = scope(store, args)
  const { name, revision, units: previous } = readRoute(store, owner, key)
  if (command === 'route_open') {
    const result = project(store, owner, revision, previous)
    scope(store, owner)
    return result
  }
  if (!store.writeResource) fail('unsupported')
  if (revision !== args.revision) fail('conflict')
  // The course's pins may change between line validation and publication.
  const expected = { library: store.readResource('library')?.revision ?? 0 }
  validateChanges(store, args, previous)
  const result = project(store, owner, revision + 1, args.units)
  store.writeResource(name, revision, { ...owner, units: args.units }, owner, expected)
  return result
}
