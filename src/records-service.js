import { z } from 'zod'
import { courseId, fail, hash, scope } from './shared/contracts.js'
import { checkpointRecords } from './learning-checkpoint.js'
import { quizRecords } from './quiz-service.js'
import { ratingRecords } from './insights-service.js'
import { experimentRecords } from './experiment-service.js'

// A selection always corresponds to one versioned write. There is no
// multi-file reset, implicit backup, or catch-all "all courses" operation.
const records = {
  quiz: quizRecords,
  checkpoint: checkpointRecords,
  ratings: ratingRecords,
  experiments: experimentRecords,
}
const selection = { courseId, kind: z.enum(Object.keys(records)) }
const token = z.string().regex(/^[0-9a-f]{64}$/)
export const recordCommands = {
  records_preview: z.strictObject(selection),
  records_export: z.strictObject({ ...selection, token }),
  records_clear: z.strictObject({ ...selection, token, confirmed: z.literal(true) }),
}

export function runRecords({ store, now }, command, args) {
  const { owner, key } = scope(store, args)
  const { courseId, kind } = args
  const snapshot = records[kind](store, owner, key)
  const { revision, count } = snapshot
  // Bind the preview to the live session, not just its reusable course ID.
  // The token is a freshness check. Browser authentication is independent.
  const token = hash(JSON.stringify([key, kind, revision, count]))
  scope(store, owner)
  if (command === 'records_preview') return { courseId, kind, count, token }
  if (args.token !== token) fail('conflict')
  if (command === 'records_export') {
    return { schemaVersion: 1, courseId, kind, exportedAt: now(), count, records: snapshot.exportData() }
  }
  if (command !== 'records_clear' || args.confirmed !== true) fail('invalid')
  if (count) snapshot.clear()
  return { cleared: count }
}
