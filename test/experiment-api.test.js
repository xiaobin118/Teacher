import test from 'node:test'
import assert from 'node:assert/strict'
import { experimentApi } from '../web/experiment-api.js'
import { experimentCommands } from '../src/experiment-service.js'
import { createTrial, parseExperiment } from '../src/core/experiment-trial.js'
import { examples } from '../web/experiment.js'

test('the lab sends only supported fields and never includes predictions in observation counts', () => {
  const api = experimentApi((name, args) => experimentCommands[name].parse(args))
  const row = { experimentId: crypto.randomUUID(), revision: 2, spec: examples[0], courseId: 'math' }
  assert.deepEqual(api.list(), {})
  assert.deepEqual(api.list('math'), { courseId: 'math' })
  assert.deepEqual(api.open(row.experimentId), { experimentId: row.experimentId })
  assert.deepEqual(api.save(row), { spec: row.spec, courseId: 'math' })
  for (const example of examples) {
    const spec = parseExperiment(JSON.stringify(example))
    assert.deepEqual(api.save({ spec }), { spec })
    const variant = spec.variants ? 1 : 0
    const trial = createTrial(spec, variant)
    trial.advance(spec.kind ? 'private' : '42')
    assert.deepEqual(api.observe(row, { ...trial.observation(), ...trial.view(), draft: 'private' }), {
      experimentId: row.experimentId, revision: 2, observed: 2, predicted: 1, ...(variant && { variant }),
    })
  }
})
