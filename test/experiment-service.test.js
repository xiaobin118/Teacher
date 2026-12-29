import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { startTutorial, advanceTutorial } from '../src/core/index.js'
import { examples, createTrial, experimentPrompt } from '../web/experiment.js'
import { runExperiment, experimentSummary } from '../src/experiment-service.js'

function setup() {
  let data = null
  const store = {
    sessions: { os: 'original', ml: 'other' },
    read(course) { return Object.hasOwn(this.sessions, course) ? { session: { sessionId: this.sessions[course] } } : null },
    readResource(key) { assert.equal(key, 'experiments'); return structuredClone(data) },
    writeResource(key, rev, value) {
      assert.equal(key, 'experiments')
      assert.equal(rev, data?.revision ?? 0)
      return data = { revision: rev + 1, value: structuredClone(value) }
    },
  }
  return { store, call: (command, args = {}) => runExperiment(store, 'experiment_' + command, args) }
}

test('a parameter experiment must reproduce all saved frames and remain adjustable on reopen', () => {
  const { call } = setup()
  const model = { title: 'model', unit: 'm', question: 'predict', transfer: 'change',
    initial: 2, steps: 2, expression: 'x * factor', parameters: { factor: 3 } }
  assert.throws(() => call('save', {}), { code: 'invalid' })
  assert.throws(() => call('save', { model, spec: examples[0] }), { code: 'invalid' })
  assert.throws(() => call('save', { model: { ...model, expression: 'foo()' } }), { code: 'invalid' })
  const { experimentId } = call('save', { model, courseId: 'os' })
  const first = call('open', { experimentId })
  assert.deepEqual(first.model, model)
  assert.deepEqual(first.spec.frames.map(f => f.value), [2, 6, 18])
  assert.equal(call('list')[0].model, undefined)
  call('observe', { experimentId, revision: 1, observed: 3, predicted: 1 })
  assert.deepEqual(call('open', { experimentId }).model, model)
  assert.ok(call('save', { model, spec: first.spec }))
})

test('portable library accepts example specs, lists metadata and isolates restarted sessions', () => {
  const { store, call } = setup()
  assert.equal(experimentSummary(store, 'os'), null)
  const general = call('save', { spec: examples[0] })
  for (const spec of examples) {
    const saved = call('save', { spec, courseId: 'os' })
    assert.equal(saved.revision, 1)
    assert.deepEqual(call('open', { experimentId: saved.experimentId }), { ...saved, spec })
  }
  assert.equal(call('list').length, examples.length + 1)
  assert.equal(call('list', { courseId: 'os' }).length, examples.length)
  assert.equal(call('list', { courseId: 'ml' }).length, 0)
  assert.ok(call('list').every(row => !row.spec && !row.question))
  const { experimentId } = call('list', { courseId: 'os' })[0]
  store.sessions.os = 'new'
  assert.equal(experimentSummary(store, 'os'), null)
  assert.deepEqual(call('list'), [general])
  assert.throws(() => call('open', { experimentId }), { code: 'not_found' })
  assert.throws(() => call('observe', { experimentId, revision: 1, observed: 2, predicted: 1 }), { code: 'not_found' })
})

test('observation summary excludes free text and does not count replay as a prediction', () => {
  const { store, call } = setup()
  const spec = examples.find(item => item.kind === 'state')
  const { experimentId } = call('save', { courseId: 'os', spec })
  const trial = createTrial(spec)
  trial.advance('private guess')
  trial.rewind()
  trial.advance('another')
  trial.advance()
  const input = { experimentId, revision: 1, ...trial.observation() }
  assert.deepEqual(trial.observation(), { predicted: 1, observed: 3 })
  assert.equal(call('observe', input).revision, 2)
  assert.throws(() => call('observe', input), { code: 'conflict' })
  assert.deepEqual(experimentSummary(store, 'os'), { count: 1, latest: {
    experimentId, observed: 3, predicted: 1, steps: spec.frames.length, complete: false,
  } })
  assert.doesNotMatch(JSON.stringify(store.readResource('experiments')), /private guess|another/)
  assert.equal(call('observe', { ...input, revision: 2, observed: spec.frames.length }).observation.complete, true)
  assert.equal(experimentSummary(store, 'ml'), null)
})

test('invalid payloads, corrupt library and conflicting writes fail closed', () => {
  const { store, call } = setup()
  const spec = examples[0]
  for (const changes of [{ frames: [] }, { script: 'alert()' }, { title: '\n' }, { kind: 'state' }]) {
    assert.throws(() => call('save', { spec: { ...spec, ...changes } }), { code: 'invalid' })
  }
  assert.throws(() => call('save', { courseId: 'absent', spec }), { code: 'not_found' })
  const { experimentId } = call('save', { spec })
  const input = { experimentId, revision: 1, observed: 2, predicted: 1 }
  for (const changes of [{ observed: 64 }, { predicted: 2 }, { text: 'private answer' }]) {
    assert.throws(() => call('observe', { ...input, ...changes }), { code: 'invalid' })
  }
  store.writeResource = () => { throw Object.assign(new Error(), { code: 'conflict' }) }
  assert.throws(() => call('save', { spec }), { code: 'conflict' })
  store.readResource = () => ({ revision: 1, value: { data: [] } })
  assert.throws(() => call('list'), { code: 'corrupt' })
})

test('authoring prompt identifies data and host tool without sending course state', () => {
  const prompt = experimentPrompt('观察时间复杂度', 'os')
  assert.match(prompt, /teacher_experiment_save/)
  assert.match(prompt, /观察时间复杂度/)
  assert.match(prompt, /"courseId":"os"/)
})

test('real file library survives reopen and protects against a concurrent course restart', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-library-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const courseId = 'os'
  function create(sessionId) {
    return store.commit(null, startTutorial({
      sessionId, courseId, goal: 'States', topicKnowledgeIds: [], materialRefs: [],
    }, 1)).session
  }
  const initial = create('old')
  const saved = runExperiment(store, 'experiment_save', { courseId, spec: examples[0] })
  const reopened = createDesktopStore(root)
  assert.deepEqual(runExperiment(reopened, 'experiment_list', {}), [saved])
  const racing = { ...store, writeResource(...args) {
    const ended = reopened.commit(initial, advanceTutorial(initial, { type: 'finish', revision: 1 }, 2)).session
    reopened.archive(courseId, ended.sessionId, ended.revision)
    create('fresh')
    return store.writeResource(...args)
  } }
  assert.throws(() => runExperiment(racing, 'experiment_observe', {
    experimentId: saved.experimentId, revision: 1, observed: 2, predicted: 1,
  }), { code: 'conflict' })
  assert.deepEqual(runExperiment(store, 'experiment_list', {}), [])
  assert.equal(store.readResource('experiments').revision, 1)
})
