import test from 'node:test'
import assert from 'node:assert/strict'
import variant from '@jitl/quickjs-singlefile-browser-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { evaluateUI } from '../src/core/interactive.js'
import { previewUI } from '../src/interactive-preview.js'

const engine = await newQuickJSWASMModuleFromVariant(variant)
const blocks = [{ type: 'text', text: 'ok' }]
const source = `function render(state, event) {
  if (typeof process !== 'undefined' || typeof document !== 'undefined'
    || typeof fetch !== 'undefined' || typeof postMessage !== 'undefined'
    || typeof require !== 'undefined' || globalThis.seen) throw Error('host')
  globalThis.seen = true
  state[event.id] = event.value
  return { state, blocks: [{type:'text', text:'ok'}] }
}`

test('render starts isolated on each event and receives only a JSON copy of its inputs', () => {
  const first = evaluateUI(engine, source)
  assert.deepEqual(first, { state: { init: null }, blocks })
  const value = '中文 " ; throw Error() //'
  const next = evaluateUI(engine, source, first.state, { id: 'update', value })
  assert.deepEqual(next, { state: { init: null, update: value }, blocks })
  assert.deepEqual(first.state, { init: null })
})

test('invalid source, guest exceptions, invalid frames and excessive inputs or output fail closed', () => {
  for (const bad of [
    '', ' '.repeat(20001), 'function render(', 'function render(){throw Error("private")}',
    'function render(){return {state:{},blocks:[{type:"html",text:"private"}]}}',
    'function render(){return {state:{},blocks:[{type:"text",text:"x".repeat(150000)}]}}',
    'function render(){return render()}', 'function render(){return "x".repeat(20000000)}',
  ]) assert.throws(() => evaluateUI(engine, bad), { message: 'invalid' })
  assert.throws(() => evaluateUI(engine, source, { text: 'x'.repeat(150000) }), { message: 'invalid' })
  assert.throws(() => evaluateUI(engine, 'function render(){while(true){}}'), { message: 'timeout' })
  assert.deepEqual(evaluateUI(engine, source).blocks, blocks)
})

test('MCP preview uses the same frame validation and a disposable worker', async () => {
  assert.deepEqual(await previewUI(source), evaluateUI(engine, source))
  await assert.rejects(previewUI('function render(){return {}}'), { code: 'invalid' })
  await assert.rejects(previewUI('function render(){while(true){}}'), { code: 'timeout' })
})

test('MCP preview rejects excess concurrent work and releases slots after errors', async () => {
  const pending = [previewUI(source), previewUI('function render(){throw Error("private")}')]
  const results = Promise.allSettled(pending)
  await assert.rejects(previewUI(source), { code: 'busy' })
  const [ok, failed] = await results
  assert.deepEqual(ok.value.blocks, blocks)
  assert.equal(failed.reason.message, 'invalid')
  assert.deepEqual((await previewUI(source)).blocks, blocks)
})

test('scene permits drawing instructions only, and UI event targets are unambiguous', () => {
  const render = blocks => evaluateUI(engine, 'function render(){return ' + JSON.stringify({state:{},blocks}) + '}')
  const scene = item => ({ type: 'scene', width: 300, height: 100, items: [item] })
  const rect = { type: 'rect', x: 2, y: 4, width: 60, height: 20, fill: '#333333', id: 'answer' }
  assert.deepEqual(render([scene(rect)]).blocks, [scene(rect)])
  for (const invalid of [
    [scene({ ...rect, fill: 'url(https://example.org/)' })], [scene({ ...rect, onclick: 'alert()' })],
    [scene(rect), { type: 'button', id: 'answer', label: 'Duplicate' }],
    [{ type: 'button', id: 'init', label: 'Reserved' }],
    [{ type: 'range', id: 'x', label: 'x', min: 0, max: 10, value: 1, step: 0 }],
    [{ type: 'scene', width: 100, height: 100, items: Array(401).fill(rect) }],
  ]) assert.throws(() => render(invalid), { message: 'invalid' })
})
