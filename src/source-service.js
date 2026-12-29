import { createHash } from 'node:crypto'
import { z } from 'zod'
import { tutorialCourseKey } from './core/index.js'
import { indexText, retrieve } from './core/retrieval.js'
import { hybridRetrieve } from './core/hybrid.js'
import { safeSiteUrl } from './site.js'

export const hash = text => createHash('sha256').update(text).digest('hex')
export const courseId = z.string().refine(tutorialCourseKey)
export const sessionId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
export const sourceTitle = z.string().trim().min(1).max(160)
export const sourceText = z.string().max(3000000).refine(text => text.trim() && text.isWellFormed() && !text.includes('\0'))
export const sourceCommands = {
  source_save: z.strictObject({ courseId, sessionId, title: sourceTitle, content: sourceText, reviewed: z.literal(true) }),
  source_search: z.strictObject({ courseId, sessionId: sessionId.optional(), query: z.string().trim().min(1).max(160),
    hybrid: z.boolean().optional(), limit: z.int().min(1).max(6).optional(), maxChars: z.int().min(80).max(6000).optional() }),
}

export const publicUrl = z.string().max(2048).refine(url => !!safeSiteUrl(url))
export const outlineSchema = z.strictObject({
  kind: z.enum(['textbook', 'website']), url: publicUrl.optional(), warnings: z.array(z.string().max(500)).max(30),
  units: z.array(z.strictObject({ title: sourceTitle, level: z.int().min(1).max(6),
    line: z.int().positive(), endLine: z.int().positive(), objective: z.string().max(280),
    links: z.array(z.strictObject({ label: z.string().max(160), url: publicUrl })).max(30) })).min(1).max(300),
})
const record = z.strictObject({
  outline: outlineSchema.optional(),
  courseId, sessionId, title: sourceTitle, content: sourceText, digest: z.string().regex(/^[a-f0-9]{64}$/),
  index: z.array(z.strictObject({ start: z.int().nonnegative(), end: z.int().positive(), line: z.int().positive() })).min(1).max(20000),
}).refine(({ outline, content }) => {
  if (!outline) return true
  let last = 0
  for (const { line, endLine } of outline.units) {
    if (line <= last || endLine < line) return false
    last = endLine
  }
  // Gaps are valid. Check the final boundary without splitting the entire book.
  let offset = 0
  for (let line = 1; line < last; line++) {
    const newline = content.indexOf('\n', offset)
    if (newline < 0) return false
    offset = newline + 1
  }
  return true
})
export function fail(code) { throw Object.assign(new Error(code), { code }) }

export function scope(store, args) {
  const session = store.read(args.courseId)?.session
  if (!session) fail('not_found')
  if (args.sessionId && session.sessionId !== args.sessionId) fail('conflict')
  const { courseId, sessionId } = session
  return { owner: { courseId, sessionId }, key: hash(JSON.stringify([courseId, sessionId])) }
}

export function readSource(store, { owner, key }) {
  const saved = store.readResource('source-' + key)
  if (!saved) fail('not_found')
  const parsed = record.safeParse(saved.value)
  if (!parsed.success) fail('corrupt')
  const data = parsed.data
  if (data.courseId !== owner.courseId || data.sessionId !== owner.sessionId ||
    data.digest !== hash(data.content) || JSON.stringify(data.index) !== JSON.stringify(indexText(data.content))) fail('corrupt')
  return data
}

// Editions are immutable. Changing a course ID's session cannot reattach a previous edition.
export function saveSource(store, context, title, input, outline) {
  const { owner, key } = context
  const content = input.replace(/\r\n?|\u2028|\u2029/g, '\n')
  const index = indexText(content)
  if (!index.length) fail('invalid')
  if (index.length > 20000) fail('capacity')
  const digest = hash(content)
  const data = record.safeParse({ ...owner, title, digest, content, index, outline })
  if (!data.success) fail('invalid')
  store.writeResource('source-' + key, 0, data.data, owner)
  return { title, digest, chunks: index.length, characters: content.length }
}

export function runSource(store, command, input) {
  const parsed = sourceCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const context = scope(store, args)
  if (command === 'source_save') return saveSource(store, context, args.title, args.content)
  const { digest, title, content, index } = readSource(store, context)
  const search = args.hybrid ? hybridRetrieve : retrieve
  return { title, digest, hits: search(content, index, args.query, args) }
}
