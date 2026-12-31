import { z } from 'zod'
import { url } from './public-url.js'
import { findPapers, openBank } from './exam-bank.js'
import { readCheckpoint } from './learning-checkpoint.js'
import { fold } from './core/retrieval.js'
import { librarySearchCommands, runLibrarySearch } from './library-search.js'
import { runLibrary } from './library-service.js'
import { siteTarget } from './site-fetch.js'
import { courseId, fail, hash, scope } from './shared/contracts.js'

const selection = z.array(librarySearchCommands.library_search.shape.sources.element).max(20)
  .refine(list => new Set(list.map(s => s.id + s.digest)).size === list.length)
const text = max => z.string().trim().min(1).max(max).refine(value => value.isWellFormed() && !value.includes('\0'))
const line = max => text(max).refine(value => !/[\u0000-\u001f\u007f]/.test(value))
const topic = line(100)
const purpose = z.literal('exam').optional()
const candidate = z.strictObject({ title: line(160), url, reason: text(400), summary: text(1200) })
const result = { status: z.enum(['candidates', 'conflict', 'unavailable']), candidates: z.array(candidate).max(4) }
const consistent = ({ status, candidates }) => status === 'conflict' || (status === 'candidates') === !!candidates.length
const stored = z.strictObject({ ...result, savedAt: z.int().nonnegative() }).refine(consistent)

export const researchCommands = {
  research_plan: z.strictObject({ purpose, personal: z.boolean().optional(), courseId: courseId.optional(),
    offset: z.int().min(0).max(10000).optional(), sources: selection, topics: z.array(topic).min(1).max(6)
    .refine(list => new Set(list).size === list.length), allowWeb: z.boolean().optional() }),
  research_record: z.strictObject({ purpose, sources: selection, topic, allowWeb: z.literal(true), ...result }).refine(consistent),
  research_collect: z.strictObject({ purpose, sources: selection, topic, url }),
}

// A topic alone never authorizes reuse against different editions. Keep the
// source selection and all local excerpts out of the persisted record.
function scopeKey(sources, topic, purpose) {
  // Preserve existing reading keys and separate question searches.
  return 'research-' + hash(JSON.stringify([sources.map(s => s.id + s.digest).sort(), purpose ? [purpose, topic] : topic]))
}

// A literal phrase is a navigation clue, never a truth or completeness check.
// Only the agent can explicitly flag contradictory evidence.
async function inspect(store, sources, topic, allowWeb, purpose, options = {}) {
  const { hits } = sources.length ? await runLibrarySearch(store, 'library_search',
    { sources, query: topic, limit: 3, maxChars: 900 }) : { hits: [] }
  const local = !hits.length ? 'missing' : hits.some(hit => fold(hit.text).includes(fold(topic))) ? 'matched' : 'partial'
  const key = scopeKey(sources, topic, purpose)
  const saved = allowWeb && store.readResource(key)
  const parsed = saved && stored.safeParse(saved.value)
  if (saved && !parsed.success) fail('corrupt')
  const { status, candidates } = parsed?.data ?? { status: local, candidates: [] }
  // A definition can match literally without providing a practice problem.
  const exam = purpose === 'exam' && allowWeb
  const canSearch = !!allowWeb && !candidates.length && (exam || status !== 'matched')
  const results = exam || options.bank
    ? findPapers(topic, options.bank, options.recent, options.offset, !!exam) : {}
  return { key, revision: saved?.revision ?? 0, row: { topic, status, hits, candidates, canSearch, ...results } }
}

export async function runResearch(store, command, input, now = Date.now) {
  if (!Object.hasOwn(researchCommands, command)) fail('invalid')
  const parsed = researchCommands[command].safeParse(input)
  if (!parsed.success) fail('invalid')
  const args = parsed.data
  if (command === 'research_plan') {
    if (!args.purpose && (args.personal || args.courseId || args.offset)) fail('invalid')
    const options = { offset: args.offset, bank: args.personal ? openBank(store) : undefined }
    if (args.courseId) {
      const { owner, key } = scope(store, args)
      options.recent = readCheckpoint(store, owner, key).value?.recentPapers
    }
    const rows = []
    for (const topic of args.topics) rows.push((await inspect(store, args.sources, topic, args.allowWeb, args.purpose, options)).row)
    return { rows }
  }
  const { key, revision, row } = await inspect(store, args.sources, args.topic, true, args.purpose)
  if (command === 'research_collect') {
    const item = row.candidates.find(c => c.url === args.url)
    if (!item) fail('not_found')
    const label = '公开资料摘要'
    return runLibrary(store, 'library_save', {
      title: (label + ' · ' + item.title).slice(0, 160).toWellFormed(),
      origin: item.url, kind: 'text',
      content: [label + '（非原文，请核对来源）', item.title, item.url, item.summary].join('\n\n'),
    }, now)
  }
  const status = args.status
  // A web lookup cannot resolve an agent-reported contradiction.
  if (row.status === 'conflict' && status !== 'conflict') fail('conflict')
  if (status === 'conflict' && !row.hits.length) fail('illegal')
  const seen = new Set()
  const candidates = args.candidates.filter(c => {
    const href = siteTarget(c.url).href
    if (seen.has(href)) return false
    seen.add(href)
    return true
  })
  if (row.status === status && JSON.stringify(candidates) === JSON.stringify(row.candidates)) return { row }
  if (status !== 'conflict' && !row.canSearch) fail('illegal')
  if (row.candidates.length) fail('conflict')
  const value = { status, candidates, savedAt: now() }
  if (!stored.safeParse(value).success) fail('invalid')
  store.writeResource(key, revision, value)
  return { row: { ...row, status, candidates, canSearch: !candidates.length } }
}
