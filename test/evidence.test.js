import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { readEvidence, runQuiz, quizSummary } from '../src/quiz-service.js'
import { rankParents } from '../src/core/evidence.js'

const day = 86_400_000
const now = 180 * day
const quiz = {
  courseId: 'os', quizId: 'vm', title: 'Memory',
  questions: ['cache', 'paging'].map(knowledgeId => ({
    type: 'single', prompt: 'Which?', options: ['A', 'B'], correct: [0],
    explanation: 'Private explanation', knowledgeId,
  })),
}

function fixture(initial = null) {
  let saved = initial
  const sessions = { os: 'os-1', math: 'math-1' }
  const store = {
    read: courseId => sessions[courseId] ? { session: { sessionId: sessions[courseId] } } : null,
    readResource(key) {
      assert.equal(key, 'quizzes')
      return saved
    },
    writeResource(key, revision, value, { courseId, sessionId }) {
      assert.equal(key, 'quizzes')
      assert.equal(revision, saved?.revision ?? 0)
      assert.equal(sessionId, sessions[courseId])
      saved = { revision: revision + 1, value }
      return saved
    },
  }
  const save = (deck = quiz) => runQuiz(store, 'quiz_save', deck)
  const submit = (input, timestamp = now) => runQuiz(store, 'quiz_submit', {
    quizId: quiz.quizId, revision: saved.revision, answers: [[0], [1]], ...input,
  }, () => timestamp)
  return { store, sessions, save, submit, read: () => readEvidence(store) }
}

test('invalid clock and impossible retry metadata cannot create independent evidence', () => {
  const { store, save, submit, read } = fixture()
  save()
  assert.throws(() => submit({}, NaN), { code: 'invalid' })
  assert.deepEqual(read(), [])
  submit({})
  const first = store.readResource('quizzes').value[0]
  first.latest.retry = true
  assert.throws(read, { code: 'corrupt' })
  first.latest.retry = false
  submit({})
  store.readResource('quizzes').value[0].latest.retry = true
  assert.throws(read, { code: 'corrupt' })
})

test('a submission records only graded outcomes, full retakes and partial retries remain distinct from first attempts', () => {
  const { store, save, submit, read } = fixture()
  assert.deepEqual(read(), [])
  save()
  assert.deepEqual(read(), [])
  submit({})
  const first = { courseId: 'os', sessionId: 'os-1', quizId: 'vm', timestamp: now,
    assisted: null, retry: false }
  const cache = { ...first, index: 0, topic: 'cache', correct: true }
  const paging = { ...first, index: 1, topic: 'paging', correct: false }
  assert.deepEqual(read(), [cache, paging])
  submit({ retry: true, answers: [[0]], assisted: true }, now + 1)
  assert.deepEqual(read(), [
    { ...paging, timestamp: now + 1, retry: true, assisted: true, correct: true }, cache, paging,
  ])
  submit({ assisted: false }, now + 2)
  assert.deepEqual(read().slice(0, 2), [cache, paging].map(e => ({
    ...e, timestamp: now + 2, retry: true, assisted: false,
  })))
  assert.equal(quizSummary(store, 'os').latest.retry, false)
  const record = store.readResource('quizzes')
  assert.equal(record.revision, 4)
  assert.doesNotMatch(JSON.stringify(record.value[0].history), /answers|choices|feedback|explanation|options|prompt/)
  assert.doesNotMatch(JSON.stringify(runQuiz(store, 'quiz_open', { quizId: 'vm' })), /history|assisted|timestamp/)
})

test('legacy scores never generate synthetic evidence or turn a repeat into a first attempt', () => {
  const legacy = { ...quiz, sessionId: 'os-1', attempts: 4, missed: [1],
    latest: { correct: 1, total: 2, retry: false } }
  const { store, submit, read } = fixture({ revision: 5, value: [legacy] })
  assert.deepEqual(read(), [])
  assert.deepEqual(quizSummary(store, 'os').weakTopics, ['paging'])
  submit({ retry: true, answers: [[0]], assisted: false })
  assert.deepEqual(read(), [{ courseId: 'os', sessionId: 'os-1', quizId: 'vm', topic: 'paging',
    index: 1, correct: true, retry: true, assisted: false, timestamp: now }])
})

test('the first observed batch and latest 15 complete submissions survive repeated retakes', () => {
  const { save, submit, read } = fixture()
  save()
  for (let i = 0; i < 25; i++) submit({ assisted: false }, now + i)
  const events = read()
  assert.equal(events.length, 32)
  assert.deepEqual(events.filter(e => !e.retry).map(e => e.timestamp), [now, now])
  assert.deepEqual(events.filter(e => e.index === 1).map(e => e.timestamp),
    [...Array.from({ length: 15 }, (_, i) => now + 24 - i), now])
})

test('evidence spans live courses only and follows submission timestamps across decks', () => {
  const { sessions, save, submit, read } = fixture()
  save()
  save({ ...quiz, courseId: 'math', quizId: 'other' })
  submit({})
  submit({ quizId: 'other' }, now + 1)
  assert.deepEqual(read().map(e => e.sessionId), ['math-1', 'math-1', 'os-1', 'os-1'])
  sessions.math = 'math-2'
  assert.deepEqual(read().map(e => e.quizId), ['vm', 'vm'])
  delete sessions.os
  assert.deepEqual(read(), [])
})

test('invalid, stale or interrupted submissions leave both grading and evidence untouched', () => {
  const { store, save, submit, read } = fixture()
  save()
  for (const input of [{ assisted: null }, { assisted: 'false' }, { timestamp: 12 }, { answers: [[0]] }]) {
    assert.throws(() => submit(input), { code: 'invalid' })
  }
  assert.throws(() => submit({ revision: 2 }), { code: 'conflict' })
  store.writeResource = () => { throw Object.assign(new Error('busy'), { code: 'busy' }) }
  assert.throws(() => submit({}), { code: 'busy' })
  assert.deepEqual(read(), [])
  assert.equal(quizSummary(store, 'os').latest, null)
})

test('tampered history fails closed', () => {
  const { store, save, submit } = fixture()
  save()
  submit({})
  for (const change of [{ attempt: 2 }, { timestamp: -1 }, { assisted: 'no' },
    { outcomes: '11' }, { outcomes: '1-' }, { outcomes: '10-' }, { answers: [[1]] }]) {
    const data = structuredClone(store.readResource('quizzes'))
    Object.assign(data.value[0].history[0], change)
    assert.throws(() => fixture(data).read(), { code: 'corrupt' })
  }
})

test('a 1 MiB v1 bank remains gradable and additional decks cannot consume the grading reserve', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-full-bank-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  const { sessionId } = await createTeacher(store)('start', { courseId: 'os', goal: 'Memory' })
  const options = Array.from({ length: 7 }, (_, i) => '字'.repeat(299) + i)
  const decks = Array.from({ length: 6 }, (_, i) => ({
    ...quiz, quizId: 'bank-' + i, sessionId, attempts: 0, latest: null, missed: [],
    questions: Array.from({ length: 24 }, () => ({ ...quiz.questions[0], options, explanation: 'x' })),
  }))
  const limit = 1024 * 1024
  const bank = { schemaVersion: 1, key: 'quizzes', revision: 2, value: decks }
  let padding = limit - Buffer.byteLength(JSON.stringify(bank))
  for (const q of decks.flatMap(deck => deck.questions)) {
    const count = Math.min(padding, 1199)
    q.explanation += 'a'.repeat(count)
    padding -= count
  }
  assert.equal(padding, 0)
  store.writeResource('quizzes', 0, decks.slice(0, -1))
  const { courseId, quizId, title, questions } = decks.at(-1)
  const last = { courseId, quizId, title, questions }
  assert.throws(() => runQuiz(store, 'quiz_save', { ...last, title: title + 'x' }), { code: 'capacity' })
  const { revision } = runQuiz(store, 'quiz_save', last)
  const path = join(root, '.teacher-quizzes.v1')
  assert.equal(statSync(path).size, limit)
  const answers = questions.map(() => [1])
  runQuiz(createDesktopStore(root), 'quiz_submit', { quizId, revision, answers, assisted: false })
  assert.ok(statSync(path).size > limit)
  assert.equal(readEvidence(createDesktopStore(root)).length, 24)
  assert.throws(() => runQuiz(store, 'quiz_save', quiz), { code: 'capacity' })
  assert.throws(() => store.writeResource('quizzes', revision + 1, 'a'.repeat(limit * 1.25)), { code: 'capacity' })
  assert.throws(() => store.writeResource('experiments', 0, 'a'.repeat(limit)), { code: 'capacity' })
  assert.equal(store.readResource('quizzes').revision, revision + 1)
})

test('only a recent, topic-specific, self-reported unaided first attempt establishes a diagnostic result', () => {
  const event = (topic, fields) => ({ topic, timestamp: now, correct: false, retry: false, assisted: false, ...fields })
  const events = [
    event('p', { timestamp: now - day }), event('p', { correct: true, retry: true }),
    event('x', { assisted: true }), event('q', { assisted: null }), event('r', { retry: true }),
    event('s', { timestamp: now - 30 * day - 1 }), event('u', { timestamp: now + 1 }),
    event('t', { correct: true }), event('t', { timestamp: now - day }), event('goal'),
  ]
  const ids = ['x', 'p', 'q', 's', 'u', 't', 'missing', 'r', 'p']
  const expected = [
    { id: 'p', reason: 'missed', timestamp: now - day },
    { id: 'missing', reason: 'unknown', timestamp: null },
    { id: 'u', reason: 'unknown', timestamp: null },
    { id: 'x', reason: 'assisted', timestamp: now },
    { id: 'q', reason: 'unverified', timestamp: now },
    { id: 'r', reason: 'retry', timestamp: now },
    { id: 's', reason: 'stale', timestamp: now - 30 * day - 1 },
    { id: 't', reason: 'correct', timestamp: now },
  ]
  assert.deepEqual(rankParents(ids, events, now), expected)
  assert.deepEqual(rankParents(ids.toReversed(), events.toReversed(), now), expected)
})

test('same-time mixed outcomes and the 30-day boundary give stable follow-up candidates', () => {
  const timestamp = now - 30 * day
  const event = { topic: 'a', correct: true, assisted: false, retry: false, timestamp }
  const events = [event, { ...event, correct: false }, { ...event, topic: 'b', correct: false }]
  const expected = ['a', 'b'].map(id => ({ id, reason: 'missed', timestamp }))
  assert.deepEqual(rankParents(['b', 'a'], events, now), expected)
  assert.deepEqual(rankParents(['a', 'b'], events.toReversed(), now), expected)
})
