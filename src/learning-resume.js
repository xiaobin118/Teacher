import { z } from 'zod'
import { loadCurriculum } from './curriculum-service.js'
import { fail, scope } from './shared/contracts.js'
import { libraryCommands, libraryEntries, runLibrary } from './library-service.js'

const line = z.int().positive().max(3000001)
const citation = libraryCommands.library_link.pick({ id: true, digest: true }).extend({
  startLine: line.optional(), endLine: line.optional(),
}).refine(({ startLine, endLine }) =>
  (startLine === undefined && endLine === undefined) || startLine <= endLine)
const unique = rows => new Set(rows).size === rows.length
export const resumeFields = {
  sources: z.array(citation).max(20).refine(rows => unique(rows.map(row => row.id))).optional(),
  questions: z.array(z.string().trim().min(1).max(240)
    .refine(s => s.isWellFormed() && !/[\x00-\x1f\x7f]/.test(s))).max(6).refine(unique).optional(),
}

// Only include the current course's pins, never the latest edition by default.
// The library projection also covers the original course book and workspace files.
function inventory(store, courseId) {
  const { items } = runLibrary(store, 'library_list', { courseId })
  const entries = items.map(({ id, links, title, legacy, kind }) => {
    const { digest } = links.find(link => link.courseId === courseId)
    return [id, { id, digest, title, textbook: legacy && kind === 'book' }]
  })
  return new Map(entries.sort((a, b) => Number(b[1].textbook) - Number(a[1].textbook)))
}

function pins(items) {
  return [...items.values()].slice(0, 20).map(({ id, digest }) => ({ id, digest }))
}

export function resumeContext(store, owner, saved, study) {
  const items = inventory(store, owner.courseId)
  const sources = (saved?.sources ?? pins(items)).map(ref => {
    const item = items.get(ref.id)
    const available = item?.digest === ref.digest
    if (!available) return { ...ref, available, title: '' }
    // A precise citation wins. Otherwise follow the learner's current unit.
    if (!ref.startLine && item.textbook && study) {
      const { outline } = loadCurriculum(store, scope(store, owner))
      const { line, endLine } = outline.units[Number(study.unitId.slice(1)) - 1]
      return { ...ref, available, title: item.title, startLine: line, endLine }
    }
    return { ...ref, available, title: item.title }
  })
  return { sources, questions: saved?.questions ?? [] }
}

export function checkpointContext(store, args, previous) {
  const questions = args.questions ?? previous?.questions ?? []
  // Omission preserves even stale references for the learner to resolve.
  // An explicit empty selection must never expand back to the whole course.
  if (!args.sources && previous?.sources) return { questions, sources: previous.sources }
  const items = inventory(store, args.courseId)
  if (!args.sources) return items.size ? { questions, sources: pins(items) } : { questions }
  for (const ref of args.sources) {
    if (items.get(ref.id)?.digest !== ref.digest) fail('not_found')
  }
  const ranges = args.sources.filter(ref => ref.endLine)
  if (ranges.length) {
    const refs = ranges.map(({ id, digest }) => ({ id, digest }))
    let index = 0
    for (const { content } of libraryEntries(store, refs)) {
      const { endLine } = ranges[index++]
      let number = 1
      for (const _ of content.matchAll(/\r\n?|\n/g)) {
        if (++number >= endLine) break
      }
      if (number < endLine) fail('invalid')
    }
  }
  return { questions, sources: args.sources }
}
