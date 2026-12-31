import { z } from 'zod'
import { courseId, scope } from './shared/contracts.js'
import { editionPair, libraryCommands } from './library-service.js'
import { readRoute } from './route-service.js'
import { readCheckpoint } from './learning-checkpoint.js'
import { editionDiff } from './core/edition-diff.js'

const { id, digest } = libraryCommands.library_link.shape
export const comparisonCommands = {
  library_compare: z.strictObject({
    id, fromDigest: digest, toDigest: digest, courseId: courseId.optional(),
  }).refine(args => args.fromDigest !== args.toDigest),
}

// Keep lesson text, notes and unrelated versions outside the response. A
// citation can outlive a manual change of pin and still need review.
function affectedReferences(store, { owner, key }, args, locate) {
  const references = []
  function append(sources, target) {
    for (const ref of sources) {
      if (ref.id !== args.id || ref.digest !== args.fromDigest) continue
      const { startLine: oldStart = null, endLine: oldEnd = null } = ref
      const next = oldStart === null
        ? { status: 'whole', startLine: null, endLine: null }
        : locate(oldStart, oldEnd)
      references.push({ ...target, oldStart, oldEnd, ...next })
    }
  }
  for (const unit of readRoute(store, owner, key).units) {
    append(unit.sources, { kind: 'route', unitId: unit.id, title: unit.title })
  }
  const { value } = readCheckpoint(store, owner, key)
  append(value?.sources ?? [], { kind: 'checkpoint' })
  scope(store, owner)
  return references
}

export function runComparison({ store }, command, args) {
  const session = args.courseId ? scope(store, args) : null
  const { before, after } = editionPair(store, args, session?.owner)
  const { locate, ...diff } = editionDiff(before, after)
  const references = session ? affectedReferences(store, session, args, locate) : []
  return { ...diff, references }
}
