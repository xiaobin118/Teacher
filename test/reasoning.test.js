import test from 'node:test'
import assert from 'node:assert/strict'
import { runReasoning, reasoningFocus } from '../src/reasoning-service.js'

const owner = { courseId: 'os', sessionId: 'lesson1' }
const target = { ...owner, topic: 'os.tlb' }
const response = { question: 'What does the TLB hold?', answer: '缓存数据。\n  The bytes of a page.', share: true }
const proposal = { hypothesis: 'May be thinking of the data cache.', evidence: '缓存数据。',
  suggestion: 'Compare the outputs of a translation and a load.' }

function setup() {
  const files = new Map()
  const store = {
    session: owner,
    read(id) { return id === this.session.courseId ? { session: this.session } : null },
    readResource(key) { return files.get(key) ?? null },
    writeResource(key, revision, value, guard) {
      assert.match(key, /^reasoning-[a-f0-9]{64}$/)
      assert.deepEqual(guard, this.session)
      assert.equal(revision, files.get(key)?.revision ?? 0)
      const saved = { revision: revision + 1, value }
      files.set(key, saved)
      return saved
    },
  }
  const run = (name, args = {}) => runReasoning(store, 'reasoning_' + name, { ...target, ...args }, () => 10)
  return { run, store, files, focus: () => reasoningFocus(store, target) }
}

test('host sees only one pending opt-in answer for the selected topic', () => {
  const { run, focus } = setup()
  assert.deepEqual(run('list'), { revision: 0, items: [] })
  const secret = run('submit', { ...response, revision: 0, answer: 'secret', share: false })
  assert.equal(secret.status, 'private')
  assert.deepEqual(run('pending'), { item: null })
  assert.throws(() => run('propose', { ...proposal, id: secret.id, revision: 1, evidence: 'secret' }), { code: 'not_found' })
  run('submit', { ...response, topic: 'os.page', revision: 1, answer: 'other topic' })
  const first = run('submit', { ...response, revision: 2 })
  const last = run('submit', { ...response, revision: 3, answer: 'next in line' })
  assert.deepEqual(run('pending'), { revision: 4, item: {
    id: first.id, topic: target.topic, question: response.question, answer: response.answer,
  } })
  assert.deepEqual(run('list').items.map(item => item.id), [last.id, first.id, secret.id])
  assert.deepEqual(run('review', { id: first.id, action: 'delete', revision: 4 }),
    { id: first.id, status: 'deleted', revision: 5 })
  assert.equal(run('pending').item.id, last.id)
  assert.throws(() => run('propose', { ...proposal, id: first.id, revision: 4 }), { code: 'conflict' })
  run('review', { id: secret.id, action: 'delete', revision: 5 })
  assert.doesNotMatch(JSON.stringify(run('list')), /secret|缓存数据/)
  assert.equal(focus(), null)
})

for (const [action, status] of [['reject', 'rejected'], ['accept', 'accepted'], ['correct', 'corrected']]) {
  test(action + ' is a final learner decision and never discloses text in the focus summary', () => {
    const { run, focus, files } = setup()
    const { id } = run('submit', { ...response, revision: 0 })
    assert.throws(() => run('review', { id, action: 'accept', revision: 1 }), { code: 'illegal' })
    assert.deepEqual(run('propose', { id, ...proposal, revision: 1 }), { id, status: 'proposed', revision: 2 })
    assert.deepEqual(run('list').items[0].proposal, proposal)
    assert.deepEqual(run('pending'), { item: null })
    assert.equal(focus(), null)
    assert.throws(() => run('propose', { id, ...proposal, revision: 2 }), { code: 'not_found' })
    const fields = action === 'correct' ? { correction: 'I meant the page number.' } : {}
    assert.deepEqual(run('review', { id, action, revision: 2, ...fields }), { id, status, revision: 3 })
    assert.equal(run('list').items[0].correction, fields.correction)
    assert.deepEqual(focus(), action === 'reject' ? null : { topic: target.topic, status, reviewedAt: 10 })
    assert.throws(() => run('review', { id, action: 'reject', revision: 3 }), { code: 'illegal' })
    run('review', { id, action: 'delete', revision: 3 })
    assert.equal(focus(), null)
    assert.doesNotMatch(JSON.stringify([...files.values()]), /缓存数据|page number|thinking/)
  })
}

test('reject missing consent, unsupported fields, nonliteral evidence and stale edits', () => {
  const { run } = setup()
  for (const change of [{ share: undefined }, { share: 1 }, { revision: -1 }, { topic: '' },
    { answer: '\n  ' }, { answer: '\ud800' }, { answer: 'x'.repeat(5001) }, { status: 'accepted' }]) {
    assert.throws(() => run('submit', { ...response, revision: 0, ...change }), { code: 'invalid' })
  }
  const { id } = run('submit', { ...response, revision: 0 })
  assert.throws(() => run('submit', { ...response, revision: 0 }), { code: 'conflict' })
  for (const change of [{ evidence: 'the bytes' }, { evidence: response.question }, { evidence: '  ' },
    { evidence: '。\n The' }, { suggestion: '' }, { mastery: true }, { answer: 'edited' }]) {
    assert.throws(() => run('propose', { id, revision: 1, ...proposal, ...change }), { code: 'invalid' })
  }
  assert.throws(() => run('propose', { id, revision: 1, topic: 'os.page', ...proposal }), { code: 'not_found' })
  run('propose', { id, revision: 1, ...proposal })
  assert.throws(() => run('review', { id, revision: 2, action: 'correct' }), { code: 'invalid' })
  assert.throws(() => run('review', { id, revision: 2, action: 'accept', correction: 'bad' }), { code: 'invalid' })
  assert.throws(() => run('review', { id, revision: 1, action: 'accept' }), { code: 'conflict' })
  assert.throws(() => run('review', { id, revision: 2, topic: 'os.page', action: 'delete' }), { code: 'not_found' })
  assert.equal(run('list').revision, 2)
})

test('an archived session and malformed records cannot be reattached or overwritten', () => {
  const { run, store, files } = setup()
  run('submit', { ...response, revision: 0 })
  store.session = { ...owner, sessionId: 'lesson2' }
  assert.throws(() => run('pending'), { code: 'conflict' })
  assert.deepEqual(run('pending', { sessionId: 'lesson2' }), { item: null })
  assert.throws(() => run('list', { courseId: 'missing' }), { code: 'not_found' })
  store.session = owner
  const [file] = files.values()
  const original = structuredClone(file.value)
  for (const alter of [data => { data.sessionId = 'other' }, data => { data.items[0].share = false },
    data => { data.items.push(data.items[0]) }, data => { data.items[0].status = 'accepted' }]) {
    file.value = structuredClone(original)
    alter(file.value)
    assert.throws(() => run('pending'), { code: 'corrupt' })
    assert.throws(() => run('submit', { ...response, revision: 1 }), { code: 'corrupt' })
  }
})
