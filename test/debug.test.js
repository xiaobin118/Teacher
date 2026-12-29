import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDebugSession, debugCases } from '../src/core/debug.js'

test('debug practice keeps answers hidden until a prediction, diagnosis and fresh attempt respectively', () => {
  const trial = createDebugSession('maximum')
  const start = trial.view()
  assert.deepEqual(Object.keys(start).sort(), ['goal', 'input', 'lines', 'stage', 'title'])
  assert.throws(() => trial.diagnose(null))
  assert.throws(() => trial.verify(null))
  trial.predict('-1')
  const trace = trial.view()
  assert.equal(trace.prediction, -1)
  assert.equal(trace.original.output, 0)
  assert.equal(trace.bug, undefined)
  assert.equal(trace.reason, undefined)
  assert.equal(trace.fix, undefined)
  assert.equal(trace.alternatives, undefined)
  assert.throws(() => trial.predict('0'))
  assert.throws(() => trial.choose(1))
  trial.diagnose({ line: 3, explanation: '  需要检查比较方向  ' })
  const correction = trial.view()
  assert.deepEqual(correction.diagnosis, { line: 3, explanation: '需要检查比较方向' })
  assert.equal(correction.bug, 1)
  assert.equal(correction.fixedLines[0], 'best = nums[0]')
  assert.equal(correction.after, undefined)
  assert.equal(correction.before, undefined)
  assert.throws(() => trial.diagnose(null))
  trial.verify('-2')
  assert.equal(trial.view().verification, -2)
  assert.equal(trial.view().after.output, -2)
  assert.doesNotMatch(trial.view().transfer, /需要检查比较方向/)
  assert.throws(() => trial.choose(2))
  assert.throws(() => trial.verify('0'))
})

test('only explicit opt-outs bypass answers, invalid input leaves the current stage intact', () => {
  for (const key of ['__proto__', 'constructor', '', {}, 'print(42)']) assert.throws(() => createDebugSession(key))
  const trial = createDebugSession('count')
  const invalid = [undefined, '', ' ', '3.14', '1e3', '1;2', '1234567890', false, [], {}]
  for (const answer of invalid) assert.throws(() => trial.predict(answer))
  trial.predict(null)
  for (const line of [undefined, '3', 0, 2.5, 6, -1, NaN]) {
    assert.throws(() => trial.diagnose({ line, explanation: '错' }))
  }
  for (const explanation of ['', '\n', true, 2, [], '字'.repeat(501)]) {
    assert.throws(() => trial.diagnose({ line: 3, explanation }))
  }
  trial.diagnose(null)
  for (const index of [0, 3, -1, NaN, '1', 1.5]) assert.throws(() => trial.choose(index))
  for (const answer of invalid) assert.throws(() => trial.verify(answer))
  trial.verify(null)
  const result = trial.view()
  assert.equal(result.prediction, null)
  assert.equal(result.diagnosis, null)
  assert.equal(result.verification, null)
  assert.equal(result.after.output, 2)
})

test('each built-in original and fresh pair has a reproducible, bounded trace with a single-line fix', () => {
  const outputs = {
    maximum: [0, [0, -2], [3, 3]],
    count: [1, [0, 2], [2, 2]],
    growth: [12, [5, 10], [16, 32]],
    search: [-1, [-1, 0], [-1, -1]],
  }
  assert.deepEqual(debugCases.map(item => item.id).sort(), Object.keys(outputs).sort())
  for (const { id } of debugCases) {
    for (const index of [1, 2]) {
      const trial = createDebugSession(id)
      trial.predict('0')
      trial.diagnose(null)
      trial.choose(index)
      trial.verify('0')
      const result = trial.view()
      assert.deepEqual(result, trial.view())
      const { lines, fixedLines, original, before, after, bug, alternatives } = result
      assert.notDeepEqual(result.input, alternatives[index - 1])
      assert.deepEqual(lines.with(bug - 1, result.fix), fixedLines)
      assert.notEqual(lines[bug - 1], result.fix)
      assert.equal(original.output, outputs[id][0])
      assert.deepEqual([before.output, after.output], outputs[id][index])
      for (const { output, frames } of [original, before, after]) {
        assert.ok(frames.length <= 64)
        assert.equal(frames.at(-1).line, lines.length)
        assert.equal(frames.at(-1).note, '输出 ' + output + '。')
        for (const frame of frames) {
          assert.ok(lines[frame.line - 1])
          assert.ok(Object.values(frame.state).every(Number.isSafeInteger))
          assert.ok(frame.note)
        }
      }
    }
  }
})

test('a learner cannot change the underlying code, future inputs or previous state snapshots', () => {
  const trial = createDebugSession('growth')
  const view = trial.view()
  view.lines[0] = 'changed'
  view.input.rounds = 1000
  trial.predict('12')
  trial.diagnose(null)
  trial.view().alternatives[0].rounds = 1000
  trial.verify('10')
  const { lines, original, after } = trial.view()
  assert.equal(lines[0], 'cells = start')
  assert.deepEqual(original.frames.map(f => f.state.cells), [3, 3, 6, 6, 12, 12, 12])
  assert.deepEqual(after.frames.map(f => f.state.cells), [5, 5, 10, 10, 10])
  after.frames[0].state.cells = -1
  assert.equal(trial.view().after.frames[0].state.cells, 5)
})
