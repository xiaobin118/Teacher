import { createHash } from 'node:crypto'
import { z } from 'zod'
import { tutorialCourseKey } from './core/index.js'
import { indexText, retrieve } from './core/retrieval.js'

export const hash = text => createHash('sha256').update(text).digest('hex')
export const courseId = z.string().refine(tutorialCourseKey)
export const sessionId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
export const sourceTitle = z.string().trim().min(1).max(160)
export const sourceText = z.string().max(3000000).refine(text => text.trim() && text.isWellFormed() && !text.includes('\0'))
export const sourceCommands = {
  source_save: z.strictObject({ courseId, sessionId, title: sourceTitle, content: sourceText, reviewed: z.literal(true) }),
  source_search: z.strictObject({ courseId, query: z.string().trim().min(1).max(160),
    limit: z.int().min(1).max(6).optional(), maxChars: z.int().min(80).max(6000).optional() }),
}

const record = z.strictObject({
  courseId, sessionId, title: sourceTitle, content: sourceText, digest: z.string().regex(/^[a-f0-9]{64}$/),
  index: z.array(z.strictObject({ start: z.int().nonnegative(), end: z.int().positive(), line: z.int().positive() })).min(1).max(20000),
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
export function saveSource(store, context, title, input) {
  const { owner, key } = context
  const content = input.replace(/\r\n?|\u2028|\u2029/g, '\n')
  const index = indexText(content)
  if (!index.length) fail('invalid')
  if (index.length > 20000) fail('capacity')
  const digest = hash(content)
  store.writeResource('source-' + key, 0, { ...owner, title, digest, content, index }, owner)
  return { title, digest, chunks: index.length, characters: content.length }
}

export function runSource(store, command, input) {
  const parsed = sourceCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const context = scope(store, args)
  if (command === 'source_save') return saveSource(store, context, args.title, args.content)
  const { digest, title, content, index } = readSource(store, context)
  return { title, digest, hits: retrieve(content, index, args.query, args) }
}
