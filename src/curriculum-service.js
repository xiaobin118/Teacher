import { z } from 'zod'
import { courseId, sessionId, fail, hash, scope, sourceTitle, sourceText } from './shared/contracts.js'
import { openRepository } from './shared/repository.js'
import { readSource, saveSource, publicUrl, outlineSchema } from './source-service.js'
import { compileTextbook } from './core/textbook.js'
import { extractSite, safeSiteUrl } from './site.js'
import { fetchPage } from './site-fetch.js'
import { classifyMaterial, suggestUnits } from './core/materials.js'
import { planPath } from './core/path.js'
import { runGraph } from './graph-service.js'
import { dimensions } from './core/dimensions.js'
import { decide, personalOrder } from './core/advisor.js'
import { reasoningFocus } from './reasoning-service.js'
import { evaluateLearning } from './core/evaluation.js'
import { readEvidence } from './quiz-service.js'

const owner = { courseId, sessionId }
const reader = { courseId, sessionId: sessionId.optional() }
const edition = { ...owner, kind: z.enum(['textbook', 'website']), title: sourceTitle, content: sourceText, url: publicUrl.optional() }
const unitId = z.string().regex(/^u[1-9]\d{0,2}$/)
const track = z.enum(['official', 'personal'])
const flags = { completed: z.boolean().optional(), starred: z.boolean().optional(), topic: sessionId.optional() }
const supplement = { unitId, label: sourceTitle, url: publicUrl }
const state = z.strictObject({ ...owner, track, focus: unitId.nullable().optional(), changes: z.record(unitId, z.strictObject(flags)),
  supplements: z.array(z.strictObject(supplement)).max(200).default([]) })
export const curriculumCommands = {
  curriculum_evaluation: z.strictObject(reader),
  learner_profile: z.strictObject({ ...reader, unitId }),
  curriculum_map: z.strictObject({ ...reader, unitId }),
  curriculum_suggest: z.strictObject({ ...owner, label: sourceTitle }),
  curriculum_link: z.strictObject({ ...owner, revision: z.int().nonnegative(), ...supplement, action: z.enum(['add', 'remove']) }),
  site_fetch: z.strictObject({ url: publicUrl }),
  curriculum_draft: z.strictObject(edition).omit({ courseId: true, sessionId: true }),
  curriculum_preview: z.strictObject(edition),
  curriculum_apply: z.strictObject({ ...edition, token: z.string().length(64), reviewed: z.literal(true) }),
  curriculum_open: z.strictObject({ ...reader, page: z.int().min(1).max(15).optional() }),
  curriculum_unit: z.strictObject({ ...reader, unitId, offset: z.int().min(0).max(3000000).optional() }),
  curriculum_update: z.strictObject({ ...owner, revision: z.int().nonnegative(), track: track.optional(),
    unitId: unitId.optional(), focus: unitId.nullable().optional(), ...flags }),
}

function textbook(content, title) {
  const { units, warnings } = compileTextbook(content, title)
  return { kind: 'textbook', warnings, units: units.map(unit => ({ ...unit, links: [] })) }
}

function build(args) {
  if (args.kind === 'website') {
    const url = safeSiteUrl(args.url)
    if (!url) fail('invalid')
    const { content, units, warnings } = extractSite(args.content, url)
    return { content, outline: { kind: 'website', url, units, warnings } }
  }
  if (args.url) fail('invalid')
  const content = args.content.replace(/\r\n?|\u2028|\u2029/g, '\n')
  return { content, outline: textbook(content, args.title) }
}

const classify = link => ({ ...link, kind: classifyMaterial(link.label, link.url) })
const numbered = units => units.map((unit, i) => ({ ...unit, id: 'u' + (i + 1), links: unit.links.map(classify) }))

// Context and cross-course mappings only need progress. When the immutable
// outline is already available, validate every referenced unit against it.
function openStudy(store, { owner, key }, unitCount) {
  const resource = 'study-' + key
  const schema = z.object({ revision: z.int().positive(), value: state }).refine(({ value }) => {
    if (value.courseId !== owner.courseId || value.sessionId !== owner.sessionId) return false
    if (unitCount === undefined) return true
    const ids = [value.focus, ...Object.keys(value.changes), ...value.supplements.map(link => link.unitId)]
    return ids.every(id => !id || Number(id.slice(1)) <= unitCount)
  })
  const initial = { ...owner, track: 'official', changes: {}, supplements: [] }
  const { revision, value, save } = openRepository(store, resource, schema, initial)
  return { resource, revision, progress: value, save: next => save(next, owner) }
}

// Do not open the source file when refreshing teacher_context. Only a learner
// click can select a unit. No chapter name, URL, or quoted text enters here.
export function studyContext(store, { courseId, sessionId }) {
  const key = hash(JSON.stringify([courseId, sessionId]))
  const { resource, revision, progress } = openStudy(store, { owner: { courseId, sessionId }, key })
  if (!revision) return { resource, revision }
  const { focus, track, changes } = progress
  const study = focus ? { unitId: focus, track, topic: changes[focus]?.topic ?? 'unit.' + key.slice(0, 20) + '.' + focus } : undefined
  return { resource, revision, study }
}

function openCurriculum(store, context) {
  const source = readSource(store, context)
  const outline = source.outline ?? textbook(source.content, source.title)
  const { resource, revision, progress, save } = openStudy(store, context, outline.units.length)
  return { data: { resource, source, outline, revision, progress }, save }
}

export function loadCurriculum(store, context) {
  return openCurriculum(store, context).data
}

// Only inspect small mapping files in other live sessions. Never combine
// chapter order with explicit graph edges or open other books' text.
function crossCourse(store, owner, unit) {
  const { nodes } = runGraph(store, 'graph_get', {})
  const { status, order, blocked } = planPath(nodes, unit.topic)
  const topics = new Set([unit.topic, ...order])
  const matches = []
  for (const { courseId } of store.list()) {
    if (courseId === owner.courseId) continue
    const { progress } = openStudy(store, scope(store, { courseId }))
    for (const [unitId, { topic }] of Object.entries(progress.changes)) {
      if (topics.has(topic)) matches.push({ courseId, unitId, topic })
    }
  }
  return { topic: unit.topic, status, order, blocked, matches: matches.slice(0, 40), total: matches.length }
}

function present(data, key, snapshot) {
  const { source, outline, progress, revision } = data
  const units = numbered(outline.units).map(unit => ({
    ...unit, topic: 'unit.' + key.slice(0, 20) + '.' + unit.id,
    completed: false, starred: false, ...progress.changes[unit.id],
  }))
  for (const { unitId, ...link } of progress.supplements) {
    const target = units[Number(unitId.slice(1)) - 1]
    target.links.push({ ...classify(link), personal: true })
  }
  const order = progress.track === 'personal' ? personalOrder(units, snapshot().nodes, snapshot().counts) : units
  return { courseId: source.courseId, sessionId: source.sessionId, title: source.title, digest: source.digest,
    kind: outline.kind, url: outline.url, track: progress.track, focus: progress.focus ?? null, revision, warnings: outline.warnings, units: order }
}

function excerpt(source, unit, offset = 0) {
  const { line, endLine } = unit
  const lines = source.content.split('\n', endLine)
  const body = lines.slice(line - 1).join('\n')
  if (offset > body.length || /[\uDC00-\uDFFF]/.test(body.charAt(offset))) fail('invalid')
  let pageStart = offset
  for (let i = 0; i < line - 1; i++) pageStart += lines[i].length + 1
  const pageLine = line + (body.slice(0, offset).match(/\n/g)?.length ?? 0)
  // Restoring a saved note can jump directly into the middle of a unit.
  function boundary(from) {
    const end = Math.min(body.length, from + 2400)
    return /[\uDC00-\uDFFF]/.test(body.charAt(end)) ? end - 1 : end
  }
  let previousOffset = null, pageNumber = 1
  for (let pos = 0; pos < offset; pos = boundary(pos)) {
    previousOffset = pos
    pageNumber++
  }
  const end = boundary(offset)
  return { ...unit, digest: source.digest, offset, pageStart, pageLine, previousOffset, pageNumber,
    text: body.slice(offset, end), nextOffset: end < body.length ? end : null }
}

export function runCurriculum(store, command, input, now = Date.now) {
  const parsed = curriculumCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  if (command === 'site_fetch') return fetchPage(args.url)
  if (command === 'curriculum_draft') {
    const { outline } = build(args)
    if (!outlineSchema.safeParse(outline).success) fail('invalid')
    return { title: args.title, warnings: outline.warnings, units: numbered(outline.units) }
  }
  const context = scope(store, args)
  const { owner, key } = context
  if (command === 'curriculum_preview' || command === 'curriculum_apply') {
    const { title } = args
    const { content, outline } = build(args)
    if (!outlineSchema.safeParse(outline).success) fail('invalid')
    const token = hash(JSON.stringify([key, title, content, outline]))
    if (command === 'curriculum_preview') {
      return { token, title, warnings: outline.warnings, units: numbered(outline.units) }
    }
    if (token !== args.token) fail('conflict')
    saveSource(store, context, title, content, outline)
  }
  const { data, save } = openCurriculum(store, context)
  let cached
  function snapshot() {
    if (cached) return cached
    const { nodes } = runGraph(store, 'graph_get', {})
    const events = readEvidence(store)
    const time = now()
    return cached = { nodes, events, time, counts: dimensions(events, nodes, time) }
  }
  const view = present(data, key, snapshot)
  if (command === 'curriculum_evaluation') {
    const { nodes, events, time } = snapshot()
    return evaluateLearning(events, nodes, time, view.units.map(unit => unit.topic))
  }
  if (command === 'curriculum_suggest') return { suggestions: suggestUnits(args.label, view.units) }
  if (command === 'curriculum_open' || command === 'curriculum_apply') {
    if (args.page) {
      const start = (args.page - 1) * 20
      return { ...view, total: view.units.length, page: args.page, units: view.units.slice(start, start + 20) }
    }
    return view
  }
  const unit = view.units.find(u => u.id === args.unitId)
  if (command === 'learner_profile') {
    if (!unit) fail('not_found')
    const { nodes, events, time, counts } = snapshot()
    const focus = reasoningFocus(store, { ...owner, topic: unit.topic })
    return { topic: unit.topic, evidence: counts.get(unit.topic) ?? null,
      decision: decide(unit.topic, nodes, counts, events, time, focus) }
  }
  if (command === 'curriculum_map') {
    if (!unit) fail('not_found')
    return crossCourse(store, owner, unit)
  }
  if (command === 'curriculum_unit') {
    if (!unit) fail('not_found')
    return { ...excerpt(data.source, unit, args.offset), url: view.url }
  }
  if (data.revision !== args.revision) fail('conflict')
  if (command === 'curriculum_link') {
    if (!unit) fail('not_found')
    const url = safeSiteUrl(args.url)
    const list = data.progress.supplements
    const index = list.findIndex(link => link.unitId === unit.id && link.url === url)
    if (args.action === 'add') {
      if (unit.links.some(link => link.url === url)) fail('conflict')
      if (list.length >= 200 || unit.links.filter(l => l.personal).length >= 10) fail('capacity')
      list.push({ unitId: unit.id, url, label: args.label })
    } else {
      if (index < 0) fail('not_found')
      list.splice(index, 1)
    }
    data.revision = save(data.progress)
    return present(data, key, snapshot)
  }
  const changes = Object.fromEntries(Object.keys(flags).filter(k => args[k] !== undefined).map(k => [k, args[k]]))
  if (args.focus !== undefined) {
    if (args.track || args.unitId || Object.keys(changes).length ||
      (args.focus && !view.units.some(u => u.id === args.focus))) fail('invalid')
    data.progress.focus = args.focus
  } else if (args.track) {
    if (args.unitId || Object.keys(changes).length) fail('invalid')
    if (args.track === 'personal') snapshot()
    data.progress.track = args.track
  } else {
    if (!unit || !Object.keys(changes).length) fail('invalid')
    data.progress.changes[unit.id] = { ...data.progress.changes[unit.id], ...changes }
  }
  data.revision = save(data.progress)
  return present(data, key, snapshot)
}
