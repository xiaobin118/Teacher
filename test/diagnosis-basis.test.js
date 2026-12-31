import test from 'node:test'
import assert from 'node:assert/strict'
import { diagnose, diagnoseMisconceptions, explainMisconceptions } from '../src/core/diagnosis.js'
import { recent } from '../src/core/evidence.js'

const now = recent + 100
function event(quizId, timestamp, fields = {}) {
  return {
    courseId: 'os', sessionId: 'private', quizId, familyId: quizId, index: 0, attempt: 1,
    topic: 'tlb', timestamp, assisted: false, retry: false, correct: false,
    misconceptionIds: ['absent'], prompt: 'private', answers: ['private'], explanation: 'private',
    ...fields,
  }
}
const check = (quizId, timestamp, correct, fields) => event(quizId, timestamp, {
  misconceptionIds: [], verificationTargets: ['absent'], correct, ...fields,
})
const source = (quizId, timestamp, number = 1) => ({ courseId: 'os', quizId, number, timestamp })

function explain(events) {
  const rows = explainMisconceptions(events, now)
  assert.deepEqual(rows.map(({ basis, ...row }) => row), diagnoseMisconceptions(events, now))
  assert.doesNotMatch(JSON.stringify(rows), /private|sessionId|answers|prompt|explanation/)
  return rows
}

test('latest eligible support, counter and failed check explain both recovery and relapse', () => {
  const history = [
    event('early', 100), check('first', 101, true), check('retry-check', 102, false),
    event('later', 103, { index: 2 }), check('fail', 104, false), check('success', 105, true),
  ]
  const [improving] = explain(history.toReversed())
  assert.equal(improving.state, 'improving')
  assert.deepEqual(improving.basis, {
    support: source('later', 103, 3), counter: source('success', 105), failure: source('fail', 104),
  })
  assert.deepEqual(diagnose(history, now), [])
  for (const next of [event('again', 105), check('again', 106, false)]) {
    const [relapse] = explain([...history, next])
    assert.equal(relapse.state, 'needs_reassessment')
    assert.deepEqual(relapse.basis, {
      ...improving.basis, [next.verificationTargets ? 'failure' : 'support']: source('again', next.timestamp),
    })
    assert.equal(diagnose([...history, next], now)[0].misconceptionId, 'absent')
  }
})

test('uncertain observations, duplicate families and self-checks never displace a real source', () => {
  const history = [
    event('original', 100, { verificationTargets: ['absent'] }),
    check('same', 101, true, { familyId: 'original' }),
    check('original', 102, false, { familyId: 'other', attempt: 2 }),
    check('hint', 103, true, { hintLevel: 1 }),
    check('unknown', 104, false, { assisted: null }),
    check('retry', 105, false, { retry: true }),
    event('help', 106, { externalHelp: true }),
    check('wrong-topic', 107, true, { topic: 'cache' }),
    check('future', now + 1, true),
  ]
  const [row] = explain(history)
  assert.equal(row.state, 'suspected')
  assert.equal(row.inconclusiveCount, 6)
  assert.deepEqual(row.basis, { support: source('original', 100), counter: null, failure: null })
  assert.deepEqual(explain(history.slice(1)), [])
})

test('window, missing question numbers and legacy tags keep their original diagnosis semantics', () => {
  const legacy = event('legacy', now, { misconceptionIds: undefined, misconceptionId: 'absent' })
  const expired = event('old', now - recent - 1)
  assert.deepEqual(explain([legacy, expired]), [])
  assert.equal(diagnose([legacy, expired], now)[0].action, 'contrast')
  const rows = explain([event('edge', now - recent, { index: undefined, misconceptionIds: ['absent', 'other'] }),
    check('verify', now, true)])
  assert.deepEqual(rows.map(row => [row.misconceptionId, row.basis.counter]), [
    ['other', null], ['absent', source('verify', now)],
  ])
  for (const row of rows) assert.deepEqual(row.basis.support, source('edge', now - recent, null))
})
