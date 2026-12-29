import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getEncoding } from 'js-tiktoken'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { readerChat } from '../src/adapters/reader-chat.js'
import { createTeacher } from '../src/service.js'
import { cs336 } from '../web/cs336.js'

// Ask from the unrelated third unit. Each expected pair needs evidence in
// both lesson bodies, even when a passage starts partway through a lesson.
const pairs = [
  ['BPE 合并如何影响 KV 缓存占用？', [[1, '序列长度'], [10, '上下文长度翻倍']]],
  ['比较并行训练的平均损失与语言模型评估的按样本数加权。', [[7, '改变样本权重'], [12, '按样本数加权']]],
  ['GPU 上的数据搬运与 Triton 算子融合有什么关系？', [[5, '重复从片外读取'], [6, '写回显存']]],
  ['规模规律的训练预算和外推有什么关系？', [[9, '训练 token 数的乘积'], [11, '留出最大的一组']]],
]
const controls = [
  ['KV 缓存保存了什么？', [[10, '历史位置的键和值']]],
  ['量子隧穿', []],
  ['本节讲了什么？', [], '形状一致'],
]

// Check both reported line numbers against the exact imported UTF-16 slice.
const starts = [0, ...Array.from(cs336.content.matchAll(/\n/g), m => m.index + 1)]
function locate({ line, endLine, text }, units) {
  assert.ok(Number.isInteger(line) && line > 0 && line <= starts.length)
  assert.ok(text.trim() && text.isWellFormed())
  const start = cs336.content.indexOf(text, starts[line - 1])
  assert.ok(start >= starts[line - 1] && start < (starts[line] ?? cs336.content.length),
    'Excerpt differs from source at line ' + line)
  const last = line + text.replace(/\n$/, '').split('\n').length - 1
  if (endLine !== undefined) assert.equal(endLine, last)
  const index = units.findIndex(unit => line >= unit.line && last <= unit.endLine)
  assert.ok(index >= 0, 'Excerpt outside a lesson at line ' + line)
  return index + 1
}

const asMaterial = ({ line, text }) => ({ line, material: text })
function checkEvidence(question, expected, hits, units) {
  const ids = hits.map(hit => locate(hit, units))
  for (const [id, phrase] of expected) {
    assert.ok(hits.some((hit, i) => ids[i] === id && hit.text.includes(phrase)),
      question + ' missing evidence from u' + id + ' · ' + phrase)
  }
  return ids
}

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-topk-'))
try {
  const run = createTeacher(createDesktopStore(root))
  const courseId = 'cs336'
  const { sessionId } = await run('start', { courseId, goal: cs336.title })
  const owner = { courseId, sessionId }
  const book = { ...owner, title: cs336.title, kind: 'textbook', content: cs336.content }
  const { token, units } = await run('curriculum_preview', book)
  assert.equal(units.length, cs336.lessons.length)
  await run('curriculum_apply', { ...book, token, reviewed: true })
  const calls = []
  const chat = readerChat(run, {
    env: { TEACHER_CHAT: '1', TEACHER_API_MODEL: 'bench', TEACHER_API_URL: 'http://127.0.0.1/v1/chat/completions' },
    fetch: async (_, { body }) => {
      calls.push(JSON.parse(body).messages)
      return Response.json({ choices: [{ message: { content: 'ok' } }] })
    },
  })

  const rows = []
  for (const [unitId, question] of [
    ['u1', '本节的 BPE 合并如何影响第十节的 KV 缓存占用？'],
    ['u1', '这里的 BPE 和 KV 缓存有什么关系？'],
    ['u10', '本页的 KV 缓存与第 1 节 BPE 有什么关联？'],
  ]) {
    const { sources } = await chat.reply({ ...owner, unitId, scope: 'course', history: [], question, mode: 'model' })
    assert.deepEqual(sources.map(s => s.scope), ['page', 'course'], question)
    checkEvidence(question, pairs[0][1], sources, units)
  }
  for (const [question, expected, pagePhrase] of [...controls, ...pairs]) {
    const input = { ...owner, unitId: 'u3', scope: 'course', history: [], question }
    const before = calls.length
    const { sources } = await chat.reply({ ...input, mode: 'model' })
    assert.equal(calls.length, before + 1)
    const messages = calls.at(-1)
    assert.deepEqual(messages.map(m => m.role), ['system', 'user'])
    const payload = JSON.parse(messages.at(-1).content)
    assert.equal(payload.question, question)
    const page = sources.filter(s => s.scope === 'page')
    const course = sources.filter(s => s.scope === 'course')
    if (expected.length === 2) assert.equal(page.length, 0, 'Unrelated third lesson sent for ' + question)
    assert.equal(page.length + course.length, sources.length)
    assert.equal(page.length, payload.material === undefined ? 0 : 1)
    if (page.length) {
      assert.equal(locate(page[0], units), 3)
      assert.equal(page[0].text, payload.material)
    }
    if (pagePhrase) assert.ok(payload.material?.includes(pagePhrase), question)
    for (const source of sources) assert.ok(Number.isInteger(source.endLine))
    const chars = course.reduce((sum, source) => sum + source.text.length, 0)
    assert.ok(chars <= 1000, question + ' exceeds the supplemental excerpt budget')
    const selected = course.map(asMaterial)
    assert.deepEqual(payload.related, selected.length > 1 ? selected : selected[0], question)
    const ids = checkEvidence(question, expected, course, units)
    assert.equal(ids.length, expected.length, question)
    const local = await chat.reply({ ...input, mode: 'local' })
    assert.equal(calls.length, before + 1)
    assert.deepEqual((local.sources ?? []).filter(s => s.scope === 'course'), course, question)
    if (expected.length !== 2) continue

    // Fixed Top-6 uses the same imported book and original unsplit query.
    const { hits } = await run('source_search', { ...owner, query: question, hybrid: true, limit: 6, maxChars: 5600 })
    const top6Ids = checkEvidence(question, expected, hits, units)
    rows.push({ selected, top6: hits.map(asMaterial) })
    console.log(JSON.stringify({ question, ids, top6Ids, chars }))
  }

  // Compare the serialized supplemental array and the sum of raw passage
  // tokens separately. Neither includes the page, prompt, history or answer.
  for (const tokenizer of ['o200k_base', 'cl100k_base']) {
    const codec = getEncoding(tokenizer)
    function compare(measure) {
      const tokens = key => rows.reduce((sum, row) => sum + measure(row[key]), 0)
      const selected = tokens('selected'), top6 = tokens('top6')
      assert.ok(selected < top6)
      return { selected, top6, savedPercent: Number((100 * (1 - selected / top6)).toFixed(1)) }
    }
    console.log(JSON.stringify({ tokenizer, completePairs: rows.length, controls: controls.length,
      supplementalTokens: compare(items => codec.encode(JSON.stringify(items)).length),
      textOnlyTokens: compare(items => items.reduce((sum, item) => sum + codec.encode(item.material).length, 0)) }))
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
