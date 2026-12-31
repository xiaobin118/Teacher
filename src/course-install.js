import { isDeepStrictEqual } from 'node:util'
import { cs336 } from '../web/cs336.js'
import { cs336Goal } from './core/course-match.js'
import { cs336Materials, readMaterial } from './cs336-materials.js'
import { fail, hash } from './shared/contracts.js'

const guideTitle = cs336.title + ' · Teacher 导读（2026 春）'
const sourceLine = item => '来源 ' + item.url + '\n\n'

async function curriculum(run, owner) {
  try {
    return await run('curriculum_open', owner)
  } catch (error) {
    if (error.code !== 'not_found') throw error
  }
  const guide = { ...owner, kind: 'textbook', title: guideTitle, content: cs336.content }
  const preview = await run('curriculum_preview', guide)
  if (preview.units.length !== cs336.lessons.length) fail('invalid')
  return run('curriculum_apply', { ...guide, reviewed: true, token: preview.token })
}

// Never replace a personal syllabus, an edited route or a deliberately cleared route.
async function prepareRoute(run, owner, book, loaded) {
  const route = await run('route_open', owner)
  if ((route.revision && !route.units.length) || book.title !== guideTitle || book.digest !== hash(cs336.content)) return route.units.length
  const { items } = await run('library_list', { courseId: owner.courseId })
  function citation(title, digest, startLine, endLine) {
    const item = items.find(row => row.legacy && row.title === title && row.versions[0].digest === digest)
    if (!item) fail('conflict')
    return { id: item.id, digest, startLine, endLine }
  }
  const units = book.units.toSorted((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).map(({ id, title, line, endLine }) => {
    const i = Number(id.slice(1)) - 1
    const sources = [citation(book.title, book.digest, line, endLine)]
    const material = cs336Materials.filter(item => item.kind === 'lecture')[i]
    const ref = loaded.get(material)
    if (ref) sources.push(citation(material.title, ref.digest, 3, ref.lines))
    return { id, title, objective: cs336.lessons[i][1], prerequisites: [], sources,
      check: '独立给出一个关于「' + title + '」的例子，改变一个条件后重新推导并解释差异。' }
  })
  if (route.revision) {
    // A retry may add missing official citations to the initial template.
    // Leave all subsequent revisions and any user changes untouched.
    if (route.revision !== 1 || route.units.length !== units.length) return route.units.length
    let changed = false
    for (const [i, { id, title, objective, check, prerequisites, sources }] of route.units.entries()) {
      const refs = sources.map(({ id, digest, startLine, endLine }) => ({ id, digest, startLine, endLine }))
      const expected = { ...units[i], sources: units[i].sources.slice(0, refs.length) }
      if (!isDeepStrictEqual({ id, title, objective, check, prerequisites, sources: refs }, expected)) return route.units.length
      if (refs.length < units[i].sources.length) changed = true
    }
    if (!changed || loaded.size !== cs336Materials.length) return route.units.length
  }
  await run('route_save', { ...owner, units, revision: route.revision })
  return units.length
}

export async function installCourse(run, args, { signal, progress = () => {}, read = readMaterial } = {}) {
  const { materials, ...start } = args
  if (!cs336Goal(start.goal) || materials === 'none') return run('start', start)
  signal?.throwIfAborted()
  const rows = await run('dashboard', {})
  const matches = rows.filter(row => cs336Goal(row.goal))
  const existing = rows.find(row => row.courseId === start.courseId)
  if (existing && !cs336Goal(existing.goal)) fail('conflict')
  if (!existing && matches.length > 1) fail('conflict')
  const current = existing ?? matches[0]
  const session = current ? await run('open', { courseId: current.courseId, language: start.language }) :
    await run('start', start)
  if (session.status !== 'active') fail('conflict')
  const { courseId, sessionId } = session
  const owner = { courseId, sessionId }
  const book = await curriculum(run, owner)
  const loaded = new Map()
  const missing = []
  const total = cs336Materials.length
  let processed = 0
  const report = phase => {
    const state = { courseId, phase, installed: loaded.size, processed, total,
      units: book.units.length, completed: book.units.filter(unit => unit.completed).length }
    progress(state)
    return state
  }
  function remember(item, content) {
    loaded.set(item, { digest: hash(content), lines: content.split('\n').length })
  }
  const { files } = await run('workspace_get', owner)
  for (const item of cs336Materials) {
    const file = files.find(f => f.title === item.title && f.kind === item.kind)
    if (file) {
      const { content } = await run('workspace_file', { ...owner, fileId: file.id })
      if (content.startsWith(sourceLine(item)) && content.slice(sourceLine(item).length).trim()) {
        remember(item, content)
        continue
      }
    }
    missing.push(item)
  }
  processed = loaded.size
  report('installing')
  // Concurrent downloads, serialized writes against the current workspace revision.
  const deadline = AbortSignal.timeout(48000)
  const download = signal ? AbortSignal.any([signal, deadline]) : deadline
  const retry = []
  while (materials !== 'offline' && (missing.length || retry.length) && !deadline.aborted) {
    signal?.throwIfAborted()
    const firstPass = missing.length > 0
    const batch = (firstPass ? missing : retry).splice(0, 4)
    const results = await Promise.allSettled(batch.map(item => read(item, download)))
    for (const [j, result] of results.entries()) {
      signal?.throwIfAborted()
      const item = batch[j]
      if (result.status === 'fulfilled' && result.value?.trim()) {
        const content = sourceLine(item) + result.value
        const { revision } = await run('workspace_get', owner)
        await run('workspace_add', { ...owner, revision, title: item.title, kind: item.kind, content })
        remember(item, content)
      } else if (firstPass && !deadline.aborted) {
        // One retry for transient failures, after the other readings. Count
        // a document only once, when its final outcome is known.
        retry.push(item)
        continue
      }
      processed++
      report('installing')
    }
  }
  signal?.throwIfAborted()
  const routeUnits = await prepareRoute(run, owner, book, loaded)
  const installation = report(loaded.size === total ? 'ready' : materials === 'offline' ? 'offline' : 'partial')
  const first = cs336Materials.find(item => item.kind === 'lecture')
  return { ...session, installation: { ...installation, routeUnits, curriculum: book.title,
    firstLecture: loaded.has(first) ? first.title : null,
    missing: cs336Materials.filter(item => !loaded.has(item)).map(item => item.title) } }
}
