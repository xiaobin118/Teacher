import test from 'node:test'
import assert from 'node:assert/strict'
import { startWorkspace } from '../src/web.js'

test('workspace serves only approved assets and authenticated same-origin commands', async t => {
  const calls = []
  const server = await startWorkspace(async (cmd, args) => {
    calls.push(cmd)
    if (cmd === 'open') throw Object.assign(new Error('private'), { code: 'conflict' })
    return args
  })
  t.after(() => server.close())
  const { origin, hash, hostname } = new URL(server.url)
  assert.equal(hostname, '127.0.0.1')
  const headers = { origin, 'content-type': 'application/json', 'x-teacher': hash.slice(1) }
  const post = (cmd, override = {}, body = '{}') => fetch(origin + '/api/' + cmd,
    { method: 'POST', headers: { ...headers, ...override }, body })
  for (const name of ['/', '/index.html', '/app.js', '/style.css', '/graph.css', '/graph.js',
    '/coach.js', '/coach.css', '/quiz.js', '/quiz.css', '/graph-library.js', '/experiment.css', '/experiment.js',
    '/src/core/experiment-trace.js',
    '/campus.js', '/campus.css', '/cs336.js', '/reflection.js', '/reflection.css', '/unit-guide.js', '/reader-chat.js',
    '/workspace.js', '/workspace.css', '/document.js', '/document.css', '/btw.css', '/src/core/retrieval.js',
    '/katex.mjs', '/katex.min.css', '/marked.esm.js',
    '/recall.js', '/recall.css', '/transfer.js', '/review.js', '/review.css',
    '/materials.js', '/materials.css', '/pdf.js', '/pdfjs/pdf.mjs', '/pdfjs/pdf.worker.mjs',
    '/model.js', '/model.css', '/src/core/model.js',
    '/debug.js', '/debug.css', '/src/core/debug.js',
    '/practice.js', '/practice.css', '/practice-worker.js', '/src/core/practice-math.js', '/src/core/practice-code.js',
    '/src/core/practice-runner.js', '/quickjs/core/index.mjs', '/quickjs/browser/index.mjs', '/quickjs/ffi-types.mjs',
    '/outcomes.js', '/outcomes.css',
    '/memory.js', '/memory.css', '/percent.js',
    '/daily.js', '/daily.css',
    '/catalog.js', '/outline.js', '/outline.css', '/src/core/projection.js', '/src/core/path.js', '/src/core/validation.js', '/src/parse-json.js']) {
    const res = await fetch(origin + name)
    assert.equal(res.status, 200, name)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    if (name === '/practice-worker.js') {
      assert.match(res.headers.get('content-security-policy'), /'wasm-unsafe-eval'/)
      assert.match(res.headers.get('content-security-policy'), /connect-src 'none'/)
    } else assert.doesNotMatch(res.headers.get('content-security-policy'), /unsafe-eval/)
    assert.ok(!(await res.text()).includes(hash.slice(1)))
  }
  for (const name of ['/agent-bridge.js', '/agent-bridge.css', '/src/local.js', '/.teacher/os.json', '/%2e%2e/package.json', '/api/list',
    '/quickjs/core/index.mjs.map', '/quickjs/browser/package.json', '/marked.esm.js.map',
    '/fonts/KaTeX_unknown.woff2', '/src/workspace-service.js']) {
    assert.equal((await fetch(origin + name)).status, 404)
  }
  for (const fields of [{origin:'https://example.org'}, {'x-teacher':'1'}, {'content-type':'text/plain'}]) {
    for (const name of ['list', 'quiz_topic', 'quiz_topic_save', 'topic_history', 'learning_sync', 'library_compare', 'records_preview', 'records_export', 'records_clear']) {
      assert.equal((await post(name, fields)).status, 403)
    }
  }
  for (const cmd of ['step','curriculum_progress','archive','review','teach','constructor']) assert.equal((await post(cmd)).status, 404)
  assert.equal((await post('curriculum_update', {}, '{"completed":true}')).status, 403)
  for (const body of ['{"a":0,"a":1}', '{', ' '.repeat(65537)]) {
    assert.equal((await post('start', {}, body)).status, 400)
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(await (await post('bridge_status')).json(), { mode: 'local', host: '', state: 'idle' })
  assert.equal((await post('bridge_ask')).status, 503)
  assert.equal((await post('bridge_reply')).status, 404)
  assert.equal((await post('bridge_wait')).status, 404)
  assert.equal((await post('bridge_status', { 'x-teacher': 'wrong' })).status, 403)
  assert.deepEqual(calls, [])
  const stale = await post('open')
  assert.equal(stale.status, 409)
  assert.deepEqual(await stale.json(), { error:'conflict' })
  assert.deepEqual(await (await post('list')).json(), {})
})

test('local formula fonts are served with their binary media type under the existing script policy', async t => {
  const server = await startWorkspace(() => {})
  t.after(() => server.close())
  const css = await fetch(new URL('/katex.min.css', server.url))
  assert.match(css.headers.get('content-security-policy'), /font-src 'self'/)
  assert.doesNotMatch(css.headers.get('content-security-policy'), /unsafe-inline/)
  const fonts = [...(await css.text()).matchAll(/url\((fonts\/[^)]+)\)/g)]
  assert.ok(fonts.length)
  for (const [, file] of fonts) {
    const font = await fetch(new URL(file, server.url))
    assert.equal(font.status, 200, file)
    assert.equal(font.headers.get('content-type'), 'font/' + file.split('.').at(-1))
    assert.ok((await font.arrayBuffer()).byteLength > 0)
  }
})

test('only authenticated workspace clients can read the projected next step, never publish one', async t => {
  const workflow = { stage: 'practice', quizId: 'q1', lesson: 'Try this.' }
  const server = await startWorkspace(async (cmd, args) => {
    assert.equal(cmd, 'learning_plan')
    assert.deepEqual(args, { courseId: 'os' })
    return { ...args, goal: 'OS', workflow, style: { instructions: 'PRIVATE' }, evidence: {} }
  })
  t.after(() => server.close())
  const { origin, hash } = new URL(server.url)
  const post = (name, token) => fetch(origin + '/api/' + name, { method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-teacher': token },
    body: JSON.stringify({ courseId: 'os' }) })
  assert.equal((await post('learning_flow', 'wrong')).status, 403)
  assert.equal((await post('learning_checkpoint', hash.slice(1))).status, 404)
  const result = await post('learning_flow', hash.slice(1))
  assert.deepEqual(await result.json(), { courseId: 'os', goal: 'OS', workflow })
})
