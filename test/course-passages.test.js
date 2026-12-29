import test from 'node:test'
import assert from 'node:assert/strict'
import { selectPassages } from '../src/core/course-passages.js'
import { readerChat } from '../src/adapters/reader-chat.js'

const page = { pageStart: 0, pageLine: 1, title: 'Intro', text: 'unrelated', digest: 'edition' }
const hit = (line, text) => ({ line, start: line * 2000, end: line * 2000 + text.length, text })
const a = { query: 'FIFO', hits: [hit(3, 'FIFO 淘汰最早进入的页面。')] }
const b = { query: 'LRU', hits: [hit(8, 'LRU 淘汰最久没有使用的页面。')] }

test('different concepts share the budget, duplicate or missing evidence cannot fill slots', () => {
  const rows = selectPassages(page, [a, b])
  assert.deepEqual(rows.map(s => s.line), [3, 8])
  assert.equal(selectPassages(page, [a, { ...b, hits: [] }]).length, 1)
  const same = hit(5, 'FIFO 和 LRU 的共同特点')
  assert.equal(selectPassages(page, [{ ...a, hits: [same] }, { ...b, hits: [same] }]).length, 1)
  const left = hit(4, 'FIFO' + '甲。'.repeat(580))
  const right = hit(9, '乙。'.repeat(540) + 'LRU')
  const long = selectPassages(page, [{ ...a, hits: [left] }, { ...b, hits: [right] }])
  assert.equal(long.length, 2)
  assert.match(long[0].text, /FIFO/)
  assert.match(long[1].text, /LRU/)
  assert.ok(long[0].text.length + long[1].text.length <= 1000)
})

test('redundant boilerplate gives way to a distinct answer for the second concept', () => {
  const common = '课程说明 课程目标 教学安排 成绩标准 作业要求 实验准备 报告要求 课堂测验'
  const left = hit(2, common + ' FIFO')
  const right = hit(4, common + ' LRU')
  const rows = selectPassages(page, [{ ...a, hits: [left] }, { ...b, hits: [right, ...b.hits] }])
  assert.deepEqual(rows.map(s => s.line), [2, 8])
})

test('a stale second lookup never sends a partial comparison', async () => {
  let searches = 0, sent = 0
  const chat = readerChat(async (cmd, args) => {
    if (cmd === 'curriculum_unit') return page
    assert.equal(cmd, 'source_search')
    assert.equal(args.sessionId, 'one')
    assert.equal(args.limit, 4)
    searches++
    return { hits: searches === 1 ? a.hits : b.hits, digest: searches === 1 ? page.digest : 'other' }
  }, {
    env: { TEACHER_CHAT: '1', TEACHER_API_MODEL: 'test', TEACHER_API_URL: 'http://127.0.0.1/v1/chat/completions' },
    fetch: async () => { sent++; throw Error() },
  })
  await assert.rejects(chat.reply({ courseId: 'os', sessionId: 'one', unitId: 'u1', scope: 'course',
    mode: 'model', history: [], question: '比较 FIFO 和 LRU' }), { code: 'conflict' })
  assert.equal(searches, 2)
  assert.equal(sent, 0)
})
