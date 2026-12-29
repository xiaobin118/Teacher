import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseExperiment, createTrial, examples } from '../web/experiment.js'

const input = { title: '体温', question: '预测下一次读数', unit: '℃', transfer: '换一个变量试试？',
  frames: [{ label: '早晨', value: -1, note: '起点' }, { label: '正午', value: 0, note: '回暖' },
    { label: '晚上', value: -2, note: '降温' }] }

test('all examples and arbitrary data share one contract', () => {
  assert.ok(examples.some(spec => spec.kind === 'state'))
  assert.ok(examples.some(spec => !spec.kind))
  for (const item of [...examples, input]) assert.deepEqual(parseExperiment(JSON.stringify(item)), item)
})

test('state sequences accept text predictions without disclosing future states or changing numeric validation', () => {
  const spec = { ...input, kind: 'state', unit: '', frames: input.frames.map((f, i) =>
    ({ ...f, value: ['waiting', 'running', 'done'][i] })) }
  const parse = changes => parseExperiment(JSON.stringify({ ...spec, ...changes }))
  const trial = createTrial(parse({}))
  assert.doesNotMatch(JSON.stringify(trial.view()), /running|done/)
  assert.throws(() => trial.advance('x'.repeat(65)))
  trial.advance('  running  ')
  assert.equal(trial.view().prediction, 'running')
  trial.rewind()
  trial.advance('done')
  assert.equal(trial.view().prediction, 'running')
  for (const changes of [{ kind: 'script' }, { kind: undefined }, { frames: input.frames },
    { unit: 'm' }, { frames: [spec.frames[0], { ...spec.frames[1], value: ' ' }] }]) {
    assert.throws(() => parse(changes))
  }
})

test('refuse invalid, oversized and ambiguous experiment documents', () => {
  const valid = JSON.stringify(input)
  for (const text of ['{', 'null', valid.replace('{', '{"title":"duplicate",'), ' '.repeat(65536) + valid,
    ...[{ code: 'alert(1)' }, { title: '' }, { frames: input.frames.slice(0, 1) },
      { frames: Array(65).fill(input.frames[0]) }, { frames: [input.frames[0], { ...input.frames[1], value: '2' }] },
      { frames: [{ ...input.frames[0], script: true }, input.frames[1]] }].map(v => JSON.stringify({ ...input, ...v }))]) {
    assert.throws(() => parseExperiment(text))
  }
})

test('observe one step at a time, preserve predictions on replay, reset for new trial', () => {
  const trial = createTrial(input)
  assert.equal(trial.view().frames.length, 1)
  assert.equal(trial.view().transfer, null)
  assert.throws(() => trial.advance('1.2x'))
  assert.equal(trial.view().frames.length, 1)
  trial.advance('0')
  assert.equal(trial.view().prediction, 0)
  trial.advance('')
  assert.equal(trial.view().prediction, null)
  assert.equal(trial.view().transfer, input.transfer)
  trial.advance('5')
  assert.equal(trial.view().frames.length, 3)
  trial.back()
  assert.equal(trial.view().prediction, 0)
  trial.rewind()
  assert.equal(trial.view().frames.length, 1)
  assert.equal(trial.view().limit, 2)
  trial.advance('1')
  assert.equal(trial.view().prediction, 0)
  trial.reset()
  assert.equal(trial.view().limit, 0)
  trial.advance('-2.5')
  assert.equal(trial.view().prediction, -2.5)
})
