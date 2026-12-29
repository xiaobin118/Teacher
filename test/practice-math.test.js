import test from 'node:test'
import assert from 'node:assert/strict'
import { mathTopics, mathProblem } from '../src/core/practice-math.js'

test('each topic produces repeatable, distinct exercises without mutating earlier checks', () => {
  assert.deepEqual(new Set(mathTopics.map(t => t.subject)), new Set(['数学', '计算机基础']))
  assert.equal(new Set(mathTopics.map(t => t.id)).size, mathTopics.length)
  for (const { id, title } of mathTopics) {
    assert.ok(title.trim())
    const prompts = new Set()
    for (const variant of [0, 1, 2, 3, Number.MAX_SAFE_INTEGER]) {
      const { prompt, hint, solution, placeholder, check } = mathProblem(id, variant)
      for (const field of [prompt, hint, solution, placeholder]) assert.ok(field.trim())
      assert.equal(mathProblem(id, variant).prompt, prompt)
      if (variant < 4) prompts.add(prompt)
      const wrong = check('-99999')
      assert.equal(wrong.ok, false)
      assert.ok(wrong.feedback.length > 0 && !/[0-9]/.test(wrong.feedback))
      assert.ok(!wrong.feedback.includes(solution))
    }
    assert.equal(prompts.size, 4, id)
  }
  assert.throws(() => mathProblem('constructor', 0), RangeError)
  for (const n of [-1, 0.2, '0', Infinity, NaN]) assert.throws(() => mathProblem('vector', n), RangeError)
})

test('worked examples accept equivalent arithmetic and reject typical mistakes', () => {
  for (const [id, correct, wrong] of [
    ['derivative', '2*2*2+3', '2*2+3'],
    ['gradient', '5 - (1/4)*2*(5-1)', '5 + (1/4)*2*(5-1)'],
    ['probability', '(3/5)*(2/4)', '(3/5)*(3/5)'],
    ['vector', '2*3 + (-1)*4 + 3*2', '2*3 + 1*4 + 3*2'],
    ['cache', '32-6-6', '32-6'],
    ['binary', '32+8+4+1', '101101'],
    ['complexity', '6*7/2', '6*6'],
  ]) {
    const { check } = mathProblem(id, 0)
    const result = check(correct)
    assert.ok(result.ok && result.feedback, id)
    assert.equal(check(wrong).ok, false, id)
  }
})

test('the displayed final value agrees with the checker across variants, including fractions and negative results', () => {
  for (const { id } of mathTopics) {
    for (let variant = 0; variant < 256; variant++) {
      const { solution, check } = mathProblem(id, variant)
      const result = solution.match(/ = (-?\d+(?:[./]\d+)?)。$/)?.[1]
      assert.ok(result && check(result).ok, id + ' ' + variant + ' ' + solution)
      assert.equal(check('(' + result + ')+1').ok, false)
    }
  }
})

test('check signed decimals, fractions, parentheses, precedence and every step in an equality chain', () => {
  const { check } = mathProblem('derivative', 0)
  for (const answer of ['11', '+11.0', '２ × （６ − .５）', '22÷2', '8 + 3 = 11', '33 / 3 = 22/2 = 11',
    '-(-11)', '8/2/2+9', '10 + .1 + .2 + .7']) assert.ok(check(answer).ok, answer)
  for (const answer of ['2+3=11', '11=10', '10.9999999999999999999']) assert.equal(check(answer).ok, false)
  assert.ok(mathProblem('probability', 0).check('0.3').ok)
})

test('invalid or excessive input returns safe feedback and leaves later checks usable', () => {
  const { check } = mathProblem('derivative', 0)
  for (const input of [null, undefined, {}, [], '', '  ', '1 1', '11 garbage', '11==11', '=11', '11=',
    '11 + 1/0', '11 + 0 / (1-1)', '. + 11', '11.0.0', '1(11)', '1²', '11**1', '11//1',
    '11;alert(1)', 'Math.sqrt(121)', 'globalThis', 'Infinity', 'NaN', '1e10000',
    '('.repeat(5000) + '11' + ')'.repeat(5000), '1'.repeat(100000)]) {
    const { ok, feedback } = check(input)
    assert.equal(ok, false, String(input).slice(0, 40))
    assert.ok(feedback && !feedback.includes('11'))
  }
  assert.ok(check('11').ok)
})
