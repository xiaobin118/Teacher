import test from 'node:test'
import assert from 'node:assert/strict'
import { diagnose } from '../src/core/diagnosis.js'

const day = 86_400_000
const now = 45 * day
const miss = (familyId, fields = {}) => ({
  familyId, quizId: 'quiz-' + familyId, topic: 'tlb', misconceptionId: 'absent',
  timestamp: now, correct: false, retry: false, assisted: false, ...fields,
})
const contrast = { topic: 'tlb', misconceptionId: 'absent', count: 1, lastAt: now, action: 'contrast' }

test('distinct families in separate quizzes support a worked example, never a definitive diagnosis', () => {
  const first = miss('a', { answers: ['PRIVATE'], explanation: 'PRIVATE', prompt: 'PRIVATE' })
  const repeat = miss('a', { quizId: 'repeat' })
  assert.deepEqual(diagnose([first, repeat], now), [contrast])
  const same = miss('b', { quizId: first.quizId })
  assert.deepEqual(diagnose([first, same], now), [{ ...contrast, count: 2 }])
  assert.deepEqual(diagnose([first, same, miss('c')], now), [{ ...contrast, count: 3, action: 'explain' }])
})

test('only recent, tagged, independently attempted new families justify suggestions', () => {
  const ignored = [
    { assisted: true }, { assisted: null }, { assisted: undefined }, { externalHelp: true },
    { hintLevel: 1 }, { solutionSeen: true }, { familiar: true }, { retry: true }, { retry: undefined },
    { timestamp: now + 1 }, { timestamp: now - 30 * day - 1 }, { timestamp: NaN }, { timestamp: -1 },
    { familyId: undefined }, { quizId: undefined }, { misconceptionId: undefined }, { correct: null },
    { topic: 'unsafe name' }, { misconceptionId: 'raw response' },
  ].map((fields, i) => miss('f' + i, fields))
  assert.deepEqual(diagnose(ignored, now), [])
  const timestamp = now - 30 * day
  assert.deepEqual(diagnose([...ignored, miss('edge', { timestamp })], now), [{ ...contrast, lastAt: timestamp }])
})

test('only a later independent success on the same topic and a new family clears previous hypotheses', () => {
  const older = [miss('a', { timestamp: now - 2 }), miss('b', { timestamp: now - 1 })]
  const success = miss('c', { correct: true, misconceptionId: undefined })
  for (const fields of [{ assisted: true }, { familiar: true }, { retry: true }, { familyId: 'a' },
    { familyId: undefined }, { hintLevel: 1 }, { topic: 'cache' }]) {
    assert.deepEqual(diagnose([...older, { ...success, ...fields }], now),
      [{ ...contrast, count: 2, lastAt: now - 1, action: 'explain' }])
  }
  assert.deepEqual(diagnose([...older, success], now), [])
  const mixed = [...older, success, miss('d')]
  assert.deepEqual(diagnose(mixed, now), [contrast])
  assert.deepEqual(diagnose(mixed.toReversed(), now), [contrast])
})

test('at most three deterministic suggestions prioritize corroboration, distinct families, recency and IDs', () => {
  const events = [
    miss('a', { topic: 'vm', timestamp: now - day }), miss('b', { topic: 'vm', timestamp: now - day }),
    miss('a', { topic: 'cache' }), miss('b', { topic: 'cache', quizId: 'quiz-a' }),
    miss('x', { misconceptionId: 'page' }), miss('y', { misconceptionId: 'address' }),
    miss('z', { topic: 'address', timestamp: now - 1 }),
  ]
  const before = structuredClone(events)
  const expected = [
    { ...contrast, topic: 'vm', count: 2, action: 'explain', lastAt: now - day },
    { ...contrast, topic: 'cache', count: 2 },
    { ...contrast, misconceptionId: 'address' },
  ]
  assert.deepEqual(diagnose(events, now), expected)
  assert.deepEqual(diagnose(events.toReversed(), now), expected)
  assert.deepEqual(events, before)
})
