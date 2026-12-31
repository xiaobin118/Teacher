import { z } from 'zod'
import { courseId, sessionId, fail, scope, sourceText, sourceTitle, hash } from './shared/contracts.js'
import { openRepository } from './shared/repository.js'
import { readSource } from './source-service.js'
import { runWorkspace } from './workspace-service.js'

const strict = fields => z.strictObject(fields)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const reference = { id: digest, digest }
const clean = text => text.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(text)
const title = sourceTitle.refine(clean)
const fields = {
  title, kind: z.enum(['text', 'paper', 'code', 'slides', 'book']),
  author: title.optional(), origin: z.string().trim().min(1).max(2048).refine(clean).optional(),
}
const link = { courseId, sessionId, digest }
export const libraryCommands = {
  library_list: strict({ courseId: courseId.optional(), includeLegacy: z.boolean().optional() }),
  library_save: strict({ ...fields, kind: fields.kind.optional(), content: sourceText,
    id: digest.optional(), baseDigest: digest.optional() }).refine(a => !!a.id === !!a.baseDigest),
  library_open: strict({ id: digest, digest: digest.optional() }),
  library_link: strict({ ...link, id: digest, linked: z.boolean() }),
}

const unique = values => new Set(values).size === values.length
const entry = strict({ ...fields, id: digest,
  versions: z.array(strict({ digest, savedAt: z.int().nonnegative().max(8640000000000000), metadata: strict(fields).optional() })).min(1).max(128),
  links: z.array(strict(link)).max(32),
}).refine(({ versions, links }) => unique(versions.map(v => v.digest)) && unique(links.map(l => l.courseId))
  && links.every(l => versions.some(v => v.digest === l.digest)))
const catalog = z.array(entry).max(512).refine(items => unique(items.map(item => item.id)))
const revision = z.int().positive()
const catalogRecord = strict({ revision, value: catalog })
const bodyRecord = strict({ revision, value: sourceText })
const selection = z.array(strict(reference)).min(1).max(20)

function snapshot(store, content) {
  // The desktop adapter must publish a new body and its catalog entry under
  // one lock. Never fall back to separate writes, even on a custom store.
  const digest = content === undefined ? undefined : hash(content)
  const target = content === undefined ? store : {
    readResource: store.readResource?.bind(store),
    writeResource(_key, revision, items) {
      if (!store.writeLibrary) fail('unsupported')
      return store.writeLibrary(revision, items, digest, content)
    },
  }
  const { value: items, save: commit } = openRepository(target, 'library', catalogRecord, [])
  // Course IDs can be reused after archive. Never carry pins to a new session.
  const live = new Map()
  for (const item of items) item.links = item.links.filter(({ courseId, sessionId }) => {
    if (!live.has(courseId)) live.set(courseId, store.read(courseId)?.session.sessionId)
    return live.get(courseId) === sessionId
  })
  return { items, commit, digest }
}

function body(store, digest) {
  const { value } = openRepository(store, 'body-' + digest, bodyRecord)
  if (value === undefined || hash(value) !== digest) fail('corrupt')
  return value
}

// Legacy data stays in its original resource. A session prefix lets a selected
// read skip unrelated workspaces, including other courses' private notes.
function* legacy(store, filter, selected) {
  for (const { courseId } of filter ? [{ courseId: filter }] : store.list()) {
    const context = scope(store, { courseId })
    const { owner, key } = context
    const prefix = key.slice(0, 32)
    if (selected && ![...selected].some(id => id.startsWith(prefix))) continue
    const identify = name => prefix + hash(name).slice(0, 32)
    function project(id, kind, { title, content }) {
      const digest = hash(content)
      const item = { id, title, kind, legacy: true, versions: [{ digest, savedAt: null }],
        links: [{ ...owner, digest }] }
      return { item, digest, content }
    }
    const main = identify('source')
    if (!selected || selected.has(main)) {
      try { yield project(main, 'book', readSource(store, context)) }
      catch (error) { if (error.code !== 'not_found') throw error }
    }
    if (selected && ![...selected].some(id => id !== main && id.startsWith(prefix))) continue
    // Reuse workspace validation once, without re-reading a large file for each entry.
    const saved = store.readResource('workspace-' + key)
    if (!saved) continue
    const { files } = runWorkspace({ read: store.read.bind(store), readResource: () => saved }, 'workspace_get', owner)
    for (const [index, file] of files.entries()) {
      const id = identify(file.id)
      if (file.kind === 'interactive' || (selected && !selected.has(id))) continue
      const kind = ['paper', 'code'].includes(file.kind) ? file.kind : 'text'
      yield project(id, kind, saved.value.files[index])
    }
  }
}

// A later edition can change attribution. A citation of a pinned edition must
// retain its original title and origin, including a previously absent author.
function metadata({ title, kind, author, origin }) {
  return { title, kind, ...(author && { author }), ...(origin && { origin }) }
}

function edition(item, digest) {
  const version = item.versions.find(v => v.digest === digest)
  if (!version) fail('not_found')
  const { id, versions, links } = item
  return { id, versions, links, ...metadata(version.metadata ?? item), legacy: false }
}

function open(store, item, digest = item.versions[0].digest) {
  return { item: edition(item, digest), digest, content: body(store, digest) }
}

// Resolve both digests against a single catalog. Content bodies can be
// shared by unrelated works, so knowing a body digest does not select it.
export function editionPair(store, { id, fromDigest, toDigest }, owner) {
  const item = snapshot(store).items.find(row => row.id === id)
  if (!item || (owner && !item.links.some(link => link.courseId === owner.courseId &&
      link.sessionId === owner.sessionId))) fail('not_found')
  for (const digest of [fromDigest, toDigest]) {
    if (!item.versions.some(version => version.digest === digest)) fail('not_found')
  }
  return { before: body(store, fromDigest), after: body(store, toDigest) }
}

export function libraryEntries(store, sources) {
  if (!selection.safeParse(sources).success) fail('invalid')
  const { items } = snapshot(store)
  const missing = new Set(sources.filter(s => !items.some(item => item.id === s.id)).map(s => s.id))
  const projected = new Map()
  if (missing.size) for (const row of legacy(store, undefined, missing)) projected.set(row.item.id, row)
  const resolved = sources.map(({ id, digest }) => {
    const item = items.find(row => row.id === id)
    if (item) {
      if (!item.versions.some(v => v.digest === digest)) fail('not_found')
      return () => open(store, item, digest)
    }
    const row = projected.get(id)
    if (row?.digest !== digest) fail('not_found')
    return () => row
  })
  // Validate every selected edition before yielding any. Load large standalone
  // bodies one at a time so retrieval can release them between iterations.
  return (function* () {
    for (const load of resolved) yield load()
  })()
}

function save(store, { items, commit, digest }, args, now) {
  const { title, baseDigest } = args
  const kind = args.kind ?? 'text'
  const id = args.id ?? hash(JSON.stringify([title, kind, args.author, args.origin, digest]))
  let item = items.find(row => row.id === id)
  if (!args.id && !item) {
    item = items.find(row => row.versions.some(v => {
      if (v.digest !== digest) return false
      const meta = v.metadata ?? row
      return meta.title === title && meta.kind === kind && meta.author === args.author && meta.origin === args.origin
    }))
  }
  if (item) {
    if (item.versions.some(v => v.digest === digest)) {
      body(store, digest)
      return { item: { ...item, legacy: false }, added: false }
    }
    if (item.versions[0].digest !== baseDigest) fail('conflict')
    if (item.versions.length >= 128) fail('capacity')
    item.versions[0].metadata = metadata(item)
    item.title = title
    for (const k of ['kind', 'author', 'origin']) if (args[k] !== undefined) item[k] = args[k]
  } else {
    if (items.length >= 512) fail('capacity')
    item = { id, title, kind, versions: [], links: [] }
    if (args.author) item.author = args.author
    if (args.origin) item.origin = args.origin
    items.unshift(item)
  }
  item.versions.unshift({ digest, savedAt: now() })
  commit(items)
  return { item: { ...item, legacy: false }, added: true }
}

export function runLibrary(store, command, input, now = Date.now) {
  if (!Object.hasOwn(libraryCommands, command)) fail('invalid')
  const parsed = libraryCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  const state = snapshot(store, command === 'library_save' ? args.content : undefined)
  if (command === 'library_list') {
    if (args.courseId) scope(store, args)
    const items = state.items.filter(item => !args.courseId || item.links.some(l => l.courseId === args.courseId))
      .map(item => edition(item, item.links.find(l => l.courseId === args.courseId)?.digest ?? item.versions[0].digest))
    if (args.includeLegacy !== false) for (const row of legacy(store, args.courseId)) items.push(row.item)
    return { items }
  }
  const item = state.items.find(row => row.id === args.id)
  if (args.id && !item) {
    for (const row of legacy(store, undefined, new Set([args.id]))) {
      if (command !== 'library_open') fail('illegal')
      if (args.digest && args.digest !== row.digest) fail('not_found')
      return row
    }
    fail('not_found')
  }
  if (command === 'library_open') return open(store, item, args.digest)
  if (command === 'library_save') return save(store, state, args, now)
  const { owner } = scope(store, args)
  if (!item.versions.some(v => v.digest === args.digest)) fail('not_found')
  const current = item.links.find(l => l.courseId === args.courseId)
  if (args.linked) {
    body(store, args.digest)
    if (current?.digest === args.digest) return { item: edition(item, args.digest) }
    if (current) current.digest = args.digest
    else item.links.push({ ...owner, digest: args.digest })
  } else {
    if (!current || current.digest !== args.digest) fail('conflict')
    item.links.splice(item.links.indexOf(current), 1)
  }
  state.commit(state.items, owner)
  return { item: edition(item, args.digest) }
}
