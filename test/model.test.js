import test from 'node:test'
import assert from 'node:assert/strict'
import { parseModel, buildExperiment, matchesExperiment, modelPrompt } from '../web/model.js'
import { parseExperiment, createTrial } from '../web/experiment.js'

const sample = {
  title: '匀加速运动', unit: 'm', question: '下一秒到哪里？', transfer: '改变初速度会怎样？',
  initial: 1, steps: 3, parameters: { v: 2, a: 3 }, expression: 'x + v + a * (n - .5)',
}
const parse = changes => parseModel(JSON.stringify({ ...sample, ...changes }))
const values = changes => buildExperiment(parse(changes)).frames.map(frame => frame.value)

test('portable models generate ordinary frames, recomputing from the initial value without revealing the future', () => {
  const model = parse()
  const spec = buildExperiment(model)
  assert.deepEqual(model, sample)
  assert.deepEqual(parseExperiment(JSON.stringify(spec)), spec)
  assert.deepEqual(values(), [1, 4.5, 11, 20.5])
  assert.deepEqual(values({ initial: -1, parameters: { v: 1, a: 2 } }), [-1, 1, 5, 11])
  const trial = createTrial(spec)
  assert.doesNotMatch(JSON.stringify(trial.view()), /4\.5|20\.5/)
  trial.advance('4.5')
  assert.equal(trial.view().frames.at(-1).value, 4.5)
  assert.equal(trial.view().prediction, 4.5)
  assert.equal(trial.view().transfer, null)
  assert.equal(createTrial(buildExperiment(model)).observation().predicted, 0)
})

test('operator precedence, signed values, scientific notation, whitespace and the final allowed step', () => {
  const run = expression => values({ expression, parameters: {}, steps: 1 })[1]
  assert.equal(run(' - (x + 2) * -3 / 2 + 1e-1 '), 4.6)
  assert.equal(run('12 / 2 / 3 - 2 - 1'), -1)
  assert.equal(run('x + n * .25'), 1.25)
  assert.equal(values({ steps: 63, expression: 'n' }).length, 64)
  assert.equal(values({ initial: 1e12, expression: 'x' })[0], 1e12)
})

test('reopened recipes agree with every stored frame after JSON round trips', () => {
  const model = parse({ expression: '-(n - 1)' })
  const spec = buildExperiment(model)
  const roundtrip = JSON.parse(JSON.stringify(spec))
  assert.deepEqual(roundtrip, spec)
  assert.equal(matchesExperiment(model, roundtrip), true)
  assert.equal(matchesExperiment(model, { ...spec, title: 'other' }), false)
  assert.equal(matchesExperiment(model, { ...spec, kind: 'state' }), false)
  assert.equal(matchesExperiment({ ...model, steps: 2 }, spec), false)
  roundtrip.frames[1].note = 'wrong formula'
  assert.equal(matchesExperiment(model, roundtrip), false)
})

test('reject invalid arithmetic, out-of-range intermediate trajectories and executable syntax', () => {
  for (const expression of [
    '1 / (1e12 / 1e-300) / 1e-312',
    '', 'x / (n - 3)', '1e13', 'x * 1e12', '1e999', 'x + missing', 'NaN', 'Infinity',
    'x *', 'x 2', 'x ++', '()', '(x', 'x)', 'x = 2', 'Math.sin(x)', 'alert(1)', '1; return x',
    'x.constructor', 'x["a"]', 'this', 'constructor', 'x/*a*/', 'x^2', '2x', '('.repeat(200) + 'x' + ')'.repeat(200),
  ]) assert.throws(() => buildExperiment(parse({ expression })), expression)
})

test('strict model JSON rejects duplicate fields, ambiguous names, unbounded sizes and unknown properties', () => {
  for (const changes of [
    { steps: 64 }, { steps: 1.5 }, { steps: 0 }, { steps: '10' }, { initial: null }, { initial: 1e13 },
    { title: ' ' }, { unit: 'x'.repeat(17) }, { transfer: 'a\nb' }, { question: 'x'.repeat(301) },
    { code: 'x' }, { parameters: [] }, { parameters: { x: 1 } }, { parameters: { n: 1 } },
    { parameters: { constructor: 1 } }, { parameters: { 'a.b': 2 } }, { parameters: { rate: '2' } },
    { parameters: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 } },
  ]) assert.throws(() => parse(changes))
  const valid = JSON.stringify(sample)
  for (const doc of [valid.replace('"v":2', '"v":1,"v":2'), valid.replace('"v":2', '"__proto__":1'),
    valid.replace('{', '{"title":"other",'), ' '.repeat(8193) + valid, 'null', '[]']) {
    assert.throws(() => parseModel(doc))
  }
})

test('AI template includes a working model and keeps the request in a JSON string', () => {
  const requirement = '读数\n"unit":true'
  const prompt = modelPrompt(requirement)
  const payload = JSON.parse(prompt.split('\n').at(-1))
  assert.equal(payload.requirement, requirement)
  assert.deepEqual(buildExperiment(parseModel(JSON.stringify(payload.example))).frames.map(f => f.value), [8, 4, 2, 1, .5])
})
