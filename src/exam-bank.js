import { z } from 'zod'
import { examMatches } from './core/exam-papers.js'
import { fold } from './core/retrieval.js'
import { fail, hash } from './shared/contracts.js'
import { openRepository } from './shared/repository.js'
import { url } from './public-url.js'

const line = max => z.string().trim().min(1).max(max).refine(s => s.isWellFormed() && !/\p{Cc}/u.test(s))
const prompt = z.string().trim().min(1).max(6000).refine(s => s.isWellFormed() && !s.includes('\0'))
  .transform(s => s.replace(/\r\n?/g, '\n'))
const topics = z.array(line(60)).max(8).refine(tags => new Set(tags.map(fold)).size === tags.length)
const question = line(40)
const entry = z.union([
  z.strictObject({ prompt, topics: topics.default([]) }),
  z.strictObject({ url, question, title: line(160), summary: line(300), topics: topics.min(1) }),
])
const revision = z.int().nonnegative()
export const paperId = z.string().regex(/^[a-f0-9]{24}$/)
export const examCommands = {
  exam_list: z.strictObject({}),
  exam_open: z.strictObject({ paperId }),
  exam_save: z.strictObject({ revision: revision.optional(), items: z.array(entry).min(1).max(100) }),
  exam_remove: z.union([z.strictObject({ revision, url, question }), z.strictObject({ revision, prompt })]),
}

// Preserve case, spacing and indentation inside a problem, including code.
// PDF position is a locator. Two questions can start on the same page.
function identity(item) {
  if (item.prompt) return hash('prompt\n' + item.prompt).slice(0, 24)
  const address = new URL(item.url)
  if (/^#page=\d+$/i.test(address.hash)) address.hash = ''
  return hash(JSON.stringify([address.href, fold(item.question)])).slice(0, 24)
}

const stored = z.object({ revision, value: z.array(entry).max(500)
  .refine(rows => new Set(rows.map(identity)).size === rows.length) })

export function openBank(store) {
  return openRepository(store, 'exam-bank', stored, [])
}

function personalPick(item) {
  const reason = item.topics.join('、') || '未标注考点'
  const paperId = identity(item)
  if (item.prompt) return { paperId, topics: item.topics, title: '用户提供的题目', reason,
    summary: item.prompt.slice(0, 100).toWellFormed(), prompt: item.prompt }
  return { paperId, title: item.title + ' · ' + item.question, url: item.url, reason, summary: item.summary }
}

function builtinPick(item) {
  return { ...item, paperId: hash('index\n' + item.url + '\n' + item.title).slice(0, 24) }
}

export function resolvePapers(bank, ids) {
  const all = [...bank.value.map(personalPick), ...examMatches('').map(builtinPick)]
  const byId = new Map(all.map(item => [item.paperId, item]))
  return ids.map(id => byId.get(id) ?? null)
}

export function findPapers(topic, bank, recent = [], offset = 0, includeIndex = true) {
  const key = fold(topic)
  const tagged = [], mentions = []
  for (const item of bank?.value ?? []) {
    const tags = item.topics.map(fold)
    if (tags.includes(key)) tagged.push(personalPick(item))
    else if (key.length >= 2 && (tags.some(tag => tag.includes(key)) ||
      fold(item.prompt ?? item.summary).includes(key))) mentions.push(personalPick(item))
  }
  const rows = [...tagged, ...(includeIndex ? examMatches(topic).map(builtinPick) : []), ...mentions]
  // Prefer unseen variants, then the least recently assigned problem.
  const order = item => recent.indexOf(item.paperId)
  rows.sort((a, b) => order(a) - order(b))
  const picks = rows.slice(offset, offset + 3).map(item => order(item) < 0 ? item : { ...item, seen: true })
  return { picks, total: rows.length, ...(bank && { bankRevision: bank.revision }) }
}

export function runExam({ store }, command, args) {
  const bank = openBank(store)
  if (command === 'exam_list') return { revision: bank.revision, items: bank.value }
  if (command === 'exam_open') return resolvePapers(bank, [args.paperId])[0] ?? fail('not_found')
  if (args.revision !== undefined && args.revision !== bank.revision) fail('conflict')
  const rows = new Map(bank.value.map(item => [identity(item), item]))
  const ids = []
  if (command === 'exam_remove') {
    if (!rows.delete(identity(args))) fail('not_found')
  } else {
    for (const item of args.items) {
      const id = identity(item)
      const old = rows.get(id)
      if (old && !item.prompt && JSON.stringify(old) !== JSON.stringify(item)) fail('conflict')
      if (!old) rows.set(id, item)
      else if (item.prompt) {
        const tags = new Map(old.topics.map(tag => [fold(tag), tag]))
        for (const tag of item.topics) if (!tags.has(fold(tag))) tags.set(fold(tag), tag)
        if (tags.size > 8) fail('capacity')
        rows.set(id, { ...old, topics: [...tags.values()] })
      }
      ids.push(id)
    }
  }
  if (rows.size > 500) fail('capacity')
  const items = [...rows.values()]
  const changed = JSON.stringify(items) !== JSON.stringify(bank.value)
  return { revision: changed ? bank.save(items) : bank.revision, items,
    ...(command === 'exam_save' && { ids, added: items.length - bank.value.length }) }
}
