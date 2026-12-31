import { z } from 'zod'
import { scope, courseId, sessionId, fail } from './shared/contracts.js'
import { libraryEntries, runLibrary, libraryCommands } from './library-service.js'
import { readEvidence } from './quiz-service.js'
import { runGraph } from './graph-service.js'
import { dimensions } from './core/dimensions.js'
import { indexText, retrieve } from './core/retrieval.js'

export const routeContextCommands = {
  route_context: z.strictObject({
    courseId, sessionId,
    sources: z.array(libraryCommands.library_link.pick({ id: true, digest: true })).min(1).max(20)
      .refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
  }),
}

// Combine goal-directed retrieval with coverage of the beginning, middle
// and end. Preserve original line numbers, including CRLF in code excerpts.
function sample(content, goal, budget) {
  const excerpts = []
  function add(line, text) {
    text = text.trimEnd().toWellFormed()
    if (!text) return
    const endLine = line + (text.match(/\r\n?|\n/g)?.length ?? 0)
    excerpts.push({ startLine: line, endLine, text })
  }
  if (content.length <= budget) add(1, content)
  else {
    const index = indexText(content)
    const hits = retrieve(content, index, goal, { limit: 2, maxChars: Math.floor(budget / 3) })
    const selected = new Set()
    for (const { line, text, start } of hits) {
      add(line, text)
      selected.add(start)
      budget -= text.length
    }
    const slots = Math.min(index.length, Math.max(3, Math.floor(budget / 900)))
    for (let i = 0; i < slots; i++) {
      const { start, end, line } = index[Math.round(i * (index.length - 1) / Math.max(1, slots - 1))]
      if (!selected.has(start)) add(line, content.slice(start, Math.min(end, start + Math.floor(budget / slots))))
    }
  }
  return excerpts.sort((a, b) => a.startLine - b.startLine)
}

export function runRouteContext(store, command, input, now = Date.now) {
  const parsed = routeContextCommands.route_context.safeParse(input)
  if (!parsed.success) fail('invalid')
  const { courseId, sources } = parsed.data
  const { owner } = scope(store, parsed.data)
  const { goal } = store.read(courseId).session
  const { items } = runLibrary(store, 'library_list', { courseId })
  for (const ref of sources) {
    const item = items.find(row => row.id === ref.id)
    if (!item?.links.some(link => link.sessionId === owner.sessionId && link.courseId === courseId &&
      link.digest === ref.digest)) fail('not_found')
  }
  const materials = []
  const budget = Math.min(8000, Math.floor(32000 / sources.length))
  for (const { item, content } of libraryEntries(store, sources)) {
    materials.push({ source: materials.length + 1, title: item.title, kind: item.kind,
      excerpts: sample(content, goal, budget) })
  }
  const { nodes } = runGraph(store, 'graph_get', {})
  const counts = dimensions(readEvidence(store, courseId), nodes, now())
  const evidence = [...counts.values()].filter(row => row.independent.total || row.assisted)
    .sort((a, b) => Number(b.recentMiss) - Number(a.recentMiss)).slice(0, 20)
    .map(({ topic, independent, assisted, recentMiss }) => ({ topic, independent, assisted, recentMiss }))
  scope(store, owner)
  return { goal, evidence, materials }
}
