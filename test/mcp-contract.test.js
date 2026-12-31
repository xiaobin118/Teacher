import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../src/mcp.js'

async function connect(t, run, launch) {
  const server = createServer(run, { launch })
  const client = new Client({ name: 'Codex PRIVATE', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const call = (name, args = {}) => client.callTool({ name: 'teacher_' + name, arguments: args })
  return { client, call }
}

test('the SDK publishes explicit local permissions and strict input boundaries', async t => {
  const { client } = await connect(t, assert.fail)
  const { tools } = await client.listTools()
  const writes = new Set(['exam_save', 'research_record', 'research_collect', 'library_save', 'reasoning_propose',
    'style_save', 'checkpoint', 'curriculum_progress', 'experiment_save', 'quiz_save', 'start',
    'import', 'bridge_wait', 'bridge_reply', 'ui_save'])
  const destructive = new Set(['library_link', 'route_save', 'teach', 'graph_save', 'step'])
  const launches = new Set(['workspace', 'home'])
  for (const { name, annotations, description, inputSchema } of tools) {
    assert.match(name, /^teacher_/)
    const key = name.slice('teacher_'.length)
    const destructiveHint = destructive.has(key)
    const readOnlyHint = !writes.has(key) && !destructiveHint && !launches.has(key)
    assert.deepEqual(annotations, { readOnlyHint, destructiveHint,
      idempotentHint: readOnlyHint || launches.has(key), openWorldHint: false }, name)
    assert.ok(description.trim(), name)
    assert.equal(inputSchema.additionalProperties, false, name)
  }
  function fields(key, required, optional = []) {
    const { inputSchema } = tools.find(tool => tool.name === 'teacher_' + key)
    assert.deepEqual(Object.keys(inputSchema.properties).sort(), [...required, ...optional].sort(), key)
    assert.deepEqual((inputSchema.required ?? []).toSorted(), required.toSorted(), key)
  }
  fields('curriculum_progress', ['courseId', 'sessionId', 'revision', 'unitId', 'completed'])
  fields('start', ['courseId', 'goal'], ['topics', 'language'])
  fields('import', ['title', 'content'], ['courseId', 'kind'])
  fields('ui_save', ['title', 'source'], ['courseId'])
  fields('bridge_wait', [], ['timeoutSeconds'])
  fields('bridge_reply', ['id', 'answer'])
  fields('library_compare', ['id', 'fromDigest', 'toDigest'], ['courseId'])
  fields('home', [], ['openBrowser'])
  fields('workspace', [])
})

test('public aliases restrict writes and project service results before serialization', async t => {
  const calls = []
  const { call } = await connect(t, async (command, args) => {
    calls.push([command, args])
    if (command === 'curriculum_update') return { revision: 8, units: ['PRIVATE'] }
    if (command === 'learning_checkpoint') return { saved: true }
    if (command === 'learning_style') return { revision: 0 }
    throw Object.assign(new Error('PRIVATE failure'), { code: 'PRIVATE' })
  })
  const mark = { courseId: 'os', sessionId: 'current', revision: 7, unitId: 'u1', completed: true }
  assert.ok((await call('curriculum_progress', { ...mark, track: 'personal' })).isError)
  assert.ok((await call('import', { title: 'Book', content: 'lesson', sessionId: 'other' })).isError)
  assert.ok((await call('ui_save', { title: 'App', source: 'invalid', revision: 2 })).isError)
  assert.deepEqual(calls, [])
  const checkpoint = { courseId: 'os', sessionId: 'current', revision: 3, lesson: 'A step' }
  const progress = await call('curriculum_progress', mark)
  assert.deepEqual(JSON.parse(progress.content[0].text), { revision: 8, unitId: 'u1', completed: true })
  assert.deepEqual(JSON.parse((await call('checkpoint', checkpoint)).content[0].text), { saved: true })
  assert.deepEqual(JSON.parse((await call('style')).content[0].text), { revision: 0 })
  const error = await call('list')
  assert.equal(error.isError, true)
  assert.deepEqual(JSON.parse(error.content[0].text), { error: 'unavailable' })
  assert.deepEqual(calls, [['curriculum_update', mark], ['learning_checkpoint', checkpoint],
    ['learning_style', {}], ['list', {}]])
})

test('each connection owns its workspace and can only use its own bridge', async t => {
  const first = await connect(t, assert.fail)
  const second = await connect(t, assert.fail)
  async function open(connection) {
    const response = await connection.call('workspace')
    assert.ok(!response.isError)
    return JSON.parse(response.content[0].text).url
  }
  const url = await open(first)
  assert.equal(await open(first), url)
  const unavailable = await second.call('bridge_wait', { timeoutSeconds: 1 })
  assert.equal(unavailable.isError, true)
  assert.deepEqual(JSON.parse(unavailable.content[0].text), { error: 'unavailable' })
  const secondUrl = await open(second)
  assert.notEqual(secondUrl, url)
  await first.client.close()
  assert.equal(await open(second), secondUrl)
})

test('home only asks to open its own browser once per connection and accepts no external URL', async t => {
  const launches = []
  const { call } = await connect(t, async name => name === 'dashboard' ? [] : { items: [] },
    url => { launches.push(url); return true })
  const home = async args => JSON.parse((await call('home', args)).content[0].text)
  const { url } = await home({})
  assert.equal(launches.length, 0)
  assert.ok((await call('home', { openBrowser: true, url: 'https://example.org' })).isError)
  const results = await Promise.all([home({ openBrowser: true }), home({ openBrowser: true })])
  assert.deepEqual(results.map(row => row.browser).sort(), ['already_requested', 'requested'])
  assert.deepEqual(launches, [url])
})
