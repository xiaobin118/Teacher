import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { codeTopics, codeProblem } from '../src/core/practice-code.js'

// Compile only the canonical strings supplied by the bundled catalogue.
function compile(source) {
  assert.match(source, /^function solve\([a-zA-Z, ]+\) \{[\s\S]*\}$/)
  return runInNewContext('(' + source + ')', Object.create(null))
}

test('coding topics have stable unique keys and do not share mutable test fixtures', () => {
  assert.ok(codeTopics.length >= 5)
  assert.equal(new Set(codeTopics.map(t => t.id)).size, codeTopics.length)
  for (const { id, title, subject } of codeTopics) {
    assert.match(id, /^code\.[a-z]+$/)
    assert.ok(title.trim())
    assert.equal(subject, '编程')
    const problem = codeProblem(id)
    problem.tests[0].args.push('change')
    assert.notDeepEqual(problem.tests, codeProblem(id).tests)
  }
  for (const key of ['unknown', '__proto__', 'constructor', null]) assert.equal(codeProblem(key), undefined)
})

for (const { id } of codeTopics) {
  test(id + ' starter and reference signatures agree and all bundled cases pass', () => {
    const { prompt, hint, starter, solution, tests } = codeProblem(id)
    assert.ok(prompt.trim() && hint.trim() && prompt !== hint)
    assert.equal(starter.split('{')[0], solution.split('{')[0])
    const blank = compile(starter)
    const solve = compile(solution)
    assert.ok(tests.length >= 5)
    assert.equal(new Set(tests.map(t => JSON.stringify(t.args))).size, tests.length)
    assert.equal(new Set(tests.map(t => t.label)).size, tests.length)
    for (const { args, expected, label } of tests) {
      assert.match(label, /\p{Script=Han}/u)
      assert.ok(Array.isArray(args))
      assert.equal(args.length, solve.length)
      assert.ok(Number.isFinite(expected) || typeof expected === 'boolean' || Array.isArray(expected))
      assert.deepEqual(JSON.parse(JSON.stringify(expected)), expected)
      assert.equal(blank(...args), undefined)
      const before = structuredClone(args)
      assert.deepEqual(structuredClone(solve(...args)), expected, label)
      assert.deepEqual(args, before, label)
    }
  })
}
