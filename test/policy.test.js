import test from 'node:test'
import assert from 'node:assert/strict'
import { recommend } from '../src/core/policy.js'
import { diagnose } from '../src/core/diagnosis.js'

const day = 86_400_000
const now = 90 * day
const lesson = { status: 'active', topics: ['cache'], step: 'ask', actions: ['example', 'selfExplain', 'verify', 'prerequisite'] }
const attempt = (age, fields = {}) => ({ timestamp: now - age * day, correct: true, topic: 'cache',
  quizId: 'q' + age, familyId: 'case' + age, retry: false, assisted: false, ...fields })
function plan(events, extra = {}) {
  const weakTopics = events.filter(e => !e.correct).map(e => e.topic)
  return recommend({ lesson, quiz: { weakTopics, next: weakTopics.length ? 'retry' : 'transfer' },
    events, allEvents: events, diagnosis: diagnose(events, now), nodes: [], now, ...extra })
}

test('never invent transitions, prescribe for closed lessons or override manual requests', () => {
  const events = [attempt(0, { correct: false, misconceptionId: 'mapping' })]
  assert.equal(plan(events, { lesson: { ...lesson, status: 'paused' } }), null)
  assert.deepEqual(plan(events, { pending: 'hint' }), { action: 'hint', reason: 'requested' })
  assert.equal(plan(events, { quiz: { next: 'practice' } }).reason, 'untried')
  assert.equal(plan([attempt(0)], { lesson: { ...lesson, actions: [] } }), null)
  assert.equal(plan([], { quiz: null }), null)
})

test('a fresh independent success retires old misses, retries and assistance cannot', () => {
  const miss = attempt(2, { correct: false, misconceptionId: 'mapping' })
  assert.equal(plan([miss, attempt(1)]).reason, 'recall')
  for (const fields of [{ familiar: true }, { retry: true }, { assisted: true }, { assisted: null }]) {
    assert.equal(plan([miss, attempt(1, fields)]).reason, 'contrast')
    assert.equal(plan([attempt(1, fields)]).reason, 'independent')
  }
  assert.equal(plan([miss, attempt(2, { familyId: 'tie' })]).reason, 'contrast')
  assert.equal(plan([miss, attempt(-1)]).reason, 'contrast')
  assert.equal(plan([attempt(0)], { lesson: { ...lesson, step: 'selfExplain' } }).action, 'verify')
  assert.equal(plan([attempt(0)], { lesson: { ...lesson, step: 'verify' } }), null)
  assert.notEqual(plan([attempt(0, { topic: 'other' })])?.reason, 'recall')
})

test('contrast conflicting independent attempts in a lab, avoid cycling after the experiment', () => {
  const miss = attempt(0, { correct: false })
  const events = [attempt(2), miss]
  assert.deepEqual(plan(events), { action: 'experiment', reason: 'apply', goalId: 'cache' })
  assert.equal(plan([...events].reverse()).reason, 'apply')
  assert.equal(plan(events, { experiment: { latest: { complete: false } } }).reason, 'unfinished')
  assert.equal(plan(events, { experiment: { count: 1, latest: null } }).reason, 'unfinished')
  assert.equal(plan(events, { experiment: { latest: { complete: true } } }).reason, 'recheck')
  assert.notEqual(plan([attempt(31), miss]).reason, 'apply')
  assert.notEqual(plan([attempt(2, { assisted: true }), miss]).reason, 'apply')
  assert.notEqual(plan([attempt(2, { familyId: miss.familyId }), miss]).reason, 'apply')
})

test('retention uses the latest submission across active courses, but other courses cannot diagnose this one', () => {
  const prior = attempt(7)
  assert.equal(plan([prior]).reason, 'retention')
  assert.equal(plan([prior], { now: now - 1 }).reason, 'recall')
  assert.equal(plan([prior], { allEvents: [prior, attempt(1, { correct: false })] }).reason, 'recall')
  assert.equal(plan([prior], { allEvents: [prior, attempt(1, { topic: 'other' })] }).reason, 'retention')
})

test('a later miss with uncertain help is not hidden by an older success or a different topic', () => {
  const recent = attempt(0, { correct: false, assisted: null })
  assert.notEqual(plan([attempt(1), recent]).reason, 'recall')
  assert.notEqual(plan([attempt(0), recent]).reason, 'recall')
  const other = attempt(0, { topic: 'other' })
  const legacy = attempt(1, { familyId: undefined, correct: false })
  assert.equal(plan([legacy, other], { lesson: { ...lesson, step: 'example' } }).action, 'quiz')
  assert.equal(plan([attempt(-1)]), null)
  assert.equal(plan([attempt(-1, { correct: false })]), null)
})

test('after verifying all parents, recheck the original topic rather than looping on the same branches', () => {
  const nodes = [{ id: 'cache', prerequisites: ['time', 'space'] }, { id: 'time' }, { id: 'space' }]
  const events = [attempt(3, { correct: false }), attempt(2, { topic: 'time' }), attempt(1, { topic: 'space' })]
  assert.deepEqual(plan(events, { nodes }), { action: 'quiz', reason: 'recheck', goalId: 'cache' })
})

test('a topic with unresolved branches takes priority over a diagnosis and invalid links never trigger a detour', () => {
  const miss = attempt(0, { correct: false, misconceptionId: 'mapping' })
  const nodes = [{ id: 'cache', prerequisites: ['time', 'space'] }, { id: 'time' }, { id: 'space' }]
  assert.equal(plan([miss], { nodes }).reason, 'branches')
  assert.equal(plan([miss], { nodes: nodes.slice(0, 2) }).reason, 'contrast')
})
