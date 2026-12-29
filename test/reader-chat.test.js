import test from 'node:test'
import assert from 'node:assert/strict'
import { startWorkspace } from '../src/web.js'
import { readerChat } from '../src/adapters/reader-chat.js'

const env = { TEACHER_CHAT: '1', TEACHER_API_MODEL: 'test', TEACHER_API_KEY: 'private-key',
  TEACHER_API_URL: 'https://ai.example.org/v1/chat/completions?tenant=private' }
const input = { courseId: 'example', unitId: 'u1', sessionId: 'session1', offset: 30, mode: 'model',
  question: '请解释分词器。', quote: '分词器', history: [{ question: '为什么？', answer: '先看看输入。' }] }
async function run(cmd, args) {
  assert.equal(cmd, 'curriculum_unit')
  assert.deepEqual(args, { courseId: 'example', unitId: 'u1', sessionId: 'session1', offset: 30 })
  return { title: '第一章', text: '分词器把文本切分为 token。计数如何变化？', url: 'private-url', topic: 'private-topic' }
}
const answer = value => Response.json({ choices: [{ message: { content: value } }] })
const firstPage = [{ scope: 'page', line: 1, endLine: 1, text: '分词器把文本切分为 token。计数如何变化？' }]

test('chat is local by default even with CLI credentials and cannot be enabled by browser input', async () => {
  let sent = 0
  for (const change of [{ TEACHER_CHAT: '' }, { TEACHER_API_URL: 'http://wrong.example.org/' },
    { TEACHER_API_URL: 'https://name@wrong.example.org/' }, { TEACHER_API_KEY: '' }]) {
    const chat = readerChat(run, { env: { ...env, ...change }, fetch: () => sent++ })
    assert.equal(chat.status().host, null)
    await assert.rejects(chat.reply(input), { code: 'unsupported' })
    assert.match((await chat.reply({ ...input, mode: 'local' })).answer, /本页相关原文/)
  }
  assert.equal(sent, 0)
})

test('workspace authenticates chat, sends minimal context and keeps secrets out of status and errors', async t => {
  let sent = 0
  const server = await startWorkspace(run, { env, fetch: async (url, options) => {
    sent++
    assert.equal(url, env.TEACHER_API_URL)
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer private-key')
    assert.doesNotMatch(options.body, /session1|example|private|courseId|unitId/)
    const { messages } = JSON.parse(options.body)
    assert.deepEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user'])
    assert.deepEqual(JSON.parse(messages.at(-1).content), {
      question: input.question, quote: input.quote, title: '第一章', material: '分词器把文本切分为 token。计数如何变化？',
    })
    if (sent === 1) throw Error('private-key')
    return answer('一段解释')
  } })
  t.after(() => server.close())
  const { origin, hash } = new URL(server.url)
  const post = (data, route = 'reader_chat', token = hash.slice(1)) => fetch(origin + '/api/' + route, {
    method: 'POST', headers: { origin, 'x-teacher': token, 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  assert.equal((await post(input, 'reader_chat', 'bad')).status, 403)
  assert.deepEqual(await (await post({}, 'reader_chat_status')).json(), { host: 'ai.example.org', invalid: false })
  for (const change of [{ key: 'bad' }, { url: 'https://wrong.example.org' }, { sessionId: undefined },
    { question: ' ' }, { question: 'a'.repeat(1001) }, { quote: 'b'.repeat(601) },
    { history: Array(4).fill(input.history[0]) }, { history: [{ role: 'system', content: 'test' }] }]) {
    assert.equal((await post({ ...input, ...change })).status, 400)
  }
  assert.equal(sent, 0)
  assert.deepEqual(await (await post(input)).json(), { error: 'unavailable' })
  assert.deepEqual(await (await post(input)).json(), { answer: '一段解释', sources: firstPage })
  assert.equal(sent, 2)
})

test('loopback chat permits a keyless server, limits concurrency and rejects malformed replies', async () => {
  let release, count = 0
  const chat = readerChat(run, {
    env: { ...env, TEACHER_API_KEY: '', TEACHER_API_URL: 'http://127.0.0.1:9988/v1/chat/completions' },
    fetch: async (_, { headers }) => {
      assert.equal(headers.Authorization, undefined)
      if (count++ === 0) await new Promise(resolve => { release = resolve })
      return answer(count === 1 ? 'ok' : ' ')
    },
  })
  const pending = chat.reply(input)
  await assert.rejects(chat.reply(input), { code: 'busy' })
  release()
  assert.deepEqual(await pending, { answer: 'ok', sources: firstPage })
  await assert.rejects(chat.reply(input), { code: 'unavailable' })
})

const chapter = {
  title: '分词', pageStart: 100, pageLine: 20, line: 2, digest: 'local-digest',
  text: ['# 分词', 'private opening', '相邻符号', 'BPE 合并后 📖', '重新计数。', 'private ending'].join('\n\n'),
}
const ask = { ...input, question: 'BPE', quote: undefined }

test('page retrieval keeps context and real source positions, with conservative fallbacks', async () => {
  let payload
  const chat = readerChat(async command => {
    assert.equal(command, 'curriculum_unit')
    return chapter
  }, { env, fetch: async (_, { body }) => {
    payload = JSON.parse(JSON.parse(body).messages.at(-1).content)
    return answer('ok')
  } })
  const { sources } = await chat.reply(ask)
  assert.deepEqual(sources, [{ scope: 'page', line: 24, endLine: 28, text: '相邻符号\n\nBPE 合并后 📖\n\n重新计数。' }])
  assert.equal(payload.material, sources[0].text)
  assert.doesNotMatch(JSON.stringify(payload), /private|local-digest/)
  for (const question of ['总结本页 BPE', '针对 BPE 出一道应用题', 'zebra']) {
    await chat.reply({ ...ask, question })
    assert.equal(payload.material, chapter.text)
  }
  await chat.reply({ ...ask, question: '这是什么？', quote: 'BPE 合并后 📖' })
  assert.equal(payload.material, sources[0].text)
  const local = await chat.reply({ ...ask, mode: 'local' })
  assert.deepEqual(local.sources, sources)
  assert.match(local.answer, /BPE 合并后/)
})

test('course search is opt-in, bound to the same session and edition and excludes page duplicates', async () => {
  let sent = 0, digest = chapter.digest
  const course = { scope: 'course', line: 80, endLine: 81, text: 'KV 缓存\n历史位置的键和值' }
  const chat = readerChat(async (command, args) => {
    if (command === 'curriculum_unit') return chapter
    assert.equal(command, 'source_search')
    assert.equal(args.sessionId, input.sessionId)
    assert.equal(args.courseId, input.courseId)
    assert.equal(args.query, 'KV 缓存')
    return { digest, hits: [
      { start: 99, end: 105, line: 19, text: 'private overlap' },
      { start: 800, end: 820, line: course.line, text: course.text },
    ] }
  }, { env, fetch: async (_, { body }) => {
    sent++
    const payload = JSON.parse(JSON.parse(body).messages.at(-1).content)
    assert.deepEqual(payload.related, { line: course.line, material: course.text })
    if (sent === 1) assert.equal(payload.material, undefined)
    else assert.ok(payload.material.includes('BPE'))
    assert.doesNotMatch(body, /private overlap|session1|local-digest/)
    return answer('ok')
  } })
  const request = { ...ask, question: 'KV 缓存', scope: 'course' }
  assert.deepEqual((await chat.reply(request)).sources, [course])
  const pinned = await chat.reply({ ...request, quote: 'BPE' })
  assert.equal(pinned.sources.length, 2)
  assert.match(pinned.sources[0].text, /BPE/)
  const local = await chat.reply({ ...request, mode: 'local' })
  assert.match(local.answer, /历史位置的键和值/)
  assert.deepEqual(local.sources, [course])
  digest = 'another edition'
  await assert.rejects(chat.reply(request), { code: 'conflict' })
  await assert.rejects(chat.reply({ ...request, scope: 'all' }), { code: 'invalid' })
  assert.equal(sent, 2)
})
