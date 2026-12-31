import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../src/mcp.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

const script = name => fileURLToPath(new URL('../bin/' + name + '.js', import.meta.url))
function workspace(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-mcp-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { TEACHER_DATA_DIR: root }
}
function cli(env, command, input) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script('teacher'), command],
    { input, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status, result: JSON.parse(status ? stderr : stdout) }
}
test('home counts due topics separately and a failed refresh preserves the original workspace', async t => {
  const calls = []
  let broken = false
  const server = createServer(async command => {
    calls.push(command)
    if (command === 'dashboard') return []
    if (broken) throw Object.assign(new Error('PRIVATE'), { code: 'corrupt' })
    return { items: ['due', 'scheduled', 'due', 'retry', 'unverified', 'assisted', 'refresh']
      .map(status => ({ status, topic: 'PRIVATE' })) }
  })
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const home = () => client.callTool({ name: 'teacher_home', arguments: {} })
  const { url, review } = JSON.parse((await home()).content[0].text)
  assert.deepEqual(review, { due: 2, refresh: 1, pending: 3, scheduled: 1 })
  broken = true
  const failed = await home()
  assert.ok(failed.isError)
  assert.deepEqual(JSON.parse(failed.content[0].text), { error: 'corrupt' })
  const original = await client.callTool({ name: 'teacher_workspace', arguments: {} })
  assert.deepEqual(JSON.parse(original.content[0].text), { url })
  assert.deepEqual(calls, ['dashboard', 'review_queue', 'dashboard', 'review_queue'])
})

async function localClient(t) {
  const run = createTeacher(createDesktopStore(workspace(t).TEACHER_DATA_DIR))
  const server = createServer(run)
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  return { run, client }
}

test('MCP treats course names as local goals without downloads, attachments or forced aliases', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected download') })
  const { run, client } = await localClient(t)
  const call = async (name, args) => {
    const result = await client.callTool({ name: 'teacher_' + name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  for (const [courseId, goal] of [['one', 'CS336'], ['two', 'Optics']]) {
    const plan = await call('learning_plan', { goal })
    assert.equal(plan.recommendation.action, 'start')
    assert.ok(!('install' in plan))
    const session = await call('start', { courseId, goal, language: 'en' })
    assert.equal(session.courseId, courseId)
    assert.ok(!('installation' in session))
    assert.deepEqual((await call('library_list', { courseId })).items, [])
    assert.deepEqual((await call('route_open', { courseId })).units, [])
    await assert.rejects(run('curriculum_open', { courseId }), { code: 'not_found' })
    assert.equal((await call('learning_plan', { goal })).courseId, courseId)
  }
  assert.equal((await call('learning_plan', { goal: 'learn cs336' })).recommendation.action, 'start')
  const second = await call('start', { courseId: 'three', goal: 'CS336' })
  assert.equal(second.courseId, 'three')
  const ambiguous = await call('learning_plan', { goal: 'CS336' })
  assert.equal(ambiguous.recommendation.action, 'clarify')
  assert.deepEqual(ambiguous.candidates.map(row => row.courseId).sort(), ['one', 'three'])
  assert.equal(requests.mock.callCount(), 0)
})

test('MCP research reuses recorded candidates only in the authorized scope and collects summaries on request', async t => {
  const { run, client } = await localClient(t)
  const send = (name, args) => client.callTool({ name: 'teacher_research_' + name, arguments: args })
  async function call(name, args) {
    const result = await send(name, args)
    assert.ok(!result.isError, result.content[0].text)
    assert.doesNotMatch(result.content[0].text, /PRIVATE|sessionId|savedAt|origin|content/)
    return JSON.parse(result.content[0].text)
  }
  const { item } = await run('library_save', { title: 'Optics', origin: 'PRIVATE', content: 'Diffraction.' })
  const sources = [{ id: item.id, digest: item.versions[0].digest }]
  const exam = await call('plan', { sources: [], topics: ['虚拟内存', 'least squares', '操作系统 死锁'],
    purpose: 'exam', allowWeb: true })
  assert.deepEqual(exam.rows.map(row => row.picks.length), [3, 1, 0])
  assert.match(exam.rows[1].picks[0].url, /#page=2$/)
  const topic = 'Polarization'
  const topics = ['Diffraction', topic]
  const local = await call('plan', { sources, topics })
  assert.deepEqual(local.rows.map(r => [r.status, r.canSearch]), [['matched', false], ['missing', false]])
  assert.equal(local.rows[0].hits[0].line, 1)
  const scope = { sources, topics, allowWeb: true }
  assert.deepEqual((await call('plan', scope)).rows.map(r => r.canSearch), [false, true])
  const url = 'https://example.org/optics'
  const candidates = [{ title: 'Reference', url, reason: 'Defines polarization', summary: 'Fixture summary' }]
  const record = { sources, topic, allowWeb: true, status: 'candidates', candidates }
  for (const changes of [{ allowWeb: false }, { topic: topics[0] }, { candidates: [] }]) {
    assert.ok((await send('record', { ...record, ...changes })).isError)
  }
  const { row } = await call('record', record)
  assert.equal(row.canSearch, false)
  assert.deepEqual(row.candidates, candidates)
  assert.deepEqual((await call('plan', scope)).rows[1], row)
  assert.deepEqual(await call('plan', { sources, topics }), local)
  const empty = await call('plan', { ...scope, sources: [] })
  assert.ok(empty.rows.every(r => r.status === 'missing' && !r.hits.length && !r.candidates.length))
  const offline = { ...record, sources: [], status: 'unavailable', candidates: [] }
  assert.equal((await call('record', offline)).row.status, 'unavailable')
  const conflict = { ...record, topic: topics[0], status: 'conflict' }
  assert.equal((await call('record', { ...conflict, candidates: [] })).row.canSearch, true)
  assert.ok((await send('record', { ...conflict, status: 'candidates' })).isError)
  const flagged = await call('record', conflict)
  assert.equal(flagged.row.canSearch, false)
  assert.equal((await call('plan', scope)).rows[0].status, 'conflict')
  assert.equal((await run('library_list', {})).items.length, 1)
  assert.ok((await send('collect', { sources: [], topic, url })).isError)
  const saved = await call('collect', { sources, topic, url })
  assert.equal(saved.added, true)
  assert.match(saved.item.title, /摘要/)
  assert.equal((await call('collect', { sources, topic, url })).added, false)
  assert.deepEqual(await run('list', {}), [])
})

test('MCP collects without teaching, searches pinned editions and only exposes excerpts', async t => {
  const { run, client } = await localClient(t)
  const send = (name, args) => client.callTool({ name: 'teacher_library_' + name, arguments: args })
  async function call(name, args) {
    const response = await send(name, args)
    assert.ok(!response.isError, response.content[0].text)
    assert.doesNotMatch(response.content[0].text, /PRIVATE|sessionId|savedAt|origin|content/)
    return JSON.parse(response.content[0].text)
  }
  const fields = { title: 'Optics', kind: 'book', origin: 'PRIVATE', author: 'Chen' }
  const saved = await call('save', { ...fields, content: 'Diffraction first edition.' })
  assert.equal(saved.added, true)
  const { id, versions: [{ digest }] } = saved.item
  const newer = await call('save', { ...fields, id, baseDigest: digest, content: 'Diffraction revised edition.' })
  assert.notEqual(newer.item.versions[0].digest, digest)
  assert.deepEqual((await call('list', {})).items, [newer.item])
  assert.doesNotMatch(JSON.stringify(newer), /Diffraction/)
  assert.deepEqual(await run('list', {}), [])
  const courseId = 'optics'
  const { sessionId } = await run('start', { courseId, goal: 'Optics' })
  const pin = { id, digest, courseId, sessionId }
  await call('link', { ...pin, linked: true })
  const { items: [item] } = await call('list', { courseId })
  assert.deepEqual(item.links, [{ courseId, digest }])
  const query = 'Diffraction'
  for (const sources of [[], [{ id }], Array(21).fill({ id, digest })]) {
    assert.ok((await send('search', { query, sources })).isError)
  }
  const { hits } = await call('search', { query, sources: [{ id, digest: item.links[0].digest }] })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].digest, digest)
  assert.equal(hits[0].line, 1)
  assert.match(hits[0].text, /first edition/)
  await call('link', { ...pin, linked: false })
  assert.deepEqual(await call('list', { courseId }), { items: [] })
})

test('compact MCP recall separates the current point from recent study and excludes preparation data', async t => {
  const { run, client } = await localClient(t)
  const send = (name, args) => client.callTool({ name: 'teacher_' + name, arguments: args })
  async function call(name, args) {
    const response = await send(name, args)
    assert.ok(!response.isError, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  const compact = { compact: true }
  const empty = await call('learning_plan', compact)
  assert.deepEqual(empty, { goal: '', candidates: [], workflow: { stage: 'clarify', reason: 'missing' } })
  const courseId = 'signal'
  const goal = '波动'
  const { sessionId, revision } = await run('start', { courseId, goal })
  const config = await run('learning_style', {})
  await run('learning_style_save', { revision: config.revision, style: { ...config.style, instructions: 'PRIVATE style' } })
  const step = { courseId, sessionId, revision, lesson: '如果频率增加，周期如何变化？',
    point: '频率', questions: ['PRIVATE question'] }
  for (const change of [{ point: ' ' }, { point: 'x'.repeat(33) }, { point: 'https://example.org' },
    { covered: ['a\nb'] }, { covered: ['甲', '乙', '丙', '丁'] }]) {
    assert.ok((await send('checkpoint', { ...step, ...change })).isError)
  }
  await call('checkpoint', step)
  const workflow = { stage: 'lesson', reason: 'checkpoint', lesson: step.lesson }
  assert.deepEqual(await call('learning_plan', compact), { courseId, goal, status: 'active',
    memory: { current: '频率', topics: [] }, workflow })
  for (const covered of [['波长', '相位', '波速'], ['周期', '振幅', '简谐运动'], ['波峰', '波谷', '驻波']]) {
    await call('checkpoint', { ...step, covered })
  }
  const memory = { current: '频率', topics: ['波峰', '波谷', '驻波', '周期', '振幅', '简谐运动', '波长', '相位'] }
  const recall = await call('learning_plan', { ...compact, includeLesson: false, goal })
  assert.deepEqual(recall, { courseId, goal, status: 'active', memory,
    workflow: { stage: 'lesson', reason: 'checkpoint' } })
  assert.ok((await send('learning_plan', { courseId, includeLesson: false })).isError)
  const full = await call('learning_plan', { courseId })
  assert.deepEqual(full.memory, memory)
  assert.equal(full.style.instructions, 'PRIVATE style')
  assert.deepEqual(full.resume.questions, step.questions)
  assert.equal(full.evidence.independent.total, 0)
  assert.equal((await run('open', { courseId })).revision, revision)
  await run('start', { courseId: 'second', goal })
  const ambiguous = await call('learning_plan', { ...compact, goal })
  assert.equal(ambiguous.workflow.stage, 'clarify')
  assert.equal(ambiguous.candidates.length, 2)
  assert.equal(ambiguous.memory, undefined)
  assert.deepEqual((await call('learning_plan', { ...compact, courseId: 'second' })).memory, { topics: [] })
})

test('MCP resume respects linked versions, paired line ranges and explicit clearing', async t => {
  const { run, client } = await localClient(t)
  const courseId = 'light'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Optics' })
  const title = 'Light'
  const { item } = await run('library_save', { title, content: 'PRIVATE\nDiffraction\nInterference' })
  const source = { id: item.id, digest: item.versions[0].digest }
  const link = { ...source, courseId, sessionId }
  const checkpoint = args => client.callTool({ name: 'teacher_checkpoint',
    arguments: { courseId, sessionId, revision, lesson: 'Compare the two phenomena.', ...args } })
  const resume = async () => {
    const result = await client.callTool({ name: 'teacher_learning_plan', arguments: { courseId } })
    assert.ok(!result.isError, result.content[0].text)
    assert.doesNotMatch(result.content[0].text, /PRIVATE/)
    return JSON.parse(result.content[0].text).resume
  }
  assert.ok((await checkpoint({ sources: [source] })).isError)
  await run('library_link', { ...link, linked: true })
  assert.ok(!(await checkpoint({})).isError)
  const initial = { sources: [{ ...source, title, available: true }], questions: [] }
  assert.deepEqual(await resume(), initial)
  for (const range of [{ startLine: 1 }, { endLine: 1 }, { startLine: 0, endLine: 1 },
    { startLine: 3, endLine: 2 }, { startLine: 1, endLine: 4 }, { startLine: 1, endLine: 2, text: 'PRIVATE' }]) {
    assert.ok((await checkpoint({ sources: [{ ...source, ...range }] })).isError)
  }
  for (const questions of [['x'.repeat(241)], [' '], Array.from({ length: 7 }, (_, i) => 'Q' + i)]) {
    assert.ok((await checkpoint({ questions })).isError)
  }
  assert.deepEqual(await resume(), initial)
  const range = { ...source, startLine: 2, endLine: 3 }
  const questions = ['How does aperture size affect diffraction?']
  assert.ok(!(await checkpoint({ sources: [range], questions })).isError)
  assert.deepEqual(await resume(), { sources: [{ ...range, title, available: true }], questions })
  await run('library_link', { ...link, linked: false })
  const detached = await resume()
  assert.deepEqual(detached, { sources: [{ ...range, title: '', available: false }], questions })
  assert.ok(!(await checkpoint({ lesson: 'Consider a narrower aperture.' })).isError)
  assert.deepEqual(await resume(), detached)
  await run('library_link', { ...link, linked: true })
  assert.ok(!(await checkpoint({ sources: [], questions: [] })).isError)
  assert.ok(!(await checkpoint({})).isError)
  assert.deepEqual(await resume(), { sources: [], questions: [] })
})

test('MCP builds a route from linked excerpts and reuses manual edits after an edition changes', async t => {
  const { run, client } = await localClient(t)
  const send = (name, args) => client.callTool({ name: 'teacher_' + name, arguments: args })
  async function call(name, args) {
    const result = await send(name, args)
    assert.ok(!result.isError, result.content[0].text)
    assert.doesNotMatch(result.content[0].text, /PRIVATE/)
    return JSON.parse(result.content[0].text)
  }
  const courseId = 'waves'
  const { sessionId, revision } = await run('start', { courseId, goal: 'Wave speed' })
  const owner = { courseId, sessionId }
  const initial = await call('route_open', { courseId })
  assert.deepEqual(initial, { ...owner, revision: 0, units: [] })
  const materials = [
    ['Lecture', 'book', 'Wavelength measures one cycle.'],
    ['Study', 'paper', 'In a fixed medium, wave speed stays constant.\nIncreasing frequency reduces wavelength.'],
    ['Simulation', 'code', 'velocity = frequency * wavelength'],
  ]
  const sources = []
  for (const [title, kind, content] of materials) {
    const { item } = await run('library_save', { title, kind, content, origin: 'PRIVATE' })
    const source = { id: item.id, digest: item.versions[0].digest }
    sources.push(source)
    await run('library_link', { ...owner, ...source, linked: true })
  }
  const context = await call('route_context', { ...owner, sources })
  assert.equal(context.goal, 'Wave speed')
  assert.deepEqual(context.materials.map(m => m.source), [1, 2, 3])
  const refs = context.materials.map(({ source, excerpts: [excerpt] }) => {
    assert.ok(excerpt.text.includes(materials[source - 1][2]))
    return { ...sources[source - 1], startLine: excerpt.startLine, endLine: excerpt.endLine }
  })
  const paper = line => ({ ...sources[1], startLine: line, endLine: line })
  const units = [
    { id: 'u1', title: 'Cycles', objective: 'Measure one cycle.', check: 'Mark one wavelength.',
      prerequisites: [], sources: [refs[0]] },
    { id: 'u2', title: 'Speed', objective: 'Predict wave speed.', check: 'What if frequency doubles?',
      prerequisites: ['u1'], sources: [paper(2), refs[2], paper(1)] },
  ]
  assert.ok((await send('route_save', { ...initial, units: units.toReversed() })).isError)
  const saved = await call('route_save', { ...initial, units })
  assert.deepEqual(saved.units.map(u => u.affected), [false, false])
  units[0].title = 'Measured cycles'
  await call('route_save', { ...owner, revision: saved.revision, units })
  assert.ok((await send('route_save', { ...owner, revision: saved.revision, units })).isError)
  const { item: updated } = await run('library_save', { title: 'Simulation', id: sources[2].id, baseDigest: sources[2].digest,
    content: 'PRIVATE second edition' })
  const pair = { id: updated.id, fromDigest: sources[2].digest, toDigest: updated.versions[0].digest }
  const comparison = await call('library_compare', { ...pair, courseId })
  assert.deepEqual(comparison, {
    beforeLines: 1, afterLines: 1, added: 1, removed: 1, truncated: false,
    changes: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
    references: [{ kind: 'route', unitId: 'u2', status: 'changed', oldStart: 1, oldEnd: 1,
      startLine: null, endLine: null }],
  })
  assert.deepEqual((await call('library_compare', pair)).references, [])
  assert.ok((await send('library_compare', { ...pair, includeNotes: true })).isError)
  const opened = await call('route_open', owner)
  assert.equal(opened.units[0].title, units[0].title)
  assert.deepEqual(opened.units.map(u => u.affected), [false, true])
  assert.equal(opened.units[1].sources[1].newer, true)
  assert.equal(opened.units[1].sources[1].available, true)
  assert.deepEqual((await call('learning_plan', { courseId })).route, opened)

  const checkpoint = { ...owner, revision, routeUnit: { id: 'u2', revision: opened.revision },
    lesson: 'What changes when frequency doubles in the same medium?' }
  for (const change of [{ sources: [] }, { routeUnit: { id: 'u2', revision: saved.revision } }]) {
    assert.ok((await send('checkpoint', { ...checkpoint, ...change })).isError)
  }
  await call('checkpoint', checkpoint)
  const active = await call('learning_plan', { courseId })
  assert.equal(active.route.activeUnitId, 'u2')
  assert.equal(active.workflow.lesson, checkpoint.lesson)
  assert.deepEqual(active.resume.sources, [
    { ...paper(2), available: true, title: 'Study' },
    { ...refs[2], available: true, title: 'Simulation' },
  ])
  await call('quiz_save', { courseId, quizId: 'waves-speed', title: 'Speed',
    questions: [{ type: 'single', prompt: 'SI unit of speed?', options: ['m/s', 'Hz'], correct: [0],
      role: 'practice', familyId: 'waves.speed.unit', explanation: 'Distance over time.', knowledgeId: 'speed' }] })
  const expired = await call('learning_plan', { courseId })
  assert.equal(expired.route.activeUnitId, undefined)
  assert.equal(expired.workflow.lesson, undefined)
  assert.deepEqual(expired.resume, active.resume)
  await run('library_link', { ...owner, ...sources[1], linked: false })
  assert.ok((await send('checkpoint', checkpoint)).isError)
})

test('MCP clients and a local CLI share one course across process restarts', async t => {
  const env = workspace(t)
  async function connect() {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [script('mcp')], env }))
    t.after(() => client.close())
    return client
  }
  async function call(client, name, args) {
    const response = await client.callTool({ name: 'teacher_' + name, arguments: args })
    assert.ok(!response.isError, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  const first = await connect()
  const { tools } = await first.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ['bridge_reply', 'bridge_wait', 'checkpoint', 'context', 'curriculum_evaluation', 'curriculum_map', 'curriculum_open', 'curriculum_progress', 'curriculum_unit', 'daily_plan',
      'exam_open', 'exam_save', 'experiment_list', 'experiment_open', 'experiment_save', 'graph_focus', 'graph_get', 'graph_save',
      'home', 'import', 'learner_profile', 'learning_plan', 'library_compare', 'library_link', 'library_list', 'library_save', 'library_search',
      'list', 'open', 'path', 'quiz_list', 'quiz_save', 'reasoning_pending', 'reasoning_propose',
      'research_collect', 'research_plan', 'research_record', 'route_context', 'route_open', 'route_save',
      'source_search', 'start', 'step', 'style', 'style_save', 'teach', 'teaching_insights', 'topic_memory', 'ui_save', 'workspace'].map(t => 'teacher_' + t))
  assert.equal(tools.find(t => t.name === 'teacher_teaching_insights').annotations.readOnlyHint, true)
  assert.equal(tools.find(t => t.name === 'teacher_topic_memory').annotations.readOnlyHint, true)
  assert.equal(tools.find(t => t.name === 'teacher_daily_plan').annotations.readOnlyHint, true)
  assert.equal(tools.find(t => t.name === 'teacher_learning_plan').annotations.readOnlyHint, true)
  assert.equal(tools.find(t => t.name === 'teacher_checkpoint').annotations.readOnlyHint, false)
  for (const name of ['route_context', 'route_open', 'route_save']) {
    const { readOnlyHint, destructiveHint } = tools.find(t => t.name === 'teacher_' + name).annotations
    assert.equal(readOnlyHint, name !== 'route_save')
    assert.equal(destructiveHint, name === 'route_save')
  }
  for (const name of ['research_plan', 'research_record', 'research_collect']) {
    const { readOnlyHint, openWorldHint } = tools.find(t => t.name === 'teacher_' + name).annotations
    assert.equal(readOnlyHint, name === 'research_plan')
    assert.equal(openWorldHint, false)
  }
  for (const name of ['library_compare', 'library_list', 'library_search', 'library_save', 'library_link']) {
    assert.equal(tools.find(t => t.name === 'teacher_' + name).annotations.readOnlyHint, ['library_compare', 'library_list', 'library_search'].includes(name))
  }
  const focus = tools.find(tool => tool.name === 'teacher_graph_focus')
  assert.deepEqual(focus.annotations, {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  })
  assert.ok(!JSON.stringify(tools).includes(env.TEACHER_DATA_DIR))
  const config = await call(first, 'style', {})
  assert.equal(config.style.questions, 3)
  await call(first, 'style_save', { ...config, style: { ...config.style, pace: 'slow' } })
  assert.equal((await call(first, 'learning_plan', { goal: 'geometry' })).style.pace, 'slow')
  const home = await call(first, 'home', {})
  const review = { due: 0, refresh: 0, pending: 0, scheduled: 0 }
  assert.deepEqual(home, { url: home.url, courses: [], review })
  assert.deepEqual(await call(first, 'workspace', {}), { url: home.url })
  assert.deepEqual(await call(first, 'list', {}), [])
  const path = await call(first, 'path', { nodes: [{ id: 'bits' }, { id: 'page', prerequisites: ['bits'] }],
    startId: 'bits', goalId: 'page' })
  assert.deepEqual(path.path, ['bits', 'page'])
  const courseId = 'systems'
  const model = { title: 'Velocity', unit: 'm', question: 'Next?', transfer: 'What if the speed changes?',
    initial: 4, steps: 3, parameters: { speed: 2 }, expression: 'x + speed' }
  const recipe = await call(first, 'experiment_save', { model })
  const restored = await call(first, 'experiment_open', { experimentId: recipe.experimentId })
  assert.deepEqual(restored.model, model)
  assert.deepEqual(restored.spec.frames.map(f => f.value), [4, 6, 8, 10])
  const start = await call(first, 'start', { courseId, goal: 'TLB', topics: ['os.tlb'], language: 'zh' })
  assert.ok(start.prompt)
  const { url } = await call(first, 'workspace', {})
  assert.equal(url, home.url)
  assert.equal((await call(first, 'workspace', {})).url, url)
  const { origin, hash } = new URL(url)
  const response = await fetch(origin + '/api/open', { method: 'POST',
    headers: { origin, 'Content-Type': 'application/json', 'X-Teacher': hash.slice(1) },
    body: JSON.stringify({ courseId }) })
  assert.deepEqual(await response.json(), start)
  const local = async (command, data) => {
    const res = await fetch(origin + '/api/' + command, { method: 'POST',
      headers: { origin, 'Content-Type': 'application/json', 'X-Teacher': hash.slice(1) },
      body: JSON.stringify({ courseId, sessionId: start.sessionId, ...data }) })
    assert.equal(res.status, 200)
    return res.json()
  }
  const book = { kind: 'textbook', title: 'OS', content: '# Addresses\nStudy translation' }
  const preview = await local('curriculum_preview', book)
  await local('curriculum_apply', { ...book, token: preview.token, reviewed: true })
  await local('curriculum_link', { unitId: 'u1', action: 'add', label: 'private', url: 'https://private.example/', revision: 0 })
  const page = await call(first, 'curriculum_unit', { courseId, unitId: 'u1' })
  assert.match(page.text, /translation/)
  assert.doesNotMatch(JSON.stringify(page), /private|links|https:/)
  const profile = await call(first, 'learner_profile', { courseId, unitId: 'u1' })
  assert.equal(profile.evidence, null)
  assert.equal(profile.topic, page.topic)
  assert.equal((await call(first, 'curriculum_evaluation', { courseId })).comparable, 0)
  const question = { topic: page.topic, question: 'What happens?', answer: 'private response' }
  const scope = { courseId, sessionId: start.sessionId, topic: page.topic }
  await local('reasoning_submit', { ...question, revision: 0, share: false })
  assert.deepEqual(await call(first, 'reasoning_pending', scope), { item: null })
  await local('reasoning_submit', { ...question, answer: 'Always a fault', revision: 1, share: true })
  const pending = await call(first, 'reasoning_pending', scope)
  assert.equal(pending.item.answer, 'Always a fault')
  assert.doesNotMatch(JSON.stringify(pending), /private response/)
  await call(first, 'reasoning_propose', { ...scope, id: pending.item.id, revision: pending.revision,
    hypothesis: 'May conflate miss with page fault', evidence: 'Always', suggestion: 'Test a present page' })
  await local('reasoning_review', { topic: page.topic, id: pending.item.id, revision: 3, action: 'accept' })
  assert.equal((await call(first, 'learner_profile', { courseId, unitId: 'u1' })).decision.action, 'discuss')
  assert.deepEqual(await call(first, 'reasoning_pending', scope), { item: null })
  assert.doesNotMatch(JSON.stringify(await call(first, 'context', { courseId })), /private response|Always a fault/)
  const dashboard = await fetch(origin + '/api/dashboard', { method: 'POST',
    headers: { origin, 'Content-Type': 'application/json', 'X-Teacher': hash.slice(1) }, body: '{}' })
  const [row] = await dashboard.json()
  assert.deepEqual(row.visited, ['ask'])
  assert.equal(row.goal, start.goal)
  assert.equal(row.step, start.step)
  assert.equal(typeof row.updatedAt, 'number')
  assert.ok(!('sessionId' in row))
  assert.deepEqual(await call(first, 'home', {}), { url, courses: [{ courseId, goal: 'TLB', status: 'active' }], review })
  assert.deepEqual(await call(first, 'list', {}), [{ courseId, revision: 1, status: 'active' }])
  await first.close()
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(2000) }))
  const second = await connect()
  const opened = await call(second, 'open', { courseId, language: 'en' })
  assert.notEqual(opened.prompt, start.prompt)
  const args = { courseId, sessionId: opened.sessionId, revision: 1, action: 'hint' }
  const hinted = await call(second, 'step', args)
  assert.equal(hinted.revision, 2)
  const stale = await second.callTool({ name: 'teacher_step', arguments: args })
  assert.equal(stale.isError, true)
  assert.deepEqual(JSON.parse(stale.content[0].text), { error: 'conflict' })
  const openedCli = cli(env, 'open', JSON.stringify({ courseId }))
  assert.deepEqual(openedCli.result, hinted)
  const invalid = await second.callTool({ name: 'teacher_start',
    arguments: { courseId: 'other', goal: 'x', 'sensitive key': 'secret answer' } })
  assert.equal(invalid.isError, true)
  assert.doesNotMatch(JSON.stringify(invalid.content), /sensitive key|secret answer/)
  assert.deepEqual(await call(second, 'list', {}), [{ courseId, revision: 2, status: 'active' }])
})

test('explicit text imports create or fill a course, then append without replacing its curriculum', async t => {
  const env = workspace(t)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [script('mcp')], env }))
  t.after(() => client.close())
  const send = args => client.callTool({ name: 'teacher_import', arguments: args })
  const read = async args => {
    const reply = await send(args)
    assert.ok(!reply.isError, reply.content[0].text)
    assert.doesNotMatch(reply.content[0].text, /PRIVATE|sessionId|token|digest|notes/)
    return JSON.parse(reply.content[0].text)
  }
  const fields = { title: 'Study', content: '# A\r\nPRIVATE first\n# B\nSecond' }
  for (const change of [{ path: 'PRIVATE' }, { url: 'https://example.org' }, { content: ' ' },
    { courseId: 'missing' }, { content: 'x\0' }]) {
    assert.ok((await send({ ...fields, ...change })).isError)
  }
  assert.deepEqual(cli(env, 'list', '').result, [])
  const result = await read(fields)
  const { courseId } = result
  assert.deepEqual(result, { courseId, created: true, source: 'curriculum', added: true, units: 2 })
  assert.deepEqual(await read({ ...fields, courseId }), { ...result, created: false, added: false })
  const extra = { courseId, kind: 'code', title: 'Code', content: 'PRIVATE code' }
  const added = await read(extra)
  assert.deepEqual(added, { courseId, created: false, source: 'workspace', added: true })
  assert.deepEqual(await read(extra), { ...added, added: false })
  const course = cli(env, 'curriculum_open', JSON.stringify({ courseId })).result
  assert.equal(course.units.length, 2)
  const { files } = cli(env, 'workspace_get', JSON.stringify({ courseId, sessionId: course.sessionId })).result
  assert.deepEqual(files.map(f => f.kind), ['code'])
  const existing = 'existing'
  const start = await client.callTool({ name: 'teacher_start', arguments: { courseId: existing, goal: 'Course' } })
  assert.ok(!start.isError)
  assert.deepEqual(await read({ ...fields, courseId: existing }), { ...result, created: false, courseId: existing })
  assert.equal(cli(env, 'list', '').result.length, 2)
})

test('an MCP host closing stdin also closes the workspace without a kill signal', async t => {
  const child = spawn(process.execPath, [script('mcp')], { env: { ...process.env, ...workspace(t) } })
  t.after(() => { if (child.exitCode === null) child.kill() })
  const lines = createInterface({ input: child.stdout })
  const response = once(lines, 'line', { signal: AbortSignal.timeout(30000) })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'teacher_workspace', arguments: {} } }) + '\n')
  const [line] = await response
  assert.ok(JSON.parse(JSON.parse(line).result.content[0].text).url)
  // Measure shutdown independently of cold startup under parallel test load.
  const exit = once(child, 'exit', { signal: AbortSignal.timeout(6000) })
  child.stdin.end()
  assert.deepEqual(await exit, [0, null])
})

test('CLI rejects broken UTF-8 before persisting a goal', t => {
  const env = workspace(t)
  const input = Buffer.concat([Buffer.from('{"courseId":"os","goal":"x'), Buffer.from([255]), Buffer.from('"}')])
  assert.deepEqual(cli(env, 'start', input), { status: 1, result: { error: 'invalid' } })
  assert.deepEqual(cli(env, 'list', '').result, [])
})

test('CLI accepts a large bounded graph and rejects oversized input', t => {
  const env = workspace(t)
  const ids = Array.from({ length: 200 }, (_, i) => String(i).padStart(80, 'a'))
  const nodes = ids.map((id, i) => ({ id, prerequisites: ids.slice(Math.max(0, i - 20), i) }))
  const input = JSON.stringify({ nodes, goalId: ids.at(-1), startId: ids[0] })
  assert.equal(cli(env, 'path', input).status, 0)
  assert.equal(cli(env, 'path', input + ' '.repeat(1024 * 1024)).status, 1)
})

test('CLI rejects duplicate input keys, including escaped spellings', t => {
  const env = workspace(t)
  const bad = cli(env, 'start', String.raw`{"courseId":"bad","courseId":"os","goal":"ignored","go\u0061l":"TLB"}`)
  assert.equal(bad.status, 1)
  assert.deepEqual(bad.result, { error: 'invalid' })
  assert.deepEqual(cli(env, 'list', '').result, [])
})

test('real MCP and browser endpoints exchange learning data across a server restart', async t => {
  const env = workspace(t)
  async function connect() {
    const client = new Client({ name: 'teacher-host', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [script('mcp')], env }))
    t.after(() => client.close())
    const tool = async (name, args = {}) => {
      const reply = await client.callTool({ name: 'teacher_' + name, arguments: args })
      assert.ok(!reply.isError, reply.content[0].text)
      return JSON.parse(reply.content[0].text)
    }
    const { origin, hash } = new URL((await tool('workspace')).url)
    const post = async (name, args) => {
      const response = await fetch(origin + '/api/' + name, { method: 'POST',
        headers: { origin, 'Content-Type': 'application/json', 'X-Teacher': hash.slice(1) },
        body: JSON.stringify(args) })
      assert.ok(response.ok, String(response.status))
      return response.json()
    }
    return { client, tool, post }
  }
  const { client, tool, post } = await connect()
  const courseId = 'math'
  const { sessionId, revision } = await tool('start', { courseId, goal: '梯度下降', topics: ['gradient'] })
  const nodes = [{ id: 'slope', label: 'private label' }, { id: 'gradient', prerequisites: ['slope'] }]
  await tool('graph_save', { revision: 0, nodes })
  const focus = {
    revision: 1, goalId: 'gradient', status: 'ok', path: [], order: ['slope', 'gradient'], blocked: [],
    parents: ['slope'], children: [], foundation: [], additional: [],
  }
  assert.deepEqual(cli(env, 'graph_focus', '{"goalId":"gradient"}'), { status: 0, result: focus })
  const state = await post('context', { courseId })
  await post('signal', { courseId, sessionId, revision, evidence: state.evidence, request: 'experiment' })
  assert.equal((await tool('context', { courseId })).request, 'experiment')
  const spec = { title: '沿斜率下降', question: '下一步 x 是多少？', unit: '', transfer: '步长加倍后呢？',
    frames: [{ label: '起点', value: 4, note: '对 x² 取学习率 0.25。' },
      { label: '一步', value: 2, note: '4 - 8 × 0.25 = 2。' }] }
  const saved = await tool('experiment_save', { courseId, spec })
  const quizId = 'math-gradient'
  await tool('quiz_save', { courseId, quizId, title: '方向', questions: [
    { type: 'single', prompt: '通常沿什么方向下降？', options: ['正梯度', '负梯度'], correct: [1],
      role: 'practice', familyId: 'gradient.direction', hints: ['想想局部变化。', '二级提示。'],
      explanation: 'hidden until grading', knowledgeId: 'gradient' },
  ] })
  const { item } = await tool('library_save', { title: '局部变化', content: 'PRIVATE\n切线与斜率' })
  const source = { id: item.id, digest: item.versions[0].digest }
  await tool('library_link', { courseId, sessionId, ...source, linked: true })
  const checkpoint = { courseId, sessionId, revision, quizId, point: '下降方向',
    sources: [{ ...source, startLine: 2, endLine: 2 }], questions: ['步长如何影响下降过程？'],
    lesson: '先看起点处的斜率。若只沿水平方向移动一小步，往哪边会让函数值下降？' }
  for (const patch of [{ lesson: 'x'.repeat(2501) }, { lesson: ' ' }, { reply: 'PRIVATE' },
    { revision: revision + 1 }, { quizId: 'missing' }]) {
    const failed = await client.callTool({ name: 'teacher_checkpoint', arguments: { ...checkpoint, ...patch } })
    assert.ok(failed.isError)
    assert.doesNotMatch(JSON.stringify(failed.content), /PRIVATE/)
  }
  assert.equal((await post('learning_flow', { courseId })).workflow.lesson, undefined)
  assert.deepEqual(await tool('checkpoint', checkpoint), { saved: true })
  await client.close()
  const other = await connect()
  const compact = await other.tool('learning_plan', { courseId, compact: true })
  assert.deepEqual(compact.memory, { current: '下降方向', topics: [] })
  assert.equal(compact.workflow.quizId, quizId)
  assert.equal(compact.workflow.lesson, checkpoint.lesson)
  assert.equal(compact.resume, undefined)
  const recall = await other.tool('learning_plan', { courseId, compact: true, includeLesson: false })
  assert.deepEqual(recall, { ...compact, workflow: { stage: 'practice', reason: 'checkpoint', quizId } })
  const resumed = await other.tool('learning_plan', { courseId })
  assert.equal(resumed.workflow.lesson, checkpoint.lesson)
  assert.deepEqual(resumed.resume, { sources: [{ ...checkpoint.sources[0], title: item.title, available: true }],
    questions: checkpoint.questions })
  assert.equal(resumed.workflow.quizId, quizId)
  assert.equal(resumed.evidence.independent.total, 0)
  assert.equal((await other.tool('open', { courseId })).revision, revision)
  const flow = await other.post('learning_flow', { courseId })
  assert.deepEqual(flow.workflow, resumed.workflow)
  assert.deepEqual(flow.resume, resumed.resume)
  assert.doesNotMatch(JSON.stringify(resumed), /hidden until grading|二级提示|PRIVATE/)
  assert.deepEqual(await other.tool('graph_focus', { goalId: 'gradient', startId: 'slope' }),
    { ...focus, path: ['slope', 'gradient'] })
  assert.deepEqual((await other.post('graph_get', {})).nodes, nodes)
  assert.deepEqual((await other.post('experiment_open', { experimentId: saved.experimentId })).spec, spec)
  await other.post('experiment_observe', { experimentId: saved.experimentId, revision: 1, observed: 2, predicted: 1 })
  const quiz = await other.post('quiz_open', { quizId })
  assert.doesNotMatch(JSON.stringify(quiz), /hidden until grading|explanation/)
  assert.doesNotMatch(JSON.stringify(quiz), /想想局部变化|二级提示/)
  const hint = await other.post('quiz_hint', { quizId, revision: quiz.revision, index: 0 })
  assert.equal(hint.hint, '想想局部变化。')
  assert.doesNotMatch(JSON.stringify(hint), /二级提示|hidden until grading/)
  const graded = await other.post('quiz_submit', { quizId, revision: hint.revision, answers: [[0]], assistance: [false] })
  assert.equal(graded.feedback[0].assisted, true)
  const afterFeedback = await other.tool('learning_plan', { courseId })
  assert.deepEqual(afterFeedback.memory.topics, ['gradient'])
  assert.equal(afterFeedback.workflow.lesson, undefined)
  assert.deepEqual(afterFeedback.resume, resumed.resume)
  assert.equal(afterFeedback.evidence.assisted, 1)
  const ctx = await other.tool('context', { courseId })
  const brief = await other.tool('context', { courseId, brief: true })
  const { actions, goal, prompt, ...expected } = ctx
  assert.deepEqual(brief, expected)
  const report = await other.post('outcomes', { courseId })
  assert.equal(report.excluded.assisted, 1)
  assert.equal(report.context.fullBytes, Buffer.byteLength(JSON.stringify(ctx)))
  assert.equal(report.context.briefBytes, Buffer.byteLength(JSON.stringify(brief)))
  assert.ok(report.context.fullBytes > report.context.briefBytes)
  assert.doesNotMatch(JSON.stringify(report), /正梯度|gradient.direction|sessionId|suggestion|hidden until grading/)
  assert.equal(ctx.request, null)
  assert.equal(ctx.experiment.latest.predicted, 1)
  assert.equal(ctx.suggestion.knowledgeId, 'slope')
  assert.doesNotMatch(JSON.stringify(ctx), /hidden until grading|正梯度|学习率/)
  const card = { message: '回到斜率的含义。', question: '如果导数为正，往哪边走？' }
  await other.tool('teach', { courseId, sessionId, revision, evidence: ctx.evidence, ...card })
  assert.deepEqual((await other.post('context', { courseId })).card, card)
  const material = { title: 'PRIVATE MATERIAL', content: '# Study\nPrivate notes',
    concepts: [{ id: 'notes', label: 'Study', quote: 'Private notes' }] }
  const preview = await other.post('material_preview', material)
  const local = await other.post('material_apply', { ...material, token: preview.token, revision: preview.revision, reviewed: true })
  assert.equal(local.sources[0].quote, 'Private notes')
  const received = await other.tool('graph_get', {})
  assert.deepEqual(received, { revision: local.revision, nodes: local.nodes })
  assert.equal(Object.hasOwn(await other.tool('graph_save', received), 'sources'), false)
  assert.deepEqual((await other.post('graph_get', {})).sources, local.sources)
  // A browser choice must reach MCP without disclosing the learner's work.
  const clientCourse = 'focus-test'
  const lesson = await other.tool('start', { courseId: clientCourse, goal: 'Memory', topics: ['memory'] })
  const book = { courseId: clientCourse, sessionId: lesson.sessionId,
    kind: 'textbook', title: 'Course', content: '# A\nText' }
  const { token } = await other.post('curriculum_preview', book)
  await other.post('curriculum_apply', { ...book, token, reviewed: true })
  const course = await other.tool('curriculum_open', { courseId: clientCourse })
  const mark = { courseId: clientCourse, sessionId: course.sessionId, revision: course.revision,
    unitId: course.units[0].id, completed: true }
  assert.deepEqual(await other.tool('curriculum_progress', mark), { unitId: 'u1', completed: true, revision: 1 })
  assert.equal((await other.post('curriculum_open', { courseId: clientCourse })).units[0].completed, true)
  assert.equal((await other.tool('open', { courseId: clientCourse })).revision, lesson.revision)
  for (const args of [mark, { ...mark, revision: 1, topic: 'override' }]) {
    assert.equal((await other.client.callTool({ name: 'teacher_curriculum_progress', arguments: args })).isError, true)
  }
  const deck = await other.tool('quiz_save', { courseId: clientCourse, quizId: 'probe', title: 'Probe',
    questions: [{ type: 'single', knowledgeId: 'memory', familyId: 'probe', optionMisconceptions: ['paging', null],
      prompt: 'PRIVATE QUESTION', options: ['A', 'B'], correct: [1], explanation: 'PRIVATE KEY' }] })
  await other.post('quiz_submit', { quizId: 'probe', revision: deck.revision, assistance: [false], answers: [[0]] })
  const browser = await other.post('context', { courseId: clientCourse })
  const target = { goalId: 'memory', reason: 'contrast' }
  await other.post('signal', { courseId: clientCourse, sessionId: lesson.sessionId, revision: lesson.revision,
    evidence: browser.evidence, request: 'quiz', focus: target })
  const refreshed = await other.tool('context', { courseId: clientCourse, brief: true })
  assert.deepEqual(refreshed.focus, target)
  assert.equal(refreshed.request, 'quiz')
  assert.doesNotMatch(JSON.stringify(refreshed), /PRIVATE|options|explanation/)
  const localMemory = await other.post('topic_memory', { topic: 'memory' })
  const agenda = await other.tool('daily_plan', { limit: 1 })
  assert.deepEqual(agenda.items, [{ topic: 'memory', courseId: clientCourse, kind: 'revisit' }])
  assert.equal(agenda.remaining, 1)
  assert.doesNotMatch(JSON.stringify(agenda), /dueAt|PRIVATE|reason|labels|misconceptionId|quizId|timestamp|sessionId/)
  assert.equal((await other.post('daily_plan', { limit: 1 })).items[0].reason, 'refresh')
  const home = await other.tool('home')
  assert.deepEqual(home.review, { due: 0, refresh: 1, pending: 1, scheduled: 0 })
  assert.deepEqual(home.courses, [
    { courseId: clientCourse, goal: 'Memory', status: 'active' },
    { courseId, goal: '梯度下降', status: 'active' },
  ])
  assert.doesNotMatch(JSON.stringify(home), /PRIVATE|sessionId|timestamp|quizId|gradient.direction/)
  assert.equal(localMemory.history[0].courseId, clientCourse)
  assert.deepEqual(await other.tool('topic_memory', { topic: 'memory' }), {
    model: { modelVersion: 'bkt-v1', calibrated: false, evidenceStatus: 'insufficient_evidence',
      masteryEstimate: localMemory.model.masteryEstimate, independentEvidenceCount: 1 },
    referenceReview: { status: 'diagnostic', stage: 0 },
    misconceptions: [{ misconceptionId: 'paging', state: 'suspected', supportingEvidenceCount: 1, counterevidenceCount: 0 }],
    topic: 'memory', state: 'missed', independent: { total: 1, correct: 0 },
    retention: { total: 0, correct: 0 }, transfer: { total: 0, correct: 0 },
  })
})
