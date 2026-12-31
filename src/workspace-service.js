import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { courseId, sessionId, fail, scope, sourceText, sourceTitle } from './shared/contracts.js'
import { runCurriculum } from './curriculum-service.js'

const owner = { courseId, sessionId }
const version = { ...owner, revision: z.int().nonnegative() }
const id = z.uuid().toLowerCase()
const title = sourceTitle.refine(value => value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value))
const text = max => z.string().max(max).refine(value => value.isWellFormed() && !value.includes('\0'))
const required = max => text(max).refine(value => !!value.trim())
const file = { kind: z.enum(['lecture', 'homework', 'code', 'paper']), title, content: sourceText }
const note = {
  fileId: id.optional(), unitId: z.string().regex(/^u[1-9]\d{0,2}$/).optional(),
  offset: z.int().min(0).max(3000000), quote: text(2400), question: required(2000), answer: required(16000),
}
const location = row => row.unitId ? !row.fileId : !!row.fileId && row.offset === 0
const thread = { id, title }
const limits = { files: 64, notes: 128, threads: 32 }

export const workspaceCommands = {
  workspace_get: z.strictObject(owner),
  workspace_file: z.strictObject({ ...owner, fileId: id }),
  workspace_add: z.strictObject({ ...version, ...file }),
  workspace_ui: z.strictObject({ ...version, title, source: required(20000) }),
  workspace_note: z.strictObject({ ...version, ...note }).refine(location),
  workspace_thread: z.strictObject({ ...version, ...thread }),
  workspace_remove: z.strictObject({ ...version, type: z.enum(['note', 'thread']), id }),
}

const entries = (schema, limit) => z.array(schema).max(limit)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length)
const workspace = z.strictObject({
  ...owner,
  files: entries(z.strictObject({ id, ...file, kind: file.kind.or(z.literal('interactive')) }), limits.files),
  notes: entries(z.strictObject({ id, ...note, timestamp: z.int().nonnegative() }).refine(location), limits.notes),
  threads: entries(z.strictObject(thread), limits.threads),
}).refine(({ files, notes }) => notes.every(n => !n.fileId || files.some(f => f.id === n.fileId)))

function snapshot(store, context, name) {
  const saved = store.readResource(name)
  if (!saved) return { revision: 0, value: { ...context.owner, files: [], notes: [], threads: [] } }
  const parsed = workspace.safeParse(saved.value)
  if (!parsed.success || parsed.data.courseId !== context.owner.courseId ||
    parsed.data.sessionId !== context.owner.sessionId || !Number.isSafeInteger(saved.revision) ||
    saved.revision < 1) fail('corrupt')
  return { revision: saved.revision, value: parsed.data }
}

// The local workspace is never consulted by teaching, scoring or host history.
// A thread is just a learner-provided reference, not permission to access it.
export function runWorkspace(store, command, input, now = Date.now) {
  if (!Object.hasOwn(workspaceCommands, command)) fail('invalid')
  const parsed = workspaceCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const context = scope(store, args)
  const name = 'workspace-' + context.key
  const { revision, value } = snapshot(store, context, name)
  const { files, notes, threads } = value
  const view = revision => ({ revision, files: files.map(({ id, kind, title }) => ({ id, kind, title })), notes, threads })
  if (command === 'workspace_get') return view(revision)
  if (command === 'workspace_file') return files.find(f => f.id === args.fileId) ?? fail('not_found')
  if (revision !== args.revision) fail('conflict')

  if (command === 'workspace_remove') {
    const list = args.type === 'note' ? notes : threads
    const index = list.findIndex(row => row.id === args.id)
    if (index < 0) fail('not_found')
    list.splice(index, 1)
  } else if (command === 'workspace_thread') {
    const previous = threads.find(row => row.id === args.id)
    if (previous?.title === args.title) return view(revision)
    if (previous) previous.title = args.title
    else {
      if (threads.length >= limits.threads) fail('capacity')
      threads.unshift({ id: args.id, title: args.title })
    }
  } else if (command === 'workspace_ui') {
    const previous = files.find(f => f.kind === 'interactive' && f.title === args.title && f.content === args.source)
    if (previous) return { fileId: previous.id, added: false }
    if (files.length >= limits.files) fail('capacity')
    const fileId = randomUUID()
    files.unshift({ id: fileId, kind: 'interactive', title: args.title, content: args.source })
    store.writeResource(name, revision, value, context.owner)
    return { fileId, added: true }
  } else if (command === 'workspace_add') {
    const { kind, title, content } = args
    if (files.some(f => f.kind === kind && f.title === title && f.content === content)) return view(revision)
    if (files.length >= limits.files) fail('capacity')
    files.unshift({ id: randomUUID(), kind, title, content })
  } else {
    const { fileId, unitId, offset, quote, question, answer } = args
    // Preserve page coordinates. A selection from rendered math need not be a
    // literal substring of the source, so the excerpt remains learner text.
    if (unitId) runCurriculum(store, 'curriculum_unit', { ...context.owner, unitId, offset })
    else if (!files.some(f => f.id === fileId)) fail('not_found')
    if (notes.some(n => n.unitId === unitId && n.fileId === fileId && n.offset === offset
      && n.quote === quote && n.question === question && n.answer === answer)) return view(revision)
    if (notes.length >= limits.notes) fail('capacity')
    const timestamp = now()
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) fail('invalid')
    notes.unshift({ id: randomUUID(), ...(unitId ? { unitId } : { fileId }), offset, quote, question, answer, timestamp })
  }
  return view(store.writeResource(name, revision, value, context.owner).revision)
}
