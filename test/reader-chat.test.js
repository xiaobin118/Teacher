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
  assert.deepEqual(await (await post(input)).json(), { answer: '一段解释' })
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
  assert.deepEqual(await pending, { answer: 'ok' })
  await assert.rejects(chat.reply(input), { code: 'unavailable' })
})
