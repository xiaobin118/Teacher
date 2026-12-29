import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getEncoding } from 'js-tiktoken'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { readerChat } from '../src/adapters/reader-chat.js'
import { createTeacher } from '../src/service.js'
import { cs336 } from '../web/cs336.js'

// Fixed evidence probes, not a test of the quality of a generated answer.
const probes = [
  [1, '为什么分词会影响序列长度？', '序列长度'],
  [1, 'BPE 第一次合并的平局怎么处理？', '平局'],
  [2, '矩阵乘法的浮点运算量是多少？', '2BTDH'],
  [3, '残差相加有什么条件？', '形状一致'],
  [7, '为什么不能直接平均各卡平均损失？', '样本权重'],
  [10, 'KV 缓存保存了什么？', '历史位置的键和值'],
  [12, '如何比较两种汇总方式？', '按样本数加权'],
  [14, '如何检查过滤器的误删率？', '人工复核样本'],
  [16, '非递减的序列一定排序正确吗？', '排序问题'],
  [1, '为什么会变短？', '序列长度'],
]

// Measure the messages the reader would send. Hold the question and system
// instructions fixed in both arms. No network, credentials or learner data.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-reader-'))
try {
  const run = createTeacher(createDesktopStore(root))
  const courseId = 'cs336'
  const { sessionId } = await run('start', { courseId, goal: cs336.title })
  const owner = { courseId, sessionId }
  const fields = { ...owner, title: cs336.title, content: cs336.content, kind: 'textbook' }
  const { token } = await run('curriculum_preview', fields)
  await run('curriculum_apply', { ...fields, token, reviewed: true })
  let messages
  const chat = readerChat(run, {
    env: { TEACHER_CHAT: '1', TEACHER_API_MODEL: 'bench', TEACHER_API_URL: 'http://127.0.0.1/v1/chat/completions' },
    fetch: async (_, { body }) => {
      messages = JSON.parse(body).messages
      return Response.json({ choices: [{ message: { content: 'ok' } }] })
    },
  })
  const rows = []
  for (const [index, [title, , body]] of cs336.lessons.entries()) {
    const question = '请用例子解释「' + title + '」的核心概念。'
    const local = await chat.reply({ ...owner, unitId: 'u' + (index + 1), mode: 'local', question, history: [] })
    assert.ok(local.answer.includes(body), 'Missing lesson body for ' + title)
  }
  assert.equal(messages, undefined)
  for (const [id, question, expected] of probes) {
    const target = { ...owner, unitId: 'u' + id }
    const { text } = await run('curriculum_unit', target)
    const { sources } = await chat.reply({ ...target, question, mode: 'model', history: [] })
    const selected = JSON.parse(messages.at(-1).content)
    assert.equal(sources.length, 1)
    assert.equal(selected.material, sources[0].text)
    assert.ok(text.includes(selected.material))
    assert.ok(selected.material.includes(expected), 'Missing evidence for ' + question)
    const full = { ...selected, material: text }
    rows.push({ full, selected, baseline: [...messages.slice(0, -1),
      { role: 'user', content: JSON.stringify(full) }], messages })
  }
  const cross = await chat.reply({ ...owner, unitId: 'u2', scope: 'course',
    question: 'KV 缓存保存了什么？', mode: 'model', history: [] })
  assert.equal(cross.sources.length, 1)
  assert.equal(cross.sources[0].scope, 'course')
  assert.match(cross.sources[0].text, /历史位置的键和值/)
  assert.doesNotMatch(messages.at(-1).content, /2BTDH/)
  for (const [unitId, question, evidence] of [
    ['u1', '本节讲了什么？', '分词器'],
    ['u2', '本页的原理是什么？', '2BTDH'],
    ['u7', '上面的数字怎么算出来的？', '有效 token'],
  ]) {
    const result = await chat.reply({ ...owner, unitId, scope: 'course', question, mode: 'model', history: [] })
    assert.equal(result.sources.length, 1)
    assert.ok(JSON.parse(messages.at(-1).content).material.includes(evidence))
  }

  // Synthetic long conversation from the same offline notes. Swap only the
  // history to compare identical requests with and without compaction.
  const history = [0, 6, 12].map((start, i) => ({
    question: ['BPE 如何选择相邻对？', '并行训练的主要问题是什么？', '最后如何评测？'][i],
    answer: cs336.lessons.slice(start, start + 6).flat().join('\n'),
  }))
  const long = await chat.reply({ ...owner, unitId: 'u1', question: 'BPE 平局怎么处理？', mode: 'model', history })
  assert.equal(long.compressed, true)
  assert.ok(messages.some(m => m.role === 'assistant' && m.content.includes('平局')))
  assert.equal(messages.at(-3).content, history.at(-1).question)
  const fullHistory = [messages[0], ...history.flatMap(turn => [
    { role: 'user', content: turn.question }, { role: 'assistant', content: turn.answer },
  ]), messages.at(-1)]
  for (const tokenizer of ['o200k_base', 'cl100k_base']) {
    const codec = getEncoding(tokenizer)
    const sum = key => rows.reduce((total, row) => total + codec.encode(JSON.stringify(row[key])).length, 0)
    const before = sum('baseline'), after = sum('messages')
    assert.ok(after < before)
    const conversation = [fullHistory, messages].map(value => codec.encode(JSON.stringify(value)).length)
    assert.ok(conversation[1] < conversation[0])
    console.log(JSON.stringify({ tokenizer, evidenceHits: rows.length,
      conversation,
      questionPayload: [sum('full'), sum('selected')], messages: [before, after],
      savedPercent: Number((100 * (1 - after / before)).toFixed(1)) }))
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
