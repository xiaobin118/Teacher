import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { readEvidence, runQuiz, quizSummary } from '../src/quiz-service.js'
import { rankParents } from '../src/core/evidence.js'
import { reviewQueue } from '../src/core/review.js'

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

test('local outcomes use prior courses and recheck current edges across restarts', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-report-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let clock = now
  const restart = () => createTeacher(createDesktopStore(root), { now: () => clock })
  let run = restart()
  assert.equal((await run('outcomes', {})).context.measuredCourses, 0)
  await assert.rejects(run('outcomes', { courseId: 'ghost' }), { code: 'not_found' })
  for (const courseId of ['csapp', 'os']) await run('start', { courseId, goal: 'Memory' })
  const graph = await run('graph_save', { revision: 0, nodes: [
    { id: 'cache' }, { id: 'tlb', prerequisites: ['cache'] },
  ] })
  async function submit(courseId, quizId, fields) {
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'Memory',
      questions: [{ ...quiz.questions[0], familyId: quizId, prompt: quizId, ...fields }] })
    await run('quiz_submit', { quizId, revision, answers: [[0]], assistance: [false] })
  }
  await submit('csapp', 'locality', {})
  clock += day
  await submit('os', 'translation', { knowledgeId: 'tlb', role: 'transfer', sourceTopic: 'cache' })
  clock += 6 * day
  run = restart()
  assert.equal((await run('transfer_plan', { topic: 'cache' })).ready, true)
  await submit('csapp', 'lines', { role: 'retention' })
  const stats = await run('outcomes', { courseId: 'os' })
  assert.deepEqual(stats.metrics.transfer, { total: 1, correct: 1 })
  assert.deepEqual((await run('outcomes', {})).coverage, { eligible: 1, checked: 1 })
  await run('graph_save', { revision: graph.revision, nodes: [{ id: 'cache' }, { id: 'tlb' }] })
  assert.equal((await run('outcomes', { courseId: 'os' })).excluded.unlinked, 1)
})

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
    assisted: null, retry: false, attempt: 1 }
  const cache = { ...first, index: 0, topic: 'cache', correct: true }
  const paging = { ...first, index: 1, topic: 'paging', correct: false }
  assert.deepEqual(read(), [cache, paging])
  submit({ retry: true, answers: [[0]], assisted: true }, now + 1)
  assert.deepEqual(read(), [
    { ...paging, timestamp: now + 1, attempt: 2, retry: true, assisted: true, correct: true }, cache, paging,
  ])
  submit({ assisted: false }, now + 2)
  assert.deepEqual(read().slice(0, 2), [cache, paging].map(e => ({
    ...e, timestamp: now + 2, attempt: 3, retry: true, assisted: false,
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
    index: 1, attempt: 5, correct: true, retry: true, assisted: false, timestamp: now }])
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
  assert.throws(() => store.writeResource('quizzes', revision + 1, 'a'.repeat(limit * 1.5)), { code: 'capacity' })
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

const enhanced = {
  ...quiz, questions: quiz.questions.map((q, i) => ({ ...q, hints: ['Goal', 'Clue', 'Example'],
    familyId: 'pattern-' + i, role: 'transfer', sourceTopic: 'vm', misconceptionId: 'hypothesis-' + i })),
}

test('hints advance atomically and only for the requested question, surviving desktop restarts', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-hints-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createDesktopStore(root)
  await createTeacher(store)('start', { courseId: 'os', goal: 'Paging' })
  const { quizId, revision } = runQuiz(store, 'quiz_save', enhanced)
  const open = () => runQuiz(createDesktopStore(root), 'quiz_open', { quizId })
  assert.equal(open().questions[0].role, 'transfer')
  assert.equal(open().questions[0].hintCount, 3)
  assert.doesNotMatch(JSON.stringify(open()), /Goal|Clue|Example|correct|explanation|pattern|hypothesis/)
  const hint = revision => runQuiz(createDesktopStore(root), 'quiz_hint', { quizId, index: 1, revision })
  assert.deepEqual(hint(revision), { revision: 2, hint: 'Goal', level: 1 })
  assert.throws(() => hint(revision), { code: 'conflict' })
  assert.throws(() => runQuiz(store, 'quiz_submit', { quizId, revision, answers: [[0], [0]] }), { code: 'conflict' })
  assert.doesNotMatch(JSON.stringify(open()), /Clue|Example/)
  assert.deepEqual(hint(2), { revision: 3, hint: 'Clue', level: 2 })
  assert.deepEqual(hint(3), { revision: 4, hint: 'Example', level: 3 })
  assert.throws(() => hint(4), { code: 'illegal' })
  assert.deepEqual(open().questions.map(q => [q.hintLevel, q.hints]), [[0, []], [3, enhanced.questions[1].hints]])
  assert.deepEqual(readEvidence(store), [])
  const { feedback } = runQuiz(store, 'quiz_submit', { quizId, revision: 4, answers: [[0], [1]], assistance: [null, false] })
  assert.deepEqual(feedback.map(f => f.assisted), [null, true])
  assert.deepEqual(open().questions.map(q => q.hints), [[], []])
  const [a, b] = readEvidence(createDesktopStore(root))
  assert.equal(a.assisted, null)
  assert.equal(a.misconceptionId, undefined)
  assert.deepEqual(b, { courseId: 'os', sessionId: a.sessionId, quizId, timestamp: a.timestamp, index: 1,
    topic: 'paging', attempt: 1, correct: false, assisted: true, externalHelp: false, hintLevel: 3, solutionSeen: false,
    retry: false, familyId: 'pattern-1', sourceTopic: 'vm', role: 'transfer', misconceptionId: 'hypothesis-1' })
  assert.doesNotMatch(JSON.stringify(store.readResource('quizzes').value[0].history),
    /answers|choices|feedback|options|explanation|prompt|hypothesis|Goal|Clue|Example/)
})

test('partial retries use immutable indices and retain pending help for other questions', () => {
  const { save, submit, store, read } = fixture()
  const { quizId } = save(enhanced)
  submit({ assistance: [false, true] })
  const hint = (index, retry, revision) => runQuiz(store, 'quiz_hint', { quizId, index, retry, revision })
  assert.throws(() => hint(0, true, 2), { code: 'invalid' })
  hint(0, false, 2)
  hint(1, true, 3)
  assert.throws(() => submit({ retry: true, answers: [[0]], assistance: [false, false] }), { code: 'invalid' })
  submit({ retry: true, answers: [[0]], assistance: [null] }, now + 1)
  const [retry] = read()
  assert.equal(retry.index, 1)
  assert.equal(retry.solutionSeen, true)
  assert.equal(retry.externalHelp, null)
  assert.equal(retry.assisted, true)
  assert.equal(retry.hintLevel, 1)
  assert.deepEqual(runQuiz(store, 'quiz_open', { quizId }).questions.map(q => q.hintLevel), [1, 0])
  submit({ assisted: false }, now + 2)
  assert.deepEqual(read().slice(0, 2).map(e => e.assisted), [true, false])
})

test('stale, malformed and interrupted help requests do not store or expose new clues', () => {
  const { store, save, submit, sessions } = fixture()
  for (const change of [{ role: 'mastered' }, { familyId: 'unsafe/id' }, { sourceTopic: 'Source' },
    { hints: [''] }, { hints: ['x'.repeat(501)] }, { hints: ['a', 'b', 'c', 'd'] },
    { misconceptionId: 'invalid id' }, { misconceptions: ['a', 'b'] }]) {
    assert.throws(() => save({ ...quiz, questions: [{ ...quiz.questions[0], ...change }] }), { code: 'invalid' })
  }
  const { quizId, revision } = save(enhanced)
  for (const input of [{ assistance: [] }, { assistance: [null, 'true'] }, { assistance: [false, null], assisted: false }]) {
    assert.throws(() => submit(input), { code: 'invalid' })
  }
  const hint = index => runQuiz(store, 'quiz_hint', { quizId, revision, index })
  assert.throws(() => hint(2), { code: 'invalid' })
  store.writeResource = () => { throw Object.assign(new Error('busy'), { code: 'busy' }) }
  assert.throws(() => hint(0), { code: 'busy' })
  assert.equal(runQuiz(store, 'quiz_open', { quizId }).questions[0].hintLevel, 0)
  sessions.os = 'replacement'
  assert.throws(() => hint(0), { code: 'not_found' })
})

test('corrupt pending exposure, hint counts or assistance cannot silently qualify as independent', () => {
  const { store, save, submit } = fixture()
  save(enhanced)
  submit({ assistance: [false, false] })
  submit({ retry: true, answers: [[0]], assistance: [true] })
  for (const change of [
    q => { q.pending = '1' }, q => { q.exposed = [null, 1] }, q => { q.exposed = [99, 99] },
    q => { q.history[1].assisted.external = '01' }, q => { q.history[1].assisted.levels = '10' },
    q => { q.history[0].assisted.external = '0' }, q => { q.history[0].assisted.levels = '40' },
    q => { q.questions[0].hints = []; q.history[0].assisted.levels = '10' },
  ]) {
    const data = structuredClone(store.readResource('quizzes'))
    change(data.value[0])
    assert.throws(() => fixture(data).read(), { code: 'corrupt' })
  }
})

test('a simultaneous assisted miss cannot hide an independent result on the same topic', () => {
  const { save, submit, read } = fixture()
  save({ ...quiz, questions: quiz.questions.map(q => ({ ...q, knowledgeId: 'cache' })) })
  submit({ assistance: [false, true] })
  for (const events of [read(), read().toReversed()]) {
    assert.equal(reviewQueue(events, now)[0].status, 'scheduled')
    assert.equal(rankParents(['cache'], events, now)[0].reason, 'correct')
  }
})

test('same family or normalized prompt and reordered options block new evidence even at identical timestamps', () => {
  const { save, submit, read } = fixture()
  save(enhanced)
  submit({ assistance: [true, true] })
  const quizId = 'copy'
  save({ ...enhanced, quizId, questions: [
    { ...enhanced.questions[0], prompt: 'Different' },
    { ...enhanced.questions[1], familyId: 'renamed', prompt: '  ＷＨＩＣＨ？ ', options: ['Ｂ', 'a'], correct: [1] },
  ] })
  submit({ quizId, assistance: [false, false] })
  const copies = read().filter(e => e.quizId === quizId)
  assert.deepEqual(copies.map(e => [e.correct, e.retry, e.familiar]), [[true, false, true], [true, false, true]])
  assert.ok(reviewQueue(read(), now).every(q => q.dueAt === null))
  assert.ok(rankParents(['cache', 'paging'], read(), now).every(q => q.reason !== 'correct'))
  submit({ assisted: false }, now + day)
  assert.ok(read().filter(e => e.quizId === quizId).every(e => e.familiar))
  assert.ok(reviewQueue(read(), now + day).every(q => q.dueAt === null))
})

test('an abandoned hint affects only its matching topic across live courses', () => {
  const { save, store, submit, sessions } = fixture()
  const { quizId, revision } = save(enhanced)
  runQuiz(store, 'quiz_hint', { quizId, revision, index: 0 })
  save({ ...enhanced, quizId: 'math-quiz', courseId: 'math', questions: [
    enhanced.questions[0], { ...enhanced.questions[0], knowledgeId: 'algebra' },
  ] })
  submit({ quizId: 'math-quiz', assistance: [false, false] })
  const math = () => readEvidence(store, 'math')
  assert.deepEqual(math().map(e => e.familiar), [true, undefined])
  assert.equal(rankParents(['cache'], math(), now)[0].reason, 'retry')
  sessions.os = 'os-2'
  assert.deepEqual(math().map(e => e.familiar), [undefined, undefined])
})

test('one submission cannot supply multiple fresh responses from the same family or normalized item', () => {
  const { save, submit, read } = fixture()
  const original = enhanced.questions[0]
  save({ ...enhanced, questions: [
    original, { ...original, prompt: 'A different context' },
    { ...original, familyId: 'renamed', prompt: 'ＷＨＩＣＨ？', options: ['b', 'a'], correct: [1] },
    { ...original, familyId: 'new', prompt: 'An unrelated question' },
  ] })
  submit({ answers: [[0], [0], [1], [0]], assisted: false })
  assert.deepEqual(read().map(e => e.familiar), [undefined, true, true, undefined])
  assert.ok(read().every(e => e.correct && !e.retry))
})

test('an earlier hint on a later question makes its unassisted sibling familiar', () => {
  const { save, submit, read, store } = fixture()
  const original = enhanced.questions[0]
  const { quizId, revision } = save({ ...enhanced, questions: [original, { ...original, prompt: 'Variant' }] })
  runQuiz(store, 'quiz_hint', { quizId, revision, index: 1 })
  submit({ answers: [[0], [0]], assistance: [false, false] })
  assert.deepEqual(read().map(e => [e.assisted, e.familiar]), [[false, true], [true, undefined]])
  assert.equal(reviewQueue(read(), now)[0].dueAt, null)
  assert.equal(rankParents(['cache'], read(), now)[0].reason, 'assisted')
})

test('a transfer cannot recycle the source item or its declared family under the downstream topic', () => {
  const { save, submit, read } = fixture()
  const source = { ...enhanced.questions[0], role: 'practice', sourceTopic: undefined }
  save({ ...enhanced, questions: [source] })
  submit({ answers: [[0]], assisted: true })
  const quizId = 'downstream'
  const target = { ...source, knowledgeId: 'tlb', role: 'transfer', sourceTopic: 'cache' }
  save({ ...enhanced, quizId, questions: [
    { ...target, prompt: 'Another variant' }, { ...target, familyId: 'alias' },
    { ...target, prompt: 'New target', familyId: 'new' },
  ] })
  submit({ quizId, answers: [[0], [0], [0]], assisted: false }, now + day)
  assert.deepEqual(read().filter(e => e.quizId === quizId).map(e => e.familiar), [true, true, undefined])
})
