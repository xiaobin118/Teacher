import { createHash } from 'node:crypto'
import { z } from 'zod'
import { planPath } from './core/path.js'
import { runGraph, saveGraph, sourceText } from './graph-service.js'

const strict = fields => z.strictObject(fields, { error: 'invalid' })
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
const concept = strict({
  id, label: sourceText(100).refine(text => !/<\/?[a-z!][^>]*>/i.test(text)),
  prerequisites: z.array(id).max(20).default([]), quote: sourceText(180),
})
const material = {
  title: sourceText(100), locator: sourceText(160).optional(),
  content: z.string().max(250000).refine(value => !!value.trim() && !value.includes('\0')),
  concepts: z.array(concept).min(1).max(100).optional(),
}

export const materialCommands = {
  material_preview: strict(material),
  material_apply: strict({
    ...material, revision: z.int().nonnegative(), token: z.string().regex(/^[a-f0-9]{64}$/),
    reviewed: z.literal(true),
  }),
}

function fail(code) { throw Object.assign(new Error(code), { code }) }
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Read headings as plain labels. Section order and indentation are not
// prerequisite assertions. Nothing in the supplied material is executed.
function extract(title, lines) {
  const headings = [], plain = []
  let fence = ''
  for (const raw of lines) {
    const quote = raw.trim()
    if (fence) {
      if (quote.startsWith(fence)) fence = ''
      continue
    }
    const marker = quote.match(/^(```+|~~~+)/)
    if (marker) {
      fence = marker[1]
      continue
    }
    if (!quote || quote.length > 180) continue
    const match = quote.match(/^(?:#{1,6}|[-*+])\s+(.+)$/)
      ?? quote.match(/^(?:\d+(?:\.\d+)*[.、)．]?\s+|[一二三四五六七八九十百]+、\s*|第[一二三四五六七八九十百零〇两\d]+[章节篇]\s*)(.+)$/)
    if (!match && (quote.length > 60 || /[。！？.!?;；]$/.test(quote))) continue
    const list = match ? headings : plain
    if (list.length > 100) continue
    const label = (match ? match[1] : quote).trim()
    const id = 'mat.' + digest([title, label]).slice(0, 16)
    const parsed = concept.safeParse({ id, label, quote })
    if (parsed.success) list.push(parsed.data)
  }
  const entries = headings.length ? headings : plain
  if (entries.length > 100) fail('capacity')
  return entries
}

function inspect(current, additions) {
  const ids = new Set(current.nodes.map(n => n.id))
  const conflicts = new Set(), missing = new Set(), cycles = new Set()
  const merged = [...current.nodes]
  for (const node of additions) {
    if (ids.has(node.id)) conflicts.add(node.id)
    else {
      ids.add(node.id)
      merged.push(node)
    }
  }
  const overCapacity = merged.length > 200
  // Check the imported branches only. Unrelated drafts can legitimately have
  // missing links. Existing links back into a new branch can close a cycle.
  for (const node of additions) {
    for (const parent of node.prerequisites) if (!ids.has(parent)) missing.add(parent)
    if (overCapacity || conflicts.has(node.id)) continue
    for (const id of planPath(merged, node.id).blocked) {
      if (ids.has(id)) cycles.add(id)
      else missing.add(id)
    }
  }
  const canApply = additions.length > 0 && !overCapacity && !conflicts.size && !missing.size && !cycles.size
  return { merged, checks: {
    conflicts: [...conflicts].sort(), missing: [...missing].sort(), cycles: [...cycles].sort(),
    overCapacity, canApply,
  } }
}

export function runMaterial(store, command, args) {
  if (!Object.hasOwn(materialCommands, command)) fail('invalid')
  const parsed = materialCommands[command].safeParse(args)
  if (!parsed.success) fail('invalid')
  const { title, locator, content } = parsed.data
  const current = runGraph(store, 'graph_get', {})
  const { revision } = current
  if (command === 'material_apply' && revision !== parsed.data.revision) fail('conflict')
  const lines = content.split(/\r\n?|\n|\u2028|\u2029/)
  const concepts = parsed.data.concepts ?? extract(title, lines)
  const sources = concepts.map(({ id, quote }) => {
    const line = lines.findIndex(text => text.includes(quote)) + 1
    if (!line) fail('invalid')
    return { id, title, ...(locator ? { locator } : {}), quote, line }
  })
  const additions = concepts.map(({ id, label, prerequisites }) => ({ id, label, prerequisites }))
  const { merged, checks } = inspect(current, additions)
  // Bind the approval to the exact text and reviewed concepts. Revalidate all
  // links and literal excerpts again on apply, without storing the manuscript.
  const token = digest([revision, title, locator, content, concepts])
  if (command === 'material_preview') return { revision, token, concepts, sources, ...checks }
  if (token !== parsed.data.token) fail('conflict')
  if (checks.overCapacity) fail('capacity')
  if (!checks.canApply) fail('illegal')
  return saveGraph(store, revision, merged, [...(current.sources ?? []), ...sources])
}
