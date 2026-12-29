import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { startTutorial, advanceTutorial } from '../src/core/index.js'
import { examples, createTrial, experimentPrompt, parseExperiment } from '../web/experiment.js'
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
  assert.match(prompt, /trace.*code/)
  assert.match(prompt, /variables/)
  assert.match(prompt, /variants/)
})

const trace = {
  kind: 'trace', title: '条件分支', unit: '', language: 'Python',
  question: 'x 是多少？', transfer: '如果条件取反呢？',
  code: ['if x > 0:', '    x += 1', 'print(x)'],
  input: 'x = 0',
  frames: [
    { line: 1, label: '判断', value: '0', variables: [{ name: 'x', value: '0' }], note: '不成立' },
    { line: 3, label: '输出', value: '0', variables: [{ name: 'x', value: '0' }], note: '结束' },
  ],
  variants: [{ input: 'x = 1', frames: [
    { line: 1, label: '判断', value: '1', variables: [{ name: 'x', value: '1' }], note: '成立' },
    { line: 2, label: '增加', value: '2', variables: [{ name: 'x', value: '2' }], note: '未来状态' },
    { line: 3, label: '输出', value: '2', variables: [{ name: 'x', value: '2' }], note: '即将结束' },
  ] }],
}

test('trace input sets allow different branches, with private predictions per run', () => {
  const { store, call } = setup()
  assert.ok(examples.some(item => item.kind === 'trace' && item.variants?.length))
  const { experimentId } = call('save', { courseId: 'os', spec: parseExperiment(JSON.stringify(trace)) })
  const opened = call('open', { experimentId })
  assert.deepEqual(opened.spec, trace)
  const base = createTrial(opened.spec)
  const branch = createTrial(opened.spec, 1)
  assert.throws(() => createTrial(trace, 2))
  assert.doesNotMatch(JSON.stringify(branch.view()), /未来状态|即将结束/)
  branch.advance('private guess')
  assert.equal(branch.view().frames.at(-1).line, 2)
  assert.equal(branch.view().frames.at(-1).variables[0].value, '2')
  branch.rewind()
  branch.advance('replacement')
  assert.equal(branch.view().prediction, 'private guess')
  assert.equal(branch.view().transfer, null)
  branch.advance()
  assert.equal(branch.view().transfer, trace.transfer)
  assert.deepEqual(branch.observation(), { variant: 1, observed: 3, predicted: 1 })
  const args = { experimentId, revision: 1, ...branch.observation() }
  assert.throws(() => call('observe', { ...args, variant: 2 }), { code: 'invalid' })
  assert.throws(() => call('observe', { ...args, variant: undefined }), { code: 'invalid' })
  assert.equal(call('observe', args).steps, 3)
  assert.deepEqual(call('open', { experimentId }).observation, { ...branch.observation(), complete: true })
  assert.deepEqual(experimentSummary(store, 'os'), { count: 1, latest: {
    experimentId, observed: 3, predicted: 1, steps: 3, complete: true,
  } })
  assert.doesNotMatch(JSON.stringify(store.readResource('experiments')), /private guess|replacement/)
  base.advance()
  assert.deepEqual(base.observation(), { observed: 2, predicted: 0 })
  assert.equal(call('observe', { experimentId, revision: 2, ...base.observation() }).steps, 2)
  assert.equal(call('list')[0].steps, 2)
})

test('built-in conditional sum follows the loop, including skipped additions and the empty input', () => {
  const spec = examples.find(item => item.kind === 'trace')
  for (const [index, lines, output] of [
    [0, [1, 2, 3, 4, 2, 3, 2, 3, 4, 2, 5], '5'],
    [1, [1, 2, 3, 2, 3, 2, 3, 4, 2, 5], '2'],
    [2, [1, 2, 5], '0'],
  ]) {
    const trial = createTrial(spec, index)
    for (const line of lines) {
      const frame = trial.view().frames.at(-1)
      assert.equal(frame.line, line)
      assert.equal(frame.variables.find(v => v.name === 'total').value, frame.value)
      trial.advance()
    }
    assert.equal(trial.view().frames.at(-1).value, output)
    assert.equal(trial.view().transfer, spec.transfer)
    trial.reset()
    assert.equal(trial.view().limit, 0)
    assert.equal(trial.observation().variant ?? 0, index)
  }
})

test('stored trace observations must belong to an existing input and fit that input’s steps', () => {
  const { store, call } = setup()
  const { experimentId } = call('save', { spec: trace })
  call('observe', { experimentId, revision: 1, variant: 1, observed: 3, predicted: 1 })
  const resource = store.readResource('experiments')
  const { observation } = resource.value.items[0]
  store.readResource = () => resource
  observation.variant = 2
  assert.throws(() => call('list'), { code: 'corrupt' })
  delete observation.variant
  assert.throws(() => call('list'), { code: 'corrupt' })
})

test('trace import and persistence reject invalid line references, state, inputs and extra fields', () => {
  const { call } = setup()
  const changed = patch => [{ ...trace.frames[0], ...patch }, trace.frames[1]]
  const variable = { name: 'x', value: '0' }
  for (const patch of [
    { code: [] }, { code: Array(65).fill('x') }, { code: ['x\ny', 'x', 'y'] }, { code: [' ', 'x', 'y'] },
    { code: ['x\u2028y', 'x', 'y'] }, { code: ['x\u202ey', 'x', 'y'] },
    { frames: changed({ line: 0 }) }, { frames: changed({ line: 1.5 }) }, { frames: changed({ line: 4 }) },
    { frames: changed({ variables: [variable, variable] }) }, { frames: changed({ variables: [true] }) },
    { frames: changed({ variables: Array(13).fill(variable) }) }, { frames: changed({ value: 2 }) },
    { frames: changed({ extra: true }) }, { input: undefined }, { variants: [] }, { variants: [{ input: trace.input, frames: trace.frames }] },
    { variants: [{ input: 'new', frames: changed({ line: 100 }) }] }, { script: 'alert(1)' }, { unit: 'V' },
  ]) {
    const source = JSON.stringify({ ...trace, ...patch })
    assert.throws(() => parseExperiment(source))
    assert.throws(() => call('save', { spec: JSON.parse(source) }), { code: 'invalid' })
  }
  const { input, variants, ...single } = trace
  const inert = { ...single, code: ['<img src=x onerror=alert(1)>', 'throw Error()', 'print(x)'] }
  assert.deepEqual(parseExperiment(JSON.stringify(inert)), inert)
  const { experimentId } = call('save', { spec: inert })
  assert.deepEqual(call('open', { experimentId }).spec, inert)
  assert.throws(() => call('observe', { experimentId, revision: 1, variant: 1, observed: 2, predicted: 0 }), { code: 'invalid' })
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
