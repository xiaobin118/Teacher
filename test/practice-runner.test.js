import test from 'node:test'
import assert from 'node:assert/strict'
import variant from '@jitl/quickjs-singlefile-browser-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { codeTopics, codeProblem } from '../src/core/practice-code.js'
import { runTests } from '../src/core/practice-runner.js'

const engine = await newQuickJSWASMModuleFromVariant(variant)
const run = source => runTests(engine, 'code.even', source)
test('the browser engine runs all reference answers and rejects empty stubs', () => {
  let count = 0
  for (const topic of codeTopics) {
    const { solution, starter, tests } = codeProblem(topic.id)
    const result = runTests(engine, topic.id, solution)
    assert.equal(result.rows.length, tests.length)
    assert.ok(result.rows.every(row => row.ok), topic.id)
    assert.ok(runTests(engine, topic.id, starter).rows.every(row => !row.ok))
    count += tests.length
  }
  assert.equal(count, 38)
})
test('a case has no browser or Node host bindings, and cannot retain globals between runs', () => {
  const result = run(`function solve(n) {
    if (typeof document !== 'undefined' || typeof process !== 'undefined' || typeof fetch !== 'undefined'
      || typeof postMessage !== 'undefined' || typeof require !== 'undefined' || globalThis.seen) throw Error('host')
    globalThis.seen = true
    return n % 2 === 0
  }`)
  assert.ok(result.rows.every(r => r.ok))
})
test('syntax errors, timeouts, missing return values and wrong types are reported', () => {
  assert.match(run('function solve( {').error, /语法/)
  assert.match(run('function solve(n){while(true){}}').error, /超时/)
  assert.ok(run('function solve(n) {return String(n % 2 === 0)}').rows.every(r => !r.ok))
  assert.ok(run('function solve(n) {return new Boolean(n % 2 === 0)}').rows.every(r => !r.ok))
  assert.ok(run('function solve(){}').rows.every(r => !r.ok))
  assert.ok(run('function solve(n){return n % 2 === 0}').rows.every(r => r.ok))
})

test('custom test predictions are checked independently of the built-in cases', () => {
  const source = codeProblem('code.even').solution
  const example = { args: [-80], expected: false }
  const result = runTests(engine, 'code.even', source, example)
  assert.equal(result.rows.length, 6)
  assert.deepEqual(result.extra, { ok: false, actual: 'true' })
  for (const args of [[], [1, 2], [null], [{}], [1.5]]) {
    assert.match(runTests(engine, 'code.even', source, { ...example, args }).error, /输入/)
  }
})
