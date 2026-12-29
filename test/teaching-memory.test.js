import test from 'node:test'
import assert from 'node:assert/strict'
import { compactHistory } from '../src/core/teaching-memory.js'

const gap = '[…省略…]'
const size = rows => rows.reduce((sum, row) => sum + row.question.length + row.answer.length, 0)

test('an empty or short conversation keeps every character, including repeats at the exact limit', () => {
  const turn = { question: '🤔', answer: '嗯'.repeat(898) }
  for (const history of [[], [turn], [turn, turn]]) {
    assert.deepEqual(compactHistory(history, '继续'), history)
  }
})

test('keep the full latest question, opening, relevant passage and ending without joining disjoint quotes', () => {
  const question = '🧑‍🏫'.repeat(200)
  const answer = '开头' + '👩‍💻'.repeat(390) + '梯度累积会改变批量。' + 'é'.repeat(940) + '结尾'
  const history = [{ question, answer }]
  const result = compactHistory(history, '梯度累积')
  assert.ok(size(result) <= 1800)
  assert.equal(result[0].question, question)
  const parts = result[0].answer.split(gap)
  assert.equal(parts.length, 3)
  assert.ok(answer.startsWith(parts[0]) && parts[0].startsWith('开头'))
  assert.match(parts[1], /梯度累积会改变批量。/)
  assert.ok(answer.endsWith(parts[2]) && parts[2].endsWith('结尾'))
  assert.match(parts[0], /👩‍💻$/u)
  assert.match(parts[2], /^é/u)
  for (const part of parts) assert.ok(part.isWellFormed() && answer.includes(part))
})

test('an older relevant answer beats unrelated recency and stays paired with the original question', () => {
  const history = [
    { question: '最初的提问', answer: '甲'.repeat(1900) + ' Ｃ＋＋ keeps ownership. ' + '乙'.repeat(1900) },
    { question: '无关提问', answer: '无关内容'.repeat(800) },
    { question: '后续提问', answer: '最近的思路' },
  ]
  const before = structuredClone(history)
  const result = compactHistory(history, 'C++')
  assert.deepEqual(result.map(row => row.question), ['最初的提问', '后续提问'])
  assert.match(result[0].answer, /Ｃ＋＋ keeps ownership\./)
  assert.ok(result[0].answer.startsWith(gap) && result[0].answer.endsWith(gap))
  assert.deepEqual(result[1], history[2])
  assert.deepEqual(compactHistory(history, 'C++'), result)
  assert.deepEqual(history, before)
})

test('a matching older question can locate an answer, repeated answers use one slot', () => {
  const question = '甲'.repeat(470) + ' page_fault ' + '乙'.repeat(480)
  const answer = '操作系统接管' + '𠀀'.repeat(1900)
  const older = { question, answer }
  const latest = { question: '那接下来呢？', answer: '继续讨论。' }
  const result = compactHistory([older, older, latest], 'page_fault')
  assert.equal(result.length, 2)
  assert.match(result[0].question, /page_fault/)
  assert.ok(result[0].answer.startsWith('操作系统接管'))
  assert.ok(size(result) <= 1800)
  assert.equal(compactHistory([older, older], 'page_fault').length, 1)
})

test('a short question alone can make an earlier answer relevant', () => {
  const older = { question: 'TLB', answer: '缓存页表项' + '甲'.repeat(2000) }
  const result = compactHistory([older, { question: '继续', answer: '好' }], 'TLB')
  assert.equal(result[0].question, 'TLB')
  assert.ok(result[0].answer.startsWith('缓存页表项'))
})

test('three full turns respect one shared budget including markers, in chronological role order', () => {
  const history = ['一', '二', '三'].map(id => ({
    question: id.repeat(1000), answer: id.repeat(1995) + '缓存命中' + id.repeat(2000),
  }))
  const result = compactHistory(history, '缓存命中')
  assert.ok(size(result) <= 1800)
  assert.equal(result.length, 3)
  for (const [i, row] of result.entries()) {
    assert.match(row.answer, /缓存命中/)
    for (const key of ['question', 'answer']) {
      for (const part of row[key].split(gap)) assert.ok(history[i][key].includes(part))
    }
  }
})

test('a vague follow-up keeps both recent endpoints and marks the missing passage', () => {
  const answer = '先预测' + '😀'.repeat(1800) + '再验证'
  const [turn] = compactHistory([{ question: '怎么办？', answer }], '???')
  assert.match(turn.answer, /^先预测.*\[…省略…\].*再验证$/u)
  assert.ok(turn.answer.isWellFormed() && size([turn]) <= 1800)
})
