import { createHash } from 'node:crypto'
import { z } from 'zod'
import { tutorialCourseKey } from '../core/tutorial-engine.js'
import { HISTORY_STABLE_ID_PATTERN } from '../core/validation.js'

export const hash = text => createHash('sha256').update(text).digest('hex')
export const courseId = z.string().refine(tutorialCourseKey)
export const sessionId = z.string().regex(HISTORY_STABLE_ID_PATTERN)
export const sourceTitle = z.string().trim().min(1).max(160)
export const sourceText = z.string().max(3000000).refine(text => text.trim() && text.isWellFormed() && !text.includes('\0'))

export function fail(code) { throw Object.assign(new Error(code), { code }) }

// A course ID can be reused after archiving. Resource keys belong to a session.
export function scope(store, args) {
  const session = store.read(args.courseId)?.session
  if (!session) fail('not_found')
  if (args.sessionId && session.sessionId !== args.sessionId) fail('conflict')
  const { courseId, sessionId } = session
  return { owner: { courseId, sessionId }, key: hash(JSON.stringify([courseId, sessionId])) }
}
