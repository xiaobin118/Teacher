import { z } from 'zod'
import { libraryEntries } from './library-service.js'
import { fail, hash } from './shared/contracts.js'
import { fold, indexText, retrieve } from './core/retrieval.js'
import { hybridRetrieve } from './core/hybrid.js'

const key = z.string().regex(/^[0-9a-f]{64}$/)
const edition = z.strictObject({ id: key, digest: key })
export const librarySearchCommands = {
  library_search: z.strictObject({
    sources: z.array(edition).min(1).max(20).refine(rows =>
      new Set(rows.map(row => row.id + row.digest)).size === rows.length),
    query: z.string().trim().min(1).max(160).refine(q => q.isWellFormed() && !q.includes('\0')),
    hybrid: z.boolean().optional(), limit: z.int().min(1).max(12).optional(),
    maxChars: z.int().min(80).max(6000).optional(),
  }),
}

// Keep each edition's offsets local. Never concatenate books, which could
// produce a phrase hit straddling unrelated sources or two different versions.
export function runLibrarySearch(store, command, input) {
  const parsed = librarySearchCommands.library_search.safeParse(input)
  if (!parsed.success) fail('invalid')
  return searchEditions(libraryEntries(store, parsed.data.sources), parsed.data)
}

async function searchEditions(entries, { sources, query, limit = 6, maxChars = 2400, hybrid }) {
  const search = hybrid ? hybridRetrieve : retrieve
  const phrase = fold(query)
  const candidates = []
  const perHit = Math.min(maxChars, Math.max(160, Math.floor(maxChars / Math.min(limit, sources.length))))
  for await (const { item, digest, content } of entries) {
    const rows = search(content, indexText(content), query, { limit, maxChars: perHit })
    for (const [rank, hit] of rows.entries()) {
      const tier = fold(hit.text).includes(phrase) ? 0 : hit.semantic ? 2 : 1
      candidates.push({ rank, tier, hit: { id: item.id, title: item.title, digest, ...hit } })
    }
  }

  // Prefer literal matches, then interleave equal-rank hits by selection order.
  candidates.sort((a, b) => a.tier - b.tier || a.rank - b.rank)
  const hits = []
  let remaining = maxChars
  for (const { hit } of candidates) {
    if (hit.text.length > remaining) continue
    hits.push(hit)
    remaining -= hit.text.length
    if (hits.length === limit || !remaining) break
  }
  return { hits }
}

// Only the authenticated reader can opt into note search. Neither note IDs
// nor their contents are part of the MCP library commands or persisted index.
const noteId = z.string().regex(/^note-[a-f0-9]{64}$/)
const readerEdition = edition.extend({ id: key.or(noteId) })
const readerSearch = librarySearchCommands.library_search.extend({
  sources: z.array(readerEdition).min(1).max(20).refine(rows =>
    new Set(rows.map(row => row.id + row.digest)).size === rows.length),
})

async function* notes(run, courseId) {
  const courses = courseId ? [{ courseId }] : await run('list', {})
  for (const row of courses) {
    const { sessionId } = await run('open', { courseId: row.courseId })
    const owner = { courseId: row.courseId, sessionId }
    const workspace = await run('workspace_get', owner)
    for (const note of workspace.notes) {
      const id = 'note-' + hash(JSON.stringify([row.courseId, sessionId, note.id]))
      const content = [note.quote, note.question, note.answer].filter(Boolean).join('\n\n')
      const digest = hash(content)
      const item = { id, title: note.question.trim().slice(0, 120).toWellFormed(), kind: 'note', legacy: true,
        versions: [{ digest, savedAt: note.timestamp }], links: [{ ...owner, digest }] }
      yield { item, digest, content }
    }
  }
}

export async function readerLibrary(run, command, body) {
  if (command === 'library_list') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid')
    const { includeNotes, ...args } = body
    if (includeNotes !== undefined && typeof includeNotes !== 'boolean') fail('invalid')
    const result = await run(command, args)
    if (includeNotes) for await (const { item } of notes(run, args.courseId)) result.items.push(item)
    return result
  }
  if (command === 'library_open' && noteId.safeParse(body?.id).success) {
    const ref = readerEdition.partial({ digest: true }).safeParse(body)
    if (!ref.success) fail('invalid')
    for await (const row of notes(run)) {
      if (row.item.id === body.id && (!body.digest || row.digest === body.digest)) return row
    }
    fail('not_found')
  }
  if (command === 'library_search' && Array.isArray(body?.sources) &&
    body.sources.some(row => noteId.safeParse(row?.id).success)) {
    const parsed = readerSearch.safeParse(body)
    if (!parsed.success) fail('invalid')
    const refs = parsed.data.sources
    const selected = new Set(refs.map(row => row.id))
    const found = new Map()
    for await (const row of notes(run)) if (selected.has(row.item.id)) found.set(row.item.id, row)
    async function* selectedEntries() {
      for (const ref of refs) {
        const row = ref.id.startsWith('note-') ? found.get(ref.id) : await run('library_open', ref)
        if (row?.digest !== ref.digest) fail('not_found')
        yield row
      }
    }
    return searchEditions(selectedEntries(), parsed.data)
  }
  return run(command, body)
}
